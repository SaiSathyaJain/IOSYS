import { Hono } from 'hono';
import { nextInwardNo, nextSequenceNo } from '../utils/inwardNumber.js';
import { resolveAssignment, teamLabel } from '../utils/teams.js';
import { setTeamsStmts, legacySyncStmt } from '../utils/inwardTeams.js';

export const inboxQueueRouter = new Hono();

// GET /api/inbox-queue?status=pending|accepted|rejected
inboxQueueRouter.get('/', async (c) => {
    const status = c.req.query('status') || 'pending';
    const { results } = await c.env.DB.prepare(
        'SELECT * FROM inbox_queue WHERE status = ? AND inward_id IS NULL ORDER BY created_at DESC'
    ).bind(status).all();

    const pendingRow = await c.env.DB.prepare(
        "SELECT COUNT(*) as count FROM inbox_queue WHERE status = 'pending' AND inward_id IS NULL"
    ).first();

    return c.json({ success: true, items: results, pendingCount: pendingRow?.count || 0 });
});

// GET /api/inbox-queue/by-inward/:inwardId — fetch email linked to an inward entry
inboxQueueRouter.get('/by-inward/:inwardId', async (c) => {
    const inwardId = c.req.param('inwardId');

    // First try exact link via inward_id
    let item = await c.env.DB.prepare(
        'SELECT * FROM inbox_queue WHERE inward_id = ?'
    ).bind(inwardId).first();

    // Fallback: match by subject using the inward entry's subject
    if (!item) {
        const inwardEntry = await c.env.DB.prepare(
            'SELECT subject FROM inward WHERE id = ?'
        ).bind(inwardId).first();
        if (inwardEntry?.subject) {
            item = await c.env.DB.prepare(
                'SELECT * FROM inbox_queue WHERE LOWER(subject) = LOWER(?) ORDER BY created_at DESC LIMIT 1'
            ).bind(inwardEntry.subject).first();
        }
    }

    return c.json({ success: true, item: item || null });
});

// GET /api/inbox-queue/count  — badge count only
inboxQueueRouter.get('/count', async (c) => {
    const row = await c.env.DB.prepare(
        "SELECT COUNT(*) as count FROM inbox_queue WHERE status = 'pending' AND inward_id IS NULL"
    ).first();
    return c.json({ success: true, count: row?.count || 0 });
});

// PUT /api/inbox-queue/:id/accept
// Body: { particularsFromWhom, subject, means, signReceiptDateTime,
//         assignedTeam, assignedToEmail, assignmentInstructions, dueDate, remarks }
inboxQueueRouter.put('/:id/accept', async (c) => {
    const id   = c.req.param('id');
    const body = await c.req.json();

    const item = await c.env.DB.prepare(
        'SELECT * FROM inbox_queue WHERE id = ?'
    ).bind(id).first();
    if (!item) return c.json({ success: false, message: 'Queue item not found' }, 404);

    // Every entry must go to at least one team — unassigned entries never reach any portal.
    // Teams come as `teams: [...]` or the legacy `assignedTeam` string.
    const assignment = await resolveAssignment(c.env.DB, body);
    if (assignment.error) {
        return c.json({ success: false, code: 'TEAM_REQUIRED', message: assignment.error }, 400);
    }

    // Generate inward_no (INW/DD/MM/YYYY-NNNN) with the same generator as the
    // admin "New Entry" route — never COUNT(*), which drifts behind the series.
    const inwardNo = await nextInwardNo(c.env.DB, body.signReceiptDateTime || item.received_at);
    const sequenceNo = await nextSequenceNo(c.env.DB);

    const assignmentDate = new Date().toISOString();

    const result = await c.env.DB.prepare(`
        INSERT INTO inward
            (sequence_no, inward_no, means, particulars_from_whom, subject,
             sign_receipt_datetime,
             assignment_instructions, assignment_date, assignment_status,
             due_date, remarks)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?)
    `).bind(
        sequenceNo,
        inwardNo,
        body.means               || 'Email',
        body.particularsFromWhom || item.ai_from || item.from_name || item.from_email,
        body.subject             || item.subject,
        body.signReceiptDateTime || item.received_at,
        body.assignmentInstructions || '',
        assignmentDate,
        body.dueDate             || item.ai_due_date || '',
        body.remarks             || item.ai_remarks  || ''
    ).run();

    const inwardId = result.meta.last_row_id;

    // Team rows + summary columns, then mark the queue item accepted and linked
    await c.env.DB.batch([
        ...setTeamsStmts(c.env.DB, inwardId, assignment.teams, assignmentDate),
        legacySyncStmt(c.env.DB, inwardId),
        c.env.DB.prepare(
            'INSERT INTO audit_log (action, actor, description, inward_no) VALUES (?, ?, ?, ?)'
        ).bind('ENTRY_CREATED', 'Admin', `Admin accepted an inbox email as ${inwardNo} for ${teamLabel(assignment.teams)}`, inwardNo),
        c.env.DB.prepare(
            'UPDATE inbox_queue SET status = ?, inward_id = ? WHERE id = ?'
        ).bind('accepted', inwardId, id),
    ]);

    return c.json({ success: true, inwardId, inwardNo });
});

// PUT /api/inbox-queue/:id/reject
inboxQueueRouter.put('/:id/reject', async (c) => {
    const id = c.req.param('id');
    await c.env.DB.prepare(
        'UPDATE inbox_queue SET status = ? WHERE id = ?'
    ).bind('rejected', id).run();
    return c.json({ success: true });
});
