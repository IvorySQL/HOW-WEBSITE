-- Each profile still has exactly one scalar role.
ALTER TABLE public.profiles DROP CONSTRAINT profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check CHECK (role IN ('user','admin','reviewer'));
ALTER TABLE public.account_role_changes DROP CONSTRAINT account_role_changes_old_role_check;
ALTER TABLE public.account_role_changes DROP CONSTRAINT account_role_changes_new_role_check;
ALTER TABLE public.account_role_changes ADD CHECK (old_role IN ('user','admin','reviewer'));
ALTER TABLE public.account_role_changes ADD CHECK (new_role IN ('user','admin','reviewer'));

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
      'role', p.role, 'createdAt', p.created_at) AS payload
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
    'adminCount', (SELECT count(*) FROM public.profiles WHERE role = 'admin'),
    'currentUserId', auth.uid(), 'history', v_history);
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
  IF v_old_role <> p_expected_role THEN RAISE EXCEPTION 'ACCOUNT_ROLE_CONFLICT'; END IF;
  IF v_old_role = p_role THEN RETURN jsonb_build_object('id', p_account_id, 'role', p_role, 'changed', false); END IF;
  IF v_old_role = 'admin' AND p_role <> 'admin' THEN
    IF (SELECT count(*) FROM public.profiles WHERE role = 'admin') <= 1 THEN RAISE EXCEPTION 'ACCOUNT_LAST_ADMIN'; END IF;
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


-- No direct table access: internal evaluations never join the speaker-facing API.
CREATE TABLE private.proposal_evaluations (
  session_id uuid NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  reviewer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  rating int CHECK (rating BETWEEN 1 AND 5),
  comment text NOT NULL DEFAULT '' CHECK (length(comment) <= 5000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, reviewer_id),
  CHECK (rating IS NOT NULL OR length(btrim(comment)) > 0)
);
ALTER TABLE private.proposal_evaluations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.proposal_evaluations FROM PUBLIC, anon, authenticated;
CREATE VIEW private.proposal_evaluation_scores AS
  SELECT session_id, avg(rating)::float8 AS average, count(rating)::int AS ratings,
    count(*)::int AS evaluations FROM private.proposal_evaluations GROUP BY session_id;
REVOKE ALL ON private.proposal_evaluation_scores FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.list_proposal_evaluations(p_page int DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_total int; v_page int; v_rows jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND role IN ('admin','reviewer')) THEN
    RAISE EXCEPTION 'EVALUATION_FORBIDDEN';
  END IF;
  IF p_page IS NULL OR p_page < 1 OR p_page > 100000 THEN RAISE EXCEPTION 'EVALUATION_INVALID'; END IF;
  SELECT count(*) INTO v_total FROM public.sessions WHERE status='pending' AND withdrawn_at IS NULL;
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
    ORDER BY s.created_at DESC,s.id LIMIT 20 OFFSET (v_page-1)*20
  ) entries;
  RETURN jsonb_build_object('proposals',v_rows,'total',v_total,'page',v_page,'pageSize',20,'currentUserId',auth.uid());
END;
$$;

CREATE FUNCTION public.save_proposal_evaluation(p_session_id uuid, p_rating int, p_comment text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Serialize role changes with writes so revocation also applies to queued requests.
  PERFORM pg_advisory_xact_lock(hashtextextended('how.account-role-change',0));
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND role IN ('admin','reviewer')) THEN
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

CREATE FUNCTION public.proposal_evaluation_scores(p_session_ids uuid[])
RETURNS TABLE(session_id uuid, average float8, ratings int, evaluations int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT private.is_admin() THEN RAISE EXCEPTION 'EVALUATION_FORBIDDEN'; END IF;
  IF p_session_ids IS NULL OR cardinality(p_session_ids)>1000 THEN RAISE EXCEPTION 'EVALUATION_INVALID'; END IF;
  RETURN QUERY SELECT s.id,a.average,coalesce(a.ratings,0),coalesce(a.evaluations,0)
    FROM public.sessions s LEFT JOIN private.proposal_evaluation_scores a ON a.session_id=s.id
    WHERE s.id=ANY(p_session_ids) AND s.withdrawn_at IS NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.list_proposal_evaluations(int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_proposal_evaluation(uuid,int,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.proposal_evaluation_scores(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_proposal_evaluations(int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_proposal_evaluation(uuid,int,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.proposal_evaluation_scores(uuid[]) TO authenticated;
NOTIFY pgrst, 'reload schema';
