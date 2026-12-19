BEGIN;

  -- Create a profile whenever Supabase Auth creates an account.
  CREATE OR REPLACE FUNCTION public.handle_new_user()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
  AS $$
  BEGIN
    INSERT INTO public.profiles (id, full_name, role)
    VALUES (
      NEW.id,
      COALESCE(
        NULLIF(btrim(NEW.raw_user_meta_data->>'full_name'), ''),
        NEW.email,
        'User'
      ),
      'user'
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
  END;
  $$;

  REVOKE ALL ON FUNCTION public.handle_new_user()
  FROM PUBLIC, anon, authenticated;

  -- Runs before on_auth_user_signed_in_link_cfp for INSERT events.
  DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

  CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

  -- Repair existing accounts without changing existing profiles or roles.
  INSERT INTO public.profiles (id, full_name, role)
  SELECT
    u.id,
    COALESCE(
      NULLIF(btrim(u.raw_user_meta_data->>'full_name'), ''),
      u.email,
      'User'
    ),
    'user'
  FROM auth.users AS u
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = u.id
  )
  ON CONFLICT (id) DO NOTHING;

  COMMIT;
