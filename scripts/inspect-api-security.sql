-- Run as a database operator in production. Catalog reads only; no data changes.
-- Reports permissions, policies, and application function definitions, not user rows.
-- Treat the output as private: function bodies may contain deployment-specific data.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';

WITH api_roles AS (
  SELECT oid, rolname, rolsuper, rolbypassrls, rolinherit
  FROM pg_roles WHERE rolname IN ('anon', 'authenticated')
), app_schemas AS (
  SELECT oid, nspname FROM pg_namespace
  WHERE nspname IN ('public', 'private', 'cfp_intake', 'storage')
), relations AS (
  SELECT c.*, n.nspname FROM pg_class c
  JOIN app_schemas n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
), table_access AS (
  SELECT c.nspname AS schema_name, c.relname AS relation_name,
    c.relkind, pg_get_userbyid(c.relowner) AS owner,
    c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced,
    c.reloptions, r.rolname AS api_role,
    ARRAY(SELECT privilege FROM unnest(ARRAY[
      'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'
    ]) privilege WHERE has_table_privilege(r.oid, c.oid, privilege)) AS table_privileges,
    CASE WHEN c.relkind IN ('v', 'm') THEN pg_get_viewdef(c.oid, true) END AS view_definition
  FROM relations c CROSS JOIN api_roles r
), column_access AS (
  -- Effective writes include privileges inherited from table grants and roles.
  SELECT c.nspname AS schema_name, c.relname AS relation_name,
    r.rolname AS api_role,
    array_agg(a.attname ORDER BY a.attnum) FILTER (
      WHERE has_column_privilege(r.oid, c.oid, a.attnum, 'INSERT')) AS insertable_columns,
    array_agg(a.attname ORDER BY a.attnum) FILTER (
      WHERE has_column_privilege(r.oid, c.oid, a.attnum, 'UPDATE')) AS updatable_columns
  FROM relations c CROSS JOIN api_roles r
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  GROUP BY c.nspname, c.relname, r.rolname
), app_functions AS (
  SELECT p.oid::regprocedure::text AS signature,
    n.nspname AS schema_name, pg_get_userbyid(p.proowner) AS owner,
    p.prosecdef AS security_definer, p.proconfig AS settings,
    has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
    pg_get_functiondef(p.oid) AS definition
  FROM pg_proc p JOIN app_schemas n ON n.oid = p.pronamespace
  WHERE p.prokind IN ('f', 'p') AND n.nspname <> 'storage'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d
      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
), app_triggers AS (
  SELECT n.nspname AS schema_name, c.relname AS table_name,
    t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS definition,
    pg_get_functiondef(t.tgfoid) AS function_definition
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE NOT t.tgisinternal AND (
    n.nspname IN ('public', 'private', 'cfp_intake')
    OR (n.nspname = 'auth' AND c.relname = 'users'))
)
SELECT jsonb_pretty(jsonb_build_object(
  'captured_at', now(),
  'api_roles', (SELECT jsonb_agg(to_jsonb(r)) FROM api_roles r),
  'inherited_roles', (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'api_role', a.rolname, 'member_of', r.rolname,
    'superuser', r.rolsuper, 'bypass_rls', r.rolbypassrls)), '[]'::jsonb)
    FROM api_roles a CROSS JOIN pg_roles r
    WHERE a.oid <> r.oid AND pg_has_role(a.oid, r.oid, 'MEMBER')),
  'schema_access', (SELECT jsonb_agg(jsonb_build_object(
    'schema', n.nspname, 'api_role', r.rolname,
    'usage', has_schema_privilege(r.oid, n.oid, 'USAGE'),
    'create', has_schema_privilege(r.oid, n.oid, 'CREATE')))
    FROM app_schemas n CROSS JOIN api_roles r),
  'table_access', (SELECT jsonb_agg(to_jsonb(t) ORDER BY schema_name, relation_name, api_role) FROM table_access t),
  'column_writes', (SELECT jsonb_agg(to_jsonb(c) ORDER BY schema_name, relation_name, api_role) FROM column_access c),
  'policies', (SELECT jsonb_agg(to_jsonb(p) ORDER BY schemaname, tablename, policyname)
    FROM pg_policies p WHERE schemaname IN (SELECT nspname FROM app_schemas)),
  'default_privileges', (SELECT jsonb_agg(jsonb_build_object(
    'owner', pg_get_userbyid(d.defaclrole), 'schema', n.nspname,
    'object_type', d.defaclobjtype, 'acl', d.defaclacl::text))
    FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace),
  'functions', (SELECT jsonb_agg(to_jsonb(f) ORDER BY signature) FROM app_functions f),
  'triggers', (SELECT jsonb_agg(to_jsonb(t) ORDER BY schema_name, table_name, tgname) FROM app_triggers t)
)) AS api_security_report;

ROLLBACK;
