BEGIN;

-- Manual creation or an explicit admin save takes editorial control of a profile.
ALTER TABLE public.speakers ADD COLUMN source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','cfp'));

CREATE TABLE public.cfp_session_speakers (
  session_id uuid NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  speaker_id uuid NOT NULL REFERENCES public.speakers(id) ON DELETE CASCADE,
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 2),
  role text NOT NULL CHECK (role IN ('primary','co')),
  contact_email text,
  PRIMARY KEY (session_id, position),
  CHECK ((position=0 AND role='primary') OR (position>0 AND role='co'))
);
CREATE INDEX cfp_session_speakers_speaker_idx ON public.cfp_session_speakers(speaker_id);
ALTER TABLE public.cfp_session_speakers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cfp_session_speakers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.cfp_session_speakers TO authenticated;
CREATE POLICY "Admins can read active CFP speaker associations" ON public.cfp_session_speakers
  FOR SELECT TO authenticated USING (private.is_admin() AND EXISTS (
    SELECT 1 FROM public.sessions s WHERE s.id=session_id AND s.withdrawn_at IS NULL
  ));

-- Account identity is verified; a submitted contact email never claims an account
-- or an existing account-linked speaker. This map is not publicly accessible.
CREATE TABLE private.cfp_speaker_identities (
  identity_key text PRIMARY KEY,
  speaker_id uuid NOT NULL REFERENCES public.speakers(id) ON DELETE CASCADE,
  last_seed jsonb
);
REVOKE ALL ON private.cfp_speaker_identities FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.ensure_cfp_speaker(p_key text, p_profile uuid, p_seed jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_id uuid; v_previous jsonb; v_row public.speakers%ROWTYPE; v_seed jsonb := p_seed;
BEGIN
  SELECT speaker_id,last_seed INTO v_id,v_previous FROM private.cfp_speaker_identities WHERE identity_key=p_key;
  IF p_profile IS NOT NULL THEN
    SELECT id INTO v_id FROM public.speakers WHERE profile_id=p_profile;
    IF v_id IS NOT NULL THEN
      SELECT last_seed INTO v_previous FROM private.cfp_speaker_identities WHERE identity_key=p_key AND speaker_id=v_id;
    ELSE
      SELECT speaker_id,last_seed INTO v_id,v_previous FROM private.cfp_speaker_identities WHERE identity_key=p_key;
    END IF;
  END IF;
  IF p_profile IS NOT NULL AND v_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.speakers WHERE id=v_id AND profile_id=p_profile) THEN
    v_id:=NULL;
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO public.speakers(profile_id,name,name_zh,company,company_zh,title,title_zh,bio,bio_zh,avatar_url,source)
    VALUES (p_profile,p_seed->>'name',p_seed->>'name_zh',p_seed->>'company',p_seed->>'company_zh',
      p_seed->>'title',p_seed->>'title_zh',p_seed->>'bio',p_seed->>'bio_zh',p_seed->>'avatar_url','cfp') RETURNING id INTO v_id;
    INSERT INTO private.cfp_speaker_identities(identity_key,speaker_id,last_seed) VALUES(p_key,v_id,p_seed)
      ON CONFLICT(identity_key) DO UPDATE SET speaker_id=EXCLUDED.speaker_id,last_seed=EXCLUDED.last_seed;
    RETURN v_id;
  END IF;
  SELECT * INTO v_row FROM public.speakers WHERE id=v_id;
  -- Only refresh untouched auto-created drafts. Admin edits and published profiles
  -- are authoritative and must not be overwritten by a later submission.
  IF v_row.profile_id IS NOT DISTINCT FROM p_profile AND v_row.source='cfp' AND v_row.publication_status='draft' AND v_previous IS NOT NULL
    AND (to_jsonb(v_row) - ARRAY['id','profile_id','sort_order','publication_status','published_at','published_by','created_at','updated_at','source']) = v_previous THEN
    -- Preserve existing translations when the new submission uses another language.
    v_seed := jsonb_build_object(
      'name',p_seed->>'name','name_zh',coalesce(p_seed->>'name_zh',v_row.name_zh),
      'company',p_seed->>'company','company_zh',coalesce(p_seed->>'company_zh',v_row.company_zh),
      'title',coalesce(p_seed->>'title',v_row.title),'title_zh',coalesce(p_seed->>'title_zh',v_row.title_zh),
      'bio',coalesce(p_seed->>'bio',v_row.bio),'bio_zh',coalesce(p_seed->>'bio_zh',v_row.bio_zh),
      'avatar_url',p_seed->>'avatar_url');
    IF v_seed IS DISTINCT FROM v_previous THEN
      UPDATE public.speakers SET name=v_seed->>'name',name_zh=v_seed->>'name_zh',company=v_seed->>'company',company_zh=v_seed->>'company_zh',
        title=v_seed->>'title',title_zh=v_seed->>'title_zh',bio=v_seed->>'bio',bio_zh=v_seed->>'bio_zh',avatar_url=v_seed->>'avatar_url' WHERE id=v_id;
    END IF;
    UPDATE private.cfp_speaker_identities SET last_seed=v_seed WHERE identity_key=p_key;
  END IF;
  INSERT INTO private.cfp_speaker_identities(identity_key,speaker_id) VALUES(p_key,v_id)
    ON CONFLICT(identity_key) DO UPDATE SET speaker_id=EXCLUDED.speaker_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION private.ensure_cfp_speaker(text,uuid,jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.sync_cfp_speaker_directory(p_session uuid, p_claimed boolean DEFAULT false)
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
  -- Preserve any speaker an admin has already explicitly assigned.
  v_id:=s.speaker_id;
  IF v_id IS NULL THEN v_id:=private.ensure_cfp_speaker(v_key,s.user_id,v_seed); END IF;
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
REVOKE ALL ON FUNCTION private.sync_cfp_speaker_directory(uuid,boolean) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.sync_cfp_speaker_directory_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$ BEGIN
  IF TG_OP='UPDATE' THEN
    PERFORM private.sync_cfp_speaker_directory(NEW.id,OLD.user_id IS NULL AND NEW.user_id IS NOT NULL);
  ELSE
    PERFORM private.sync_cfp_speaker_directory(NEW.id);
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.sync_cfp_speaker_directory_trigger() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER sync_cfp_speaker_directory AFTER INSERT OR UPDATE OF user_id,guest_email,proposal_details,co_speakers,speaker_id,withdrawn_at ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION private.sync_cfp_speaker_directory_trigger();

-- Guest photos arrive after the proposal row in the same intake transaction.
CREATE FUNCTION private.sync_guest_speaker_photo_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$ BEGIN
  PERFORM private.sync_cfp_speaker_directory(NEW.proposal_id);
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.sync_guest_speaker_photo_trigger() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER sync_guest_speaker_photo AFTER INSERT ON cfp_intake.guest_proposal_photos
  FOR EACH ROW EXECUTE FUNCTION private.sync_guest_speaker_photo_trigger();

-- Backfill existing active submissions, without changing publication state.
DO $$ DECLARE item uuid; BEGIN
  FOR item IN SELECT id FROM public.sessions WHERE withdrawn_at IS NULL ORDER BY created_at,id LOOP
    PERFORM private.sync_cfp_speaker_directory(item);
  END LOOP;
END; $$;
NOTIFY pgrst,'reload schema';
COMMIT;
