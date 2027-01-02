// An inward entry belongs to one or more teams through inward_teams, one row per
// team holding that team's status and printout receipt.
//
// inward.assigned_team / assignment_status / completion_date / team_receipts are
// a summary of those rows, rewritten by legacySyncStmt() after every change, so
// the current UI, reports and the chatbot keep reading the old columns.

import { toCamelCase } from './caseConverter.js';
import { ALL_TEAM } from './teams.js';

// Extra SELECT column carrying an entry's team rows as JSON (parsed by decorateEntry).
export const TEAMS_JSON_SQL = `(
    SELECT json_group_array(json_object(
        'team', it.team_code, 'status', it.status,
        'assignedAt', it.assigned_at, 'completedAt', it.completed_at,
        'receiptAt', it.receipt_at, 'receiptBy', it.receipt_by, 'receiptName', it.receipt_name,
        'receivedOn', it.received_on, 'documentDate', it.document_date))
    FROM inward_teams it WHERE it.inward_id = inward.id
) AS teams_json`;

// SQL condition: entry belongs to team ? (binds the team code).
export const IN_TEAM_SQL = 'id IN (SELECT inward_id FROM inward_teams WHERE team_code = ?)';

// SQL condition: entry's status for team ? is one of n statuses (binds team, then statuses).
export const teamStatusSql = (n) =>
    `id IN (SELECT inward_id FROM inward_teams WHERE team_code = ? AND status IN (${Array(n).fill('?').join(', ')}))`;

// DB row (with teams_json) → API entry. Adds `teams`:
//   [{ team, status, assignedAt, completedAt, receipt: { at, by, name, receivedOn, documentDate } | null }]
// When `team` is given (a team portal asking), assignmentStatus / completionDate
// are that team's own, so a shared entry shows each team its own progress.
export function decorateEntry(row, team) {
    if (!row) return row;
    const { teams_json: teamsJson, ...rest } = row;
    let raw = [];
    try { raw = JSON.parse(teamsJson || '[]'); } catch { raw = []; }
    const teams = raw.map(t => ({
        team: t.team,
        status: t.status,
        assignedAt: t.assignedAt || null,
        completedAt: t.completedAt || null,
        receipt: t.receiptAt
            ? { at: t.receiptAt, by: t.receiptBy, name: t.receiptName, receivedOn: t.receivedOn || null, documentDate: t.documentDate || null }
            : null,
    })).sort((a, b) => a.team.localeCompare(b.team, undefined, { numeric: true }));

    const entry = toCamelCase(rest);
    entry.teams = teams;
    if (team) {
        const mine = teams.find(t => t.team === team);
        if (mine) {
            entry.assignmentStatus = mine.status;
            entry.completionDate = mine.completedAt;
        }
    }
    return entry;
}

// Entries by id, decorated, in the order given.
export async function fetchEntries(db, ids, team) {
    const list = [...new Set(ids.map(Number).filter(Boolean))];
    const out = new Map();
    // D1 allows 100 bound parameters per statement.
    for (let i = 0; i < list.length; i += 90) {
        const chunk = list.slice(i, i + 90);
        const { results = [] } = await db.prepare(
            `SELECT *, ${TEAMS_JSON_SQL} FROM inward WHERE id IN (${chunk.map(() => '?').join(', ')})`
        ).bind(...chunk).all();
        results.forEach(r => out.set(r.id, decorateEntry(r, team)));
    }
    return list.map(id => out.get(id)).filter(Boolean);
}

export async function fetchEntry(db, id, team) {
    return (await fetchEntries(db, [id], team))[0] || null;
}

// The team codes an entry currently belongs to.
export async function entryTeamCodes(db, id) {
    const { results = [] } = await db.prepare(
        'SELECT team_code FROM inward_teams WHERE inward_id = ? ORDER BY team_code'
    ).bind(id).all();
    return results.map(r => r.team_code);
}

// Statements that make an entry belong to exactly `codes`. Teams that stay keep
// their status and receipt; new teams start Pending; removed teams' rows (and
// receipts) go. Run them in one db.batch() together with legacySyncStmt().
export function setTeamsStmts(db, id, codes, assignedAt = new Date().toISOString()) {
    const stmts = [
        db.prepare(
            `DELETE FROM inward_teams WHERE inward_id = ?${codes.length ? ` AND team_code NOT IN (${codes.map(() => '?').join(', ')})` : ''}`
        ).bind(id, ...codes),
    ];
    for (const code of codes) {
        stmts.push(db.prepare(
            "INSERT OR IGNORE INTO inward_teams (inward_id, team_code, status, assigned_at) VALUES (?, ?, 'Pending', ?)"
        ).bind(id, code, assignedAt));
    }
    return stmts;
}

// Rewrites the entry's summary columns from its inward_teams rows:
//   assigned_team      one team's code, 'All Team' for exactly UPAS + DPAS, else "A, B"
//   assignment_status  Completed when every team is, In Progress if any team is, else Pending
//   completion_date    latest team completion once all are done
//   team_receipts      {"UPAS": {at, by, name, receivedOn, documentDate}, ...}
export function legacySyncStmt(db, id) {
    return db.prepare(`
        UPDATE inward SET
            assigned_team = (
                SELECT CASE
                    WHEN COUNT(*) = 0 THEN NULL
                    WHEN COUNT(*) = 1 THEN MIN(team_code)
                    WHEN COUNT(*) = 2 AND MIN(team_code) = 'DPAS' AND MAX(team_code) = 'UPAS' THEN '${ALL_TEAM}'
                    ELSE (SELECT group_concat(team_code, ', ') FROM (SELECT team_code FROM inward_teams WHERE inward_id = ?1 ORDER BY team_code))
                END FROM inward_teams WHERE inward_id = ?1),
            assignment_status = (
                SELECT CASE
                    WHEN COUNT(*) = 0 THEN 'Unassigned'
                    WHEN SUM(status = 'Completed') = COUNT(*) THEN 'Completed'
                    WHEN SUM(status = 'In Progress') > 0 THEN 'In Progress'
                    ELSE 'Pending'
                END FROM inward_teams WHERE inward_id = ?1),
            completion_date = (
                SELECT CASE WHEN COUNT(*) > 0 AND SUM(status = 'Completed') = COUNT(*) THEN MAX(completed_at) END
                FROM inward_teams WHERE inward_id = ?1),
            team_receipts = (
                SELECT CASE WHEN COUNT(*) = 0 THEN NULL ELSE json_group_object(team_code, json_object(
                    'at', receipt_at, 'by', receipt_by, 'name', receipt_name,
                    'receivedOn', received_on, 'documentDate', document_date)) END
                FROM inward_teams WHERE inward_id = ?1 AND receipt_at IS NOT NULL),
            updated_at = ?2
        WHERE id = ?1
    `).bind(Number(id), new Date().toISOString());
}

// An entry's team rows as JSON, for the recycle bin.
export async function teamsSnapshot(db, id) {
    const { results = [] } = await db.prepare('SELECT * FROM inward_teams WHERE inward_id = ?').bind(id).all();
    return JSON.stringify(results.map(({ inward_id, ...r }) => r));
}

// Statements that recreate team rows from a recycle-bin snapshot. Older bin
// entries have no snapshot, so their legacy assigned_team is used instead.
export function restoreTeamsStmts(db, newId, snapshotJson, legacyTeam, legacyStatus) {
    let rows = [];
    try { rows = JSON.parse(snapshotJson || 'null') || []; } catch { rows = []; }
    if (!rows.length && legacyTeam && legacyTeam !== 'null') {
        const codes = legacyTeam === ALL_TEAM ? ['UPAS', 'DPAS'] : legacyTeam.split(',').map(s => s.trim()).filter(Boolean);
        const status = ['Pending', 'In Progress', 'Completed'].includes(legacyStatus) ? legacyStatus : 'Pending';
        rows = codes.map(team_code => ({ team_code, status }));
    }
    return rows.map(r => db.prepare(`
        INSERT OR IGNORE INTO inward_teams (
            inward_id, team_code, status, assigned_at, completed_at,
            receipt_at, receipt_by, receipt_name, received_on, document_date
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
        newId, r.team_code, r.status || 'Pending', r.assigned_at ?? null, r.completed_at ?? null,
        r.receipt_at ?? null, r.receipt_by ?? null, r.receipt_name ?? null, r.received_on ?? null, r.document_date ?? null
    ));
}
