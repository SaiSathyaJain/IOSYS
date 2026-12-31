import { Hono } from 'hono';
import { toCamelCase } from '../utils/caseConverter.js';
import { sendTeamPushNotifications } from '../services/webPush.js';
import { notify, notifyMany, teamLink, adminEmail } from '../services/inAppNotify.js';
import { TEAMS, ALL_TEAM, TEAM_MATCH_SQL, teamsFor, teamLabel, leadForEmail, isAssignableTeam, TEAM_REQUIRED_MESSAGE } from '../utils/teams.js';
import { verifyGoogleIdToken } from '../services/googleAuth.js';
import { isReceiptTracked, parseTeamReceipts } from '../utils/receipt.js';
import { nextInwardNo, nextInwardSeq, nextSequenceNo, assignManualInwardNo } from '../utils/inwardNumber.js';
import { isValidDay, isRealDay, istDayOf, dmy, istDaySql } from '../utils/dateRange.js';

const TEAM_SLUG = { 'UPAS': 'upas', 'DPAS': 'dpas' };

export const inwardRouter = new Hono();

// Get all inward entries
inwardRouter.get('/', async (c) => {
    try {
        const { search, status, team, dateFrom, dateTo, date, page, limit, manualOnly } = c.req.query();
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
        if (status && status !== 'all') {
            // One status, or several comma-separated ("Pending,In Progress")
            const statuses = status.split(',').map(s => s.trim()).filter(Boolean);
            where += ` AND assignment_status IN (${statuses.map(() => '?').join(', ')})`;
            params.push(...statuses);
        }
        if (team && team !== 'all') {
            where += ` AND ${TEAM_MATCH_SQL}`;
            params.push(team);
        }
        if (dateFrom) {
            where += ' AND sign_receipt_datetime >= ?';
            params.push(dateFrom);
        }
        if (dateTo) {
            const endDateTime = new Date(dateTo);
            endDateTime.setHours(23, 59, 59, 999);
            where += ' AND sign_receipt_datetime <= ?';
            params.push(endDateTime.toISOString());
        }
        // Single IST calendar day (team portal date filter)
        if (isValidDay(date)) {
            where += ` AND ${istDaySql('sign_receipt_datetime')}`;
            params.push(date);
        }

        if (page) {
            const lim = Math.min(parseInt(limit) || 20, 100);
            const pageNum = Math.max(1, parseInt(page) || 1);
            const offset = (pageNum - 1) * lim;

            const countResult = await c.env.DB.prepare(`SELECT COUNT(*) as count FROM inward${where}`).bind(...params).first();
            const total = countResult?.count || 0;

            const { results } = await c.env.DB.prepare(
                `SELECT * FROM inward${where} ORDER BY id ASC LIMIT ? OFFSET ?`
            ).bind(...params, lim, offset).all();

            return c.json({
                success: true,
                entries: toCamelCase(results),
                total,
                page: pageNum,
                totalPages: Math.max(1, Math.ceil(total / lim))
            });
        }

        const { results } = await c.env.DB.prepare(`SELECT * FROM inward${where} ORDER BY id ASC`).bind(...params).all();
        const entries = toCamelCase(results);
        return c.json({ success: true, entries });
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

        await c.env.DB.prepare(`
            INSERT INTO inward (
                inward_no, means, particulars_from_whom, subject,
                sign_receipt_datetime, file_reference, assigned_team, assigned_to_email,
                assignment_instructions, assignment_date, assignment_status, due_date,
                completion_date, remarks, lead_received_at, lead_received_by, lead_received_name,
                team_receipts, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
            deleted.inward_no, deleted.means, deleted.particulars_from_whom, deleted.subject,
            deleted.sign_receipt_datetime, deleted.file_reference, deleted.assigned_team, deleted.assigned_to_email,
            deleted.assignment_instructions, deleted.assignment_date, deleted.assignment_status, deleted.due_date,
            deleted.completion_date, deleted.remarks,
            deleted.lead_received_at ?? null, deleted.lead_received_by ?? null, deleted.lead_received_name ?? null,
            deleted.team_receipts ?? null, deleted.created_at, deleted.updated_at
        ).run();

        await c.env.DB.prepare('DELETE FROM inward_deleted WHERE id = ?').bind(id).run();

        // Audit log
        await c.env.DB.prepare(
            'INSERT INTO audit_log (action, actor, description, inward_no) VALUES (?, ?, ?, ?)'
        ).bind('ENTRY_RESTORED', 'Admin', `Admin restored ${deleted.inward_no} from recycle bin`, deleted.inward_no).run();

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

        await c.env.DB.prepare('DELETE FROM inward_deleted WHERE id = ?').bind(id).run();

        // Audit log
        await c.env.DB.prepare(
            'INSERT INTO audit_log (action, actor, description, inward_no) VALUES (?, ?, ?, ?)'
        ).bind('ENTRY_PERM_DELETED', 'Admin', `Admin permanently deleted ${deleted.inward_no}`, deleted.inward_no).run();

        return c.json({ success: true, message: 'Entry permanently deleted' });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Get next suggested inward number (for manual means pre-fill)
// Only checks live table — it's a suggestion; DB UNIQUE constraint prevents real conflicts
inwardRouter.get('/next-no', async (c) => {
    try {
        // Same source as the number actually assigned on create (live + recycle bin)
        return c.json({ success: true, nextNo: await nextInwardSeq(c.env.DB) });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Get single inward entry
inwardRouter.get('/:id', async (c) => {
    try {
        const id = c.req.param('id');
        const entry = await c.env.DB.prepare('SELECT * FROM inward WHERE id = ?').bind(id).first();

        if (!entry) {
            return c.json({ success: false, message: 'Entry not found' }, 404);
        }

        return c.json({ success: true, entry: toCamelCase(entry) });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Create new inward entry
inwardRouter.post('/', async (c) => {
    try {
        const body = await c.req.json();
        const {
            means, inwardNo: manualInwardNo, particularsFromWhom, subject,
            signReceiptDateTime, fileReference,
            assignedTeam, assignedToEmail, assignmentInstructions, dueDate, remarks
        } = body;

        // Every entry must go to a team — unassigned entries never reach any portal.
        if (!isAssignableTeam(assignedTeam)) {
            return c.json({ success: false, code: 'TEAM_REQUIRED', message: TEAM_REQUIRED_MESSAGE }, 400);
        }

        const MANUAL_MEANS = ['Post', 'Hand Delivery', 'Courier'];

        let inwardNo;
        if (MANUAL_MEANS.includes(means) && manualInwardNo?.trim()) {
            // Admin chose the date and optional suffix; the NNNN part is always
            // assigned by the server (the form shows it read-only as a preview).
            inwardNo = await assignManualInwardNo(c.env.DB, manualInwardNo)
                || manualInwardNo.trim(); // unrecognised shape — keep as entered
        } else if (MANUAL_MEANS.includes(means)) {
            // Manual means but no number given — placeholder; uses id after insert (no sequence consumed)
            inwardNo = null; // will be set after insert using the row id
        } else {
            // Auto-generate: INW/DD/MM/YYYY-0000 for Email etc.
            inwardNo = await nextInwardNo(c.env.DB, signReceiptDateTime);
        }

        const assignmentStatus = assignedTeam ? 'Pending' : 'Unassigned';
        const assignmentDate = assignedTeam ? new Date().toISOString() : null;

        // sequence_no only counts real entries (not NOINW placeholders)
        const isNoinw = inwardNo === null;
        let nextSeq = null;
        if (!isNoinw) {
            nextSeq = await nextSequenceNo(c.env.DB);
        }

        // Insert with a temporary placeholder for NOINW — will be updated with real id after insert
        const tempInwardNo = isNoinw ? `NOINW-TEMP-${Date.now()}` : inwardNo;
        const result = await c.env.DB.prepare(`
            INSERT INTO inward (
                sequence_no, inward_no, means, particulars_from_whom, subject,
                sign_receipt_datetime, file_reference, assigned_team,
                assigned_to_email, assignment_instructions, assignment_date,
                assignment_status, due_date, remarks
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *
        `).bind(
            nextSeq, tempInwardNo, means, particularsFromWhom, subject,
            signReceiptDateTime, fileReference || '', assignedTeam || null,
            assignedToEmail || null, assignmentInstructions || '', assignmentDate,
            assignmentStatus, dueDate || null, remarks || ''
        ).first();

        const insertedEntry = toCamelCase(result);
        const id = insertedEntry.id;

        // For NOINW entries, update inward_no to use the stable row id
        if (isNoinw) {
            inwardNo = `NOINW-${id}`;
            await c.env.DB.prepare('UPDATE inward SET inward_no = ? WHERE id = ?').bind(inwardNo, id).run();
        }

        // Audit log
        await c.env.DB.prepare(
            'INSERT INTO audit_log (action, actor, description, inward_no) VALUES (?, ?, ?, ?)'
        ).bind('ENTRY_CREATED', 'Admin', `Admin created inward entry ${inwardNo}`, inwardNo).run();

        // Auto-clear any pending inbox_queue item with matching subject
        if (subject) {
            await c.env.DB.prepare(
                "UPDATE inbox_queue SET status = 'accepted', inward_id = ? WHERE status = 'pending' AND LOWER(subject) = LOWER(?)"
            ).bind(id, subject).run();
        }

        // In-app notification — only when the entry lands on a team at creation
        if (assignedTeam) {
            await notifyMany(c.env.DB, [
                ...teamsFor(assignedTeam).map(team => ({
                    type: 'ASSIGNMENT',
                    title: `New assignment — ${inwardNo}`,
                    body: subject || particularsFromWhom || 'A new entry has been assigned to your team.',
                    recipientTeam: team,
                    inwardNo, entryId: id, link: teamLink(team),
                })),
                ...(assignedToEmail ? [{
                    type: 'ASSIGNMENT',
                    title: `Assigned to you — ${inwardNo}`,
                    body: subject || particularsFromWhom || 'A new entry has been assigned to you.',
                    recipientEmail: assignedToEmail,
                    inwardNo, entryId: id, link: teamLink(assignedTeam),
                }] : []),
            ]);
        }

        return c.json({
            success: true,
            message: 'Inward entry created successfully',
            id,
            inwardNo
        });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Assign entry
inwardRouter.put('/:id/assign', async (c) => {
    try {
        const id = c.req.param('id');
        const body = await c.req.json();
        const { subject, assignedTeam, assignedToEmail, assignmentInstructions, dueDate, inwardNo } = body;

        const existing = await c.env.DB.prepare('SELECT * FROM inward WHERE id = ?').bind(id).first();
        if (!existing) {
            return c.json({ success: false, message: 'Entry not found' }, 404);
        }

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

        const assignmentDate = new Date().toISOString();
        const updatedAt = new Date().toISOString();

        // Printout receipts are per team: keep those of teams still on the entry
        // (e.g. UPAS's receipt survives UPAS → All Team) and drop the rest, since a
        // team the entry moved away from no longer holds it.
        const droppedTeams = TEAMS.filter(t => !teamsFor(assignedTeam).includes(t));
        const receiptsSql = droppedTeams.length
            ? `team_receipts = json_remove(COALESCE(team_receipts, '{}'), ${droppedTeams.map(() => '?').join(', ')})`
            : 'team_receipts = team_receipts';

        await c.env.DB.prepare(`
            UPDATE inward SET
                inward_no = ?,
                subject = COALESCE(?, subject),
                assigned_team = ?, assigned_to_email = ?,
                assignment_instructions = ?, assignment_date = ?,
                assignment_status = 'Pending', due_date = ?, updated_at = ?,
                ${receiptsSql}
            WHERE id = ?
        `).bind(
            finalInwardNo, subject || null, assignedTeam, assignedToEmail, assignmentInstructions,
            assignmentDate, dueDate, updatedAt,
            ...droppedTeams.map(t => `$.${t}`),
            id
        ).run();

        // Audit log
        const inwardNoChangeNote = finalInwardNo !== existing.inward_no
            ? ` (renumbered from ${existing.inward_no} to ${finalInwardNo})`
            : '';
        await c.env.DB.prepare(
            'INSERT INTO audit_log (action, actor, description, inward_no) VALUES (?, ?, ?, ?)'
        ).bind('ENTRY_ASSIGNED', 'Admin', `Admin assigned ${finalInwardNo} to ${teamLabel(assignedTeam)}${inwardNoChangeNote}`, finalInwardNo).run();

        // In-app notification — team feed plus the named assignee
        await notifyMany(c.env.DB, [
            ...teamsFor(assignedTeam).map(team => ({
                type: 'ASSIGNMENT',
                title: `New assignment — ${finalInwardNo}`,
                body: existing.subject || existing.particulars_from_whom || 'An entry has been assigned to your team.',
                recipientTeam: team,
                inwardNo: finalInwardNo, entryId: Number(id), link: teamLink(team),
            })),
            ...(assignedToEmail ? [{
                type: 'ASSIGNMENT',
                title: `Assigned to you — ${finalInwardNo}`,
                body: existing.subject || existing.particulars_from_whom || 'An entry has been assigned to you.',
                recipientEmail: assignedToEmail,
                inwardNo: finalInwardNo, entryId: Number(id), link: teamLink(assignedTeam),
            }] : []),
        ]);

        // Push notifications (non-blocking). Assignment emails are intentionally
        // not sent — teams are notified in-app and by push only.
        c.executionCtx.waitUntil((async () => {
            await Promise.allSettled([
                ...teamsFor(assignedTeam).map(team =>
                    sendTeamPushNotifications(c.env, c.env.DB, team, {
                        title: `New Assignment — ${team} Team`,
                        body: `${finalInwardNo}: ${(existing.subject || '').slice(0, 60)}`,
                        url: `https://iosys.pages.dev/team/${TEAM_SLUG[team] || 'upas'}`
                    }).catch(err => console.error('Push notification failed:', err))
                )
            ]);
        })());

        return c.json({
            success: true,
            message: `Entry assigned to ${teamLabel(assignedTeam)}.`
        });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Team lead confirms (or withdraws) that their team received the entry's printout.
// Who is acting comes from a Google sign-in verified with Google, never from the
// request body, so only the configured team leads can record a receipt.
// Body: { credential: <Google ID token>, received: true | false,
//         documentDate: 'YYYY-MM-DD' }  (required when received)
// The received date is always the day the lead marks it (IST), set here, never taken from the request.
inwardRouter.put('/:id/received', async (c) => {
    try {
        const id = c.req.param('id');
        const { credential, received = true, documentDate } = await c.req.json();

        const identity = await verifyGoogleIdToken(credential, c.env);
        if (!identity) {
            return c.json({ success: false, code: 'SIGNIN_REQUIRED', message: 'Team lead sign-in has expired. Please sign in again.' }, 401);
        }
        const lead = leadForEmail(identity.email);
        if (!lead) {
            return c.json({ success: false, message: 'Only team leads can mark entries as received.' }, 403);
        }

        const entry = await c.env.DB.prepare('SELECT * FROM inward WHERE id = ?').bind(id).first();
        if (!entry) {
            return c.json({ success: false, message: 'Entry not found' }, 404);
        }
        if (!entry.assigned_team || !teamsFor(entry.assigned_team).includes(lead.team)) {
            return c.json({ success: false, message: `${entry.inward_no} is not assigned to the ${lead.team} team.` }, 403);
        }
        if (received && !isReceiptTracked(entry.created_at)) {
            return c.json({ success: false, message: `${entry.inward_no} was created before 7 Dec 2026, 9:00 AM, when printout receipts started, so it can't be marked as received.` }, 400);
        }

        // Marking received records today (IST) as the received date and needs the
        // date written on the document, which can't be in the future.
        const receivedOn = istDayOf(Date.now());
        if (received) {
            if (!isRealDay(documentDate)) {
                return c.json({ success: false, code: 'DATES_REQUIRED', message: 'Enter the date mentioned on the document. If you just updated the page, refresh it (Ctrl+Shift+R).' }, 400);
            }
            if (documentDate > receivedOn) {
                return c.json({ success: false, message: 'The document date cannot be in the future.' }, 400);
            }
        }

        const audit = (action, description) => c.env.DB.prepare(
            'INSERT INTO audit_log (action, actor, description, inward_no) VALUES (?, ?, ?, ?)'
        ).bind(action, lead.name, description, entry.inward_no).run();

        // Each team keeps its own receipt (team_receipts JSON), so on an "All Team"
        // entry the UPAS and DPAS leads each confirm for their own team.
        const teamPath = `$.${lead.team}`; // team names are fixed (UPAS / DPAS)
        const existing = parseTeamReceipts(entry.team_receipts)[lead.team];

        if (received && !existing) {
            // Atomic: only writes if this team has no receipt yet, so two leads of the
            // same team ticking at once can't overwrite each other.
            await c.env.DB.prepare(`
                UPDATE inward
                SET team_receipts = json_set(COALESCE(team_receipts, '{}'), ?,
                    json_object('at', ?, 'by', ?, 'name', ?, 'receivedOn', ?, 'documentDate', ?))
                WHERE id = ? AND json_extract(COALESCE(team_receipts, '{}'), ?) IS NULL
            `).bind(teamPath, new Date().toISOString(), lead.email, lead.name, receivedOn, documentDate, id, teamPath).run();

            await audit('ENTRY_RECEIVED', `${lead.name} (${lead.team} Team Lead) confirmed receiving the printout of ${entry.inward_no} on ${dmy(receivedOn)} (document dated ${dmy(documentDate)})`);
            await notify(c.env.DB, {
                type: 'STATUS',
                title: `${entry.inward_no} printout received`,
                body: `${lead.name} (${lead.team} Team Lead) received it on ${dmy(receivedOn)}, document dated ${dmy(documentDate)}: ${entry.subject || 'no subject'}`,
                recipientEmail: adminEmail(c.env),
                inwardNo: entry.inward_no,
                entryId: Number(id),
                link: '/admin',
            });
        } else if (!received && existing) {
            if (existing.by !== lead.email) {
                return c.json({ success: false, message: `Only ${existing.name || 'the team lead who confirmed it'} can undo this receipt.` }, 403);
            }
            await c.env.DB.prepare(`
                UPDATE inward SET team_receipts = json_remove(COALESCE(team_receipts, '{}'), ?)
                WHERE id = ?
            `).bind(teamPath, id).run();

            await audit('ENTRY_RECEIPT_UNDONE', `${lead.name} (${lead.team} Team Lead) withdrew the printout receipt for ${entry.inward_no}`);
        }

        const updated = await c.env.DB.prepare('SELECT * FROM inward WHERE id = ?').bind(id).first();
        return c.json({ success: true, entry: toCamelCase(updated) });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Team lead marks several entries' printouts received in one go.
// Body: { credential, items: [{ id, documentDate: 'YYYY-MM-DD' }, ...] }
// Same rules as the single route: received date is today (IST), each entry needs
// the date on its document. Valid entries are saved together; entries that can't
// be marked (wrong team, already received, bad date…) come back in `failed`.
const BULK_RECEIPT_LIMIT = 100;
inwardRouter.put('/received/bulk', async (c) => {
    try {
        const { credential, items } = await c.req.json();

        const identity = await verifyGoogleIdToken(credential, c.env);
        if (!identity) {
            return c.json({ success: false, code: 'SIGNIN_REQUIRED', message: 'Team lead sign-in has expired. Please sign in again.' }, 401);
        }
        const lead = leadForEmail(identity.email);
        if (!lead) {
            return c.json({ success: false, message: 'Only team leads can mark entries as received.' }, 403);
        }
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
        const { results: rows = [] } = await c.env.DB.prepare(
            `SELECT * FROM inward WHERE id IN (${ids.map(() => '?').join(', ')})`
        ).bind(...ids).all();
        const byId = new Map(rows.map(r => [r.id, r]));

        const receivedOn = istDayOf(Date.now());
        const at = new Date().toISOString();
        const teamPath = `$.${lead.team}`;
        const failed = [];
        const ok = [];

        for (const id of ids) {
            const entry = byId.get(id);
            const documentDate = wanted.get(id);
            const fail = (message) => failed.push({ id, inwardNo: entry?.inward_no || `#${id}`, message });
            if (!entry) { fail('Entry not found'); continue; }
            if (!entry.assigned_team || !teamsFor(entry.assigned_team).includes(lead.team)) { fail(`Not assigned to the ${lead.team} team`); continue; }
            if (!isReceiptTracked(entry.created_at)) { fail('Created before printout receipts started (7 Dec 2026)'); continue; }
            const existing = parseTeamReceipts(entry.team_receipts)[lead.team];
            if (existing) { fail(`Already received by ${existing.name || 'the team lead'}`); continue; }
            if (!isRealDay(documentDate)) { fail('Document date missing or invalid'); continue; }
            if (documentDate > receivedOn) { fail('Document date is in the future'); continue; }
            ok.push({ entry, documentDate });
        }

        let saved = [];
        // One batch = one transaction. Each update only writes if the team still has
        // no receipt, so a lead ticking the same entry elsewhere can't be overwritten.
        if (ok.length) {
            const stmts = ok.map(({ entry, documentDate }) => c.env.DB.prepare(`
                UPDATE inward
                SET team_receipts = json_set(COALESCE(team_receipts, '{}'), ?,
                    json_object('at', ?, 'by', ?, 'name', ?, 'receivedOn', ?, 'documentDate', ?))
                WHERE id = ? AND json_extract(COALESCE(team_receipts, '{}'), ?) IS NULL
            `).bind(teamPath, at, lead.email, lead.name, receivedOn, documentDate, entry.id, teamPath));
            const results = await c.env.DB.batch(stmts);

            saved = ok.filter((_, i) => {
                if ((results[i]?.meta?.changes ?? 1) > 0) return true;
                failed.push({ id: ok[i].entry.id, inwardNo: ok[i].entry.inward_no, message: 'Already received' });
                return false;
            });

            if (saved.length) {
                await c.env.DB.batch(saved.map(({ entry, documentDate }) => c.env.DB.prepare(
                    'INSERT INTO audit_log (action, actor, description, inward_no) VALUES (?, ?, ?, ?)'
                ).bind('ENTRY_RECEIVED', lead.name,
                    `${lead.name} (${lead.team} Team Lead) confirmed receiving the printout of ${entry.inward_no} on ${dmy(receivedOn)} (document dated ${dmy(documentDate)})`,
                    entry.inward_no)));

                // One admin notification for the whole batch rather than one per entry.
                const nos = saved.map(s => s.entry.inward_no);
                await notify(c.env.DB, {
                    type: 'STATUS',
                    title: saved.length === 1 ? `${nos[0]} printout received` : `${saved.length} printouts received by ${lead.team}`,
                    body: `${lead.name} (${lead.team} Team Lead) received on ${dmy(receivedOn)}: ${nos.slice(0, 10).join(', ')}${nos.length > 10 ? ` and ${nos.length - 10} more` : ''}`,
                    recipientEmail: adminEmail(c.env),
                    inwardNo: saved.length === 1 ? nos[0] : null,
                    entryId: saved.length === 1 ? saved[0].entry.id : null,
                    link: '/admin',
                });
            }
        }

        let updated = [];
        if (saved.length) {
            const savedIds = saved.map(s => s.entry.id);
            const { results = [] } = await c.env.DB.prepare(
                `SELECT * FROM inward WHERE id IN (${savedIds.map(() => '?').join(', ')})`
            ).bind(...savedIds).all();
            updated = results.map(toCamelCase);
        }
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

        const entry = await c.env.DB.prepare(
            'SELECT inward_no, assigned_team FROM inward WHERE id = ?'
        ).bind(id).first();

        await c.env.DB.prepare('UPDATE inward SET remarks = ?, updated_at = ? WHERE id = ?')
            .bind(remarks, updatedAt, id).run();

        // Audit log
        const auditActor = actor || 'System';
        if (entry) {
            await c.env.DB.prepare(
                'INSERT INTO audit_log (action, actor, description, inward_no) VALUES (?, ?, ?, ?)'
            ).bind('REMARKS_UPDATED', auditActor, `${auditActor} updated remarks on ${entry.inward_no}`, entry.inward_no).run();

            // Notify the opposite side of whoever wrote the remark
            const admin = adminEmail(c.env);
            const byAdmin = auditActor === 'Admin' || auditActor === admin;
            const preview = (remarks || '').slice(0, 120);

            if (byAdmin && entry.assigned_team) {
                await notifyMany(c.env.DB, teamsFor(entry.assigned_team).map(team => ({
                    type: 'REMARKS',
                    title: `Admin left a remark on ${entry.inward_no}`,
                    body: preview,
                    recipientTeam: team,
                    inwardNo: entry.inward_no,
                    entryId: Number(id),
                    link: teamLink(team),
                })));
            } else if (!byAdmin) {
                await notify(c.env.DB, {
                    type: 'REMARKS',
                    title: `Remark added on ${entry.inward_no}`,
                    body: `${auditActor}: ${preview}`,
                    recipientEmail: admin,
                    inwardNo: entry.inward_no,
                    entryId: Number(id),
                    link: '/admin',
                });
            }
        }

        return c.json({ success: true, message: 'Remarks updated successfully' });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Update status
inwardRouter.put('/:id/status', async (c) => {
    try {
        const id = c.req.param('id');
        const { assignmentStatus, fileReference, actor } = await c.req.json();
        const updatedAt = new Date().toISOString();

        const entry = await c.env.DB.prepare(
            'SELECT inward_no, subject, assigned_team FROM inward WHERE id = ?'
        ).bind(id).first();

        if (assignmentStatus === 'Completed') {
            const completionDate = new Date().toISOString();
            if (fileReference) {
                await c.env.DB.prepare('UPDATE inward SET assignment_status = ?, completion_date = ?, file_reference = ?, updated_at = ? WHERE id = ?')
                    .bind(assignmentStatus, completionDate, fileReference, updatedAt, id).run();
            } else {
                await c.env.DB.prepare('UPDATE inward SET assignment_status = ?, completion_date = ?, updated_at = ? WHERE id = ?')
                    .bind(assignmentStatus, completionDate, updatedAt, id).run();
            }
        } else {
            await c.env.DB.prepare('UPDATE inward SET assignment_status = ?, updated_at = ? WHERE id = ?')
                .bind(assignmentStatus, updatedAt, id).run();
        }

        // Audit log
        const auditActor = actor || 'System';
        if (entry) {
            await c.env.DB.prepare(
                'INSERT INTO audit_log (action, actor, description, inward_no) VALUES (?, ?, ?, ?)'
            ).bind('STATUS_CHANGED', auditActor, `${auditActor} marked ${entry.inward_no} as ${assignmentStatus}`, entry.inward_no).run();

            // Keep the admin desk informed of team-side progress. On a shared
            // entry the assigned team doesn't say who acted, so name the actor.
            const updatedBy = entry.assigned_team === ALL_TEAM ? auditActor : (entry.assigned_team || 'A team');
            await notify(c.env.DB, {
                type: 'STATUS',
                title: `${entry.inward_no} marked ${assignmentStatus}`,
                body: `${updatedBy} updated: ${entry.subject || 'no subject'}`,
                recipientEmail: adminEmail(c.env),
                inwardNo: entry.inward_no,
                entryId: Number(id),
                link: '/admin',
            });
        }

        return c.json({ success: true, message: 'Status updated successfully' });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Delete inward entry (moves to recycle bin)
inwardRouter.delete('/:id', async (c) => {
    try {
        const id = c.req.param('id');
        const entry = await c.env.DB.prepare('SELECT * FROM inward WHERE id = ?').bind(id).first();

        if (!entry) {
            return c.json({ success: false, message: 'Entry not found' }, 404);
        }

        // Copy to recycle bin first (preserve sequence_no so it's never reused)
        await c.env.DB.prepare(`
            INSERT INTO inward_deleted (
                original_id, sequence_no, inward_no, means, particulars_from_whom, subject,
                sign_receipt_datetime, file_reference, assigned_team, assigned_to_email,
                assignment_instructions, assignment_date, assignment_status, due_date,
                completion_date, remarks, lead_received_at, lead_received_by, lead_received_name,
                team_receipts, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
            entry.id, entry.sequence_no, entry.inward_no, entry.means, entry.particulars_from_whom, entry.subject,
            entry.sign_receipt_datetime, entry.file_reference, entry.assigned_team, entry.assigned_to_email,
            entry.assignment_instructions, entry.assignment_date, entry.assignment_status, entry.due_date,
            entry.completion_date, entry.remarks,
            entry.lead_received_at ?? null, entry.lead_received_by ?? null, entry.lead_received_name ?? null,
            entry.team_receipts ?? null, entry.created_at, entry.updated_at
        ).run();

        await c.env.DB.prepare('DELETE FROM inward WHERE id = ?').bind(id).run();

        // Audit log
        await c.env.DB.prepare(
            'INSERT INTO audit_log (action, actor, description, inward_no) VALUES (?, ?, ?, ?)'
        ).bind('ENTRY_DELETED', 'Admin', `Admin moved ${entry.inward_no} to recycle bin`, entry.inward_no).run();

        return c.json({ success: true, message: 'Entry moved to recycle bin' });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});
