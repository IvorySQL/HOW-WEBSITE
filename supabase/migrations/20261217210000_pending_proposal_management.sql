BEGIN;

ALTER TABLE public.sessions ADD COLUMN withdrawn_at timestamptz;
ALTER TABLE public.sessions ADD CONSTRAINT withdrawn_proposal_is_pending
  CHECK (withdrawn_at IS NULL OR (status = 'pending' AND publication_status = 'draft'));

-- Preserve the owner's history while hiding withdrawn rows from other accounts,
-- including admins. Admin lists also filter withdrawn rows owned by that admin.
CREATE POLICY "Withdrawn proposals are only visible to their owner" ON public.sessions
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (withdrawn_at IS NULL OR user_id = (SELECT auth.uid()));

CREATE FUNCTION private.guard_proposal_withdrawal()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.withdrawn_at IS NOT NULL THEN RAISE EXCEPTION 'cfp_not_editable' USING ERRCODE = '42501'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.withdrawn_at IS NOT NULL THEN RAISE EXCEPTION 'cfp_not_editable' USING ERRCODE = '42501'; END IF;
  IF NEW.withdrawn_at IS NOT NULL THEN
    IF OLD.status <> 'pending' OR OLD.publication_status <> 'draft'
      OR auth.uid() IS NULL OR OLD.user_id IS DISTINCT FROM auth.uid()
      OR (to_jsonb(NEW) - ARRAY['withdrawn_at','updated_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['withdrawn_at','updated_at']) THEN
      RAISE EXCEPTION 'cfp_not_editable' USING ERRCODE = '42501';
    END IF;
    NEW.withdrawn_at := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_proposal_withdrawal() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_proposal_withdrawal BEFORE INSERT OR UPDATE ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION private.guard_proposal_withdrawal();

CREATE OR REPLACE FUNCTION private.guard_cfp_details_update()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF current_user IN ('postgres','supabase_admin','service_role') OR private.is_admin() THEN RETURN NEW; END IF;
  IF ROW(NEW.title,NEW.title_zh,NEW.abstract,NEW.abstract_zh,NEW.duration,NEW.type,NEW.proposal_details)
    IS NOT DISTINCT FROM ROW(OLD.title,OLD.title_zh,OLD.abstract,OLD.abstract_zh,OLD.duration,OLD.type,OLD.proposal_details) THEN RETURN NEW; END IF;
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

NOTIFY pgrst, 'reload schema';
COMMIT;
