-- Profile picture for students and faculty. The browser resizes the image to a
-- small JPEG data URL before upload, so it is safe to keep in the profile row.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_url TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_avatar_size_check') THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_avatar_size_check
      CHECK (avatar_url IS NULL OR length(avatar_url) <= 400000);
  END IF;
END $$;
