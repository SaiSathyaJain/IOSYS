-- Per-team printout receipts.
--
-- An "All Team" entry belongs to both UPAS and DPAS, but there was a single
-- receipt per entry (lead_received_*), so one lead confirming marked it
-- received in both portals. team_receipts holds one receipt per team:
--   {"UPAS": {"at": "<ISO>", "by": "<email>", "name": "<display name>"}, "DPAS": {...}}
-- The old lead_received_* columns are kept (no longer written) for history.

ALTER TABLE inward ADD COLUMN team_receipts TEXT;
ALTER TABLE inward_deleted ADD COLUMN team_receipts TEXT;

-- Carry existing receipts over under the confirming lead's own team.
UPDATE inward SET team_receipts = json_object(
    CASE lead_received_by
        WHEN 'vemulaajaykumar@sssihl.edu.in' THEN 'UPAS'
        WHEN 'pchandrasekhar@sssihl.edu.in'  THEN 'DPAS'
        WHEN 'shanmukharaok@sssihl.edu.in'   THEN 'DPAS'
    END,
    json_object('at', lead_received_at, 'by', lead_received_by, 'name', lead_received_name)
)
WHERE lead_received_by IN ('vemulaajaykumar@sssihl.edu.in', 'pchandrasekhar@sssihl.edu.in', 'shanmukharaok@sssihl.edu.in');

UPDATE inward_deleted SET team_receipts = json_object(
    CASE lead_received_by
        WHEN 'vemulaajaykumar@sssihl.edu.in' THEN 'UPAS'
        WHEN 'pchandrasekhar@sssihl.edu.in'  THEN 'DPAS'
        WHEN 'shanmukharaok@sssihl.edu.in'   THEN 'DPAS'
    END,
    json_object('at', lead_received_at, 'by', lead_received_by, 'name', lead_received_name)
)
WHERE lead_received_by IN ('vemulaajaykumar@sssihl.edu.in', 'pchandrasekhar@sssihl.edu.in', 'shanmukharaok@sssihl.edu.in');
