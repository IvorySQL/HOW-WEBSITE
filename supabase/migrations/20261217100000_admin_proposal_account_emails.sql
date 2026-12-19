BEGIN;

CREATE FUNCTION private.admin_proposal_account_emails(p_user_ids uuid[])
RETURNS TABLE(user_id uuid, email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_admin() THEN
    RAISE EXCEPTION 'administrator access required' USING ERRCODE = '42501';
  END IF;
  IF p_user_ids IS NULL OR cardinality(p_user_ids) > 1000 THEN
    RAISE EXCEPTION 'invalid account list' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY SELECT u.id, u.email::text FROM auth.users u
    WHERE u.id = ANY(p_user_ids)
      AND EXISTS (SELECT 1 FROM public.sessions s WHERE s.user_id = u.id);
END;
$$;

CREATE FUNCTION public.admin_proposal_account_emails(p_user_ids uuid[])
RETURNS TABLE(user_id uuid, email text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT * FROM private.admin_proposal_account_emails(p_user_ids); $$;

REVOKE ALL ON FUNCTION private.admin_proposal_account_emails(uuid[]), public.admin_proposal_account_emails(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.admin_proposal_account_emails(uuid[]), public.admin_proposal_account_emails(uuid[]) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
