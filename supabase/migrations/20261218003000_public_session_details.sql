BEGIN;
ALTER TABLE public.published_sessions
  ADD COLUMN language text CHECK (language IN ('en','zh')),
  ADD COLUMN co_speakers jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Explicit public fields only: never copy contact emails, account IDs or intake JSON.
-- Publishing a talk includes its co-speakers, independent of the speaker-directory listing.
CREATE FUNCTION private.session_public_co_speakers(p_session_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'name', CASE WHEN p.id IS NOT NULL THEN p.name ELSE s.name END,
    'name_zh', CASE WHEN p.id IS NOT NULL THEN p.name_zh ELSE s.name_zh END,
    'company', CASE WHEN p.id IS NOT NULL THEN p.company ELSE s.company END,
    'company_zh', CASE WHEN p.id IS NOT NULL THEN p.company_zh ELSE s.company_zh END,
    'title', CASE WHEN p.id IS NOT NULL THEN p.title ELSE s.title END,
    'title_zh', CASE WHEN p.id IS NOT NULL THEN p.title_zh ELSE s.title_zh END,
    'bio', CASE WHEN p.id IS NOT NULL THEN p.bio ELSE s.bio END,
    'bio_zh', CASE WHEN p.id IS NOT NULL THEN p.bio_zh ELSE s.bio_zh END,
    'avatar_url', CASE WHEN p.id IS NOT NULL THEN p.avatar_url ELSE s.avatar_url END
  ) ORDER BY l.position), '[]'::jsonb)
  FROM public.cfp_session_speakers l JOIN public.speakers s ON s.id=l.speaker_id
  LEFT JOIN public.published_speakers p ON p.id=s.id
  WHERE l.session_id=p_session_id AND l.role='co';
$$;
REVOKE ALL ON FUNCTION private.session_public_co_speakers(uuid) FROM PUBLIC, anon, authenticated;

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
  IF v_session.withdrawn_at IS NOT NULL OR v_session.status NOT IN ('approved', 'confirmed') THEN
    RAISE EXCEPTION 'session must be approved before publication' USING ERRCODE = '23514';
  END IF;
  SELECT speaker_id INTO v_session.speaker_id FROM public.cfp_session_speakers
    WHERE session_id=p_session_id AND position=0 AND role='primary';
  IF v_session.speaker_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.published_speakers WHERE id = v_session.speaker_id
  ) THEN
    RAISE EXCEPTION 'session requires a published speaker' USING ERRCODE = '23503';
  END IF;

  INSERT INTO public.published_sessions (
    id, speaker_id, title, title_zh, abstract, abstract_zh,
    duration, type, slides_url, video_url, published_at, language, co_speakers
  ) VALUES (
    v_session.id, v_session.speaker_id, v_session.title, v_session.title_zh,
    v_session.abstract, v_session.abstract_zh, v_session.duration,
    v_session.type, v_session.slides_url, v_session.video_url, v_now,
    v_session.proposal_details->>'language', private.session_public_co_speakers(p_session_id)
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
    published_at = EXCLUDED.published_at,
    language = EXCLUDED.language, co_speakers = EXCLUDED.co_speakers;

  UPDATE public.sessions
  SET speaker_id = v_session.speaker_id, publication_status = 'published', published_at = v_now, published_by = auth.uid()
  WHERE id = p_session_id;
  RETURN p_session_id;
END;
$$;

-- Enrich already-published sessions without republishing other pending edits.
UPDATE public.published_sessions p SET language=s.proposal_details->>'language',
  co_speakers=private.session_public_co_speakers(p.id)
FROM public.sessions s WHERE s.id=p.id;

-- Media uploads by admins become visible on an already-published session.
-- Other draft changes still require explicit republishing.
CREATE FUNCTION private.sync_published_session_media()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.slides_url IS DISTINCT FROM OLD.slides_url OR NEW.video_url IS DISTINCT FROM OLD.video_url THEN
    UPDATE public.published_sessions SET slides_url=NEW.slides_url, video_url=NEW.video_url
    WHERE id=NEW.id AND NEW.publication_status='published';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.sync_published_session_media() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER sync_published_session_media AFTER UPDATE OF slides_url,video_url ON public.sessions
FOR EACH ROW EXECUTE FUNCTION private.sync_published_session_media();
NOTIFY pgrst, 'reload schema';
COMMIT;
