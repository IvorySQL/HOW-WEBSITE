BEGIN;

CREATE OR REPLACE FUNCTION private.link_guest_cfp_on_signin()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_proposal record;
BEGIN
  IF NEW.last_sign_in_at IS NULL OR NEW.email_confirmed_at IS NULL
    OR coalesce(NEW.is_anonymous, false) OR nullif(btrim(NEW.email), '') IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('how:cfp:guest-intake', 0));
  -- Only newly claimed guest proposals seed the profile. Subsequent sign-ins
  -- cannot restore fields the user later clears. Newest nonblank values win.
  FOR v_proposal IN
    SELECT s.proposal_details AS details,
      CASE WHEN photo.jpeg IS NOT NULL THEN
        'data:image/jpeg;base64,' || replace(encode(photo.jpeg, 'base64'), E'\n', '')
      END AS photo
    FROM public.sessions s
    LEFT JOIN cfp_intake.guest_proposal_photos photo ON photo.proposal_id = s.id
    WHERE s.user_id IS NULL AND lower(btrim(s.guest_email)) = lower(btrim(NEW.email))
    ORDER BY s.created_at DESC, s.id DESC
  LOOP
    UPDATE public.profiles SET
      full_name = CASE
        WHEN nullif(btrim(full_name), '') IS NULL OR lower(btrim(full_name)) = lower(btrim(NEW.email))
        THEN coalesce(nullif(btrim(v_proposal.details->>'full_name'), ''), full_name)
        ELSE full_name END,
      company = CASE WHEN nullif(btrim(company), '') IS NULL
        THEN coalesce(nullif(btrim(v_proposal.details->>'company'), ''), company) ELSE company END,
      position = CASE WHEN nullif(btrim(position), '') IS NULL
        THEN coalesce(nullif(btrim(v_proposal.details->>'position'), ''), position) ELSE position END,
      bio = CASE WHEN nullif(btrim(bio), '') IS NULL AND v_proposal.details->>'language' = 'en'
        THEN coalesce(nullif(btrim(v_proposal.details->>'bio'), ''), bio) ELSE bio END,
      bio_zh = CASE WHEN nullif(btrim(bio_zh), '') IS NULL AND v_proposal.details->>'language' = 'zh'
        THEN coalesce(nullif(btrim(v_proposal.details->>'bio'), ''), bio_zh) ELSE bio_zh END,
      avatar_url = CASE WHEN nullif(btrim(avatar_url), '') IS NULL
        THEN coalesce(v_proposal.photo, avatar_url) ELSE avatar_url END
    WHERE id = NEW.id;
  END LOOP;

  UPDATE public.sessions
    SET user_id = NEW.id, guest_email = NULL
    WHERE user_id IS NULL AND lower(btrim(guest_email)) = lower(btrim(NEW.email));
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.link_guest_cfp_on_signin() FROM PUBLIC, anon, authenticated;

COMMIT;
