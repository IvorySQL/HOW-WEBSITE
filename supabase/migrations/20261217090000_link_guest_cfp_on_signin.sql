BEGIN;

-- Only Auth can establish the verified email used to claim guest proposals.
-- No caller-supplied email/user ID and no public RPC are involved.
CREATE FUNCTION private.link_guest_cfp_on_signin()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.last_sign_in_at IS NULL OR NEW.email_confirmed_at IS NULL
    OR coalesce(NEW.is_anonymous, false) OR nullif(btrim(NEW.email), '') IS NULL THEN
    RETURN NEW;
  END IF;

  -- Use the same lock as guest intake so a concurrent committed submission is
  -- included. Existing account-owned proposals are never reassigned.
  PERFORM pg_advisory_xact_lock(hashtextextended('how:cfp:guest-intake', 0));
  UPDATE public.sessions
    SET user_id = NEW.id, guest_email = NULL
    WHERE user_id IS NULL AND lower(btrim(guest_email)) = lower(btrim(NEW.email));
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.link_guest_cfp_on_signin() FROM PUBLIC, anon, authenticated;

-- This name sorts after on_auth_user_created, which creates the profile needed
-- by sessions.user_id when Auth inserts an already signed-in user.
CREATE TRIGGER on_auth_user_signed_in_link_cfp
  AFTER INSERT OR UPDATE OF last_sign_in_at ON auth.users
  FOR EACH ROW EXECUTE FUNCTION private.link_guest_cfp_on_signin();

COMMIT;
