BEGIN;

ALTER TABLE public.profiles ADD COLUMN position text CHECK (length(position) <= 200);
GRANT UPDATE (position) ON public.profiles TO authenticated;

-- Keep the proposal snapshot and the submitter's profile in one transaction.
-- An idempotent retry only reads the existing proposal and cannot overwrite a
-- newer profile. Guest intake and later account linking do not run this update.
CREATE FUNCTION private.sync_cfp_speaker_profile()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF NEW.user_id IS NULL OR NEW.proposal_details IS NULL
    OR NEW.user_id IS DISTINCT FROM auth.uid() THEN RETURN NEW; END IF;
  UPDATE public.profiles SET
    full_name = NEW.proposal_details->>'full_name',
    company = NEW.proposal_details->>'company',
    position = NEW.proposal_details->>'position',
    bio = CASE WHEN NEW.proposal_details->>'language' = 'en' THEN NEW.proposal_details->>'bio' ELSE bio END,
    bio_zh = CASE WHEN NEW.proposal_details->>'language' = 'zh' THEN NEW.proposal_details->>'bio' ELSE bio_zh END,
    avatar_url = NEW.proposal_details->>'photo_url'
  WHERE id = NEW.user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cfp_profile_save_failed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.sync_cfp_speaker_profile() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER sync_cfp_speaker_profile AFTER INSERT ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION private.sync_cfp_speaker_profile();

NOTIFY pgrst, 'reload schema';
COMMIT;
