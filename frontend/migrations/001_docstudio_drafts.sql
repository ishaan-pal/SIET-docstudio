CREATE TABLE IF NOT EXISTS docstudio_drafts (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{22}$'),
  owner_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('project-report', 'seminar-report', 'synopsis', 'practical-file')),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  CONSTRAINT docstudio_drafts_payload_object CHECK (jsonb_typeof(payload) = 'object'),
  CONSTRAINT docstudio_drafts_payload_identity CHECK (payload->>'id' = id AND payload->>'ownerId' = owner_id AND payload->>'kind' = kind),
  CONSTRAINT docstudio_drafts_payload_version CHECK (payload->>'version' = version::text)
);

CREATE INDEX IF NOT EXISTS docstudio_drafts_owner_id_idx ON docstudio_drafts (owner_id);
CREATE INDEX IF NOT EXISTS docstudio_drafts_updated_at_idx ON docstudio_drafts (updated_at DESC);
