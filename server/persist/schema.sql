-- PackOut durable claim tables (PR 1). Applied on store open.
-- Replay without a database still uses process memory.

CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  legal_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  company_id TEXT REFERENCES companies(id),
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  job_type TEXT NOT NULL,
  human_job_number TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  created_by TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  kind TEXT NOT NULL,
  photo_type TEXT,
  storage_key TEXT,
  content_type TEXT,
  sha256 TEXT,
  bytes BYTEA,
  captured_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS intake_records (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  message_id TEXT NOT NULL UNIQUE,
  received_at TIMESTAMPTZ NOT NULL,
  raw_text TEXT NOT NULL DEFAULT '',
  parsed JSONB NOT NULL DEFAULT '{}'::jsonb,
  clock_started_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS preferred_contact (
  job_id TEXT PRIMARY KEY REFERENCES jobs(id),
  method TEXT NOT NULL CHECK (method IN ('call', 'text', 'email')),
  flagged_text_unproven BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS consent_records (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  kind TEXT NOT NULL,
  who_consented TEXT NOT NULL,
  phone TEXT,
  consented_at TIMESTAMPTZ NOT NULL,
  method TEXT NOT NULL,
  words TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS direct_pay_documents (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id),
  status TEXT NOT NULL,
  title TEXT NOT NULL,
  version TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS direct_pay_signers (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES direct_pay_documents(id),
  role TEXT NOT NULL,
  name TEXT NOT NULL,
  signed_at TIMESTAMPTZ NOT NULL,
  signature JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS direct_pay_waivers (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id),
  decided_by TEXT NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL,
  reason TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  approved_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS packing_records (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  box_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (job_id, box_id)
);

CREATE TABLE IF NOT EXISTS portal_links (
  token TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  company_id TEXT,
  role TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS share_links (
  token TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  created_at TIMESTAMPTZ NOT NULL,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  claim_label TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS spend_log (
  id TEXT PRIMARY KEY,
  job_id TEXT REFERENCES jobs(id),
  recorded_at TIMESTAMPTZ NOT NULL,
  cost_usd NUMERIC NOT NULL,
  feature TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS packback_boxes (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  box_id TEXT NOT NULL,
  current_status TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (job_id, box_id)
);

CREATE TABLE IF NOT EXISTS packback_stage_photos (
  id TEXT PRIMARY KEY,
  box_row_id TEXT NOT NULL REFERENCES packback_boxes(id),
  stage TEXT NOT NULL,
  photo_id TEXT NOT NULL REFERENCES photos(id),
  advanced_at TIMESTAMPTZ NOT NULL,
  advanced_by TEXT
);

CREATE TABLE IF NOT EXISTS packback_signatures (
  id TEXT PRIMARY KEY,
  box_row_id TEXT NOT NULL REFERENCES packback_boxes(id),
  kind TEXT NOT NULL CHECK (kind IN ('delivery', 'close')),
  signer TEXT NOT NULL,
  signed_at TIMESTAMPTZ NOT NULL,
  method TEXT,
  status TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS final_signoffs (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id),
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  required_signers TEXT[] NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS final_signoff_signers (
  id TEXT PRIMARY KEY,
  signoff_id TEXT NOT NULL REFERENCES final_signoffs(id),
  role TEXT NOT NULL,
  name TEXT NOT NULL,
  signed_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS inventory_lines (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  line_id TEXT NOT NULL,
  body JSONB NOT NULL,
  status TEXT,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE (job_id, line_id)
);

CREATE TABLE IF NOT EXISTS review_snapshots (
  job_id TEXT PRIMARY KEY REFERENCES jobs(id),
  snapshot JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS job_exterior (
  job_id TEXT PRIMARY KEY REFERENCES jobs(id),
  verification JSONB NOT NULL,
  photos JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS portal_uploads (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  job_id TEXT,
  payload JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS portal_audit (
  id TEXT PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL,
  token TEXT NOT NULL,
  payload JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS company_members (
  user_id TEXT NOT NULL REFERENCES users(id),
  company_id TEXT NOT NULL REFERENCES companies(id),
  role TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (user_id, company_id)
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  company_id TEXT NOT NULL REFERENCES companies(id),
  role TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_otp (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS job_confirmations (
  job_id TEXT PRIMARY KEY REFERENCES jobs(id),
  human_job_number TEXT,
  confirmation_one_at TIMESTAMPTZ,
  confirmation_two_at TIMESTAMPTZ,
  confirmation_three_at TIMESTAMPTZ,
  clock_started_at TIMESTAMPTZ,
  sla_clock_started_at TIMESTAMPTZ,
  past_sla INTEGER NOT NULL DEFAULT 0,
  assigned_at TIMESTAMPTZ,
  inspection_set_at TIMESTAMPTZ,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS contact_attempts (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  to_address TEXT,
  error TEXT,
  attempted_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS invoices (
  job_id TEXT PRIMARY KEY REFERENCES jobs(id),
  recorded_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS review_sessions (
  sid TEXT PRIMARY KEY,
  job_id TEXT,
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL
);
