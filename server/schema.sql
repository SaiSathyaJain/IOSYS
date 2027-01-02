-- Inward Table
CREATE TABLE IF NOT EXISTS inward (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sequence_no INTEGER,
    inward_no TEXT UNIQUE NOT NULL,
    means TEXT,
    particulars_from_whom TEXT,
    subject TEXT,
    sign_receipt_datetime TEXT,
    file_reference TEXT,
    assigned_team TEXT,
    assigned_to_email TEXT,
    assignment_instructions TEXT,
    assignment_date TEXT,
    assignment_status TEXT DEFAULT 'Unassigned',
    due_date TEXT,
    completion_date TEXT,
    remarks TEXT,
    lead_received_at TEXT,
    lead_received_by TEXT,
    lead_received_name TEXT,
    team_receipts TEXT,          -- per-team printout receipts (JSON), see migrations/add_team_receipts.sql
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Recycle Bin (soft-deleted inward entries)
CREATE TABLE IF NOT EXISTS inward_deleted (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    original_id             INTEGER,
    sequence_no             INTEGER,
    inward_no               TEXT,
    means                   TEXT,
    particulars_from_whom   TEXT,
    subject                 TEXT,
    sign_receipt_datetime   TEXT,
    file_reference          TEXT,
    assigned_team           TEXT,
    assigned_to_email       TEXT,
    assignment_instructions TEXT,
    assignment_date         TEXT,
    assignment_status       TEXT,
    due_date                TEXT,
    completion_date         TEXT,
    remarks                 TEXT,
    lead_received_at        TEXT,
    lead_received_by        TEXT,
    lead_received_name      TEXT,
    team_receipts           TEXT,
    created_at              TEXT,
    updated_at              TEXT,
    deleted_at              TEXT DEFAULT CURRENT_TIMESTAMP,
    deleted_by              TEXT DEFAULT 'Admin'
);

-- Outward Table
CREATE TABLE IF NOT EXISTS outward (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    outward_no TEXT UNIQUE NOT NULL,
    means TEXT,
    to_whom TEXT,
    subject TEXT,
    sent_by TEXT,
    sign_receipt_datetime TEXT,
    case_closed INTEGER DEFAULT 0,
    file_reference TEXT,
    postal_tariff REAL,
    due_date TEXT,
    linked_inward_id INTEGER,
    created_by_team TEXT,
    team_member_email TEXT,
    remarks TEXT,
    cc TEXT,
    ack_rec TEXT,
    cross_no TEXT,
    receipt_no TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (linked_inward_id) REFERENCES inward(id)
);

-- Notes Table
CREATE TABLE IF NOT EXISTS notes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    note_type   TEXT NOT NULL,
    sl_no       TEXT NOT NULL,
    outward_no  TEXT NOT NULL,
    date        TEXT NOT NULL,
    description TEXT NOT NULL,
    remarks     TEXT,
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Push Subscriptions Table
CREATE TABLE IF NOT EXISTS push_subscriptions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    endpoint    TEXT UNIQUE NOT NULL,
    p256dh      TEXT NOT NULL,
    auth        TEXT NOT NULL,
    team        TEXT,
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Audit Log Table
CREATE TABLE IF NOT EXISTS audit_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    action      TEXT NOT NULL,
    actor       TEXT NOT NULL,
    description TEXT NOT NULL,
    inward_no   TEXT,
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Inbox Queue Table (for Gmail inbox integration review queue)
CREATE TABLE IF NOT EXISTS inbox_queue (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    gmail_message_id TEXT UNIQUE NOT NULL,
    gmail_thread_id  TEXT,
    from_email       TEXT NOT NULL,
    from_name        TEXT,
    subject          TEXT NOT NULL,
    body_preview     TEXT,
    received_at      TEXT NOT NULL,
    ai_from          TEXT,
    ai_means         TEXT DEFAULT 'Email',
    ai_team          TEXT,
    ai_due_date      TEXT,
    ai_remarks       TEXT,
    status           TEXT DEFAULT 'pending',
    inward_id        INTEGER,
    created_at       TEXT DEFAULT CURRENT_TIMESTAMP
);

-- In-App Notifications Table
-- A row is addressed to a person (recipient_email), a team (recipient_team), or both.
CREATE TABLE IF NOT EXISTS notifications (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    type            TEXT NOT NULL,           -- ASSIGNMENT | STATUS | REMARKS | INBOX | SYSTEM
    title           TEXT NOT NULL,
    body            TEXT,
    recipient_email TEXT,
    recipient_team  TEXT,
    inward_no       TEXT,
    entry_id        INTEGER,
    link            TEXT,
    is_read         INTEGER DEFAULT 0,
    created_at      TEXT DEFAULT CURRENT_TIMESTAMP
);

-- IOSYS 2.0 teams. Seed data (the team list, current leads) and the backfill of
-- existing entries are in migrations/iosys2_teams.sql — run it after this file.
CREATE TABLE IF NOT EXISTS teams (
    code        TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    parent_code TEXT,
    assignable  INTEGER NOT NULL DEFAULT 1,
    active      INTEGER NOT NULL DEFAULT 1,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS team_leads (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    team_code  TEXT NOT NULL,
    name       TEXT NOT NULL,
    email      TEXT NOT NULL,
    active     INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (team_code, email)
);

-- One row per (entry, team): that team's own status and printout receipt.
CREATE TABLE IF NOT EXISTS inward_teams (
    inward_id     INTEGER NOT NULL,
    team_code     TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'Pending',
    assigned_at   TEXT,
    completed_at  TEXT,
    receipt_at    TEXT,
    receipt_by    TEXT,
    receipt_name  TEXT,
    received_on   TEXT,
    document_date TEXT,
    PRIMARY KEY (inward_id, team_code)
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_inward_teams_team ON inward_teams(team_code, status);
CREATE INDEX IF NOT EXISTS idx_inward_status ON inward(assignment_status);
CREATE INDEX IF NOT EXISTS idx_inward_assigned_team ON inward(assigned_team);
CREATE INDEX IF NOT EXISTS idx_outward_created_by_team ON outward(created_by_team);
CREATE INDEX IF NOT EXISTS idx_notes_type ON notes(note_type);
CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at);
CREATE INDEX IF NOT EXISTS idx_inbox_queue_status ON inbox_queue(status);
CREATE INDEX IF NOT EXISTS idx_inward_subject ON inward(subject);
CREATE INDEX IF NOT EXISTS idx_inward_particulars ON inward(particulars_from_whom);
CREATE INDEX IF NOT EXISTS idx_outward_to_whom ON outward(to_whom);
CREATE INDEX IF NOT EXISTS idx_outward_subject ON outward(subject);
CREATE INDEX IF NOT EXISTS idx_notifications_email ON notifications(recipient_email, is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_team ON notifications(recipient_team, is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);
