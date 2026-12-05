import { Hono } from 'hono';
import { toCamelCase } from '../utils/caseConverter.js';
import { sendTeamPushNotifications } from '../services/webPush.js';
import { notify, notifyMany, teamLink, adminEmail } from '../services/inAppNotify.js';
import { ALL_TEAM, TEAM_MATCH_SQL, teamsFor, teamLabel, leadForEmail } from '../utils/teams.js';
import { verifyGoogleIdToken } from '../services/googleAuth.js';
import { isReceiptTracked } from '../utils/receipt.js';

const TEAM_SLUG = { 'UPAS': 'upas', 'DPAS': 'dpas' };

export const inwardRouter = new Hono();

// Get all inward entries
inwardRouter.get('/', async (c) => {
    try {
        const { search, status, team, dateFrom, dateTo, page, limit, manualOnly } = c.req.query();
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
            where += ' AND assignment_status = ?';
            params.push(status);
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
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
            deleted.inward_no, deleted.means, deleted.particulars_from_whom, deleted.subject,
            deleted.sign_receipt_datetime, deleted.file_reference, deleted.assigned_team, deleted.assigned_to_email,
            deleted.assignment_instructions, deleted.assignment_date, deleted.assignment_status, deleted.due_date,
            deleted.completion_date, deleted.remarks,
            deleted.lead_received_at ?? null, deleted.lead_received_by ?? null, deleted.lead_received_name ?? null,
            deleted.created_at, deleted.updated_at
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
        const maxResult = await c.env.DB.prepare(`
            SELECT MAX(CAST(SUBSTR(inward_no, INSTR(inward_no, '-') + 1, 4) AS INTEGER)) as max_seq
            FROM inward WHERE inward_no LIKE 'INW/%'
        `).first();
        const nextCount = (maxResult?.max_seq || 0) + 1;
        return c.json({ success: true, nextNo: nextCount.toString().padStart(4, '0') });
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

        const MANUAL_MEANS = ['Post', 'Hand Delivery', 'Courier'];

        let inwardNo;
        if (MANUAL_MEANS.includes(means) && manualInwardNo?.trim()) {
            // Admin supplied an explicit inward number
            inwardNo = manualInwardNo.trim();
        } else if (MANUAL_MEANS.includes(means)) {
            // Manual means but no number given — placeholder; uses id after insert (no sequence consumed)
            inwardNo = null; // will be set after insert using the row id
        } else {
            // Auto-generate: INW/DD/MM/YYYY-0000 for Email etc.
            const entryDate = new Date(signReceiptDateTime);
            const dd   = entryDate.getDate().toString().padStart(2, '0');
            const mm   = (entryDate.getMonth() + 1).toString().padStart(2, '0');
            const yyyy = entryDate.getFullYear();
            const maxResult = await c.env.DB.prepare(`
                SELECT MAX(seq) as max_seq FROM (
                    SELECT MAX(CAST(SUBSTR(inward_no, INSTR(inward_no, '-') + 1, 4) AS INTEGER)) as seq
                    FROM inward WHERE inward_no LIKE 'INW/%'
                    UNION ALL
                    SELECT MAX(CAST(SUBSTR(inward_no, INSTR(inward_no, '-') + 1, 4) AS INTEGER)) as seq
                    FROM inward_deleted WHERE inward_no LIKE 'INW/%'
                )
            `).first();
            const nextCount = (maxResult?.max_seq || 0) + 1;
            inwardNo = `INW/${dd}/${mm}/${yyyy}-${nextCount.toString().padStart(4, '0')}`;
        }

        const assignmentStatus = assignedTeam ? 'Pending' : 'Unassigned';
        const assignmentDate = assignedTeam ? new Date().toISOString() : null;

        // sequence_no only counts real entries (not NOINW placeholders)
        const isNoinw = inwardNo === null;
        let nextSeq = null;
        if (!isNoinw) {
            const seqResult = await c.env.DB.prepare(`
                SELECT MAX(seq) as max_seq FROM (
                    SELECT MAX(sequence_no) as seq FROM inward WHERE inward_no NOT LIKE 'NOINW-%'
                    UNION ALL
                    SELECT MAX(sequence_no) as seq FROM inward_deleted WHERE inward_no NOT LIKE 'NOINW-%'
                )
            `).first();
            nextSeq = (seqResult?.max_seq || 0) + 1;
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

        // A printout receipt only stands if the lead who confirmed it is still
        // on one of the entry's teams; moving it elsewhere needs a fresh receipt.
        const receivingLead = leadForEmail(existing.lead_received_by);
        const keepReceipt = !!receivingLead && teamsFor(assignedTeam).includes(receivingLead.team);

        await c.env.DB.prepare(`
            UPDATE inward SET
                inward_no = ?,
                subject = COALESCE(?, subject),
                assigned_team = ?, assigned_to_email = ?,
                assignment_instructions = ?, assignment_date = ?,
                assignment_status = 'Pending', due_date = ?, updated_at = ?,
                lead_received_at   = CASE WHEN ? THEN lead_received_at   ELSE NULL END,
                lead_received_by   = CASE WHEN ? THEN lead_received_by   ELSE NULL END,
                lead_received_name = CASE WHEN ? THEN lead_received_name ELSE NULL END
            WHERE id = ?
        `).bind(
            finalInwardNo, subject || null, assignedTeam, assignedToEmail, assignmentInstructions,
            assignmentDate, dueDate, updatedAt,
            keepReceipt ? 1 : 0, keepReceipt ? 1 : 0, keepReceipt ? 1 : 0,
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
// Body: { credential: <Google ID token>, received: true | false }
inwardRouter.put('/:id/received', async (c) => {
    try {
        const id = c.req.param('id');
        const { credential, received = true } = await c.req.json();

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

        const audit = (action, description) => c.env.DB.prepare(
            'INSERT INTO audit_log (action, actor, description, inward_no) VALUES (?, ?, ?, ?)'
        ).bind(action, lead.name, description, entry.inward_no).run();

        if (received && !entry.lead_received_by) {
            await c.env.DB.prepare(`
                UPDATE inward SET lead_received_at = ?, lead_received_by = ?, lead_received_name = ?
                WHERE id = ? AND lead_received_by IS NULL
            `).bind(new Date().toISOString(), lead.email, lead.name, id).run();

            await audit('ENTRY_RECEIVED', `${lead.name} (${lead.team} Team Lead) confirmed receiving the printout of ${entry.inward_no}`);
            await notify(c.env.DB, {
                type: 'STATUS',
                title: `${entry.inward_no} printout received`,
                body: `${lead.name} (${lead.team} Team Lead) confirmed receipt: ${entry.subject || 'no subject'}`,
                recipientEmail: adminEmail(c.env),
                inwardNo: entry.inward_no,
                entryId: Number(id),
                link: '/admin',
            });
        } else if (!received && entry.lead_received_by) {
            if (entry.lead_received_by !== lead.email) {
                return c.json({ success: false, message: `Only ${entry.lead_received_name || 'the team lead who confirmed it'} can undo this receipt.` }, 403);
            }
            await c.env.DB.prepare(`
                UPDATE inward SET lead_received_at = NULL, lead_received_by = NULL, lead_received_name = NULL
                WHERE id = ?
            `).bind(id).run();

            await audit('ENTRY_RECEIPT_UNDONE', `${lead.name} (${lead.team} Team Lead) withdrew the printout receipt for ${entry.inward_no}`);
        }

        const updated = await c.env.DB.prepare('SELECT * FROM inward WHERE id = ?').bind(id).first();
        return c.json({ success: true, entry: toCamelCase(updated) });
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
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
            entry.id, entry.sequence_no, entry.inward_no, entry.means, entry.particulars_from_whom, entry.subject,
            entry.sign_receipt_datetime, entry.file_reference, entry.assigned_team, entry.assigned_to_email,
            entry.assignment_instructions, entry.assignment_date, entry.assignment_status, entry.due_date,
            entry.completion_date, entry.remarks,
            entry.lead_received_at ?? null, entry.lead_received_by ?? null, entry.lead_received_name ?? null,
            entry.created_at, entry.updated_at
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
