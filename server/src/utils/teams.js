// Teams and their leads live in the database (tables teams / team_leads, see
// migrations/iosys2_teams.sql). This module reads them, with a short per-isolate
// cache, and turns what a request sends into a validated list of team codes.

// Legacy assignment value meaning "UPAS and DPAS". Still accepted from the
// current UI; stored as two rows in inward_teams.
export const ALL_TEAM = 'All Team';
const ALL_TEAM_CODES = ['UPAS', 'DPAS'];

// PPAS and UPAS/PPAS were merged into UPAS long ago — older AI output or stale
// clients may still send them.
const LEGACY_TEAMS = {
    'PPAS': 'UPAS',
    'UPAS/PPAS': 'UPAS',
};

export const TEAM_REQUIRED_MESSAGE =
    'This entry needs a team assigned. Choose at least one team before saving — entries cannot be created unassigned.';

// URL slug for a team's portal: 'UPAS 1' → 'upas-1'.
export const teamSlug = (code) => String(code || '').trim().toLowerCase().replace(/\s+/g, '-');

// "UPAS 1 Team" for one team, "UPAS, DPAS" for several.
export const teamLabel = (codes) => {
    const list = Array.isArray(codes) ? codes : [codes];
    return list.length === 1 ? `${list[0]} Team` : list.join(', ');
};

const CACHE_MS = 30_000;
let cache = null;
let cacheAt = 0;

export function invalidateTeams() {
    cache = null;
}

// Every team (active or not) with its active leads, in display order:
// [{ code, name, parentCode, assignable, active, sortOrder, leads: [{ id, name, email }] }]
export async function loadTeams(db) {
    if (cache && Date.now() - cacheAt < CACHE_MS) return cache;
    const [{ results: teams = [] }, { results: leads = [] }] = await db.batch([
        db.prepare('SELECT * FROM teams ORDER BY sort_order, code'),
        db.prepare('SELECT id, team_code, name, email FROM team_leads WHERE active = 1 ORDER BY id'),
    ]);
    cache = teams.map(t => ({
        code: t.code,
        name: t.name,
        parentCode: t.parent_code || null,
        assignable: !!t.assignable,
        active: !!t.active,
        sortOrder: t.sort_order,
        leads: leads.filter(l => l.team_code === t.code).map(l => ({ id: l.id, name: l.name, email: l.email })),
    }));
    cacheAt = Date.now();
    return cache;
}

export async function teamExists(db, code) {
    return (await loadTeams(db)).some(t => t.code === code);
}

export function normalizeTeam(team) {
    if (!team) return team;
    const trimmed = String(team).trim();
    return LEGACY_TEAMS[trimmed.toUpperCase()] || trimmed;
}

// What a create/assign request sends → { teams: [codes] } or { error }.
// Accepts `teams` (array, the 2.0 form) or the legacy single `assignedTeam`
// string ('UPAS', 'DPAS' or 'All Team').
export async function resolveAssignment(db, { teams, assignedTeam } = {}) {
    let wanted;
    if (Array.isArray(teams)) wanted = teams;
    else if (assignedTeam === ALL_TEAM) wanted = ALL_TEAM_CODES;
    else if (assignedTeam) wanted = [assignedTeam];
    else wanted = [];

    const codes = [...new Set(wanted.map(normalizeTeam).filter(Boolean))];
    if (codes.length === 0) return { error: TEAM_REQUIRED_MESSAGE };

    const all = await loadTeams(db);
    for (const code of codes) {
        const team = all.find(t => t.code === code);
        if (!team || !team.active) return { error: `Unknown team: ${code}` };
        if (!team.assignable) return { error: `${code} no longer takes new entries. Choose another team.` };
    }
    return { teams: codes };
}

// The teams an email address leads: [{ team, name, email }] (empty if none).
export async function leadTeamsForEmail(db, email) {
    const wanted = String(email || '').trim().toLowerCase();
    if (!wanted) return [];
    const teams = await loadTeams(db);
    const out = [];
    for (const t of teams) {
        if (!t.active) continue;
        const lead = t.leads.find(l => l.email === wanted);
        if (lead) out.push({ team: t.code, name: lead.name, email: lead.email });
    }
    return out;
}
