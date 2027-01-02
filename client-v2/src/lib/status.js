// Status → pill / dot class.
export const statusClass = (status) =>
    status === 'Completed' ? 'done' : status === 'In Progress' ? 'progress' : 'pending';

// An entry's row for one team (entries come with teams: [{ team, status, receipt, ... }]).
export const teamRow = (entry, team) => entry?.teams?.find(t => t.team === team) || null;
