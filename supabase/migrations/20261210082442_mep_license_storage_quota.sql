alter table public.mep_publications add column pending_upload_bytes bigint;

create function public.mep_license_storage_usage(
  p_owner text, p_id uuid default null, p_checked_at timestamptz default statement_timestamp()
) returns table(used bigint, current_model bigint)
language sql stable security invoker set search_path = '' as $$
  with usage_by_publication as (
    select p.id,
      case when p.revoked_at is null and p.expires_at > p_checked_at
        then coalesce(active.package_bytes, 0) else 0 end as active_bytes,
      case when p.upload_until > p_checked_at and p.revision_counter > p.active_revision
        then coalesce(p.pending_upload_bytes, draft.package_bytes, 0) else 0 end as pending_bytes
    from public.mep_publications p
    left join public.mep_exports active
      on active.publication_id = p.id and active.revision = p.active_revision
    left join public.mep_exports draft
      on draft.publication_id = p.id and draft.revision = p.revision_counter
    where p.owner_license_hash = p_owner
  )
  select coalesce(sum(greatest(active_bytes, pending_bytes)), 0)::bigint,
    coalesce(max(active_bytes) filter (where id = p_id), 0)
  from usage_by_publication;
$$;

revoke all on function public.mep_license_storage_usage(text,uuid,timestamptz) from public, anon, authenticated;
grant execute on function public.mep_license_storage_usage(text,uuid,timestamptz) to service_role;

create function public.mep_reserve_quota_upload(p_id uuid, p_owner text, p_bytes bigint)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  quota constant bigint := 1000000000;
  used_bytes bigint;
  current_bytes bigint;
  reserved integer;
  checked_at timestamptz;
begin
  if p_bytes is null or p_bytes < 1 or p_bytes > quota then
    raise exception 'Invalid MEP package size';
  end if;

  -- Serialize admissions across all publications owned by the same license.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner, 531));
  checked_at := clock_timestamp();
  select used, current_model
  into used_bytes, current_bytes
  from public.mep_license_storage_usage(p_owner, p_id, checked_at);

  if used_bytes + greatest(p_bytes - current_bytes, 0) > quota then
    return jsonb_build_object('availableBytes', greatest(quota - used_bytes + current_bytes, 0));
  end if;

  reserved := public.mep_reserve_upload(p_id, p_owner);
  if reserved is not null then
    update public.mep_publications set pending_upload_bytes = p_bytes
      where id = p_id and revision_counter = reserved;
  end if;
  return jsonb_build_object('revision', reserved,
    'remainingBytes', quota - used_bytes - greatest(p_bytes - current_bytes, 0));
end;
$$;

revoke all on function public.mep_reserve_quota_upload(uuid,text,bigint) from public, anon, authenticated;
grant execute on function public.mep_reserve_quota_upload(uuid,text,bigint) to service_role;

create function public.mep_extend_quota_publication(
  p_id uuid, p_owner text, p_lease integer, p_days integer
) returns timestamptz language plpgsql security invoker set search_path = '' as $$
declare
  extended_until timestamptz;
  checked_at timestamptz;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner, 531));
  checked_at := clock_timestamp();
  update public.mep_publications p
  set expires_at = greatest(p.expires_at,
      least(p.expires_at + pg_catalog.make_interval(days => p_days), checked_at + interval '365 days')),
    updated_at = checked_at
  where p.id = p_id and p.owner_license_hash = p_owner
    and p.revision_counter = p_lease and p.upload_until > checked_at
    and p.expires_at > checked_at and p.revoked_at is null and p_days between 1 and 365
    and exists (
      select 1 from public.mep_exports e
      where e.publication_id = p.id and e.revision = p.active_revision
    )
  returning p.expires_at into extended_until;
  return extended_until;
end;
$$;

revoke all on function public.mep_extend_quota_publication(uuid,text,integer,integer) from public, anon, authenticated;
grant execute on function public.mep_extend_quota_publication(uuid,text,integer,integer) to service_role;
