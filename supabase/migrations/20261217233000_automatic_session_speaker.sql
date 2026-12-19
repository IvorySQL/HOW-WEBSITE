BEGIN;

CREATE OR REPLACE FUNCTION private.sync_cfp_speaker_directory(p_session uuid, p_claimed boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE s public.sessions%ROWTYPE; p public.profiles%ROWTYPE; details jsonb; co jsonb;
  v_email text; v_key text; v_id uuid; v_photo text; v_seed jsonb; v_position int:=0; v_zh boolean; v_claimed_speaker uuid; v_claimed_seed jsonb;
BEGIN
  -- All intake paths use the same lock to prevent duplicate speaker creation.
  PERFORM pg_advisory_xact_lock(hashtextextended('how:cfp:speaker-directory',0));
  SELECT * INTO s FROM public.sessions WHERE id=p_session;
  IF s.id IS NULL THEN RETURN; END IF;
  -- A verified sign-in can adopt the existing auto-created guest speaker. Merely
  -- typing an email in a CFP form cannot perform this account association.
  IF p_claimed AND s.user_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.speakers WHERE profile_id=s.user_id) THEN
    SELECT sp.id INTO v_claimed_speaker FROM public.cfp_session_speakers l
      JOIN public.speakers sp ON sp.id=l.speaker_id
      WHERE l.session_id=s.id AND l.position=0 AND sp.profile_id IS NULL AND sp.source='cfp';
    IF v_claimed_speaker IS NOT NULL THEN
      SELECT last_seed INTO v_claimed_seed FROM private.cfp_speaker_identities WHERE speaker_id=v_claimed_speaker LIMIT 1;
      UPDATE public.speakers SET profile_id=s.user_id WHERE id=v_claimed_speaker;
      DELETE FROM private.cfp_speaker_identities WHERE speaker_id=v_claimed_speaker AND identity_key LIKE 'contact:%';
      INSERT INTO private.cfp_speaker_identities(identity_key,speaker_id,last_seed)
        VALUES('account:'||s.user_id::text,v_claimed_speaker,v_claimed_seed)
        ON CONFLICT(identity_key) DO NOTHING;
    END IF;
  END IF;
  DELETE FROM public.cfp_session_speakers WHERE session_id=p_session;
  IF s.withdrawn_at IS NOT NULL THEN RETURN; END IF;
  SELECT * INTO p FROM public.profiles WHERE id=s.user_id;
  details:=s.proposal_details;
  v_zh:=coalesce(details->>'language','en')='zh';
  IF s.user_id IS NOT NULL THEN
    SELECT lower(btrim(email)) INTO v_email FROM auth.users WHERE id=s.user_id;
    v_key:='account:'||s.user_id::text;
  ELSE
    v_email:=lower(btrim(s.guest_email));
    v_key:='contact:'||coalesce(v_email,s.id::text);
  END IF;
  v_photo:=CASE WHEN details IS NOT NULL THEN details->>'photo_url' ELSE p.avatar_url END;
  IF v_photo IS NULL THEN
    SELECT 'data:image/jpeg;base64,'||replace(encode(jpeg,'base64'), E'\n','') INTO v_photo
      FROM cfp_intake.guest_proposal_photos WHERE proposal_id=s.id;
  END IF;
  v_seed:=jsonb_build_object(
    'name',coalesce(nullif(details->>'full_name',''),nullif(p.full_name,''),'Speaker'),
    'name_zh',CASE WHEN v_zh THEN details->>'full_name' END,
    'company',coalesce(details->>'company',p.company),'company_zh',CASE WHEN v_zh THEN details->>'company' END,
    'title',coalesce(details->>'position',p.position),'title_zh',CASE WHEN v_zh THEN details->>'position' END,
    'bio',CASE WHEN v_zh THEN p.bio ELSE coalesce(details->>'bio',p.bio) END,
    'bio_zh',CASE WHEN v_zh THEN coalesce(details->>'bio',p.bio_zh) ELSE p.bio_zh END,'avatar_url',v_photo);
  -- The primary speaker always comes from the submitter, not a manual selection.
  v_id:=private.ensure_cfp_speaker(v_key,s.user_id,v_seed);
  INSERT INTO public.cfp_session_speakers(session_id,speaker_id,position,role,contact_email) VALUES(s.id,v_id,0,'primary',v_email);
  FOR co IN SELECT value FROM jsonb_array_elements(s.co_speakers) LOOP
    v_position:=v_position+1;
    v_email:=lower(btrim(co->>'email'));
    v_seed:=jsonb_build_object('name',co->>'name','name_zh',CASE WHEN v_zh THEN co->>'name' END,
      'company',co->>'company','company_zh',CASE WHEN v_zh THEN co->>'company' END,'title',NULL,'title_zh',NULL,
      'bio',CASE WHEN NOT v_zh THEN co->>'bio' END,'bio_zh',CASE WHEN v_zh THEN co->>'bio' END,
      'avatar_url',CASE WHEN co->>'photo' IS NOT NULL THEN 'data:image/jpeg;base64,'||(co->>'photo') END);
    v_id:=private.ensure_cfp_speaker('contact:'||v_email,NULL,v_seed);
    INSERT INTO public.cfp_session_speakers(session_id,speaker_id,position,role,contact_email) VALUES(s.id,v_id,v_position,'co',v_email);
  END LOOP;
END;
$$;
-- Manual speaker_id edits no longer determine CFP speaker associations.
-- Publication can snapshot the resolved speaker without resynchronizing intake.
DROP TRIGGER sync_cfp_speaker_directory ON public.sessions;
CREATE TRIGGER sync_cfp_speaker_directory AFTER INSERT OR UPDATE OF user_id,guest_email,proposal_details,co_speakers,withdrawn_at ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION private.sync_cfp_speaker_directory_trigger();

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
  SET speaker_id = v_session.speaker_id, publication_status = 'published', published_at = v_now, published_by = auth.uid()
  WHERE id = p_session_id;
  RETURN p_session_id;
END;
$$;

-- Correct existing active proposal associations. Public snapshots only change
-- when an admin explicitly publishes or republishes a session.
DO $$ DECLARE item uuid; BEGIN
  FOR item IN SELECT id FROM public.sessions WHERE withdrawn_at IS NULL ORDER BY created_at,id LOOP
    PERFORM private.sync_cfp_speaker_directory(item);
  END LOOP;
END; $$;
NOTIFY pgrst,'reload schema';
COMMIT;
