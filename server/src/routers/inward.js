import { Hono } from 'hono';
import { toCamelCase } from '../utils/caseConverter.js';
import { sendTeamPushNotifications } from '../services/webPush.js';
import { notify, notifyMany, teamLink, adminEmail } from '../services/inAppNotify.js';
import { teamLabel, teamSlug, resolveAssignment, leadTeamsForEmail } from '../utils/teams.js';
import {
    TEAMS_JSON_SQL, IN_TEAM_SQL, teamStatusSql, decorateEntry, fetchEntry, fetchEntries,
    entryTeamCodes, setTeamsStmts, legacySyncStmt, teamsSnapshot, restoreTeamsStmts,
} from '../utils/inwardTeams.js';
import { verifyGoogleIdToken } from '../services/googleAuth.js';
import { isReceiptTracked } from '../utils/receipt.js';
import { nextInwardNo, nextInwardSeq, nextSequenceNo, assignManualInwardNo } from '../utils/inwardNumber.js';
import { isValidDay, isRealDay, istDayOf, dmy, istDaySql } from '../utils/dateRange.js';

export const inwardRouter = new Hono();

const STATUSES = ['Pending', 'In Progress', 'Completed'];

const audit = (db, action, actor, description, inwardNo) => db.prepare(
    'INSERT INTO audit_log (action, actor, description, inward_no) VALUES (?, ?, ?, ?)'
).bind(action, actor, description, inwardNo);

// In-app + push notifications for teams that just got an entry.
function notifyAssigned(c, teams, { id, inwardNo, subject, from }) {
    if (!teams.length) return Promise.resolve();
    c.executionCtx.waitUntil(Promise.allSettled(teams.map(team =>
        sendTeamPushNotifications(c.env, c.env.DB, team, {
            title: `New Assignment — ${team} Team`,
            body: `${inwardNo}: ${(subject || '').slice(0, 60)}`,
            url: `https://iosys.pages.dev/team/${teamSlug(team)}`,
        }).catch(err => console.error('Push notification failed:', err))
    )));
    return notifyMany(c.env.DB, teams.map(team => ({
        type: 'ASSIGNMENT',
        title: `New assignment — ${inwardNo}`,
        body: subject || from || 'A new entry has been assigned to your team.',
        recipientTeam: team,
        inwardNo, entryId: Number(id), link: teamLink(team),
    })));
}

// Get all inward entries.
// With ?team=X only that team's entries, and `status` filters on that team's own
// status (a shared entry can be Completed for one team and Pending for another).
inwardRouter.get('/', async (c) => {
    try {
        const { search, status, team, dateFrom, dateTo, date, page, limit, manualOnly, order } = c.req.query();
        const dir = order === 'desc' ? 'DESC' : 'ASC'; // ?order=desc → newest first
        const forTeam = team && team !== 'all' ? team : null;
        let where = ' WHERE 1=1';
        const params = [];

        if (search) {
            where += ' AND (inward_no LIKE ? OR subject LIKE ? OR particulars_from_whom LIKE ?)';
            const term = `%${search}%`;
            params.push(term, term, term);
        }
        if (manualOnly === '1' || manualOnly === 'true') {
            where += " AND means IN ('Post', 'Hand Delivery', 'Courier')";
        }
        // One status, or several comma-separated ("Pending,In Progress")
        const statuses = status && status !== 'all' ? status.split(',').map(s => s.trim()).filter(Boolean) : [];
        if (forTeam && statuses.length) {
            where += ` AND ${teamStatusSql(statuses.length)}`;
            params.push(forTeam, ...statuses);
        } else if (forTeam) {
            where += ` AND ${IN_TEAM_SQL}`;
            params.push(forTeam);
        } else if (statuses.length) {
            where += ` AND assignment_status IN (${statuses.map(() => '?').join(', ')})`;
            params.push(...statuses);
        }
        if (dateFrom) {
            where += ' AND sign_receipt_datetime >= ?';
            params.push(dateFrom);
        }
        if (dateTo) {
            // A full timestamp is used as-is (2.0 sends the end of the IST day);
            // a bare date means the end of that day.
            let end = new Date(dateTo);
            if (!String(dateTo).includes('T')) end.setHours(23, 59, 59, 999);
            if (!isNaN(end)) {
                where += ' AND sign_receipt_datetime <= ?';
                params.push(end.toISOString());
            }
        }
        // Single IST calendar day (team portal date filter)
        if (isValidDay(date)) {
            where += ` AND ${istDaySql('sign_receipt_datetime')}`;
            params.push(date);
        }

        const decorate = (rows) => rows.map(r => decorateEntry(r, forTeam));

        if (page) {
            const lim = Math.min(parseInt(limit) || 20, 100);
            const pageNum = Math.max(1, parseInt(page) || 1);
            const offset = (pageNum - 1) * lim;

            const countResult = await c.env.DB.prepare(`SELECT COUNT(*) as count FROM inward${where}`).bind(...params).first();
            const total = countResult?.count || 0;

            const { results } = await c.env.DB.prepare(
                `SELECT *, ${TEAMS_JSON_SQL} FROM inward${where} ORDER BY id ${dir} LIMIT ? OFFSET ?`
            ).bind(...params, lim, offset).all();

            return c.json({
                success: true,
                entries: decorate(results),
                total,
                page: pageNum,
                totalPages: Math.max(1, Math.ceil(total / lim))
            });
        }

        const { results } = await c.env.DB.prepare(
            `SELECT *, ${TEAMS_JSON_SQL} FROM inward${where} ORDER BY id ${dir}`
        ).bind(...params).all();
        return c.json({ success: true, entries: decorate(results) });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Get all recycle bin entries — must be before /:id to avoid route conflict
inwardRouter.get('/deleted/all', async (c) => {
    try {
        const { results } = await c.env.DB.prepare(
            'SELECT * FROM inward_deleted ORDER BY deleted_at DESC'
        ).all();
        return c.json({ success: true, entries: toCamelCase(results) });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Restore entry from recycle bin — must be before /:id
inwardRouter.post('/deleted/:id/restore', async (c) => {
    try {
        const id = c.req.param('id');
        const deleted = await c.env.DB.prepare(
            'SELECT * FROM inward_deleted WHERE id = ?'
        ).bind(id).first();

        if (!deleted) {
            return c.json({ success: false, message: 'Entry not found in recycle bin' }, 404);
        }

        // Check for inward_no conflict
        const conflict = await c.env.DB.prepare(
            'SELECT id FROM inward WHERE inward_no = ?'
        ).bind(deleted.inward_no).first();
        if (conflict) {
            return c.json({ success: false, message: `Cannot restore: inward number ${deleted.inward_no} already exists in the register` }, 409);
        }

        const restored = await c.env.DB.prepare(`
            INSERT INTO inward (
                sequence_no, inward_no, means, particulars_from_whom, subject,
                sign_receipt_datetime, file_reference, assigned_team, assigned_to_email,
                assignment_instructions, assignment_date, assignment_status, due_date,
                completion_date, remarks, lead_received_at, lead_received_by, lead_received_name,
                team_receipts, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id
        `).bind(
            deleted.sequence_no ?? null, deleted.inward_no, deleted.means, deleted.particulars_from_whom, deleted.subject,
            deleted.sign_receipt_datetime, deleted.file_reference, deleted.assigned_team, deleted.assigned_to_email,
            deleted.assignment_instructions, deleted.assignment_date, deleted.assignment_status, deleted.due_date,
            deleted.completion_date, deleted.remarks,
            deleted.lead_received_at ?? null, deleted.lead_received_by ?? null, deleted.lead_received_name ?? null,
            deleted.team_receipts ?? null, deleted.created_at, deleted.updated_at
        ).first();

        const teamStmts = restoreTeamsStmts(c.env.DB, restored.id, deleted.teams_json, deleted.assigned_team, deleted.assignment_status);
        await c.env.DB.batch([
            ...teamStmts,
            ...(teamStmts.length ? [legacySyncStmt(c.env.DB, restored.id)] : []),
            c.env.DB.prepare('DELETE FROM inward_deleted WHERE id = ?').bind(id),
            audit(c.env.DB, 'ENTRY_RESTORED', 'Admin', `Admin restored ${deleted.inward_no} from recycle bin`, deleted.inward_no),
        ]);

        return c.json({ success: true, message: 'Entry restored successfully' });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Permanently delete from recycle bin — must be before /:id
inwardRouter.delete('/deleted/:id', async (c) => {
    try {
        const id = c.req.param('id');
        const deleted = await c.env.DB.prepare(
            'SELECT inward_no FROM inward_deleted WHERE id = ?'
        ).bind(id).first();

        if (!deleted) {
            return c.json({ success: false, message: 'Entry not found in recycle bin' }, 404);
        }

        await c.env.DB.batch([
            c.env.DB.prepare('DELETE FROM inward_deleted WHERE id = ?').bind(id),
            audit(c.env.DB, 'ENTRY_PERM_DELETED', 'Admin', `Admin permanently deleted ${deleted.inward_no}`, deleted.inward_no),
        ]);

        return c.json({ success: true, message: 'Entry permanently deleted' });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Get next suggested inward number (for manual means pre-fill)
inwardRouter.get('/next-no', async (c) => {
    try {
        // Same source as the number actually assigned on create (live + recycle bin)
        return c.json({ success: true, nextNo: await nextInwardSeq(c.env.DB) });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Get single inward entry (?team=X shows that team's own status)
inwardRouter.get('/:id', async (c) => {
    try {
        const entry = await fetchEntry(c.env.DB, c.req.param('id'), c.req.query('team'));
        if (!entry) {
            return c.json({ success: false, message: 'Entry not found' }, 404);
        }
        return c.json({ success: true, entry });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Create new inward entry.
// Teams come as `teams: ['UPAS 1', 'DPAS']`, or the legacy `assignedTeam` string.
inwardRouter.post('/', async (c) => {
    try {
        const body = await c.req.json();
        const {
            means, inwardNo: manualInwardNo, particularsFromWhom, subject,
            signReceiptDateTime, fileReference,
            assignmentInstructions, dueDate, remarks
        } = body;

        // Every entry must go to at least one team — unassigned entries never reach any portal.
        const assignment = await resolveAssignment(c.env.DB, body);
        if (assignment.error) {
            return c.json({ success: false, code: 'TEAM_REQUIRED', message: assignment.error }, 400);
        }
        const teams = assignment.teams;

        const MANUAL_MEANS = ['Post', 'Hand Delivery', 'Courier'];

        let inwardNo;
        if (MANUAL_MEANS.includes(means) && manualInwardNo?.trim()) {
            // Admin chose the date and optional suffix; the NNNN part is always
            // assigned by the server (the form shows it read-only as a preview).
            inwardNo = await assignManualInwardNo(c.env.DB, manualInwardNo)
                || manualInwardNo.trim(); // unrecognised shape — keep as entered
        } else if (MANUAL_MEANS.includes(means)) {
            // Manual means but no number given — placeholder; uses id after insert (no sequence consumed)
            inwardNo = null;
        } else {
            // Auto-generate: INW/DD/MM/YYYY-0000 for Email etc.
            inwardNo = await nextInwardNo(c.env.DB, signReceiptDateTime);
        }

        const assignmentDate = new Date().toISOString();

        // sequence_no only counts real entries (not NOINW placeholders)
        const isNoinw = inwardNo === null;
        const nextSeq = isNoinw ? null : await nextSequenceNo(c.env.DB);

        // Insert with a temporary placeholder for NOINW — updated with the real id after insert
        const tempInwardNo = isNoinw ? `NOINW-TEMP-${Date.now()}` : inwardNo;
        const result = await c.env.DB.prepare(`
            INSERT INTO inward (
                sequence_no, inward_no, means, particulars_from_whom, subject,
                sign_receipt_datetime, file_reference,
                assignment_instructions, assignment_date,
                assignment_status, due_date, remarks
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?) RETURNING id
        `).bind(
            nextSeq, tempInwardNo, means, particularsFromWhom, subject,
            signReceiptDateTime, fileReference || '',
            assignmentInstructions || '', assignmentDate,
            dueDate || null, remarks || ''
        ).first();
        const id = result.id;
        if (isNoinw) inwardNo = `NOINW-${id}`;

        await c.env.DB.batch([
            ...(isNoinw ? [c.env.DB.prepare('UPDATE inward SET inward_no = ? WHERE id = ?').bind(inwardNo, id)] : []),
            ...setTeamsStmts(c.env.DB, id, teams, assignmentDate),
            legacySyncStmt(c.env.DB, id),
            audit(c.env.DB, 'ENTRY_CREATED', 'Admin', `Admin created inward entry ${inwardNo} for ${teamLabel(teams)}`, inwardNo),
        ]);

        // Auto-clear any pending inbox_queue item with matching subject
        if (subject) {
            await c.env.DB.prepare(
                "UPDATE inbox_queue SET status = 'accepted', inward_id = ? WHERE status = 'pending' AND LOWER(subject) = LOWER(?)"
            ).bind(id, subject).run();
        }

        await notifyAssigned(c, teams, { id, inwardNo, subject, from: particularsFromWhom });

        return c.json({ success: true, message: 'Inward entry created successfully', id, inwardNo });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Assign / reassign an entry to one or more teams.
// Teams that stay keep their status and printout receipt; newly added teams start
// Pending and are notified; removed teams' rows (and receipts) are dropped.
inwardRouter.put('/:id/assign', async (c) => {
    try {
        const id = c.req.param('id');
        const body = await c.req.json();
        const { subject, assignmentInstructions, dueDate, inwardNo } = body;

        const existing = await c.env.DB.prepare('SELECT * FROM inward WHERE id = ?').bind(id).first();
        if (!existing) {
            return c.json({ success: false, message: 'Entry not found' }, 404);
        }

        const assignment = await resolveAssignment(c.env.DB, body);
        if (assignment.error) {
            return c.json({ success: false, code: 'TEAM_REQUIRED', message: assignment.error }, 400);
        }
        const teams = assignment.teams;

        // If admin changed the inward number, validate uniqueness first
        const trimmedInwardNo = inwardNo?.trim();
        if (trimmedInwardNo && trimmedInwardNo !== existing.inward_no) {
            const conflict = await c.env.DB.prepare(
                'SELECT id FROM inward WHERE inward_no = ? AND id != ?'
            ).bind(trimmedInwardNo, id).first();
            if (conflict) {
                return c.json({ success: false, message: `Inward number ${trimmedInwardNo} is already in use` }, 409);
            }
        }
        const finalInwardNo = trimmedInwardNo || existing.inward_no;

        const before = await entryTeamCodes(c.env.DB, id);
        const added = teams.filter(t => !before.includes(t));
        const assignmentDate = new Date().toISOString();

        const inwardNoChangeNote = finalInwardNo !== existing.inward_no
            ? ` (renumbered from ${existing.inward_no} to ${finalInwardNo})`
            : '';
        await c.env.DB.batch([
            c.env.DB.prepare(`
                UPDATE inward SET
                    inward_no = ?, subject = COALESCE(?, subject),
                    assignment_instructions = ?, assignment_date = ?, due_date = ?
                WHERE id = ?
            `).bind(finalInwardNo, subject || null,
                'assignmentInstructions' in body ? (assignmentInstructions || '') : existing.assignment_instructions,
                assignmentDate,
                'dueDate' in body ? (dueDate || null) : existing.due_date, id),
            ...setTeamsStmts(c.env.DB, id, teams, assignmentDate),
            legacySyncStmt(c.env.DB, id),
            audit(c.env.DB, 'ENTRY_ASSIGNED', 'Admin', `Admin assigned ${finalInwardNo} to ${teamLabel(teams)}${inwardNoChangeNote}`, finalInwardNo),
        ]);

        await notifyAssigned(c, added, {
            id, inwardNo: finalInwardNo,
            subject: subject || existing.subject, from: existing.particulars_from_whom,
        });

        return c.json({ success: true, message: `Entry assigned to ${teamLabel(teams)}.` });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// ── Printout receipts ──────────────────────────────────────────────────────
// A team lead confirms (or withdraws) that their team received an entry's
// printout. Who is acting comes from a Google sign-in verified with Google, never
// from the request body. The received date is always today (IST), set here.

async function signedInLead(c, credential) {
    const identity = await verifyGoogleIdToken(credential, c.env);
    if (!identity) {
        return { response: c.json({ success: false, code: 'SIGNIN_REQUIRED', message: 'Team lead sign-in has expired. Please sign in again.' }, 401) };
    }
    const leadTeams = await leadTeamsForEmail(c.env.DB, identity.email);
    if (!leadTeams.length) {
        return { response: c.json({ success: false, message: 'Only team leads can mark entries as received.' }, 403) };
    }
    return { leadTeams };
}

// Which of the lead's teams acts on an entry. `team` (the portal the lead is in)
// decides when given; otherwise the one lead team the entry belongs to.
function actingTeam(leadTeams, entryTeams, team) {
    let options = leadTeams.filter(l => entryTeams.includes(l.team));
    if (team) options = options.filter(l => l.team === team);
    if (options.length === 1) return { lead: options[0] };
    if (options.length === 0) {
        const mine = team || leadTeams.map(l => l.team).join(' / ');
        return { error: `Not assigned to the ${mine} team` };
    }
    return { error: 'You lead more than one team on this entry — open it from that team’s portal' };
}

const receiptSet = (db, id, lead, receivedOn, documentDate, at) => db.prepare(`
    UPDATE inward_teams
    SET receipt_at = ?, receipt_by = ?, receipt_name = ?, received_on = ?, document_date = ?
    WHERE inward_id = ? AND team_code = ? AND receipt_at IS NULL
`).bind(at, lead.email, lead.name, receivedOn, documentDate, id, lead.team);

const receivedText = (lead, inwardNo, receivedOn, documentDate) =>
    `${lead.name} (${lead.team} Team Lead) confirmed receiving the printout of ${inwardNo} on ${dmy(receivedOn)} (document dated ${dmy(documentDate)})`;

// Body: { credential, received: true | false, documentDate: 'YYYY-MM-DD', team? }
inwardRouter.put('/:id/received', async (c) => {
    try {
        const id = Number(c.req.param('id'));
        const { credential, received = true, documentDate, team } = await c.req.json();

        const { response, leadTeams } = await signedInLead(c, credential);
        if (response) return response;

        const entry = await c.env.DB.prepare('SELECT id, inward_no, subject, created_at FROM inward WHERE id = ?').bind(id).first();
        if (!entry) {
            return c.json({ success: false, message: 'Entry not found' }, 404);
        }
        const { lead, error } = actingTeam(leadTeams, await entryTeamCodes(c.env.DB, id), team);
        if (error) {
            return c.json({ success: false, message: `${entry.inward_no}: ${error}.` }, 403);
        }
        if (received && !isReceiptTracked(entry.created_at)) {
            return c.json({ success: false, message: `${entry.inward_no} was created before 7 Dec 2026, 9:00 AM, when printout receipts started, so it can't be marked as received.` }, 400);
        }

        const receivedOn = istDayOf(Date.now());
        if (received) {
            if (!isRealDay(documentDate)) {
                return c.json({ success: false, code: 'DATES_REQUIRED', message: 'Enter the date mentioned on the document. If you just updated the page, refresh it (Ctrl+Shift+R).' }, 400);
            }
            if (documentDate > receivedOn) {
                return c.json({ success: false, message: 'The document date cannot be in the future.' }, 400);
            }
        }

        const existing = await c.env.DB.prepare(
            'SELECT receipt_at, receipt_by, receipt_name FROM inward_teams WHERE inward_id = ? AND team_code = ?'
        ).bind(id, lead.team).first();

        if (received && !existing?.receipt_at) {
            // Atomic: only writes if this team has no receipt yet.
            await c.env.DB.batch([
                receiptSet(c.env.DB, id, lead, receivedOn, documentDate, new Date().toISOString()),
                legacySyncStmt(c.env.DB, id),
                audit(c.env.DB, 'ENTRY_RECEIVED', lead.name, receivedText(lead, entry.inward_no, receivedOn, documentDate), entry.inward_no),
            ]);
            await notify(c.env.DB, {
                type: 'STATUS',
                title: `${entry.inward_no} printout received`,
                body: `${lead.name} (${lead.team} Team Lead) received it on ${dmy(receivedOn)}, document dated ${dmy(documentDate)}: ${entry.subject || 'no subject'}`,
                recipientEmail: adminEmail(c.env),
                inwardNo: entry.inward_no, entryId: id, link: '/admin',
            });
        } else if (!received && existing?.receipt_at) {
            if (existing.receipt_by !== lead.email) {
                return c.json({ success: false, message: `Only ${existing.receipt_name || 'the team lead who confirmed it'} can undo this receipt.` }, 403);
            }
            await c.env.DB.batch([
                c.env.DB.prepare(`
                    UPDATE inward_teams
                    SET receipt_at = NULL, receipt_by = NULL, receipt_name = NULL, received_on = NULL, document_date = NULL
                    WHERE inward_id = ? AND team_code = ?
                `).bind(id, lead.team),
                legacySyncStmt(c.env.DB, id),
                audit(c.env.DB, 'ENTRY_RECEIPT_UNDONE', lead.name, `${lead.name} (${lead.team} Team Lead) withdrew the printout receipt for ${entry.inward_no}`, entry.inward_no),
            ]);
        }

        return c.json({ success: true, entry: await fetchEntry(c.env.DB, id, lead.team) });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Team lead marks several entries' printouts received in one go.
// Body: { credential, items: [{ id, documentDate: 'YYYY-MM-DD' }, ...], team? }
// Valid entries are saved together; the rest come back in `failed` with the reason.
const BULK_RECEIPT_LIMIT = 100;
inwardRouter.put('/received/bulk', async (c) => {
    try {
        const { credential, items, team } = await c.req.json();

        const { response, leadTeams } = await signedInLead(c, credential);
        if (response) return response;
        if (!Array.isArray(items) || items.length === 0) {
            return c.json({ success: false, message: 'Select at least one entry.' }, 400);
        }
        if (items.length > BULK_RECEIPT_LIMIT) {
            return c.json({ success: false, message: `You can mark up to ${BULK_RECEIPT_LIMIT} entries at a time.` }, 400);
        }

        const wanted = new Map();
        for (const item of items) {
            const id = Number(item?.id);
            if (Number.isInteger(id) && id > 0) wanted.set(id, item.documentDate);
        }
        const ids = [...wanted.keys()];
        if (ids.length === 0) {
            return c.json({ success: false, message: 'Select at least one entry.' }, 400);
        }
        const inList = ids.map(() => '?').join(', ');
        const [{ results: rows = [] }, { results: teamRows = [] }] = await c.env.DB.batch([
            c.env.DB.prepare(`SELECT id, inward_no, created_at FROM inward WHERE id IN (${inList})`).bind(...ids),
            c.env.DB.prepare(`SELECT inward_id, team_code, receipt_at, receipt_name FROM inward_teams WHERE inward_id IN (${inList})`).bind(...ids),
        ]);
        const byId = new Map(rows.map(r => [r.id, r]));

        const receivedOn = istDayOf(Date.now());
        const at = new Date().toISOString();
        const failed = [];
        const ok = [];

        for (const id of ids) {
            const entry = byId.get(id);
            const documentDate = wanted.get(id);
            const fail = (message) => failed.push({ id, inwardNo: entry?.inward_no || `#${id}`, message });
            if (!entry) { fail('Entry not found'); continue; }
            const entryTeams = teamRows.filter(r => r.inward_id === id);
            const { lead, error } = actingTeam(leadTeams, entryTeams.map(r => r.team_code), team);
            if (error) { fail(error); continue; }
            if (!isReceiptTracked(entry.created_at)) { fail('Created before printout receipts started (7 Dec 2026)'); continue; }
            const existing = entryTeams.find(r => r.team_code === lead.team);
            if (existing?.receipt_at) { fail(`Already received by ${existing.receipt_name || 'the team lead'}`); continue; }
            if (!isRealDay(documentDate)) { fail('Document date missing or invalid'); continue; }
            if (documentDate > receivedOn) { fail('Document date is in the future'); continue; }
            ok.push({ entry, documentDate, lead });
        }

        let saved = [];
        if (ok.length) {
            // One batch = one transaction. Each update only writes if the team still
            // has no receipt, so a lead ticking the same entry elsewhere can't be overwritten.
            const results = await c.env.DB.batch(
                ok.map(({ entry, documentDate, lead }) => receiptSet(c.env.DB, entry.id, lead, receivedOn, documentDate, at))
            );
            saved = ok.filter((item, i) => {
                if ((results[i]?.meta?.changes ?? 1) > 0) return true;
                failed.push({ id: item.entry.id, inwardNo: item.entry.inward_no, message: 'Already received' });
                return false;
            });

            if (saved.length) {
                await c.env.DB.batch(saved.flatMap(({ entry, documentDate, lead }) => [
                    legacySyncStmt(c.env.DB, entry.id),
                    audit(c.env.DB, 'ENTRY_RECEIVED', lead.name, receivedText(lead, entry.inward_no, receivedOn, documentDate), entry.inward_no),
                ]));

                // One admin notification for the whole batch rather than one per entry.
                const nos = saved.map(s => s.entry.inward_no);
                const lead = saved[0].lead;
                const teamsActed = [...new Set(saved.map(s => s.lead.team))].join(', ');
                await notify(c.env.DB, {
                    type: 'STATUS',
                    title: saved.length === 1 ? `${nos[0]} printout received` : `${saved.length} printouts received by ${teamsActed}`,
                    body: `${lead.name} (${teamsActed} Team Lead) received on ${dmy(receivedOn)}: ${nos.slice(0, 10).join(', ')}${nos.length > 10 ? ` and ${nos.length - 10} more` : ''}`,
                    recipientEmail: adminEmail(c.env),
                    inwardNo: saved.length === 1 ? nos[0] : null,
                    entryId: saved.length === 1 ? saved[0].entry.id : null,
                    link: '/admin',
                });
            }
        }

        const updated = saved.length
            ? await fetchEntries(c.env.DB, saved.map(s => s.entry.id), team || (leadTeams.length === 1 ? leadTeams[0].team : undefined))
            : [];
        return c.json({ success: true, received: updated, failed });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Update remarks
inwardRouter.put('/:id/remarks', async (c) => {
    try {
        const id = c.req.param('id');
        const { remarks, actor } = await c.req.json();
        const updatedAt = new Date().toISOString();

        const entry = await c.env.DB.prepare('SELECT inward_no FROM inward WHERE id = ?').bind(id).first();

        await c.env.DB.prepare('UPDATE inward SET remarks = ?, updated_at = ? WHERE id = ?')
            .bind(remarks, updatedAt, id).run();

        const auditActor = actor || 'System';
        if (entry) {
            await audit(c.env.DB, 'REMARKS_UPDATED', auditActor, `${auditActor} updated remarks on ${entry.inward_no}`, entry.inward_no).run();

            // Notify the opposite side of whoever wrote the remark
            const admin = adminEmail(c.env);
            const byAdmin = auditActor === 'Admin' || auditActor === admin;
            const preview = (remarks || '').slice(0, 120);

            if (byAdmin) {
                const teams = await entryTeamCodes(c.env.DB, id);
                await notifyMany(c.env.DB, teams.map(team => ({
                    type: 'REMARKS',
                    title: `Admin left a remark on ${entry.inward_no}`,
                    body: preview,
                    recipientTeam: team,
                    inwardNo: entry.inward_no, entryId: Number(id), link: teamLink(team),
                })));
            } else {
                await notify(c.env.DB, {
                    type: 'REMARKS',
                    title: `Remark added on ${entry.inward_no}`,
                    body: `${auditActor}: ${preview}`,
                    recipientEmail: admin,
                    inwardNo: entry.inward_no, entryId: Number(id), link: '/admin',
                });
            }
        }

        return c.json({ success: true, message: 'Remarks updated successfully' });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Update a team's status on an entry.
// Body: { assignmentStatus, fileReference?, actor?, team? }
// `team` says whose status changes. Without it, an actor of the form "<Team> Team"
// (what the current team portal sends) picks the team; failing that, every team on
// the entry changes together, as shared entries did before 2.0.
inwardRouter.put('/:id/status', async (c) => {
    try {
        const id = Number(c.req.param('id'));
        const { assignmentStatus, fileReference, actor, team } = await c.req.json();
        if (!STATUSES.includes(assignmentStatus)) {
            return c.json({ success: false, message: `Status must be one of: ${STATUSES.join(', ')}` }, 400);
        }

        const entry = await c.env.DB.prepare('SELECT inward_no, subject FROM inward WHERE id = ?').bind(id).first();
        if (!entry) {
            return c.json({ success: false, message: 'Entry not found' }, 404);
        }
        const entryTeams = await entryTeamCodes(c.env.DB, id);
        const actorTeam = /^(.+) Team$/.exec(actor || '')?.[1];
        let targets;
        if (team) {
            if (!entryTeams.includes(team)) {
                return c.json({ success: false, message: `${entry.inward_no} is not assigned to the ${team} team.` }, 403);
            }
            targets = [team];
        } else if (actorTeam && entryTeams.includes(actorTeam)) {
            targets = [actorTeam];
        } else {
            targets = entryTeams;
        }

        const now = new Date().toISOString();
        const stmts = targets.map(t => c.env.DB.prepare(`
            UPDATE inward_teams
            SET status = ?1, completed_at = CASE WHEN ?1 = 'Completed' THEN ?2 ELSE NULL END
            WHERE inward_id = ?3 AND team_code = ?4
        `).bind(assignmentStatus, now, id, t));
        if (fileReference) {
            stmts.push(c.env.DB.prepare('UPDATE inward SET file_reference = ? WHERE id = ?').bind(fileReference, id));
        }
        if (!targets.length) {
            // Unassigned entry: nothing in inward_teams, so set the summary directly.
            stmts.push(c.env.DB.prepare(
                "UPDATE inward SET assignment_status = ?, completion_date = CASE WHEN ? = 'Completed' THEN ? ELSE completion_date END, updated_at = ? WHERE id = ?"
            ).bind(assignmentStatus, assignmentStatus, now, now, id));
        } else {
            stmts.push(legacySyncStmt(c.env.DB, id));
        }

        const auditActor = actor || 'System';
        const who = targets.length ? teamLabel(targets) : auditActor;
        stmts.push(audit(c.env.DB, 'STATUS_CHANGED', auditActor, `${auditActor} marked ${entry.inward_no} as ${assignmentStatus}${targets.length ? ` for ${who}` : ''}`, entry.inward_no));
        await c.env.DB.batch(stmts);

        // Keep the admin desk informed of team-side progress.
        await notify(c.env.DB, {
            type: 'STATUS',
            title: `${entry.inward_no} marked ${assignmentStatus}`,
            body: `${who} updated: ${entry.subject || 'no subject'}`,
            recipientEmail: adminEmail(c.env),
            inwardNo: entry.inward_no, entryId: id, link: '/admin',
        });

        return c.json({ success: true, message: 'Status updated successfully' });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Delete inward entry (moves to recycle bin, with its team rows)
inwardRouter.delete('/:id', async (c) => {
    try {
        const id = c.req.param('id');
        const entry = await c.env.DB.prepare('SELECT * FROM inward WHERE id = ?').bind(id).first();

        if (!entry) {
            return c.json({ success: false, message: 'Entry not found' }, 404);
        }
        const snapshot = await teamsSnapshot(c.env.DB, id);

        // Copy to recycle bin first (preserve sequence_no so it's never reused)
        await c.env.DB.batch([
            c.env.DB.prepare(`
                INSERT INTO inward_deleted (
                    original_id, sequence_no, inward_no, means, particulars_from_whom, subject,
                    sign_receipt_datetime, file_reference, assigned_team, assigned_to_email,
                    assignment_instructions, assignment_date, assignment_status, due_date,
                    completion_date, remarks, lead_received_at, lead_received_by, lead_received_name,
                    team_receipts, teams_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).bind(
                entry.id, entry.sequence_no, entry.inward_no, entry.means, entry.particulars_from_whom, entry.subject,
                entry.sign_receipt_datetime, entry.file_reference, entry.assigned_team, entry.assigned_to_email,
                entry.assignment_instructions, entry.assignment_date, entry.assignment_status, entry.due_date,
                entry.completion_date, entry.remarks,
                entry.lead_received_at ?? null, entry.lead_received_by ?? null, entry.lead_received_name ?? null,
                entry.team_receipts ?? null, snapshot, entry.created_at, entry.updated_at
            ),
            c.env.DB.prepare('DELETE FROM inward_teams WHERE inward_id = ?').bind(id),
            c.env.DB.prepare('DELETE FROM inward WHERE id = ?').bind(id),
            audit(c.env.DB, 'ENTRY_DELETED', 'Admin', `Admin moved ${entry.inward_no} to recycle bin`, entry.inward_no),
        ]);

        return c.json({ success: true, message: 'Entry moved to recycle bin' });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});
