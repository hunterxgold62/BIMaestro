create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select vault.create_secret(
  encode(extensions.gen_random_bytes(32), 'hex'),
  'mep_expiry_cron_token',
  'Token for the hourly expiry cleanup of Carte Map publications'
)
where not exists (select 1 from vault.secrets where name = 'mep_expiry_cron_token');

create function public.mep_verify_expiry_cleanup_token(p_token text)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from vault.decrypted_secrets s
    where s.name = 'mep_expiry_cron_token'
      and extensions.digest(s.decrypted_secret, 'sha256') = extensions.digest(p_token, 'sha256')
  );
$$;

revoke all on function public.mep_verify_expiry_cleanup_token(text) from public, anon, authenticated;
grant execute on function public.mep_verify_expiry_cleanup_token(text) to service_role;

create function public.mep_enqueue_expiry_cleanup()
returns bigint language sql security invoker set search_path = '' as $$
  select net.http_post(
    url := 'https://xqovxfgghbqxwsadzhzl.functions.supabase.co/mep-share',
    headers := jsonb_build_object('content-type', 'application/json', 'x-mep-expiry-token', s.decrypted_secret),
    body := '{"action":"cleanup-expired"}'::jsonb,
    timeout_milliseconds := 90000
  )
  from vault.decrypted_secrets s where s.name = 'mep_expiry_cron_token';
$$;

revoke all on function public.mep_enqueue_expiry_cleanup() from public, anon, authenticated, service_role;
grant execute on function public.mep_enqueue_expiry_cleanup() to postgres;

update public.mep_publications p
set expires_at = e.export_date + interval '90 days'
from public.mep_exports e
where e.publication_id = p.id and e.revision = p.active_revision
  and p.revoked_at is null and p.expires_at > statement_timestamp()
  and p.expires_at < e.export_date + interval '90 days';

select cron.schedule('mep-expiry-hourly', '15 * * * *', 'select public.mep_enqueue_expiry_cleanup();');
