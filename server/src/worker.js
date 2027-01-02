import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { inwardRouter } from './routers/inward.js';
import { outwardRouter } from './routers/outward.js';
import { dashboardRouter } from './routers/dashboard.js';
import { notesRouter } from './routers/notes.js';
import { auditRouter } from './routers/auditLog.js';
import { pushRouter } from './routers/push.js';
import { aiRouter } from './routers/ai.js';
import { inboxQueueRouter } from './routers/inboxQueue.js';
import { notificationsRouter } from './routers/notifications.js';
import { teamsRouter } from './routers/teams.js';
import { sendWeeklyReport } from './services/weeklyReport.js';
import { pollInbox } from './services/inboxPoller.js';
import { backupToSheets } from './services/backupToSheets.js';


const app = new Hono();

app.use('/*', cors());

app.get('/', (c) => {
    return c.html(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Inward/Outward API Server</title>
        <style>
            body { font-family: sans-serif; padding: 20px; line-height: 1.5; }
            h1 { color: #333; }
            .status { color: green; font-weight: bold; }
        </style>
    </head>
    <body>
        <h1>🚀 Inward/Outward API (Cloudflare Worker)</h1>
        <p class="status">✅ Server Running</p>
        <p>Database: Cloudflare D1 (SQLite)</p>
    </body>
    </html>
  `);
});

app.get('/api/health', (c) => {
    return c.json({
        status: 'ok',
        database: 'Cloudflare D1 (SQLite)',
        timestamp: new Date().toISOString()
    });
});


app.route('/api/inward', inwardRouter);
app.route('/api/outward', outwardRouter);
app.route('/api/dashboard', dashboardRouter);
app.route('/api/notes', notesRouter);
app.route('/api/audit', auditRouter);
app.route('/api/push', pushRouter);
app.route('/api/ai', aiRouter);
app.route('/api/inbox-queue', inboxQueueRouter);
app.route('/api/notifications', notificationsRouter);
app.route('/api/teams', teamsRouter);

// One-time migration endpoint — run once, then ignore
app.get('/api/run-migration', async (c) => {
    try {
        await c.env.DB.prepare(`
            CREATE TABLE IF NOT EXISTS inbox_queue (
                id               INTEGER PRIMARY KEY AUTOINCREMENT,
                gmail_message_id TEXT UNIQUE NOT NULL,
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
            )
        `).run();
        await c.env.DB.prepare(
            `CREATE INDEX IF NOT EXISTS idx_inbox_queue_status ON inbox_queue(status)`
        ).run();
        return c.json({ success: true, message: 'inbox_queue table created' });
    } catch (e) {
        return c.json({ success: false, error: e.message }, 500);
    }
});

// One-time migration — creates the in-app notifications table. Safe to re-run.
app.get('/api/migrate-notifications', async (c) => {
    try {
        await c.env.DB.prepare(`
            CREATE TABLE IF NOT EXISTS notifications (
                id              INTEGER PRIMARY KEY AUTOINCREMENT,
                type            TEXT NOT NULL,
                title           TEXT NOT NULL,
                body            TEXT,
                recipient_email TEXT,
                recipient_team  TEXT,
                inward_no       TEXT,
                entry_id        INTEGER,
                link            TEXT,
                is_read         INTEGER DEFAULT 0,
                created_at      TEXT DEFAULT CURRENT_TIMESTAMP
            )
        `).run();
        await c.env.DB.prepare(
            'CREATE INDEX IF NOT EXISTS idx_notifications_email ON notifications(recipient_email, is_read)'
        ).run();
        await c.env.DB.prepare(
            'CREATE INDEX IF NOT EXISTS idx_notifications_team ON notifications(recipient_team, is_read)'
        ).run();
        await c.env.DB.prepare(
            'CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at)'
        ).run();
        return c.json({ success: true, message: 'notifications table created' });
    } catch (e) {
        return c.json({ success: false, error: e.message }, 500);
    }
});

// Manual trigger for Google Sheets backup — returns detailed result for diagnostics
app.get('/api/trigger-backup', async (c) => {
    try {
        const result = await backupToSheets(c.env);
        return c.json({ success: true, result });
    } catch (e) {
        return c.json({ success: false, error: e.message }, 500);
    }
});

// Manual trigger for inbox poll — returns detailed result for diagnostics
app.get('/api/trigger-inbox-poll', async (c) => {
    try {
        const result = await pollInbox(c.env);
        return c.json({ success: true, message: 'Inbox poll completed', result });
    } catch (e) {
        return c.json({ success: false, error: e.message }, 500);
    }
});

// Diagnostics — check Gmail secrets + table existence
app.get('/api/inbox-debug', async (c) => {
    const info = {
        hasClientId:     !!c.env.GMAIL_CLIENT_ID,
        hasClientSecret: !!c.env.GMAIL_CLIENT_SECRET,
        hasRefreshToken: !!c.env.GMAIL_REFRESH_TOKEN,
        hasOpenRouter:   !!c.env.OPENROUTER_API_KEY,
        tableExists:     false,
        pendingCount:    0,
        tokenTest:       null,
    };
    try {
        const row = await c.env.DB.prepare("SELECT COUNT(*) as count FROM inbox_queue WHERE status = 'pending'").first();
        info.tableExists  = true;
        info.pendingCount = row?.count || 0;
    } catch (e) {
        info.tableError = e.message;
    }
    // Quick token test
    if (info.hasClientId && info.hasClientSecret && info.hasRefreshToken) {
        try {
            const res  = await fetch('https://oauth2.googleapis.com/token', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({
                    client_id:     c.env.GMAIL_CLIENT_ID,
                    client_secret: c.env.GMAIL_CLIENT_SECRET,
                    refresh_token: c.env.GMAIL_REFRESH_TOKEN,
                    grant_type:    'refresh_token',
                }),
            });
            const data = await res.json();
            info.tokenTest = data.access_token ? 'OK' : `FAILED: ${data.error} — ${data.error_description}`;
        } catch (e) {
            info.tokenTest = `ERROR: ${e.message}`;
        }
    } else {
        info.tokenTest = 'SKIPPED (secrets missing)';
    }
    return c.json(info);
});

// Hidden trigger to bypass cron limitations for testing purposes
app.get('/api/trigger-email', async (c) => {
    try {
        await sendWeeklyReport(c.env);
        return c.json({ success: true, message: "Boss Email successfully triggered to " + (c.env.BOSS_EMAIL || 'no-email-set') });
    } catch (e) {
        return c.json({ success: false, error: e.message }, 500);
    }
});


export default {
    fetch: app.fetch.bind(app),
    async scheduled(event, env, ctx) {
        if (event.cron === '30 5 * * 6') {
            ctx.waitUntil(sendWeeklyReport(env));
        } else if (event.cron === '*/30 * * * *') {
            ctx.waitUntil(
                pollInbox(env).catch(err => console.error('Scheduled inbox poll error:', err.message))
            );
        } else if (event.cron === '0 11 * * 6') {
            ctx.waitUntil(
                backupToSheets(env).catch(err => console.error('Backup error:', err.message))
            );
        }
    }
};
