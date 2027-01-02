import { Hono } from 'hono';
import { loadTeams, invalidateTeams } from '../utils/teams.js';
import { verifyGoogleIdToken } from '../services/googleAuth.js';

export const teamsRouter = new Hono();

// Admin accounts allowed to change team leads (same accounts as the admin portal).
const adminEmails = (env) => (env.ADMIN_EMAILS || 'coeofficeinward@sssihl.edu.in,controller@sssihl.edu.in')
    .split(',').map(e => e.trim().toLowerCase()).filter(Boolean);

// Changing who can mark receipts needs a fresh admin Google sign-in, verified
// with Google — never trust an email in the request body.
async function requireAdmin(c, credential) {
    const identity = await verifyGoogleIdToken(credential, c.env);
    if (!identity) {
        return c.json({ success: false, code: 'SIGNIN_REQUIRED', message: 'Admin sign-in has expired. Please sign in again.' }, 401);
    }
    if (!adminEmails(c.env).includes(String(identity.email).toLowerCase())) {
        return c.json({ success: false, message: 'Only the admin can change team leads.' }, 403);
    }
    return null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The team list for portals and forms: every active team in display order, with
// its parent (UPAS 1/2/3 → UPAS), whether it takes new entries, and its leads.
teamsRouter.get('/', async (c) => {
    try {
        const teams = (await loadTeams(c.env.DB)).filter(t => t.active);
        return c.json({ success: true, teams });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Add a lead to a team. Body: { credential, name, email }
teamsRouter.post('/:code/leads', async (c) => {
    try {
        const code = c.req.param('code');
        const { credential, name, email } = await c.req.json();
        const denied = await requireAdmin(c, credential);
        if (denied) return denied;

        const teams = await loadTeams(c.env.DB);
        if (!teams.some(t => t.code === code && t.active)) {
            return c.json({ success: false, message: `Unknown team: ${code}` }, 404);
        }
        const cleanName = String(name || '').trim();
        const cleanEmail = String(email || '').trim().toLowerCase();
        if (!cleanName) return c.json({ success: false, message: 'Enter the lead’s name.' }, 400);
        if (!EMAIL_RE.test(cleanEmail)) return c.json({ success: false, message: 'Enter a valid email address.' }, 400);

        // Re-activates a lead who was removed before, instead of a duplicate row.
        await c.env.DB.batch([
            c.env.DB.prepare(`
                INSERT INTO team_leads (team_code, name, email, active) VALUES (?, ?, ?, 1)
                ON CONFLICT (team_code, email) DO UPDATE SET name = excluded.name, active = 1
            `).bind(code, cleanName, cleanEmail),
            c.env.DB.prepare('INSERT INTO audit_log (action, actor, description) VALUES (?, ?, ?)')
                .bind('TEAM_LEAD_ADDED', 'Admin', `Admin added ${cleanName} (${cleanEmail}) as ${code} team lead`),
        ]);
        invalidateTeams();
        return c.json({ success: true, teams: (await loadTeams(c.env.DB)).filter(t => t.active) });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Remove a lead. Body: { credential }
teamsRouter.delete('/leads/:id', async (c) => {
    try {
        const id = Number(c.req.param('id'));
        const { credential } = await c.req.json().catch(() => ({}));
        const denied = await requireAdmin(c, credential);
        if (denied) return denied;

        const lead = await c.env.DB.prepare('SELECT * FROM team_leads WHERE id = ? AND active = 1').bind(id).first();
        if (!lead) return c.json({ success: false, message: 'Lead not found' }, 404);
        await c.env.DB.batch([
            c.env.DB.prepare('UPDATE team_leads SET active = 0 WHERE id = ?').bind(id),
            c.env.DB.prepare('INSERT INTO audit_log (action, actor, description) VALUES (?, ?, ?)')
                .bind('TEAM_LEAD_REMOVED', 'Admin', `Admin removed ${lead.name} (${lead.email}) as ${lead.team_code} team lead`),
        ]);
        invalidateTeams();
        return c.json({ success: true, teams: (await loadTeams(c.env.DB)).filter(t => t.active) });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});
