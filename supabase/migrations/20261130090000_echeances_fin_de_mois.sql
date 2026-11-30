-- Génération des échéances « N jours avant la fin du mois » (4 par défaut), réglable par location,
-- et génération manuelle de la prochaine échéance.
-- - leases.generate_due_mode : 'month_end' (N jours avant la fin du mois précédant l'échéance)
--   ou 'before_due' (règle historique : N jours avant la date limite).
-- - Les locations existantes passent à « 4 jours avant la fin du mois » ; les échéances déjà générées ne changent pas.
-- - public.generate_next_lease_due : génère maintenant la prochaine échéance (et son avis) sans attendre.
begin;

-- Le passage des locations existantes à « fin du mois » n'a lieu qu'à la première exécution
-- (un rejeu ne réécrase pas un réglage choisi ensuite).
do $migration$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'leases' and column_name = 'generate_due_mode'
  ) then
    alter table public.leases
      add column generate_due_mode text not null default 'before_due' check (generate_due_mode in ('month_end', 'before_due')),
      add column generate_month_end_days smallint not null default 4 check (generate_month_end_days between 0 and 25);
    update public.leases set generate_due_mode = 'month_end' where status <> 'ended';
  end if;
end
$migration$;

drop function if exists private.generate_lease_dues(uuid, date);

create or replace function private.generate_lease_dues(target_lease_id uuid, run_on date default current_date, force_next boolean default false)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_lease public.leases%rowtype;
  selected_terms public.lease_financial_terms%rowtype;
  frequency_months integer;
  period_index integer := 0;
  forced_period_count integer := 0;
  scheduled_start date;
  scheduled_end date;
  actual_start date;
  actual_end date;
  lease_effective_end date;
  calculated_due_date date;
  calculated_notice_date date;
  full_days integer;
  occupied_days integer;
  calculated_rent bigint;
  calculated_charges bigint;
  override_total bigint;
  total_before_override bigint;
  due_kind text;
  inserted_id uuid;
  existing_due_id uuid;
  existing_expected_xaf bigint;
  adjustment_difference_xaf bigint;
  adjustment_direction_value text;
  inserted_count integer := 0;
  forced_done boolean := false;
  stored_notice_date date;
begin
  select * into selected_lease from public.leases where id = target_lease_id;
  if not found or selected_lease.status not in ('active', 'ended') then
    return 0;
  end if;

  perform private.open_lease_financial_ledger(selected_lease.id);
  frequency_months := case selected_lease.billing_frequency
    when 'monthly' then 1 when 'quarterly' then 3 when 'semiannual' then 6 else 12 end;
  lease_effective_end := case when selected_lease.status = 'ended'
    then selected_lease.ended_on else selected_lease.end_date end;

  if selected_lease.initial_prepayment_amount_xaf > 0 then
    forced_period_count := floor(
      selected_lease.initial_prepayment_amount_xaf::numeric
      / greatest(selected_lease.periodic_total_xaf, 1)
    )::integer + 1;
  end if;

  loop
    exit when period_index >= 240;
    scheduled_start := (date_trunc('month', selected_lease.start_date)::date
      + make_interval(months => period_index * frequency_months))::date;
    scheduled_end := (scheduled_start + make_interval(months => frequency_months) - interval '1 day')::date;
    exit when lease_effective_end is not null and scheduled_start > lease_effective_end;

    actual_start := greatest(scheduled_start, selected_lease.start_date);
    actual_end := least(scheduled_end, coalesce(lease_effective_end, scheduled_end));

    select * into selected_terms
    from public.lease_financial_terms
    where organization_id = selected_lease.organization_id
      and lease_id = selected_lease.id
      and effective_from <= actual_start
    order by effective_from desc
    limit 1;

    if not found then
      raise exception 'lease_financial_terms_missing' using errcode = '23514';
    end if;

    calculated_due_date := make_date(
      extract(year from scheduled_start)::integer,
      extract(month from scheduled_start)::integer,
      least(
        selected_terms.due_day,
        extract(day from (date_trunc('month', scheduled_start) + interval '1 month - 1 day'))::integer
      )
    );
    calculated_due_date := greatest(calculated_due_date, selected_lease.start_date);
    -- Règle de génération : « N jours avant la fin du mois » (fin du mois précédant l'échéance)
    -- ou, comme avant, « N jours avant la date limite » selon le réglage de la location.
    if selected_lease.generate_due_mode = 'month_end' then
      calculated_notice_date := (date_trunc('month', calculated_due_date)::date - 1) - selected_lease.generate_month_end_days;
    else
      calculated_notice_date := calculated_due_date - selected_terms.generate_due_days_before;
    end if;
    -- Génération manuelle : tant que la prochaine période manquante n'est pas créée, on avance
    -- (les périodes déjà générées sont ignorées par la clé d'unicité) et on la crée même avant sa date.
    exit when calculated_notice_date > run_on and period_index >= forced_period_count
      and not (force_next and not forced_done);
    stored_notice_date := case when force_next and not forced_done and calculated_notice_date > run_on
      then run_on else calculated_notice_date end;

    full_days := scheduled_end - scheduled_start + 1;
    occupied_days := actual_end - actual_start + 1;
    calculated_rent := selected_terms.base_rent_xaf;
    calculated_charges := selected_terms.recurring_charges_xaf;
    due_kind := 'periodic';

    if actual_start > scheduled_start and selected_lease.entry_proration_mode = 'calendar_days' then
      calculated_rent := round(selected_terms.base_rent_xaf::numeric * occupied_days / full_days)::bigint;
      calculated_charges := round(selected_terms.recurring_charges_xaf::numeric * occupied_days / full_days)::bigint;
      due_kind := 'initial_prorata';
      if selected_lease.entry_proration_override_xaf is not null then
        override_total := selected_lease.entry_proration_override_xaf;
        total_before_override := selected_terms.base_rent_xaf + selected_terms.recurring_charges_xaf;
        calculated_rent := round(override_total::numeric * selected_terms.base_rent_xaf / total_before_override)::bigint;
        calculated_charges := override_total - calculated_rent;
      end if;
    end if;

    if actual_end < scheduled_end and selected_lease.exit_proration_mode = 'calendar_days' then
      calculated_rent := round(selected_terms.base_rent_xaf::numeric * occupied_days / full_days)::bigint;
      calculated_charges := round(selected_terms.recurring_charges_xaf::numeric * occupied_days / full_days)::bigint;
      if selected_lease.exit_proration_override_xaf is not null then
        override_total := selected_lease.exit_proration_override_xaf;
        total_before_override := selected_terms.base_rent_xaf + selected_terms.recurring_charges_xaf;
        calculated_rent := round(override_total::numeric * selected_terms.base_rent_xaf / total_before_override)::bigint;
        calculated_charges := override_total - calculated_rent;
      end if;
    end if;

    existing_due_id := null;
    existing_expected_xaf := null;
    select id, expected_amount_xaf into existing_due_id, existing_expected_xaf
    from public.dues
    where organization_id = selected_lease.organization_id
      and lease_id = selected_lease.id
      and generation_key = 'period:' || scheduled_start::text;

    if existing_due_id is not null
      and actual_end < scheduled_end
      and selected_lease.exit_proration_mode = 'calendar_days'
      and existing_expected_xaf <> calculated_rent + calculated_charges then
      adjustment_difference_xaf := abs(existing_expected_xaf - calculated_rent - calculated_charges);
      adjustment_direction_value := case
        when existing_expected_xaf > calculated_rent + calculated_charges then 'credit'
        else 'debit' end;
      insert into public.dues (
        organization_id, lease_id, tenant_id, kind, generation_key, reference,
        period_start, period_end, due_date, notice_date, adjustment_amount_xaf,
        adjustment_direction, adjusted_due_id, calculation, created_by
      ) values (
        selected_lease.organization_id, selected_lease.id, selected_lease.tenant_id,
        'adjustment', 'exit-adjustment:' || scheduled_start::text,
        'ADJ-' || to_char(scheduled_start, 'YYYYMMDD'),
        actual_start, actual_end, greatest(calculated_due_date, actual_end),
        greatest(calculated_due_date, actual_end), adjustment_difference_xaf,
        adjustment_direction_value, existing_due_id,
        jsonb_build_object(
          'reason', 'exit_proration',
          'original_expected_xaf', existing_expected_xaf,
          'adjusted_expected_xaf', calculated_rent + calculated_charges,
          'occupied_days', occupied_days,
          'days_in_period', full_days,
          'rounding', 'nearest_xaf_per_component'
        ), selected_lease.created_by
      ) on conflict (organization_id, lease_id, generation_key) do nothing
      returning id into inserted_id;
      if inserted_id is not null then inserted_count := inserted_count + 1; end if;
      period_index := period_index + 1;
      continue;
    end if;

    inserted_id := null;
    insert into public.dues (
      organization_id, lease_id, tenant_id, kind, generation_key, reference,
      period_start, period_end, due_date, notice_date,
      rent_amount_xaf, recurring_charges_amount_xaf, calculation, created_by
    ) values (
      selected_lease.organization_id, selected_lease.id, selected_lease.tenant_id,
      due_kind, 'period:' || scheduled_start::text,
      'DUE-' || to_char(scheduled_start, 'YYYYMMDD'),
      actual_start, actual_end, calculated_due_date, stored_notice_date,
      calculated_rent, calculated_charges,
      jsonb_build_object(
        'scheduled_period_start', scheduled_start,
        'scheduled_period_end', scheduled_end,
        'actual_start', actual_start,
        'actual_end', actual_end,
        'occupied_days', occupied_days,
        'days_in_period', full_days,
        'base_rent_xaf', selected_terms.base_rent_xaf,
        'recurring_charges_xaf', selected_terms.recurring_charges_xaf,
        'entry_prorata', actual_start > scheduled_start and selected_lease.entry_proration_mode = 'calendar_days',
        'exit_prorata', actual_end < scheduled_end and selected_lease.exit_proration_mode = 'calendar_days',
        'terms_effective_from', selected_terms.effective_from,
        'rounding', 'nearest_xaf_per_component'
      ),
      selected_lease.created_by
    ) on conflict (organization_id, lease_id, generation_key) do nothing
    returning id into inserted_id;

    if inserted_id is not null then
      inserted_count := inserted_count + 1;
      if force_next then forced_done := true; end if;
    end if;
    period_index := period_index + 1;
  end loop;

  return inserted_count;
end;
$$;

revoke all on function private.generate_lease_dues(uuid, date, boolean) from public, anon, authenticated;

-- Réglage par location (propriétaire / gestionnaire de locations). Ne touche pas aux échéances déjà générées.
create or replace function public.set_lease_generation_timing(
  target_lease_id uuid,
  target_mode text,
  target_month_end_days smallint default 4
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_lease public.leases%rowtype;
begin
  select * into selected_lease from public.leases where id = target_lease_id;
  if selected_lease.id is null or (select auth.uid()) is null
    or not (select private.has_capability(selected_lease.organization_id, 'lease.manage')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.organizations where id = selected_lease.organization_id and status = 'active') then
    raise exception 'organization_unavailable' using errcode = '42501';
  end if;
  if selected_lease.status not in ('draft', 'active') then
    raise exception 'lease_not_active' using errcode = '22023';
  end if;
  if target_mode not in ('month_end', 'before_due') or target_month_end_days is null
    or target_month_end_days not between 0 and 25 then
    raise exception 'invalid_generation_timing' using errcode = '22023';
  end if;
  update public.leases
     set generate_due_mode = target_mode, generate_month_end_days = target_month_end_days
   where id = selected_lease.id;
  return jsonb_build_object('mode', target_mode, 'monthEndDays', target_month_end_days);
end;
$$;

revoke all on function public.set_lease_generation_timing(uuid, text, smallint) from public, anon;
grant execute on function public.set_lease_generation_timing(uuid, text, smallint) to authenticated;

-- Génération manuelle : rattrape les échéances dues puis crée la prochaine tout de suite.
-- L'échéance créée porte la date d'avis du jour et son avis d'échéance est préparé immédiatement.
create or replace function public.generate_next_lease_due(target_lease_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_lease public.leases%rowtype;
  caught_up integer;
  forced integer;
  new_due record;
  notices integer := 0;
  last_reference text;
begin
  select * into selected_lease from public.leases where id = target_lease_id;
  if selected_lease.id is null or (select auth.uid()) is null
    or not (select private.has_capability(selected_lease.organization_id, 'lease.manage')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.organizations where id = selected_lease.organization_id and status = 'active') then
    raise exception 'organization_unavailable' using errcode = '42501';
  end if;
  if selected_lease.status <> 'active' then
    raise exception 'lease_not_active' using errcode = '22023';
  end if;

  caught_up := private.generate_lease_dues(selected_lease.id, current_date, false);
  forced := private.generate_lease_dues(selected_lease.id, current_date, true);

  for new_due in
    select d.id, d.reference
      from public.dues d
      join public.dues_with_status ds on ds.organization_id = d.organization_id and ds.id = d.id
     where d.organization_id = selected_lease.organization_id and d.lease_id = selected_lease.id
       and d.created_at = now() and d.kind <> 'adjustment' and d.cancelled_at is null
       and ds.remaining_amount_xaf > 0
       and not exists (
         select 1 from public.financial_documents fd
          where fd.organization_id = d.organization_id and fd.due_id = d.id and fd.document_type = 'due_notice'
       )
     order by d.due_date
  loop
    if private.create_due_notice_document(new_due.id, current_date, true) is not null then
      notices := notices + 1;
    end if;
    last_reference := new_due.reference;
  end loop;

  return jsonb_build_object('generated', caught_up + forced, 'caughtUp', caught_up,
    'notices', notices, 'lastReference', last_reference);
end;
$$;

revoke all on function public.generate_next_lease_due(uuid) from public, anon;
grant execute on function public.generate_next_lease_due(uuid) to authenticated;

commit;
