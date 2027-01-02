import { Hono } from 'hono';
import { loadTeams } from '../utils/teams.js';

// Per-team counts come from inward_teams, where each team on a shared entry has
// its own status.
const teamCounts = async (db, team) => {
    const row = await db.prepare(`
        SELECT COUNT(*) AS total,
               COALESCE(SUM(status = 'Pending'), 0) AS pending,
               COALESCE(SUM(status = 'In Progress'), 0) AS in_progress,
               COALESCE(SUM(status = 'Completed'), 0) AS completed
        FROM inward_teams WHERE team_code = ?
    `).bind(team).first();
    return row || { total: 0, pending: 0, in_progress: 0, completed: 0 };
};

export const dashboardRouter = new Hono();

// Helper to get count
const getCount = async (db, table, conditions = [], params = []) => {
    let query = `SELECT count(*) as count FROM ${table}`;
    if (conditions.length > 0) {
        query += ' WHERE ' + conditions.join(' AND ');
    }
    const result = await db.prepare(query).bind(...params).first();
    return result ? result.count : 0;
};

// Get overall stats
dashboardRouter.get('/stats', async (c) => {
    try {
        const db = c.env.DB;
        const [totalInward, totalOutward, pendingWork, completedWork, unassigned] = await Promise.all([
            getCount(db, 'inward'),
            getCount(db, 'outward'),
            getCount(db, 'inward', ["(assignment_status = 'Pending' OR assignment_status = 'In Progress')"]),
            getCount(db, 'inward', ["assignment_status = 'Completed'"]),
            getCount(db, 'inward', ["(assignment_status = 'Unassigned' OR assigned_team IS NULL)"])
        ]);

        return c.json({
            success: true,
            stats: { totalInward, totalOutward, pendingWork, completedWork, unassigned }
        });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Get team-specific stats
dashboardRouter.get('/team/:team', async (c) => {
    try {
        const db = c.env.DB;
        const team = c.req.param('team');

        const [counts, totalOutward] = await Promise.all([
            teamCounts(db, team),
            getCount(db, 'outward', ['created_by_team = ?'], [team])
        ]);
        const { pending, in_progress: inProgress, completed } = counts;

        return c.json({
            success: true,
            team,
            stats: {
                totalAssigned: pending + inProgress + completed,
                pending,
                inProgress,
                completed,
                totalOutward
            }
        });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Get all teams summary
dashboardRouter.get('/teams', async (c) => {
    try {
        const db = c.env.DB;

        const teams = (await loadTeams(db)).filter(t => t.active);
        const teamStats = await Promise.all(teams.map(async ({ code: team }) => {
            const { total, pending, completed } = await teamCounts(db, team);
            return { team, total, pending, completed };
        }));

        return c.json({ success: true, teamStats });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});

// Get chart data
dashboardRouter.get('/chart-data', async (c) => {
    try {
        const db = c.env.DB;
        
        // Fetch dates from both tables
        const inwardRows = await db.prepare("SELECT sign_receipt_datetime FROM inward").all();
        const outwardRows = await db.prepare("SELECT sign_receipt_datetime FROM outward").all();
        
        // Initialize last 6 months keyed by YYYY-MM (avoids cross-year name collisions)
        const months = [];
        const chartDataMap = {};
        const now = new Date();
        for (let i = 5; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            const label = d.toLocaleString('en-US', { month: 'short', year: '2-digit' });
            months.push(ym);
            chartDataMap[ym] = { month: label, inward: 0, outward: 0 };
        }

        // Parse a stored date value → YYYY-MM key, or null if invalid
        const toYM = (val) => {
            if (!val) return null;
            const d = val._seconds ? new Date(val._seconds * 1000) : new Date(val);
            if (isNaN(d)) return null;
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        };

        // Populate inward
        (inwardRows.results || []).forEach(row => {
            const ym = toYM(row.sign_receipt_datetime);
            if (ym && chartDataMap[ym]) chartDataMap[ym].inward++;
        });

        // Populate outward
        (outwardRows.results || []).forEach(row => {
            const ym = toYM(row.sign_receipt_datetime);
            if (ym && chartDataMap[ym]) chartDataMap[ym].outward++;
        });

        const chartData = months.map(m => chartDataMap[m]);
        
        return c.json({ success: true, chartData });
    } catch (error) {
        return c.json({ success: false, message: error.message }, 500);
    }
});
