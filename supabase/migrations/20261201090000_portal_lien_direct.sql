-- Lien direct vers le portail locataire (sans mot de passe).
-- - Un lien permanent par locataire, regénérable ou désactivable à tout moment.
-- - Le jeton n'est JAMAIS stocké : il est recalculé côté serveur (HMAC de l'accès + numéro de génération).
--   Régénérer le lien (génération + 1) invalide donc l'ancien lien et ses sessions.
-- - Le portail existant est réutilisé tel quel : le lien ouvre une vraie session portail.
begin;

create table if not exists public.tenant_portal_direct_links (
  access_id uuid primary key references public.tenant_portal_accesses (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete restrict,
  tenant_id uuid not null,
  generation integer not null default 1 check (generation >= 1),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  rotated_at timestamptz,
  disabled_at timestamptz,
  last_opened_at timestamptz,
  open_count integer not null default 0,
  constraint tenant_portal_direct_links_tenant_fk foreign key (organization_id, tenant_id)
    references public.tenants (organization_id, id) on delete cascade
);

create index if not exists tenant_portal_direct_links_org_idx
  on public.tenant_portal_direct_links (organization_id, tenant_id);
create index if not exists tenant_portal_direct_links_created_by_idx
  on public.tenant_portal_direct_links (created_by);

-- Historique des ouvertures du lien (réussies ou refusées) : date, résultat, appareil. Pas d'adresse IP.
create table if not exists public.tenant_portal_direct_link_events (
  id uuid primary key default gen_random_uuid(),
  access_id uuid not null references public.tenant_portal_accesses (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete restrict,
  tenant_id uuid not null,
  outcome text not null check (outcome in ('opened', 'disabled', 'invalid', 'organization_unavailable', 'error')),
  device text check (device is null or char_length(device) <= 80),
  occurred_at timestamptz not null default now(),
  constraint tenant_portal_direct_link_events_tenant_fk foreign key (organization_id, tenant_id)
    references public.tenants (organization_id, id) on delete cascade
);
create index if not exists tenant_portal_direct_link_events_access_idx
  on public.tenant_portal_direct_link_events (access_id, occurred_at desc);
create index if not exists tenant_portal_direct_link_events_tenant_idx
  on public.tenant_portal_direct_link_events (organization_id, tenant_id, occurred_at desc);
alter table public.tenant_portal_direct_link_events enable row level security;
revoke all on public.tenant_portal_direct_link_events from public, anon, authenticated;

alter table public.tenant_portal_direct_links enable row level security;
-- Aucune politique : la table n'est accessible que par les fonctions ci-dessous.
revoke all on public.tenant_portal_direct_links from public, anon, authenticated;

-- Adresse technique non routable de l'identité du portail : jamais confondue avec un e-mail réel
-- (et donc jamais avec le compte d'un membre de l'équipe).
create or replace function private.portal_direct_email(target_access_id uuid)
returns text language sql immutable set search_path = '' as $$
  select 'portail-' || replace(target_access_id::text, '-', '') || '@portail.kjorapp.com';
$$;

-- Prépare (ou retrouve) le lien d'un locataire : crée l'accès portail si besoin, donne accès à toutes
-- ses locations actives ou terminées, et renvoie l'identifiant + la génération courante.
create or replace function public.ensure_tenant_portal_direct_link(target_tenant_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_tenant public.tenants%rowtype;
  selected_access public.tenant_portal_accesses%rowtype;
  selected_link public.tenant_portal_direct_links%rowtype;
  lease_total integer;
begin
  select t.* into selected_tenant from public.tenants t where t.id = target_tenant_id for update;
  if selected_tenant.id is null or (select auth.uid()) is null
    or not (select private.has_capability(selected_tenant.organization_id, 'tenant_portal.manage')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.organizations o where o.id = selected_tenant.organization_id and o.status = 'active') then
    raise exception 'organization_unavailable' using errcode = '42501';
  end if;
  select count(*) into lease_total from public.leases l
    where l.organization_id = selected_tenant.organization_id and l.tenant_id = selected_tenant.id
      and l.status in ('active', 'ended');
  if lease_total = 0 then
    raise exception 'no_lease' using errcode = '22023';
  end if;

  select a.* into selected_access from public.tenant_portal_accesses a
    where a.organization_id = selected_tenant.organization_id and a.tenant_id = selected_tenant.id for update;
  if selected_access.id is null then
    insert into public.tenant_portal_accesses as a (
      organization_id, tenant_id, invited_email, preferred_language, invited_by
    ) values (
      selected_tenant.organization_id, selected_tenant.id, 'portail@portail.kjorapp.com',
      coalesce(selected_tenant.preferred_language,
        (select op.language from public.organization_profiles op where op.organization_id = selected_tenant.organization_id), 'fr'),
      (select auth.uid())
    ) returning a.* into selected_access;
    update public.tenant_portal_accesses set invited_email = private.portal_direct_email(selected_access.id)
      where id = selected_access.id returning * into selected_access;
  elsif selected_access.status = 'revoked' then
    update public.tenant_portal_accesses set status = 'invited', user_id = null,
      invited_email = private.portal_direct_email(selected_access.id), invited_by = (select auth.uid()),
      invited_at = now(), accepted_at = null, revoked_at = null, updated_at = now()
      where id = selected_access.id returning * into selected_access;
  elsif selected_access.status = 'invited' then
    -- Invitation e-mail jamais acceptée : le lien direct la remplace.
    update public.tenant_portal_invitations set status = 'revoked', revoked_at = now()
      where access_id = selected_access.id and status = 'pending';
    update public.tenant_portal_accesses set invited_email = private.portal_direct_email(selected_access.id),
      updated_at = now() where id = selected_access.id returning * into selected_access;
  end if;

  insert into public.tenant_portal_lease_accesses (organization_id, access_id, tenant_id, lease_id, granted_by)
    select selected_tenant.organization_id, selected_access.id, selected_tenant.id, l.id, (select auth.uid())
    from public.leases l
    where l.organization_id = selected_tenant.organization_id and l.tenant_id = selected_tenant.id
      and l.status in ('active', 'ended')
    on conflict do nothing;

  insert into public.tenant_portal_direct_links as k (access_id, organization_id, tenant_id, created_by)
    values (selected_access.id, selected_tenant.organization_id, selected_tenant.id, (select auth.uid()))
    on conflict (access_id) do nothing;
  select k.* into selected_link from public.tenant_portal_direct_links k where k.access_id = selected_access.id;

  return jsonb_build_object(
    'accessId', selected_access.id,
    'generation', selected_link.generation,
    'disabled', selected_link.disabled_at is not null,
    'lastOpenedAt', selected_link.last_opened_at,
    'openCount', selected_link.open_count
  );
end;
$$;

-- Regénère le lien (l'ancien cesse de fonctionner et les connexions ouvertes avec lui sont fermées)
-- ou le désactive / le réactive.
create or replace function public.manage_tenant_portal_direct_link(target_tenant_id uuid, target_action text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_tenant public.tenants%rowtype;
  selected_link public.tenant_portal_direct_links%rowtype;
begin
  select t.* into selected_tenant from public.tenants t where t.id = target_tenant_id;
  if selected_tenant.id is null or (select auth.uid()) is null
    or not (select private.has_capability(selected_tenant.organization_id, 'tenant_portal.manage')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if target_action not in ('rotate', 'disable', 'enable') then
    raise exception 'invalid_action' using errcode = '22023';
  end if;
  select k.* into selected_link from public.tenant_portal_direct_links k
    where k.organization_id = selected_tenant.organization_id and k.tenant_id = selected_tenant.id for update;
  if selected_link.access_id is null then
    raise exception 'link_not_found' using errcode = 'P0002';
  end if;
  if target_action = 'rotate' then
    update public.tenant_portal_direct_links set generation = generation + 1, rotated_at = now(), disabled_at = null
      where access_id = selected_link.access_id;
  elsif target_action = 'disable' then
    update public.tenant_portal_direct_links set disabled_at = now() where access_id = selected_link.access_id;
  else
    update public.tenant_portal_direct_links set disabled_at = null where access_id = selected_link.access_id;
  end if;
  if target_action <> 'enable' then
    update public.tenant_portal_sessions set revoked_at = now()
      where access_id = selected_link.access_id and revoked_at is null;
  end if;
  select k.* into selected_link from public.tenant_portal_direct_links k where k.access_id = selected_link.access_id;
  return jsonb_build_object('accessId', selected_link.access_id, 'generation', selected_link.generation,
    'disabled', selected_link.disabled_at is not null);
end;
$$;

-- État du lien pour le gestionnaire (sans jamais exposer de jeton).
create or replace function public.get_tenant_portal_direct_link_state(target_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  selected_tenant public.tenants%rowtype;
  selected_link public.tenant_portal_direct_links%rowtype;
begin
  select t.* into selected_tenant from public.tenants t where t.id = target_tenant_id;
  if selected_tenant.id is null or (select auth.uid()) is null
    or not (select private.has_capability(selected_tenant.organization_id, 'tenant_portal.manage')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select k.* into selected_link from public.tenant_portal_direct_links k
    where k.organization_id = selected_tenant.organization_id and k.tenant_id = selected_tenant.id;
  if selected_link.access_id is null then return null; end if;
  return jsonb_build_object('accessId', selected_link.access_id, 'generation', selected_link.generation,
    'disabled', selected_link.disabled_at is not null, 'lastOpenedAt', selected_link.last_opened_at,
    'openCount', selected_link.open_count);
end;
$$;

-- ---------------------------------------------------------------------------
-- Réservé au serveur (clé de service) : ouverture du lien par le locataire.
-- ---------------------------------------------------------------------------

-- Valide l'état d'un lien et renvoie ce dont le serveur a besoin pour ouvrir la session.
create or replace function public.portal_direct_link_open(target_access_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_access public.tenant_portal_accesses%rowtype;
  selected_link public.tenant_portal_direct_links%rowtype;
  existing_email text;
  is_member boolean := false;
begin
  select a.* into selected_access from public.tenant_portal_accesses a where a.id = target_access_id;
  select k.* into selected_link from public.tenant_portal_direct_links k where k.access_id = target_access_id;
  if selected_access.id is null or selected_link.access_id is null then
    return jsonb_build_object('ok', false, 'reason', 'unknown');
  end if;
  if selected_link.disabled_at is not null or selected_access.status = 'revoked' then
    return jsonb_build_object('ok', false, 'reason', 'disabled', 'generation', selected_link.generation);
  end if;
  if not exists (select 1 from public.organizations o where o.id = selected_access.organization_id and o.status = 'active') then
    return jsonb_build_object('ok', false, 'reason', 'organization_unavailable', 'generation', selected_link.generation);
  end if;
  if selected_access.user_id is not null then
    select u.email into existing_email from auth.users u where u.id = selected_access.user_id;
    select exists (
      select 1 from public.memberships m where m.user_id = selected_access.user_id and m.revoked_at is null
    ) into is_member;
  end if;
  return jsonb_build_object(
    'ok', true, 'generation', selected_link.generation, 'status', selected_access.status,
    'userId', selected_access.user_id, 'userEmail', existing_email, 'userIsMember', is_member,
    'technicalEmail', private.portal_direct_email(selected_access.id),
    'organizationId', selected_access.organization_id, 'tenantId', selected_access.tenant_id
  );
end;
$$;

-- Retrouve l'identité technique déjà créée pour cet accès (cas d'un accès réactivé).
create or replace function public.portal_direct_link_find_user(target_access_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id from auth.users u where lower(u.email) = private.portal_direct_email(target_access_id) limit 1;
$$;

-- Rattache l'identité technique à l'accès (première ouverture) et compte l'ouverture.
create or replace function public.portal_direct_link_bind(target_access_id uuid, target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_access public.tenant_portal_accesses%rowtype;
begin
  select a.* into selected_access from public.tenant_portal_accesses a where a.id = target_access_id for update;
  if selected_access.id is null or selected_access.status = 'revoked' then
    raise exception 'invalid_access' using errcode = '42501';
  end if;
  if selected_access.status = 'invited' then
    if not exists (
      select 1 from auth.users u where u.id = target_user_id and lower(u.email) = private.portal_direct_email(selected_access.id)
    ) then
      raise exception 'invalid_identity' using errcode = '42501';
    end if;
    update public.tenant_portal_accesses set status = 'active', user_id = target_user_id,
      accepted_at = now(), revoked_at = null, last_login_at = now(), updated_at = now()
      where id = selected_access.id;
  elsif selected_access.user_id is distinct from target_user_id then
    raise exception 'invalid_identity' using errcode = '42501';
  end if;
  update public.tenant_portal_direct_links set last_opened_at = now(), open_count = open_count + 1
    where access_id = selected_access.id;
end;
$$;

-- Journalise une ouverture (appelé par le serveur ; 12 mois d'historique conservés).
create or replace function public.portal_direct_link_log(target_access_id uuid, target_outcome text, target_device text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_access public.tenant_portal_accesses%rowtype;
begin
  select a.* into selected_access from public.tenant_portal_accesses a where a.id = target_access_id;
  if selected_access.id is null then return; end if;
  if target_outcome not in ('opened', 'disabled', 'invalid', 'organization_unavailable', 'error') then return; end if;
  delete from public.tenant_portal_direct_link_events where access_id = selected_access.id and occurred_at < now() - interval '12 months';
  insert into public.tenant_portal_direct_link_events (access_id, organization_id, tenant_id, outcome, device)
    values (selected_access.id, selected_access.organization_id, selected_access.tenant_id, target_outcome,
      nullif(left(trim(coalesce(target_device, '')), 80), ''));
end;
$$;

-- Historique d'un locataire pour le gestionnaire.
create or replace function public.list_tenant_portal_direct_link_events(target_tenant_id uuid, result_limit integer default 50)
returns table (occurred_at timestamptz, outcome text, device text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  selected_tenant public.tenants%rowtype;
begin
  select t.* into selected_tenant from public.tenants t where t.id = target_tenant_id;
  if selected_tenant.id is null or (select auth.uid()) is null
    or not (select private.has_capability(selected_tenant.organization_id, 'tenant_portal.manage')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select e.occurred_at, e.outcome, e.device from public.tenant_portal_direct_link_events e
    where e.organization_id = selected_tenant.organization_id and e.tenant_id = selected_tenant.id
    order by e.occurred_at desc
    limit greatest(1, least(coalesce(result_limit, 50), 200));
end;
$$;

-- Données du lien courant d'un locataire (si actif), pour l'inclure dans les messages e-mail / WhatsApp.
create or replace function public.portal_direct_link_for_tenant(target_organization_id uuid, target_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('accessId', k.access_id, 'generation', k.generation)
  from public.tenant_portal_direct_links k
  join public.tenant_portal_accesses a on a.id = k.access_id
  join public.organizations o on o.id = k.organization_id
  where k.organization_id = target_organization_id and k.tenant_id = target_tenant_id
    and k.disabled_at is null and a.status <> 'revoked' and o.status = 'active';
$$;

-- Lien direct du locataire d'un document (gestionnaires qui peuvent partager des documents).
create or replace function public.get_document_direct_link_data(target_document_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  d record;
begin
  select fd.organization_id, fd.tenant_id into d from public.financial_documents fd where fd.id = target_document_id;
  if d.organization_id is null or (select auth.uid()) is null
    or not (select private.has_capability(d.organization_id, 'tenant_portal.manage')) then
    return null;
  end if;
  return (select jsonb_build_object('accessId', k.access_id, 'generation', k.generation)
    from public.tenant_portal_direct_links k
    join public.tenant_portal_accesses a on a.id = k.access_id
    where k.organization_id = d.organization_id and k.tenant_id = d.tenant_id
      and k.disabled_at is null and a.status <> 'revoked');
end;
$$;

revoke all on function private.portal_direct_email(uuid) from public, anon, authenticated;
revoke all on function public.ensure_tenant_portal_direct_link(uuid) from public, anon;
revoke all on function public.manage_tenant_portal_direct_link(uuid, text) from public, anon;
revoke all on function public.get_tenant_portal_direct_link_state(uuid) from public, anon;
revoke all on function public.list_tenant_portal_direct_link_events(uuid, integer) from public, anon;
grant execute on function public.list_tenant_portal_direct_link_events(uuid, integer) to authenticated;
revoke all on function public.portal_direct_link_log(uuid, text, text) from public, anon, authenticated;
grant execute on function public.portal_direct_link_log(uuid, text, text) to service_role;
revoke all on function public.get_document_direct_link_data(uuid) from public, anon;
grant execute on function public.get_document_direct_link_data(uuid) to authenticated;
revoke all on function public.portal_direct_link_for_tenant(uuid, uuid) from public, anon, authenticated;
grant execute on function public.portal_direct_link_for_tenant(uuid, uuid) to service_role;
grant execute on function public.ensure_tenant_portal_direct_link(uuid) to authenticated;
grant execute on function public.manage_tenant_portal_direct_link(uuid, text) to authenticated;
grant execute on function public.get_tenant_portal_direct_link_state(uuid) to authenticated;
revoke all on function public.portal_direct_link_open(uuid) from public, anon, authenticated;
revoke all on function public.portal_direct_link_find_user(uuid) from public, anon, authenticated;
revoke all on function public.portal_direct_link_bind(uuid, uuid) from public, anon, authenticated;
grant execute on function public.portal_direct_link_open(uuid) to service_role;
grant execute on function public.portal_direct_link_find_user(uuid) to service_role;
grant execute on function public.portal_direct_link_bind(uuid, uuid) to service_role;

commit;
