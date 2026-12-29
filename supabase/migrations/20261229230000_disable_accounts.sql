-- Disable accounts without deleting their records. Apply before deploying the UI.
-- Supabase Auth bans are completed server-side through the supported Admin API.
BEGIN;

CREATE TABLE private.disabled_accounts (
  account_id uuid PRIMARY KEY,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_name text NOT NULL,
  target_name text NOT NULL,
  target_email text,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  disabled_at timestamptz NOT NULL DEFAULT now(),
  auth_ban_confirmed_at timestamptz
);
ALTER TABLE private.disabled_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.disabled_accounts FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.account_is_active()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT EXISTS (SELECT 1 FROM private.disabled_accounts WHERE account_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION private.account_is_active() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.account_is_active() TO authenticated;

CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.account_is_active() AND EXISTS (
    SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'
  );
$$;

-- Restrictive policies combine with existing ownership/admin policies using AND.
-- They also reject unexpired tokens on direct Data API, GraphQL and Storage access.
-- Future authenticated tables need this same restriction in their migrations.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT n.nspname, c.relname FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r','p') AND c.relrowsecurity
      AND (n.nspname = 'public' OR (n.nspname = 'storage' AND c.relname = 'objects'))
  LOOP
    EXECUTE format('CREATE POLICY "Disabled accounts cannot access data" ON %I.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT private.account_is_active())) WITH CHECK ((SELECT private.account_is_active()))', t.nspname, t.relname);
  END LOOP;
END;
$$;

CREATE FUNCTION public.disable_managed_account(p_account_id uuid, p_expected_role text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor uuid := auth.uid(); v_role text; v_disabled private.disabled_accounts;
BEGIN
  IF v_actor IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'ACCOUNT_FORBIDDEN'; END IF;
  IF p_account_id IS NULL OR p_expected_role IS NULL OR p_expected_role NOT IN ('user','admin','reviewer')
    OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ACCOUNT_INVALID';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('how.account-role-change', 0));
  IF NOT private.is_admin() THEN RAISE EXCEPTION 'ACCOUNT_FORBIDDEN'; END IF;
  IF p_account_id = v_actor THEN RAISE EXCEPTION 'ACCOUNT_SELF_DISABLE'; END IF;
  SELECT p.role INTO v_role FROM public.profiles p JOIN auth.users u ON u.id = p.id
    WHERE p.id = p_account_id FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_NOT_FOUND'; END IF;
  SELECT * INTO v_disabled FROM private.disabled_accounts WHERE account_id = p_account_id;
  IF FOUND THEN
    RETURN jsonb_build_object('id',p_account_id,'disabledAt',v_disabled.disabled_at,
      'authBanConfirmedAt',v_disabled.auth_ban_confirmed_at,'changed',false);
  END IF;
  IF v_role <> p_expected_role THEN RAISE EXCEPTION 'ACCOUNT_ROLE_CONFLICT'; END IF;
  IF v_role = 'admin' AND (SELECT count(*) FROM public.profiles p WHERE p.role = 'admin'
    AND NOT EXISTS (SELECT 1 FROM private.disabled_accounts d WHERE d.account_id = p.id)) <= 1 THEN
    RAISE EXCEPTION 'ACCOUNT_LAST_ADMIN';
  END IF;
  INSERT INTO private.disabled_accounts(account_id,actor_id,actor_name,target_name,target_email,reason)
    SELECT p.id,v_actor,a.full_name,p.full_name,u.email,btrim(p_reason)
    FROM public.profiles p JOIN auth.users u ON u.id = p.id
    JOIN public.profiles a ON a.id = v_actor WHERE p.id = p_account_id
    RETURNING * INTO v_disabled;
  RETURN jsonb_build_object('id',p_account_id,'disabledAt',v_disabled.disabled_at,
    'authBanConfirmedAt',NULL,'changed',true);
END;
$$;
REVOKE ALL ON FUNCTION public.disable_managed_account(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.disable_managed_account(uuid,text,text) TO authenticated;

-- Only the server's Auth admin client may acknowledge the completed ban.
-- Verify the actual Auth state, not merely a client-supplied success flag.
CREATE FUNCTION public.confirm_managed_account_disabled(p_account_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_disabled private.disabled_accounts;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_account_id AND banned_until > now()) THEN
    RAISE EXCEPTION 'ACCOUNT_BAN_PENDING';
  END IF;
  UPDATE private.disabled_accounts SET auth_ban_confirmed_at = coalesce(auth_ban_confirmed_at,now())
    WHERE account_id = p_account_id RETURNING * INTO v_disabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_NOT_FOUND'; END IF;
  RETURN jsonb_build_object('id',p_account_id,'disabledAt',v_disabled.disabled_at,
    'authBanConfirmedAt',v_disabled.auth_ban_confirmed_at,'changed',false);
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_managed_account_disabled(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_managed_account_disabled(uuid) TO service_role;

CREATE OR REPLACE FUNCTION private.list_managed_accounts(p_query TEXT, p_role TEXT, p_page INT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_query TEXT := btrim(coalesce(p_query, ''));
  v_total INT;
  v_page INT;
  v_accounts JSONB;
  v_history JSONB;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'ACCOUNT_FORBIDDEN'; END IF;
  IF length(v_query) > 200 OR p_role IS NULL OR p_role NOT IN ('all', 'user', 'admin', 'reviewer')
     OR p_page IS NULL OR p_page < 1 OR p_page > 100000 THEN RAISE EXCEPTION 'ACCOUNT_INVALID'; END IF;

  SELECT count(*) INTO v_total FROM public.profiles p JOIN auth.users u ON u.id = p.id
    WHERE (p_role = 'all' OR p.role = p_role)
      AND (v_query = '' OR strpos(lower(coalesce(u.email, '')), lower(v_query)) > 0 OR strpos(lower(p.full_name), lower(v_query)) > 0);
  v_page := least(p_page, greatest(1, (v_total + 19) / 20));
  SELECT coalesce(jsonb_agg(row.payload ORDER BY row.created_at DESC, row.id DESC), '[]'::jsonb) INTO v_accounts FROM (
    SELECT p.id, p.created_at, jsonb_build_object('id', p.id, 'fullName', p.full_name, 'email', u.email,
      'role', p.role, 'createdAt', p.created_at,
      'disabledAt', (SELECT d.disabled_at FROM private.disabled_accounts d WHERE d.account_id=p.id),
      'authBanConfirmedAt', (SELECT d.auth_ban_confirmed_at FROM private.disabled_accounts d WHERE d.account_id=p.id)) AS payload
    FROM public.profiles p JOIN auth.users u ON u.id = p.id
    WHERE (p_role = 'all' OR p.role = p_role)
      AND (v_query = '' OR strpos(lower(coalesce(u.email, '')), lower(v_query)) > 0 OR strpos(lower(p.full_name), lower(v_query)) > 0)
    ORDER BY p.created_at DESC, p.id DESC LIMIT 20 OFFSET (v_page - 1) * 20
  ) row;
  SELECT coalesce(jsonb_agg(row.payload ORDER BY row.created_at DESC, row.id DESC), '[]'::jsonb) INTO v_history FROM (
    SELECT c.id, c.created_at, jsonb_build_object('id', c.id, 'actorName', c.actor_name,
      'targetName', c.target_name, 'targetEmail', c.target_email,
      'oldRole', c.old_role, 'newRole', c.new_role, 'createdAt', c.created_at) AS payload
    FROM public.account_role_changes c ORDER BY c.created_at DESC, c.id DESC LIMIT 20
  ) row;
  RETURN jsonb_build_object('accounts', v_accounts, 'total', v_total, 'page', v_page, 'pageSize', 20,
    'adminCount', (SELECT count(*) FROM public.profiles p WHERE role = 'admin' AND NOT EXISTS (SELECT 1 FROM private.disabled_accounts d WHERE d.account_id=p.id)),
    'currentUserId', auth.uid(), 'history', v_history,
    'disabledHistory', (SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.disabled_at DESC,d.account_id),'[]'::jsonb)
      FROM (SELECT account_id,actor_name,target_name,target_email,reason,disabled_at,auth_ban_confirmed_at
        FROM private.disabled_accounts ORDER BY disabled_at DESC,account_id LIMIT 20) d));
END;
$$;

CREATE OR REPLACE FUNCTION private.change_managed_account_role(p_account_id UUID, p_role TEXT, p_expected_role TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_old_role TEXT;
BEGIN
  IF v_actor IS NULL OR NOT private.is_admin() THEN RAISE EXCEPTION 'ACCOUNT_FORBIDDEN'; END IF;
  IF p_account_id IS NULL OR p_role IS NULL OR p_role NOT IN ('user', 'admin', 'reviewer')
     OR p_expected_role IS NULL OR p_expected_role NOT IN ('user', 'admin', 'reviewer') THEN RAISE EXCEPTION 'ACCOUNT_INVALID'; END IF;
  -- Serialize grants/revocations, then recheck the caller after waiting for another administrator.
  PERFORM pg_advisory_xact_lock(hashtextextended('how.account-role-change', 0));
  IF NOT private.is_admin() THEN RAISE EXCEPTION 'ACCOUNT_FORBIDDEN'; END IF;
  SELECT role INTO v_old_role FROM public.profiles WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM private.disabled_accounts WHERE account_id=p_account_id) THEN RAISE EXCEPTION 'ACCOUNT_DISABLED'; END IF;
  IF v_old_role <> p_expected_role THEN RAISE EXCEPTION 'ACCOUNT_ROLE_CONFLICT'; END IF;
  IF v_old_role = p_role THEN RETURN jsonb_build_object('id', p_account_id, 'role', p_role, 'changed', false); END IF;
  IF v_old_role = 'admin' AND p_role <> 'admin' THEN
    IF (SELECT count(*) FROM public.profiles p WHERE role = 'admin' AND NOT EXISTS (SELECT 1 FROM private.disabled_accounts d WHERE d.account_id=p.id)) <= 1 THEN RAISE EXCEPTION 'ACCOUNT_LAST_ADMIN'; END IF;
    IF v_actor = p_account_id THEN RAISE EXCEPTION 'ACCOUNT_SELF_REVOKE'; END IF;
  END IF;

  UPDATE public.profiles SET role = p_role WHERE id = p_account_id;
  INSERT INTO public.account_role_changes(actor_id, target_id, actor_name, target_name, target_email, old_role, new_role)
    SELECT v_actor, p.id, a.full_name, p.full_name, u.email, v_old_role, p_role
    FROM public.profiles p JOIN auth.users u ON u.id = p.id
      JOIN public.profiles a ON a.id = v_actor WHERE p.id = p_account_id;
  RETURN jsonb_build_object('id', p_account_id, 'role', p_role, 'changed', true);
END;
$$;

-- Keep active-account checks inside user-scoped privileged functions.

CREATE OR REPLACE FUNCTION private.group_actor(p_expected_user uuid, p_admin boolean DEFAULT false, p_verified boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid := auth.uid();
BEGIN
  IF u IS NULL OR NOT private.account_is_active() THEN RAISE EXCEPTION 'login_required'; END IF;
  IF p_expected_user IS DISTINCT FROM u THEN RAISE EXCEPTION 'account_changed'; END IF;
  IF p_admin AND NOT private.is_admin() THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_verified AND NOT EXISTS(SELECT 1 FROM auth.users WHERE id=u AND email_confirmed_at IS NOT NULL AND NOT is_anonymous) THEN RAISE EXCEPTION 'email_not_verified'; END IF;
  RETURN u;
END; $$;

CREATE OR REPLACE FUNCTION private.notification_unread()
RETURNS int LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.account_is_active() THEN RAISE EXCEPTION 'NOTIFICATION_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT count(*)::int FROM private.site_notification_receipts r WHERE r.account_id = auth.uid() AND r.read_at IS NULL);
END;
$$;

CREATE OR REPLACE FUNCTION private.notification_inbox(p_offset int)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL OR NOT private.account_is_active() THEN RAISE EXCEPTION 'NOTIFICATION_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF p_offset IS NULL OR p_offset < 0 THEN RAISE EXCEPTION 'NOTIFICATION_INVALID_PAGE' USING ERRCODE = '22023'; END IF;
  RETURN jsonb_build_object('unread', private.notification_unread(),
    'total', (SELECT count(*) FROM private.site_notification_receipts r WHERE r.account_id = v_actor),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(item) ORDER BY item.created_at DESC,item.id DESC), '[]'::jsonb)
      FROM (SELECT r.id, n.title,n.body,r.created_at,r.read_at,r.proposal_title,r.proposal_status
        FROM private.site_notification_receipts r JOIN private.site_notifications n ON n.id = r.notification_id
        WHERE r.account_id = v_actor ORDER BY r.created_at DESC,r.id DESC LIMIT 30 OFFSET p_offset) item));
END;
$$;

CREATE OR REPLACE FUNCTION private.notification_read(p_id uuid)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL OR NOT private.account_is_active() THEN RAISE EXCEPTION 'NOTIFICATION_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  UPDATE private.site_notification_receipts r SET read_at = now()
    WHERE r.account_id = v_actor AND r.read_at IS NULL AND (p_id IS NULL OR r.id = p_id);
  RETURN private.notification_unread();
END;
$$;

CREATE OR REPLACE FUNCTION private.registration_channel_ticket(p_code TEXT)
RETURNS UUID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_ticket UUID;
BEGIN
  IF auth.uid() IS NULL OR NOT private.account_is_active() THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501'; END IF;
  IF p_code IS NULL OR length(p_code) NOT BETWEEN 1 AND 128 THEN RETURN NULL; END IF;
  SELECT t.id INTO v_ticket FROM public.channel_codes c
  JOIN public.ticket_types t ON t.id = c.ticket_type_id
  WHERE c.code = btrim(p_code) AND c.is_active AND t.is_active;
  IF v_ticket IS NULL AND EXISTS (
    SELECT 1 FROM public.channel_codes WHERE code = btrim(p_code) AND is_active AND ticket_type_id IS NULL
  ) THEN
    SELECT id INTO v_ticket FROM public.ticket_types
    WHERE is_active ORDER BY requires_code, sort_order, id LIMIT 1;
  END IF;
  RETURN v_ticket;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_proposal_evaluations(p_page int DEFAULT 1, p_review_status text DEFAULT 'all', p_type text DEFAULT 'all', p_duration int DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_total int; v_page int; v_rows jsonb;
BEGIN
  IF NOT private.account_is_active() OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND role IN ('admin','reviewer')) THEN
    RAISE EXCEPTION 'EVALUATION_FORBIDDEN';
  END IF;
  IF p_page IS NULL OR p_page < 1 OR p_page > 100000 THEN RAISE EXCEPTION 'EVALUATION_INVALID'; END IF;
  IF p_review_status IS NULL OR p_review_status NOT IN ('all','unreviewed')
    OR p_type IS NULL OR p_type NOT IN ('all','talk','workshop','panel','lightning')
    OR (p_duration IS NOT NULL AND p_duration NOT IN (5,15,30,45,60)) THEN RAISE EXCEPTION 'EVALUATION_INVALID'; END IF;
  SELECT count(*) INTO v_total FROM public.sessions s WHERE s.status='pending' AND s.withdrawn_at IS NULL
    AND (p_type='all' OR s.type=p_type) AND (p_duration IS NULL OR s.duration=p_duration)
    AND (p_review_status='all' OR NOT EXISTS (SELECT 1 FROM private.proposal_evaluations e WHERE e.session_id=s.id));
  v_page := least(p_page, greatest(1, (v_total+19)/20));
  SELECT coalesce(jsonb_agg(item ORDER BY created_at DESC,id), '[]'::jsonb) INTO v_rows FROM (
    SELECT s.id,s.created_at,jsonb_build_object(
      'id',s.id,'title',s.title,'titleZh',s.title_zh,'abstract',s.abstract,'abstractZh',s.abstract_zh,
      'duration',s.duration,'type',s.type,'outline',s.proposal_details->>'outline',
      'speaker',coalesce(s.proposal_details->>'full_name',p.full_name,''),
      'bio',s.proposal_details->>'bio',
      'average',a.average,'ratings',coalesce(a.ratings,0),'evaluations',coalesce(a.evaluations,0),
      'reviews',coalesce((SELECT jsonb_agg(jsonb_build_object('reviewerId',e.reviewer_id,
        'reviewerName',r.full_name,'rating',e.rating,'comment',e.comment,'updatedAt',e.updated_at)
        ORDER BY e.updated_at DESC,e.reviewer_id)
        FROM private.proposal_evaluations e JOIN public.profiles r ON r.id=e.reviewer_id WHERE e.session_id=s.id),'[]'::jsonb)
    ) AS item
    FROM public.sessions s LEFT JOIN public.profiles p ON p.id=s.user_id
    LEFT JOIN private.proposal_evaluation_scores a ON a.session_id=s.id
    WHERE s.status='pending' AND s.withdrawn_at IS NULL
      AND (p_type='all' OR s.type=p_type) AND (p_duration IS NULL OR s.duration=p_duration)
      AND (p_review_status='all' OR NOT EXISTS (SELECT 1 FROM private.proposal_evaluations e WHERE e.session_id=s.id))
    ORDER BY s.created_at DESC,s.id LIMIT 20 OFFSET (v_page-1)*20
  ) entries;
  RETURN jsonb_build_object('proposals',v_rows,'total',v_total,'page',v_page,'pageSize',20,'currentUserId',auth.uid());
END;
$$;

CREATE OR REPLACE FUNCTION public.save_proposal_evaluation(p_session_id uuid, p_rating int, p_comment text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Serialize role changes with writes so revocation also applies to queued requests.
  PERFORM pg_advisory_xact_lock(hashtextextended('how.account-role-change',0));
  IF NOT private.account_is_active() OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND role IN ('admin','reviewer')) THEN
    RAISE EXCEPTION 'EVALUATION_FORBIDDEN';
  END IF;
  IF p_session_id IS NULL OR p_comment IS NULL OR length(p_comment)>5000
    OR (p_rating IS NOT NULL AND p_rating NOT BETWEEN 1 AND 5)
    OR (p_rating IS NULL AND length(btrim(p_comment))=0) THEN RAISE EXCEPTION 'EVALUATION_INVALID'; END IF;
  -- Lock the proposal so a concurrent decision/withdrawal cannot race this review.
  PERFORM 1 FROM public.sessions WHERE id=p_session_id AND status='pending' AND withdrawn_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EVALUATION_NOT_PENDING'; END IF;
  INSERT INTO private.proposal_evaluations(session_id,reviewer_id,rating,comment)
    VALUES(p_session_id,auth.uid(),p_rating,btrim(p_comment))
    ON CONFLICT(session_id,reviewer_id) DO UPDATE SET rating=excluded.rating,comment=excluded.comment,updated_at=now();
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
