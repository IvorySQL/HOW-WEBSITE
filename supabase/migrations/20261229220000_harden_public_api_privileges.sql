-- Record the production security fixes from 2026-12-29 in one transaction.
-- Includes the profile hotfix so this file can also be run on its own against
-- the current application schema. Safe to reapply after the manual fixes.
BEGIN;

-- Only ordinary profile fields may be edited through the Data API.
REVOKE ALL PRIVILEGES ON TABLE public.profiles
  FROM PUBLIC, anon, authenticated;
REVOKE UPDATE (role), INSERT (role) ON public.profiles
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (full_name, company, position, bio, bio_zh, avatar_url, phone, wechat)
  ON public.profiles TO authenticated;

-- API users do not need administrative table privileges or anonymous writes.
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public
  FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public
  FROM PUBLIC, anon;

-- These tables are written by trusted functions, not direct client requests.
REVOKE INSERT, UPDATE, DELETE ON TABLE
  public.account_role_changes,
  public.agenda_releases,
  public.site_settings_releases,
  public.published_news_posts,
  public.published_sessions,
  public.published_speakers,
  public.published_sponsors,
  public.group_order_events,
  public.group_orders,
  public.group_seats,
  public.group_ticket_configs,
  public.site_settings
FROM authenticated;

-- Registrations are cancelled through updates rather than deleted.
REVOKE DELETE ON public.registrations FROM authenticated;

-- Keep only the two intentional anonymous application RPC endpoints.
-- Authenticated function grants and extension-owned functions stay intact.
DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND p.oid NOT IN (
        'public.submit_guest_cfp(jsonb)'::regprocedure,
        'public.read_guest_cfp_receipt(jsonb)'::regprocedure
      )
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass
          AND d.objid = p.oid
          AND d.deptype = 'e'
      )
  LOOP
    EXECUTE format(
      'REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f.signature
    );
  END LOOP;
END;
$$;

-- Future tables created by the migration role require explicit API grants.
-- This does not change defaults for functions, sequences, or other owners.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL PRIVILEGES ON TABLES FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
