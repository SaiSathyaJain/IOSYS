import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { teamsAPI } from './api.js';

// 'UPAS 1' ↔ 'upas-1' (same rule as the server's teamSlug).
export const teamSlug = (code) => String(code || '').trim().toLowerCase().replace(/\s+/g, '-');

// UPAS keeps its entries from before the split into UPAS 1/2/3.
export const teamDisplayName = (team) => team && !team.assignable && team.code === 'UPAS' ? 'UPAS (earlier entries)' : team?.name || '';

const TeamsContext = createContext(null);

export function TeamsProvider({ children }) {
    const [teams, setTeams] = useState(null);
    const [error, setError] = useState(null);
    const reload = useCallback(async () => {
        try {
            const res = await teamsAPI.list();
            setTeams(res.data.teams);
            setError(null);
        } catch (err) {
            setError(err);
        }
    }, []);
    useEffect(() => { reload(); }, [reload]);
    return <TeamsContext.Provider value={{ teams, error, reload, setTeams }}>{children}</TeamsContext.Provider>;
}

export function useTeams() {
    const ctx = useContext(TeamsContext);
    const teams = ctx.teams || [];
    return {
        ...ctx,
        loading: !ctx.teams && !ctx.error,
        teams,
        bySlug: (slug) => teams.find(t => teamSlug(t.code) === slug) || null,
        byCode: (code) => teams.find(t => t.code === code) || null,
        // Teams that take new entries, grouped for the assign picker:
        // [{ group: 'UPAS', teams: [UPAS 1, UPAS 2, UPAS 3] }, { group: null, teams: [DPAS, Digilocker, UMS] }]
        assignableGroups: () => {
            const assignable = teams.filter(t => t.assignable);
            const parents = [...new Set(assignable.map(t => t.parentCode).filter(Boolean))];
            return [
                ...parents.map(p => ({ group: p, teams: assignable.filter(t => t.parentCode === p) })),
                { group: null, teams: assignable.filter(t => !t.parentCode) },
            ].filter(g => g.teams.length);
        },
    };
}
