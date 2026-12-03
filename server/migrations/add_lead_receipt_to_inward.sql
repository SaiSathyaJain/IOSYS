-- Team lead confirms the team received an inward entry's physical printout.
-- Run once per database:
--   npx wrangler d1 execute inward-outward-db --remote --file=migrations/add_lead_receipt_to_inward.sql
ALTER TABLE inward ADD COLUMN lead_received_at TEXT;
ALTER TABLE inward ADD COLUMN lead_received_by TEXT;    -- team lead's email
ALTER TABLE inward ADD COLUMN lead_received_name TEXT;  -- team lead's name at the time

-- Recycle bin keeps the receipt so a restored entry doesn't lose it
ALTER TABLE inward_deleted ADD COLUMN lead_received_at TEXT;
ALTER TABLE inward_deleted ADD COLUMN lead_received_by TEXT;
ALTER TABLE inward_deleted ADD COLUMN lead_received_name TEXT;
