import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || '/api';

const api = axios.create({
    baseURL: API_URL,
    headers: {
        'Content-Type': 'application/json'
    }
});

// Inward API
export const inwardAPI = {
    getAll: (params = {}) => api.get('/inward', { params }),
    get: (id) => api.get(`/inward/${id}`),
    getNextNo: () => api.get('/inward/next-no'),
    create: (data) => api.post('/inward', data),
    assign: (id, data) => api.put(`/inward/${id}/assign`, data),
    updateStatus: (id, status, fileReference, actor) => api.put(`/inward/${id}/status`, { assignmentStatus: status, ...(fileReference ? { fileReference } : {}), ...(actor ? { actor } : {}) }),
    updateRemarks: (id, remarks, actor) => api.put(`/inward/${id}/remarks`, { remarks, ...(actor ? { actor } : {}) }),
    // credential = team lead's Google ID token; the server verifies it
    // dates = { receivedOn, documentDate } ('YYYY-MM-DD'), required when marking received
    markReceived: (id, credential, received = true, dates = {}) => api.put(`/inward/${id}/received`, { credential, received, ...dates }),
    // items = [{ id, documentDate }]; returns { received: [entries], failed: [{ id, inwardNo, message }] }
    markReceivedBulk: (credential, items) => api.put('/inward/received/bulk', { credential, items }),
    delete: (id) => api.delete(`/inward/${id}`)
};

// Recycle Bin API
export const recycleBinAPI = {
    getAll: () => api.get('/inward/deleted/all'),
    restore: (id) => api.post(`/inward/deleted/${id}/restore`),
    permanentDelete: (id) => api.delete(`/inward/deleted/${id}`)
};

// Outward API
export const outwardAPI = {
    getAll: (params = {}) => api.get('/outward', { params }),
    nextNo: () => api.get('/outward/next-no'),
    create: (data) => api.post('/outward', data),
    update: (id, data) => api.put(`/outward/${id}`, data),
    closeCase: (id) => api.put(`/outward/${id}/close`)
};

// Dashboard API
export const dashboardAPI = {
    getStats: () => api.get('/dashboard/stats'),
    getTeamStats: (team) => api.get(`/dashboard/team/${encodeURIComponent(team)}`),
    getAllTeams: () => api.get('/dashboard/teams'),
    getChartData: () => api.get('/dashboard/chart-data')
};

// Notes API
export const notesAPI = {
    getAll: (type) => api.get('/notes', { params: type ? { type } : {} }),
    create: (data) => api.post('/notes', data),
    remove: (id) => api.delete(`/notes/${id}`),
};

// Audit Log API
export const auditAPI = {
    getLogs: (page = 1) => api.get(`/audit?page=${page}`)
};

// AI API
export const aiAPI = {
    extract: (text) => api.post('/ai/extract', { text }),
    suggestAssign: (data) => api.post('/ai/agent', { action: 'suggest-assign', ...data }),
};

// Inbox Queue API
export const inboxQueueAPI = {
    getItems:      (status = 'pending') => api.get(`/inbox-queue?status=${status}`),
    getCount:      ()                   => api.get('/inbox-queue/count'),
    accept:        (id, data)           => api.put(`/inbox-queue/${id}/accept`, data),
    reject:        (id)                 => api.put(`/inbox-queue/${id}/reject`),
    getByInwardId: (inwardId)           => api.get(`/inbox-queue/by-inward/${inwardId}`),
};

// Notifications API — a caller is identified by email, by team, or both
export const notificationsAPI = {
    getAll: ({ email, team, limit } = {}) => api.get('/notifications', { params: { email, team, limit } }),
    getUnreadCount: ({ email, team } = {}) => api.get('/notifications/unread/count', { params: { email, team } }),
    markAsRead: (id) => api.put(`/notifications/${id}/read`),
    markAllAsRead: ({ email, team } = {}) => api.put('/notifications/read-all', { userEmail: email, team }),
    create: (data) => api.post('/notifications', data),
    remove: (id) => api.delete(`/notifications/${id}`)
};

export default api;
