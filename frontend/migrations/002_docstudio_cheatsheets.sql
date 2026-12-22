CREATE TABLE IF NOT EXISTS docstudio_cheatsheets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  subject text NOT NULL DEFAULT 'General' CHECK (char_length(subject) BETWEEN 1 AND 80),
  file_name text NOT NULL CHECK (file_name ~* '^[^/\\]{1,200}\.pdf$'),
  mime_type text NOT NULL DEFAULT 'application/pdf' CHECK (mime_type = 'application/pdf'),
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT docstudio_cheatsheets_size_matches CHECK (octet_length(data) = size_bytes)
);

CREATE INDEX IF NOT EXISTS docstudio_cheatsheets_subject_title_idx ON docstudio_cheatsheets (subject, title);
