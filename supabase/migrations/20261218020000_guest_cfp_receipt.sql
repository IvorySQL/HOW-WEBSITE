BEGIN;

-- Anonymous receipt lookup requires the complete matching submission, never just
-- a proposal UUID. Reuse intake's validation and retry checks without inserting.
CREATE FUNCTION public.read_guest_cfp_receipt(p_proposal jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_session public.sessions%ROWTYPE; v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('how:cfp:guest-intake', 0));
  SELECT * INTO v_session FROM public.sessions WHERE id=(p_proposal->>'requestId')::uuid FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_id := cfp_intake.submit_guest(p_proposal);
  -- Resend retains idempotency keys for 24h. Old retries must never generate a
  -- second receipt, or tell a speaker that an already-reviewed session is pending.
  IF v_session.status <> 'pending' OR v_session.withdrawn_at IS NOT NULL
    OR v_session.created_at < clock_timestamp()-interval '23 hours' THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id',v_id,'email',v_session.guest_email,
    'name',v_session.proposal_details->>'full_name','title',v_session.title);
END;
$$;
REVOKE ALL ON FUNCTION public.read_guest_cfp_receipt(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_guest_cfp_receipt(jsonb) TO anon,authenticated;
COMMIT;
