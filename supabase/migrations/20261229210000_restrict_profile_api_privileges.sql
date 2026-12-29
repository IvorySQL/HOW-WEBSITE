-- Close direct profile-role escalation through the Data API.
-- Safe to reapply after the production hotfix. Does not change account roles.
BEGIN;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public.profiles
  FROM PUBLIC, anon, authenticated;

-- Table-level revocation does not remove independent column grants. Clear all
-- of those too, including grants on identity fields or future profile columns.
DO $$
DECLARE
  v_columns text;
BEGIN
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum)
    INTO v_columns
  FROM pg_attribute
  WHERE attrelid = 'public.profiles'::regclass
    AND attnum > 0 AND NOT attisdropped;

  EXECUTE format(
    'REVOKE SELECT (%1$s), INSERT (%1$s), UPDATE (%1$s), REFERENCES (%1$s)
     ON TABLE public.profiles FROM PUBLIC, anon, authenticated',
    v_columns
  );
END;
$$;

-- Existing RLS policies still restrict reads and updates to authorized rows.
-- Trusted SECURITY DEFINER functions retain signup and audited role management.
GRANT SELECT ON TABLE public.profiles TO authenticated;
GRANT UPDATE (full_name, company, position, bio, bio_zh, avatar_url, phone, wechat)
  ON TABLE public.profiles TO authenticated;

-- Check effective privileges, including grants inherited through other roles.
-- If these checks fail, the whole migration rolls back; inspect inherited grants.
DO $$
DECLARE
  v_role text;
  v_privilege text;
  v_column record;
  v_editable boolean;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_privilege IN ARRAY ARRAY[
      'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'
    ] LOOP
      IF has_table_privilege(v_role, 'public.profiles', v_privilege) THEN
        RAISE EXCEPTION 'Unsafe profiles privilege remains: % has %', v_role, v_privilege;
      END IF;
    END LOOP;

    FOR v_column IN
      SELECT attname FROM pg_attribute
      WHERE attrelid = 'public.profiles'::regclass
        AND attnum > 0 AND NOT attisdropped
    LOOP
      v_editable := v_role = 'authenticated' AND v_column.attname = ANY (
        ARRAY['full_name', 'company', 'position', 'bio', 'bio_zh', 'avatar_url', 'phone', 'wechat']
      );
      IF has_column_privilege(v_role, 'public.profiles', v_column.attname, 'UPDATE') <> v_editable
        OR has_column_privilege(v_role, 'public.profiles', v_column.attname, 'INSERT')
        OR has_column_privilege(v_role, 'public.profiles', v_column.attname, 'REFERENCES')
        OR has_column_privilege(v_role, 'public.profiles', v_column.attname, 'SELECT')
          <> (v_role = 'authenticated') THEN
        RAISE EXCEPTION 'Unexpected profiles column privileges: % on %', v_role, v_column.attname;
      END IF;
    END LOOP;
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
