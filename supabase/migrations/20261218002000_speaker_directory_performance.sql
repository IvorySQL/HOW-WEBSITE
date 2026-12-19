BEGIN;

-- Support lookups from a speaker to its contact identities.
CREATE INDEX IF NOT EXISTS cfp_speaker_identities_speaker_idx
  ON private.cfp_speaker_identities(speaker_id);
CREATE OR REPLACE FUNCTION private.admin_speaker_accounts(p_speaker_ids uuid[])
RETURNS TABLE(speaker_id uuid, registered_profile_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_admin() THEN
    RAISE EXCEPTION 'administrator access required' USING ERRCODE = '42501';
  END IF;
  IF p_speaker_ids IS NULL OR cardinality(p_speaker_ids) > 500 THEN
    RAISE EXCEPTION 'invalid speaker list' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH requested AS MATERIALIZED (
    SELECT sp.id, sp.profile_id FROM public.speakers sp WHERE sp.id=ANY(p_speaker_ids)
  ), verified AS MATERIALIZED (
    -- Read eligible accounts once per batch, not once per speaker.
    SELECT u.id, 'contact:'||lower(btrim(u.email)) AS contact_key
    FROM auth.users u
    WHERE u.email_confirmed_at IS NOT NULL AND NOT coalesce(u.is_anonymous,false)
      AND nullif(btrim(u.email),'') IS NOT NULL
  ), candidates AS (
    SELECT sp.id AS matched_speaker, u.id AS account_id
    FROM requested sp JOIN verified u ON u.id=sp.profile_id
    UNION ALL
    SELECT sp.id, u.id
    FROM requested sp
    JOIN private.cfp_speaker_identities i ON i.speaker_id=sp.id
    JOIN verified u ON u.contact_key=i.identity_key
    WHERE sp.profile_id IS NULL
  ), matches AS (
    SELECT c.matched_speaker, (array_agg(DISTINCT c.account_id))[1] AS account_id
    FROM candidates c GROUP BY c.matched_speaker HAVING count(DISTINCT c.account_id)=1
  )
  SELECT sp.id, m.account_id FROM requested sp
  LEFT JOIN matches m ON m.matched_speaker=sp.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_speaker_accounts(p_speaker_ids uuid[])
RETURNS TABLE(speaker_id uuid, registered_profile_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT * FROM private.admin_speaker_accounts(p_speaker_ids); $$;

REVOKE ALL ON FUNCTION private.admin_speaker_accounts(uuid[]), public.admin_speaker_accounts(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.admin_speaker_accounts(uuid[]), public.admin_speaker_accounts(uuid[]) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
