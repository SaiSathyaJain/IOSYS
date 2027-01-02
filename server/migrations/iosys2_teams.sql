-- IOSYS 2.0, stage 1: teams become data, and an entry can belong to several
-- teams, each with its own status and printout receipt.
--
--   teams         the team list (UPAS 1/2/3 sit under UPAS)
--   team_leads    who can mark printouts received for a team
--   inward_teams  one row per (entry, team): that team's status and receipt
--
-- inward.assigned_team / assignment_status / team_receipts are kept and kept in
-- sync by the server (see utils/inwardTeams.js), so the current UI and reports
-- keep working. Safe to re-run.

CREATE TABLE IF NOT EXISTS teams (
    code        TEXT PRIMARY KEY,            -- 'UPAS 1'; also what inward_teams / outward store
    name        TEXT NOT NULL,               -- display name
    parent_code TEXT,                        -- 'UPAS' for UPAS 1/2/3
    assignable  INTEGER NOT NULL DEFAULT 1,  -- 0 = keeps its old entries, gets no new ones
    active      INTEGER NOT NULL DEFAULT 1,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS team_leads (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    team_code  TEXT NOT NULL,
    name       TEXT NOT NULL,
    email      TEXT NOT NULL,                -- stored lower-case
    active     INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (team_code, email)
);

CREATE TABLE IF NOT EXISTS inward_teams (
    inward_id     INTEGER NOT NULL,
    team_code     TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'Pending',   -- Pending | In Progress | Completed
    assigned_at   TEXT,
    completed_at  TEXT,
    receipt_at    TEXT,                               -- printout receipt (NULL = not received)
    receipt_by    TEXT,
    receipt_name  TEXT,
    received_on   TEXT,                               -- YYYY-MM-DD (IST)
    document_date TEXT,                               -- YYYY-MM-DD
    PRIMARY KEY (inward_id, team_code)
);
CREATE INDEX IF NOT EXISTS idx_inward_teams_team ON inward_teams(team_code, status);

-- Teams. UPAS stays assignable until the 2.0 switch-over so the current UI keeps
-- working; at switch-over it becomes "UPAS (earlier entries)" with assignable = 0.
INSERT OR IGNORE INTO teams (code, name, parent_code, assignable, sort_order) VALUES
    ('UPAS',       'UPAS',       NULL,   1, 10),
    ('UPAS 1',     'UPAS 1',     'UPAS', 1, 11),
    ('UPAS 2',     'UPAS 2',     'UPAS', 1, 12),
    ('UPAS 3',     'UPAS 3',     'UPAS', 1, 13),
    ('DPAS',       'DPAS',       NULL,   1, 20),
    ('Digilocker', 'Digilocker', NULL,   1, 30),
    ('UMS',        'UMS',        NULL,   1, 40),
    ('CFAS',       'CFAS',       NULL,   1, 50);

-- Current leads (previously hard-coded in utils/teams.js). New teams get theirs later.
INSERT OR IGNORE INTO team_leads (team_code, name, email) VALUES
    ('UPAS', 'Sri Vemula Ajay Kumar', 'vemulaajaykumar@sssihl.edu.in'),
    ('DPAS', 'Sri P Chandra Sekhar',  'pchandrasekhar@sssihl.edu.in'),
    ('DPAS', 'Sri K Shanmukha Rao',   'shanmukharaok@sssihl.edu.in');

-- One row per team an existing entry belongs to. "All Team" = UPAS + DPAS.
-- Status and completion date are copied from the entry; each team's receipt
-- comes from its key in team_receipts.
INSERT OR IGNORE INTO inward_teams (
    inward_id, team_code, status, assigned_at, completed_at,
    receipt_at, receipt_by, receipt_name, received_on, document_date
)
SELECT
    i.id, t.code,
    CASE WHEN i.assignment_status IN ('Pending', 'In Progress', 'Completed') THEN i.assignment_status ELSE 'Pending' END,
    i.assignment_date,
    CASE WHEN i.assignment_status = 'Completed' THEN i.completion_date END,
    json_extract(i.team_receipts, '$."' || t.code || '".at'),
    json_extract(i.team_receipts, '$."' || t.code || '".by'),
    json_extract(i.team_receipts, '$."' || t.code || '".name'),
    json_extract(i.team_receipts, '$."' || t.code || '".receivedOn'),
    json_extract(i.team_receipts, '$."' || t.code || '".documentDate')
FROM inward i
JOIN (SELECT 'UPAS' AS code UNION ALL SELECT 'DPAS') t
  ON i.assigned_team = t.code OR i.assigned_team = 'All Team';

-- Recycle bin keeps an entry's team rows (JSON) so a restore brings them back.
-- (Run once: SQLite has no ADD COLUMN IF NOT EXISTS; re-running this line errors harmlessly.)
ALTER TABLE inward_deleted ADD COLUMN teams_json TEXT;
