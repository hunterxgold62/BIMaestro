create function public.mep_abandoned_export_publications(p_before timestamptz)
returns table(id uuid, owner_license_hash text)
language sql security invoker set search_path = '' as $$
  select p.id, p.owner_license_hash
  from public.mep_publications p
  where (p.upload_until is null or p.upload_until <= now())
    and exists (
      select 1 from public.mep_exports e
      where e.publication_id = p.id and e.revision <> p.active_revision and e.export_date < p_before
    )
  order by p.updated_at, p.id
  limit 50;
$$;

revoke all on function public.mep_abandoned_export_publications(timestamptz) from public, anon, authenticated;
grant execute on function public.mep_abandoned_export_publications(timestamptz) to service_role;

create function public.mep_activate_verified_export(p_id uuid, p_owner text, p_revision integer)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  publication public.mep_publications%rowtype;
  allowed_valves text[];
  compatible_valves jsonb;
  removed_valves text[];
  checked_at timestamptz;
  expires timestamptz;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner, 531));

  select p.* into publication from public.mep_publications p
  where p.id = p_id and p.owner_license_hash = p_owner
  for update;
  if not found or publication.revoked_at is not null then return null; end if;

  checked_at := clock_timestamp();
  if publication.active_revision = p_revision and publication.expires_at > checked_at then
    return jsonb_build_object('expiresAt', publication.expires_at, 'removedValveIds', '[]'::jsonb);
  end if;
  if publication.revision_counter <> p_revision or publication.active_revision >= p_revision
     or publication.upload_until is null or publication.upload_until <= checked_at then
    return null;
  end if;

  select e.valve_ids into allowed_valves from public.mep_exports e
  where e.publication_id = p_id and e.revision = p_revision;
  if not found then return null; end if;

  select coalesce(jsonb_object_agg(v.key, v.value) filter (where v.key = any(allowed_valves)), '{}'::jsonb),
    coalesce(array_agg(v.key order by v.key) filter (where not (v.key = any(allowed_valves))), '{}'::text[])
  into compatible_valves, removed_valves
  from jsonb_each(
    case when jsonb_typeof(publication.scenario_state->'valves') = 'object'
      then publication.scenario_state->'valves' else '{}'::jsonb end
  ) v;

  expires := greatest(publication.expires_at, checked_at + interval '90 days');
  update public.mep_publications p
  set active_revision = p_revision, expires_at = expires, updated_at = checked_at,
    upload_until = null, pending_upload_bytes = null,
    scenario_state = jsonb_set(coalesce(p.scenario_state, '{}'::jsonb), '{valves}', compatible_valves),
    scenario_revision = p.scenario_revision + 1, scenario_updated_at = checked_at
  where p.id = p_id;
  return jsonb_build_object('expiresAt', expires, 'removedValveIds', to_jsonb(removed_valves));
end;
$$;

revoke all on function public.mep_activate_verified_export(uuid,text,integer) from public, anon, authenticated;
grant execute on function public.mep_activate_verified_export(uuid,text,integer) to service_role;

create function public.mep_purge_expired_publications()
returns void language sql security invoker set search_path = '' as $$
  with purgeable as (
    select p.id from public.mep_publications p
    where p.data_expires_at < statement_timestamp() and p.expires_at < statement_timestamp()
      and (p.upload_until is null or p.upload_until <= statement_timestamp())
      and not exists (select 1 from public.mep_exports e where e.publication_id = p.id)
    order by p.data_expires_at, p.id
    limit 50 for update of p skip locked
  )
  delete from public.mep_publications p using purgeable
  where p.id = purgeable.id;
$$;

revoke all on function public.mep_purge_expired_publications() from public, anon, authenticated;
grant execute on function public.mep_purge_expired_publications() to service_role;


create function public.mep_abort_upload(p_id uuid, p_owner text, p_revision integer)
returns void language sql security invoker set search_path = '' as $$
  update public.mep_publications p
  set revision_counter = revision_counter + 1,
    pending_upload_bytes = null,
    upload_until = clock_timestamp() + interval '2 minutes'
  where p.id = p_id and p.owner_license_hash = p_owner
    and p.revision_counter = p_revision and p.active_revision < p_revision
    and p.upload_until is not null;
$$;

revoke all on function public.mep_abort_upload(uuid,text,integer) from public, anon, authenticated;
grant execute on function public.mep_abort_upload(uuid,text,integer) to service_role;
