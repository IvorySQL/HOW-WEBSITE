BEGIN;

ALTER TABLE public.sessions DROP CONSTRAINT sessions_status_check;
ALTER TABLE public.sessions ADD CONSTRAINT sessions_status_check
  CHECK (status IN ('pending','approved','confirmed','waitlisted','rejected'));
ALTER TABLE private.site_notification_receipts DROP CONSTRAINT site_notification_receipts_proposal_status_check;
ALTER TABLE private.site_notification_receipts ADD CONSTRAINT site_notification_receipts_proposal_status_check
  CHECK (proposal_status IN ('approved','confirmed','waitlisted','rejected'));

-- Owners may only move their own accepted proposal to confirmed. Other workflow
-- fields remain admin-only; admins can confirm accepted guest proposals too.
CREATE OR REPLACE FUNCTION public.protect_session_workflow_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, private
AS $$
BEGIN
  IF NEW.status = 'confirmed' AND OLD.status NOT IN ('approved', 'confirmed') THEN
    RAISE EXCEPTION 'only accepted proposals can be confirmed' USING ERRCODE = '23514';
  END IF;
  IF NOT private.is_admin() AND (
    (NEW.status IS DISTINCT FROM OLD.status AND NOT coalesce((
      OLD.status = 'approved' AND NEW.status = 'confirmed'
      AND OLD.user_id = auth.uid() AND NEW.user_id = auth.uid()
    ), false))
    OR NEW.admin_feedback IS DISTINCT FROM OLD.admin_feedback
    OR NEW.speaker_id IS DISTINCT FROM OLD.speaker_id
    OR NEW.publication_status IS DISTINCT FROM OLD.publication_status
    OR NEW.published_at IS DISTINCT FROM OLD.published_at
    OR NEW.published_by IS DISTINCT FROM OLD.published_by
    OR NEW.slides_url IS DISTINCT FROM OLD.slides_url
    OR NEW.video_url IS DISTINCT FROM OLD.video_url
  ) THEN
    RAISE EXCEPTION 'session workflow fields are managed by administrators' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.publish_session(p_session_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session public.sessions%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'administrator access required' USING ERRCODE = '42501';
  END IF;
  PERFORM private.lock_publication_tables();
  SELECT * INTO STRICT v_session FROM public.sessions WHERE id = p_session_id;
  IF v_session.status NOT IN ('approved', 'confirmed') THEN
    RAISE EXCEPTION 'session must be approved before publication' USING ERRCODE = '23514';
  END IF;
  IF v_session.speaker_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.published_speakers WHERE id = v_session.speaker_id
  ) THEN
    RAISE EXCEPTION 'session requires a published speaker' USING ERRCODE = '23503';
  END IF;

  INSERT INTO public.published_sessions (
    id, speaker_id, title, title_zh, abstract, abstract_zh,
    duration, type, slides_url, video_url, published_at
  ) VALUES (
    v_session.id, v_session.speaker_id, v_session.title, v_session.title_zh,
    v_session.abstract, v_session.abstract_zh, v_session.duration,
    v_session.type, v_session.slides_url, v_session.video_url, v_now
  )
  ON CONFLICT (id) DO UPDATE SET
    speaker_id = EXCLUDED.speaker_id,
    title = EXCLUDED.title,
    title_zh = EXCLUDED.title_zh,
    abstract = EXCLUDED.abstract,
    abstract_zh = EXCLUDED.abstract_zh,
    duration = EXCLUDED.duration,
    type = EXCLUDED.type,
    slides_url = EXCLUDED.slides_url,
    video_url = EXCLUDED.video_url,
    published_at = EXCLUDED.published_at;

  UPDATE public.sessions
  SET publication_status = 'published', published_at = v_now, published_by = auth.uid()
  WHERE id = p_session_id;
  RETURN p_session_id;
END;
$$;

CREATE OR REPLACE FUNCTION private.notification_recipients(p_filter jsonb)
RETURNS TABLE (
  id uuid, account_id uuid, name text, email text, proposal_title text, proposal_status text,
  proposal_type text, proposal_duration int, proposal_language text
)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_audience text := p_filter->>'audience';
  v_mode text := p_filter->>'mode';
  v_query text := lower(btrim(coalesce(p_filter->>'query','')));
  v_language text := p_filter->>'language';
  v_type text := p_filter->>'type';
  v_ids uuid[];
BEGIN
  IF jsonb_typeof(p_filter) IS DISTINCT FROM 'object'
     OR (p_filter - ARRAY['audience','mode','query','language','type','ids']) <> '{}'::jsonb
     OR v_audience IS NULL OR v_audience NOT IN ('all','not_registered','registered','approved','confirmed','waitlisted','rejected','manual')
     OR v_mode IS NULL OR v_mode NOT IN ('general','result')
     OR (v_mode = 'result' AND v_audience NOT IN ('approved','confirmed','waitlisted','rejected'))
     OR char_length(v_query) > 200
     OR (v_language IS NOT NULL AND v_language NOT IN ('en','zh'))
     OR (v_type IS NOT NULL AND v_type NOT IN ('talk','workshop','panel','lightning'))
     OR ((v_language IS NOT NULL OR v_type IS NOT NULL) AND v_audience NOT IN ('approved','confirmed','waitlisted','rejected')) THEN
    RAISE EXCEPTION 'NOTIFICATION_INVALID_FILTER' USING ERRCODE = '22023';
  END IF;
  IF p_filter ? 'ids' THEN
    IF jsonb_typeof(p_filter->'ids') IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_filter->'ids') > 10000 THEN
      RAISE EXCEPTION 'NOTIFICATION_INVALID_SELECTION' USING ERRCODE = '22023';
    END IF;
    v_ids := ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(p_filter->'ids'));
  END IF;

  IF v_audience IN ('approved','confirmed','waitlisted','rejected') THEN
    RETURN QUERY
      WITH matching AS (
        SELECT s.id AS proposal_id, u.id AS owner_id, coalesce(p.full_name,'') AS account_name,
          coalesce(nullif(s.proposal_details->>'full_name',''), p.full_name,'') AS speaker_name, u.email::text AS address,
          s.title AS talk_title, s.status AS decision, s.type AS talk_type, s.duration AS minutes,
          s.proposal_details->>'language' AS language
        FROM public.sessions s
        JOIN auth.users u ON u.id = s.user_id AND NOT coalesce(u.is_anonymous,false)
        LEFT JOIN public.profiles p ON p.id = u.id
        WHERE s.status = v_audience
          AND (v_ids IS NULL OR CASE WHEN v_mode = 'result' THEN s.id ELSE u.id END = ANY(v_ids))
          AND (v_language IS NULL OR s.proposal_details->>'language' = v_language)
          AND (v_type IS NULL OR s.type = v_type)
          AND (v_query = '' OR strpos(lower(coalesce(u.email,'')), v_query) > 0
            OR strpos(lower(coalesce(p.full_name,'')), v_query) > 0
            OR strpos(lower(coalesce(s.proposal_details->>'full_name','')), v_query) > 0
            OR strpos(lower(s.title), v_query) > 0
            OR strpos(lower(coalesce(s.title_zh,'')), v_query) > 0)
      )
      SELECT m.proposal_id, m.owner_id, m.speaker_name, m.address, m.talk_title, m.decision, m.talk_type, m.minutes, m.language
      FROM matching m WHERE v_mode = 'result'
      UNION ALL
      SELECT DISTINCT m.owner_id, m.owner_id, m.account_name, m.address, NULL::text, NULL::text, NULL::text, NULL::int, NULL::text
      FROM matching m WHERE v_mode = 'general';
  ELSE
    RETURN QUERY
      SELECT u.id, u.id, coalesce(p.full_name,''), u.email::text, NULL::text, NULL::text, NULL::text, NULL::int, NULL::text
      FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id
      WHERE NOT coalesce(u.is_anonymous,false)
        AND (v_ids IS NULL OR u.id = ANY(v_ids))
        AND (v_query = '' OR strpos(lower(coalesce(u.email,'')), v_query) > 0
          OR strpos(lower(coalesce(p.full_name,'')), v_query) > 0)
        AND (v_audience NOT IN ('registered','not_registered') OR
          (v_audience = 'registered') = EXISTS (
            SELECT 1 FROM public.registrations r WHERE r.user_id = u.id AND r.status = 'confirmed'
          ));
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
