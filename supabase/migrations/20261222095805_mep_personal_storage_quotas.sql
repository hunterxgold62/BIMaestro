-- Quotas communs Revit / Navisworks. 1 Go = 1 000 000 000 octets.
create table public.mep_storage_quotas (
  nom_utilisateur text,
  quota_go numeric(9,3) not null default 1 check (quota_go between 0 and 999999.999),
  owner_license_hash text primary key check (owner_license_hash ~ '^[0-9a-f]{64}$')
);
comment on column public.mep_storage_quotas.quota_go is 'Modifier ici en Go décimaux. 0 bloque toute croissance, sans suppression.';
comment on column public.mep_storage_quotas.nom_utilisateur is 'Dernier profil consenti de la licence. Le quota est rattaché à la licence.';
alter table public.mep_storage_quotas enable row level security;
revoke all on public.mep_storage_quotas from public, anon, authenticated, service_role;
grant select (owner_license_hash, quota_go) on public.mep_storage_quotas to service_role;

-- Admin only. Never copy a key, email or machine identifier into the tracking view.
create function public.mep_sync_quota_profile(p_key text) returns void
language sql set search_path = '' as $$
  insert into public.mep_storage_quotas(owner_license_hash,nom_utilisateur)
  select encode(sha256(convert_to(btrim(l.license_key),'UTF8')),'hex'),
    (select nullif(btrim(concat_ws(' ',f.first_name,f.last_name)), '')
       from public.license_profiles f where f.license_key=l.license_key and f.consent is true
       order by f.last_seen_at desc nulls last,f.id desc limit 1)
  from public.licenses l where l.license_key=p_key
  on conflict (owner_license_hash) do update set nom_utilisateur=excluded.nom_utilisateur
    where mep_storage_quotas.nom_utilisateur is distinct from excluded.nom_utilisateur;
$$;
revoke all on function public.mep_sync_quota_profile(text) from public,anon,authenticated,service_role;

create function public.mep_quota_profile_trigger() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    if tg_op='DELETE' or old.license_key is distinct from new.license_key then
      if tg_table_name='licenses' then
        delete from public.mep_storage_quotas where owner_license_hash=encode(sha256(convert_to(btrim(old.license_key),'UTF8')),'hex');
      else
        perform public.mep_sync_quota_profile(old.license_key);
      end if;
    end if;
  end if;
  if tg_op <> 'DELETE' then perform public.mep_sync_quota_profile(new.license_key); end if;
  return null;
end;
$$;
revoke all on function public.mep_quota_profile_trigger() from public,anon,authenticated,service_role;
create trigger mep_storage_license after insert or delete or update of license_key
on public.licenses for each row execute function public.mep_quota_profile_trigger();
create trigger mep_storage_profile after insert or delete or update of license_key,first_name,last_name,consent
on public.license_profiles for each row execute function public.mep_quota_profile_trigger();
do $$ declare k text; begin
  for k in select license_key from public.licenses loop perform public.mep_sync_quota_profile(k); end loop;
end $$;

create function public.mep_license_quota_bytes(p_owner text) returns bigint
language sql stable set search_path = '' as $$
  select coalesce((select (q.quota_go * 1000000000)::bigint from public.mep_storage_quotas q
    where q.owner_license_hash=p_owner),1000000000::bigint);
$$;
revoke all on function public.mep_license_quota_bytes(text) from public,anon,authenticated;
grant execute on function public.mep_license_quota_bytes(text) to service_role;

create function public.mep_storage_summary(p_owner text)
returns table(limit_bytes bigint,used_bytes bigint)
language sql stable set search_path = '' as $$
  select public.mep_license_quota_bytes(p_owner), u.used from public.mep_license_storage_usage(p_owner) u;
$$;
revoke all on function public.mep_storage_summary(text) from public,anon,authenticated;
grant execute on function public.mep_storage_summary(text) to service_role;

CREATE OR REPLACE FUNCTION public.mep_reserve_quota_upload(p_id uuid, p_owner text, p_bytes bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  quota bigint;
  used_bytes bigint;
  current_bytes bigint;
  reserved integer;
  checked_at timestamptz;
begin
  if p_bytes is null or p_bytes < 1 or p_bytes > 2147483648 then
    raise exception 'Invalid MEP package size';
  end if;

  -- Serialize admissions across all publications owned by the same license.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner, 531));
  quota := public.mep_license_quota_bytes(p_owner);
  checked_at := clock_timestamp();
  select used, current_model
  into used_bytes, current_bytes
  from public.mep_license_storage_usage(p_owner, p_id, checked_at);

  if p_bytes > current_bytes + greatest(quota - used_bytes, 0) then
    return jsonb_build_object('availableBytes', current_bytes + greatest(quota - used_bytes, 0));
  end if;

  reserved := public.mep_reserve_upload(p_id, p_owner);
  if reserved is not null then
    update public.mep_publications set pending_upload_bytes = p_bytes
      where id = p_id and revision_counter = reserved;
  end if;
  return jsonb_build_object('revision', reserved,
    'remainingBytes', greatest(0, quota - used_bytes - greatest(p_bytes - current_bytes, 0)));
end;
$function$;
revoke all on function public.mep_reserve_quota_upload(uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.mep_reserve_quota_upload(uuid,text,bigint) to service_role;

create view public.mep_storage_suivi with (security_invoker=true) as
select coalesce(q.nom_utilisateur,'Profil non renseigné') nom_utilisateur,q.quota_go,
  round(u.used_bytes/1000000.0,3) utilise_mo,
  round(greatest(u.limit_bytes-u.used_bytes,0)/1000000.0,3) reste_mo,
  round(100.0*u.used_bytes/nullif(u.limit_bytes,0),2) utilisation_pct,
  case when u.used_bytes>u.limit_bytes then 'Dépassé'
       when u.limit_bytes=0 then 'Bloqué' when u.used_bytes=u.limit_bytes then 'Plein'
       when u.used_bytes>=u.limit_bytes*0.9 then 'À surveiller' else 'OK' end statut,
  a.maquettes_actives,round((u.used_bytes-a.actif)/1000000.0,3) reserve_mo,
  round(greatest(u.used_bytes-u.limit_bytes,0)/1000000.0,3) depassement_mo,
  a.derniere_publication,q.owner_license_hash
from public.mep_storage_quotas q
cross join lateral public.mep_storage_summary(q.owner_license_hash) u
cross join lateral (
  select count(*) maquettes_actives,coalesce(sum(e.package_bytes),0) actif,max(e.export_date) derniere_publication
  from public.mep_publications p join public.mep_exports e on e.publication_id=p.id and e.revision=p.active_revision
  where p.owner_license_hash=q.owner_license_hash and p.revoked_at is null and p.expires_at>statement_timestamp()
) a;
revoke all on public.mep_storage_suivi from public,anon,authenticated,service_role;
comment on view public.mep_storage_suivi is 'Quota par licence. Utilisé inclut les réservations supplémentaires en cours. Seules les publications actives sont comptées.';
