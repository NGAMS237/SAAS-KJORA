-- Régénérer l'avis d'échéance après un changement de montant (arrangement, correction de loyer…).
-- Un avis émis est figé (historique immuable) : on l'invalide (original conservé, motif visible) puis on crée un
-- nouvel avis aux montants actuels, rattaché à l'ancien (supersedes_document_id). Aucun e-mail n'est envoyé
-- automatiquement : l'envoi (e-mail, WhatsApp) reste une action explicite.

create or replace function public.regenerate_due_notice(target_document_id uuid, target_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_doc public.financial_documents%rowtype;
  item record;
  reason text;
  revision integer;
  new_document_id uuid;
begin
  select * into old_doc from public.financial_documents where id = target_document_id for update;
  if old_doc.id is null or (select auth.uid()) is null
     or not private.has_capability(old_doc.organization_id, 'receipt.share') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if old_doc.document_type <> 'due_notice' or old_doc.status = 'invalidated' or old_doc.due_id is null then
    raise exception 'invalid_document' using errcode = '22023';
  end if;

  select d.*, ds.remaining_amount_xaf into item
    from public.dues d
    join public.dues_with_status ds on ds.organization_id = d.organization_id and ds.id = d.id
    join public.organizations o on o.id = d.organization_id
   where d.organization_id = old_doc.organization_id and d.id = old_doc.due_id
     and d.cancelled_at is null and d.kind <> 'adjustment' and ds.remaining_amount_xaf > 0 and o.status = 'active';
  if item.id is null then
    raise exception 'due_not_payable' using errcode = '22023';
  end if;

  reason := coalesce(nullif(trim(target_reason), ''), 'Montant de l''échéance modifié : avis régénéré aux montants actuels');
  if char_length(reason) < 3 or char_length(reason) > 500 then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;

  select count(*) + 1 into revision
    from public.financial_documents f
   where f.organization_id = old_doc.organization_id and f.due_id = old_doc.due_id and f.document_type = 'due_notice';

  perform set_config('kjora.document_maintenance', 'invalidate', true);
  update public.financial_documents
     set status = 'invalidated', invalidated_at = now(), invalidated_by = (select auth.uid()), invalidation_reason = reason
   where id = old_doc.id;
  perform set_config('kjora.document_maintenance', '', true);

  insert into public.financial_documents (
    organization_id, tenant_id, lease_id, due_id, document_type, source_key, reference,
    language, issued_on, period_start, period_end, snapshot, created_by, supersedes_document_id
  ) values (
    old_doc.organization_id, old_doc.tenant_id, old_doc.lease_id, old_doc.due_id, 'due_notice',
    'due_notice:' || old_doc.due_id::text || ':r' || revision::text, 'AVI-' || item.reference,
    old_doc.language, current_date, item.period_start, item.period_end,
    private.document_snapshot_for_due(item.id) || jsonb_build_object('issued_late', item.notice_date < current_date),
    (select auth.uid()), old_doc.id
  ) returning id into new_document_id;

  -- Un envoi encore en attente concernait l'ancien montant : il est annulé (les envois déjà partis restent dans l'historique).
  update public.message_deliveries set status = 'cancelled', updated_at = now()
   where organization_id = old_doc.organization_id and document_id = old_doc.id and status in ('pending', 'failed');

  insert into private.domain_events (organization_id, event_type, aggregate_type, aggregate_id, actor_user_id, payload)
  values (old_doc.organization_id, 'DOCUMENT_INVALIDATED', 'financial_document', old_doc.id, (select auth.uid()),
    jsonb_build_object('reference', old_doc.reference, 'document_type', old_doc.document_type,
      'due_id', old_doc.due_id, 'reason', reason, 'superseded_by', new_document_id))
  on conflict (event_type, aggregate_id) do nothing;

  return jsonb_build_object('documentId', new_document_id, 'previousDocumentId', old_doc.id, 'remainingXaf', item.remaining_amount_xaf);
end;
$$;

revoke all on function public.regenerate_due_notice(uuid, text) from public, anon;
grant execute on function public.regenerate_due_notice(uuid, text) to authenticated;
