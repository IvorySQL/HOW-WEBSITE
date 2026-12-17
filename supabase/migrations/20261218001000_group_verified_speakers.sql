BEGIN;

-- Directory grouping is distinct from claiming a proposal. Only verified sign-in
-- may transfer session ownership; this read-only lookup never changes profiles,
-- submitted details, associations, or published snapshots.
CREATE FUNCTION private.admin_speaker_accounts(p_speaker_ids uuid[])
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
  SELECT sp.id, matched.account_id
  FROM public.speakers sp
  LEFT JOIN LATERAL (
    SELECT (array_agg(DISTINCT u.id))[1] AS account_id
    FROM auth.users u
    WHERE u.email_confirmed_at IS NOT NULL AND NOT coalesce(u.is_anonymous,false)
      AND nullif(btrim(u.email),'') IS NOT NULL
      AND (
        sp.profile_id = u.id
        OR (sp.profile_id IS NULL AND EXISTS (
          SELECT 1 FROM private.cfp_speaker_identities i
          WHERE i.speaker_id=sp.id AND i.identity_key='contact:'||lower(btrim(u.email))
        ))
      )
    HAVING count(DISTINCT u.id)=1
  ) matched ON true
  WHERE sp.id=ANY(p_speaker_ids);
END;
$$;

CREATE FUNCTION public.admin_speaker_accounts(p_speaker_ids uuid[])
RETURNS TABLE(speaker_id uuid, registered_profile_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT * FROM private.admin_speaker_accounts(p_speaker_ids); $$;

REVOKE ALL ON FUNCTION private.admin_speaker_accounts(uuid[]), public.admin_speaker_accounts(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.admin_speaker_accounts(uuid[]), public.admin_speaker_accounts(uuid[]) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
