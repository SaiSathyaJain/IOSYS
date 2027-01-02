import axios from 'axios';

const api = axios.create({
    baseURL: import.meta.env.VITE_API_URL || '/api',
    headers: { 'Content-Type': 'application/json' },
});

// The server's own message when there is one, else axios's.
export const errorMessage = (err) => err?.response?.data?.message || err?.message || 'Something went wrong';
export const errorCode = (err) => err?.response?.data?.code;

export const teamsAPI = {
    list: () => api.get('/teams'),
    addLead: (code, credential, name, email) => api.post(`/teams/${encodeURIComponent(code)}/leads`, { credential, name, email }),
    removeLead: (id, credential) => api.delete(`/teams/leads/${id}`, { data: { credential } }),
};

export const inwardAPI = {
    list: (params = {}) => api.get('/inward', { params }),
    get: (id, team) => api.get(`/inward/${id}`, { params: team ? { team } : {} }),
    nextNo: () => api.get('/inward/next-no'),
    create: (data) => api.post('/inward', data),
    assign: (id, data) => api.put(`/inward/${id}/assign`, data),
    setStatus: (id, team, assignmentStatus, { fileReference, actor } = {}) =>
        api.put(`/inward/${id}/status`, { team, assignmentStatus, fileReference, actor }),
    setRemarks: (id, remarks, actor) => api.put(`/inward/${id}/remarks`, { remarks, actor }),
    undoReceipt: (id, credential, team) => api.put(`/inward/${id}/received`, { credential, team, received: false }),
    markReceivedBulk: (credential, team, items) => api.put('/inward/received/bulk', { credential, team, items }),
    remove: (id) => api.delete(`/inward/${id}`),
};

export const recycleAPI = {
    list: () => api.get('/inward/deleted/all'),
    restore: (id) => api.post(`/inward/deleted/${id}/restore`),
    purge: (id) => api.delete(`/inward/deleted/${id}`),
};

export const outwardAPI = {
    list: (params = {}) => api.get('/outward', { params }),
    nextNo: () => api.get('/outward/next-no'),
    create: (data) => api.post('/outward', data),
};

export const dashboardAPI = {
    stats: () => api.get('/dashboard/stats'),
    team: (team) => api.get(`/dashboard/team/${encodeURIComponent(team)}`),
    teams: () => api.get('/dashboard/teams'),
};

export const aiAPI = {
    extract: (text) => api.post('/ai/extract', { text }),
};

export const inboxAPI = {
    list: (status = 'pending') => api.get('/inbox-queue', { params: { status } }),
    accept: (id, data) => api.put(`/inbox-queue/${id}/accept`, data),
    reject: (id) => api.put(`/inbox-queue/${id}/reject`),
    count: () => api.get('/inbox-queue/count'),
};

export default api;
