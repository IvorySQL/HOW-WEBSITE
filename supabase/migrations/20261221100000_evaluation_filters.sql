-- Apply filters before counting and paginating, including comment-only evaluations.
DROP FUNCTION public.list_proposal_evaluations(int);
CREATE FUNCTION public.list_proposal_evaluations(p_page int DEFAULT 1, p_review_status text DEFAULT 'all', p_type text DEFAULT 'all', p_duration int DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_total int; v_page int; v_rows jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND role IN ('admin','reviewer')) THEN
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

REVOKE ALL ON FUNCTION public.list_proposal_evaluations(int,text,text,int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_proposal_evaluations(int,text,text,int) TO authenticated;
NOTIFY pgrst, 'reload schema';
