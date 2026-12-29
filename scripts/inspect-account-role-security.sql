-- Run in the production Supabase SQL editor as the database operator.
-- Read-only: returns one JSON report; does not change accounts or permissions.
-- Contains account emails and IDs. Share privately; no passwords/tokens selected.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';

WITH suspect_accounts AS (
  SELECT u.id, u.email, u.created_at AS auth_created_at,
    u.email_confirmed_at, u.last_sign_in_at,
    p.role, p.created_at AS profile_created_at
  FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id
  WHERE lower(split_part(u.email, '@', 2)) = 'guerrillamailblock.com'
), api_privileges AS (
  SELECT r AS api_role,
    has_table_privilege(r, 'public.profiles', 'UPDATE') AS table_update,
    has_column_privilege(r, 'public.profiles', 'role', 'UPDATE') AS role_update,
    has_column_privilege(r, 'public.profiles', 'role', 'INSERT') AS role_insert,
    has_table_privilege(r, 'public.profiles', 'DELETE') AS profile_delete,
    has_table_privilege(r, 'public.profiles', 'TRUNCATE') AS profile_truncate
  FROM unnest(ARRAY['anon', 'authenticated']) r
), role_history AS (
  SELECT c.* FROM public.account_role_changes c
  WHERE c.target_id IN (SELECT id FROM suspect_accounts)
     OR c.actor_id IN (SELECT id FROM suspect_accounts)
     OR lower(split_part(c.target_email, '@', 2)) = 'guerrillamailblock.com'
  ORDER BY c.created_at, c.id
), relevant_triggers AS (
  SELECT n.nspname AS schema_name, c.relname AS table_name,
    t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS definition,
    pg_get_functiondef(t.tgfoid) AS function_definition
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE NOT t.tgisinternal
    AND t.tgrelid IN ('auth.users'::regclass, 'public.profiles'::regclass)
), relevant_functions AS (
  SELECT n.nspname AS schema_name, p.proname,
    pg_get_function_identity_arguments(p.oid) AS arguments,
    pg_get_functiondef(p.oid) AS definition
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'private') AND p.prokind = 'f'
    AND p.proname IN ('handle_new_user', 'is_admin',
      'change_managed_account_role', 'list_managed_accounts')
)
SELECT jsonb_pretty(jsonb_build_object(
  'captured_at', now(),
  'suspect_accounts', (SELECT coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) FROM suspect_accounts s),
  'all_admins', (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'email', u.email, 'created_at', p.created_at)), '[]'::jsonb)
    FROM public.profiles p LEFT JOIN auth.users u ON u.id = p.id WHERE p.role = 'admin'),
  'api_privileges', (SELECT jsonb_agg(to_jsonb(a)) FROM api_privileges a),
  'profiles_rls', (SELECT jsonb_build_object('enabled', relrowsecurity,
    'forced', relforcerowsecurity) FROM pg_class WHERE oid = 'public.profiles'::regclass),
  'policies', (SELECT coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb)
    FROM pg_policies p WHERE schemaname = 'public'
    AND tablename IN ('profiles', 'account_role_changes')),
  'full_matching_role_history', (SELECT coalesce(jsonb_agg(to_jsonb(h)), '[]'::jsonb) FROM role_history h),
  'triggers', (SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM relevant_triggers t),
  'functions', (SELECT coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb) FROM relevant_functions f)
)) AS account_security_report;

ROLLBACK;
