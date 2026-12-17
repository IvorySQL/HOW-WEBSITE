BEGIN;

-- Co-speaker contact details and compressed photos stay on the private proposal.
-- They are not copied to public session records or account profiles.
CREATE FUNCTION private.valid_cfp_co_speakers(items jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $$
DECLARE item jsonb; field text; photo bytea;
BEGIN
  IF jsonb_typeof(items) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(items)>2 THEN RETURN false; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR (item - ARRAY['name','email','company','bio','photo']) <> '{}'::jsonb THEN RETURN false; END IF;
    FOREACH field IN ARRAY ARRAY['name','email','company','bio'] LOOP
      IF jsonb_typeof(item->field) IS DISTINCT FROM 'string'
        OR item->>field !~ '[^[:space:]]'
        OR length(item->>field) > (CASE field WHEN 'name' THEN 128 WHEN 'email' THEN 254 WHEN 'bio' THEN 4000 ELSE 200 END)
      THEN RETURN false; END IF;
    END LOOP;
    IF item->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RETURN false; END IF;
    IF item->'photo' IS DISTINCT FROM 'null'::jsonb THEN
      IF jsonb_typeof(item->'photo') IS DISTINCT FROM 'string' OR length(item->>'photo')>174764 THEN RETURN false; END IF;
      BEGIN photo := decode(item->>'photo','base64');
      EXCEPTION WHEN invalid_parameter_value OR invalid_text_representation THEN RETURN false; END;
      IF octet_length(photo) NOT BETWEEN 5 AND 131072
        OR substr(photo,1,3)<>decode('ffd8ff','hex')
        OR substr(photo,octet_length(photo)-1)<>decode('ffd9','hex')
        OR replace(encode(photo,'base64'), E'\n', '') <> item->>'photo' THEN RETURN false; END IF;
    END IF;
  END LOOP;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION private.valid_cfp_co_speakers(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.valid_cfp_co_speakers(jsonb) TO authenticated;
ALTER TABLE public.sessions ADD COLUMN co_speakers jsonb NOT NULL DEFAULT '[]'::jsonb
  CONSTRAINT valid_co_speakers CHECK (private.valid_cfp_co_speakers(co_speakers));

CREATE OR REPLACE FUNCTION private.guard_cfp_details_update()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF current_user IN ('postgres','supabase_admin','service_role') OR private.is_admin() THEN RETURN NEW; END IF;
  IF ROW(NEW.title,NEW.title_zh,NEW.abstract,NEW.abstract_zh,NEW.duration,NEW.type,NEW.proposal_details,NEW.co_speakers)
    IS NOT DISTINCT FROM ROW(OLD.title,OLD.title_zh,OLD.abstract,OLD.abstract_zh,OLD.duration,OLD.type,OLD.proposal_details,OLD.co_speakers) THEN RETURN NEW; END IF;
  IF auth.uid() IS NULL OR OLD.user_id IS DISTINCT FROM auth.uid() OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR OLD.status <> 'pending' OR NEW.status <> 'pending' OR OLD.withdrawn_at IS NOT NULL OR NEW.withdrawn_at IS NOT NULL
    OR OLD.publication_status <> 'draft' THEN
    RAISE EXCEPTION 'cfp_not_editable' USING ERRCODE = '42501';
  END IF;
  -- Speaker details remain the submission snapshot; owners can edit the outline.
  IF (NEW.proposal_details - 'outline') IS DISTINCT FROM (OLD.proposal_details - 'outline') THEN
    RAISE EXCEPTION 'cfp_invalid_details' USING ERRCODE = '23514';
  END IF;
  IF NEW.title IS NULL OR NEW.title !~ '[^[:space:]]' OR length(NEW.title)>200
    OR NEW.abstract IS NULL OR NEW.abstract !~ '[^[:space:]]' OR length(NEW.abstract)>10000
    OR length(NEW.title_zh)>200 OR length(NEW.abstract_zh)>10000
    OR (NEW.proposal_details ? 'outline' AND (jsonb_typeof(NEW.proposal_details->'outline') IS DISTINCT FROM 'string' OR length(NEW.proposal_details->>'outline')>6000))
    OR NOT ((NEW.type='talk' AND NEW.duration IN (30,45))
      OR (NEW.type IN ('workshop','panel') AND NEW.duration IN (30,45,60))
      OR (NEW.type='lightning' AND NEW.duration=5)
      OR (OLD.proposal_details IS NULL AND NEW.type=OLD.type AND NEW.duration=OLD.duration)) THEN
    RAISE EXCEPTION 'cfp_invalid_details' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION cfp_intake.submit_guest(p_proposal jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_email text := lower(btrim(p_proposal->>'email'));
  v_title text := btrim(p_proposal->>'title');
  v_abstract text := btrim(p_proposal->>'abstract');
  v_type text := p_proposal->>'type';
  v_minutes integer;
  v_details jsonb := p_proposal->'proposalDetails';
  v_release jsonb;
  v_types jsonb;
  v_deadline date;
  v_field text;
  v_time timestamptz;
  v_previous public.sessions%ROWTYPE;
  v_photo bytea;
BEGIN
  IF jsonb_typeof(p_proposal) IS DISTINCT FROM 'object'
    OR octet_length((p_proposal - ARRAY['guestPhoto','coSpeakers'])::text) > 100000
    OR (p_proposal - ARRAY['requestId','email','privacyAccepted','title','abstract','duration','type','proposalDetails','guestPhoto','coSpeakers']) <> '{}'::jsonb
    OR p_proposal->'privacyAccepted' IS DISTINCT FROM 'true'::jsonb
    OR jsonb_typeof(p_proposal->'requestId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_proposal->'email') IS DISTINCT FROM 'string'
    OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR length(v_email) > 254
    OR jsonb_typeof(p_proposal->'title') IS DISTINCT FROM 'string'
    OR v_title !~ '[^[:space:]]' OR length(v_title) > 200
    OR jsonb_typeof(p_proposal->'abstract') IS DISTINCT FROM 'string'
    OR v_abstract !~ '[^[:space:]]' OR length(v_abstract) > 10000
    OR jsonb_typeof(p_proposal->'duration') IS DISTINCT FROM 'number'
    OR (p_proposal->>'duration') !~ '^(5|30|45|60)$'
    OR v_type IS NULL OR v_type NOT IN ('talk','workshop','panel','lightning')
    OR jsonb_typeof(v_details) IS DISTINCT FROM 'object'
    OR (v_details - ARRAY['language','full_name','company','position','bio','outline','photo_url']) <> '{}'::jsonb
    OR coalesce(v_details->>'language','') NOT IN ('zh','en')
    OR v_details->'photo_url' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'cfp_guest_invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT private.valid_cfp_co_speakers(coalesce(p_proposal->'coSpeakers','[]'::jsonb)) THEN
    RAISE EXCEPTION 'cfp_guest_invalid' USING ERRCODE = '22023';
  END IF;
  IF p_proposal ? 'guestPhoto' THEN
    IF jsonb_typeof(p_proposal->'guestPhoto') IS DISTINCT FROM 'string'
      OR length(p_proposal->>'guestPhoto') > 699052 THEN
      RAISE EXCEPTION 'cfp_guest_invalid' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_photo := decode(p_proposal->>'guestPhoto', 'base64');
    EXCEPTION WHEN invalid_parameter_value OR invalid_text_representation THEN
      RAISE EXCEPTION 'cfp_guest_invalid' USING ERRCODE = '22023';
    END;
    IF octet_length(v_photo) NOT BETWEEN 5 AND 524288
      OR substr(v_photo, 1, 3) <> decode('ffd8ff', 'hex')
      OR substr(v_photo, greatest(1, octet_length(v_photo) - 1)) <> decode('ffd9', 'hex') THEN
      RAISE EXCEPTION 'cfp_guest_invalid' USING ERRCODE = '22023';
    END IF;
  END IF;

  v_id := (p_proposal->>'requestId')::uuid;
  v_minutes := (p_proposal->>'duration')::integer;
  IF NOT (v_details ? 'outline') THEN
    v_details := v_details || '{"outline":""}'::jsonb;
  END IF;
  FOREACH v_field IN ARRAY ARRAY['full_name','company','position','bio','outline'] LOOP
    IF jsonb_typeof(v_details->v_field) IS DISTINCT FROM 'string'
      OR (v_field <> 'outline' AND v_details->>v_field !~ '[^[:space:]]')
      OR length(v_details->>v_field) > (CASE v_field WHEN 'full_name' THEN 128 WHEN 'bio' THEN 4000 WHEN 'outline' THEN 6000 ELSE 200 END) THEN
      RAISE EXCEPTION 'cfp_guest_invalid' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- Serialize the quota check and write so simultaneous anonymous requests cannot exceed it.
  PERFORM pg_advisory_xact_lock(hashtextextended('how:cfp:guest-intake', 0));
  SELECT * INTO v_previous FROM public.sessions WHERE id = v_id;
  IF FOUND THEN
    IF v_previous.co_speakers IS DISTINCT FROM coalesce(p_proposal->'coSpeakers','[]'::jsonb)
      OR v_previous.user_id IS NOT NULL OR v_previous.guest_email IS DISTINCT FROM v_email
      OR ROW(v_previous.title, v_previous.abstract, v_previous.type, v_previous.duration, v_previous.proposal_details - 'has_guest_photo')
        IS DISTINCT FROM ROW(v_title, v_abstract, v_type, v_minutes, v_details)
      OR v_photo IS DISTINCT FROM (SELECT jpeg FROM cfp_intake.guest_proposal_photos WHERE proposal_id = v_id) THEN
      RAISE EXCEPTION 'cfp_guest_conflict' USING ERRCODE = '22023';
    END IF;
    RETURN v_id;
  END IF;

  SELECT payload INTO v_release FROM public.site_settings_releases WHERE is_current;
  IF NOT private.cfp_settings_valid(v_release) THEN
    RAISE EXCEPTION 'cfp_settings_unavailable' USING ERRCODE = '23514';
  END IF;
  v_time := clock_timestamp();
  v_deadline := nullif(v_release->>'cfp_deadline','')::date;
  IF coalesce(nullif(v_release->>'cfp_enabled',''),'true') = 'false'
    OR (v_deadline IS NOT NULL AND v_time >= ((v_deadline + 1)::timestamp AT TIME ZONE 'Asia/Shanghai')) THEN
    RAISE EXCEPTION 'cfp_closed' USING ERRCODE = '23514';
  END IF;
  v_types := coalesce(nullif(v_release->>'cfp_types','')::jsonb, '["talk","workshop","panel","lightning"]'::jsonb);
  IF NOT (v_types ? v_type) OR NOT (
    (v_type = 'talk' AND v_minutes IN (30,45))
    OR (v_type IN ('workshop','panel') AND v_minutes IN (30,45,60))
    OR (v_type = 'lightning' AND v_minutes = 5)
  ) THEN RAISE EXCEPTION 'cfp_option_not_allowed' USING ERRCODE = '23514'; END IF;

  IF (SELECT count(*) FROM (SELECT 1 FROM public.sessions
      WHERE guest_email = v_email AND created_at > v_time - interval '1 hour' LIMIT 5) recent) >= 5
    OR (SELECT count(*) FROM (SELECT 1 FROM public.sessions
      WHERE guest_email IS NOT NULL AND created_at > v_time - interval '10 minutes' LIMIT 60) recent) >= 60 THEN
    RAISE EXCEPTION 'cfp_guest_rate_limit' USING ERRCODE = 'PT429';
  END IF;

  IF v_photo IS NOT NULL THEN
    v_details := v_details || '{"has_guest_photo":true}'::jsonb;
  END IF;
  INSERT INTO public.sessions(id, guest_email, title, abstract, type, duration, proposal_details, status, publication_status, created_at, co_speakers)
    VALUES (v_id, v_email, v_title, v_abstract, v_type, v_minutes, v_details, 'pending', 'draft', v_time, coalesce(p_proposal->'coSpeakers','[]'::jsonb));
  IF v_photo IS NOT NULL THEN
    INSERT INTO cfp_intake.guest_proposal_photos (proposal_id, jpeg) VALUES (v_id, v_photo);
  END IF;
  RETURN v_id;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
