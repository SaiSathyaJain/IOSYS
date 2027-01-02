// Dates are stored in UTC; everyone using IOSYS is in India, so calendar days
// are IST days. IST has no daylight saving: always UTC+5:30.
const IST_MS = 330 * 60000;

// SQLite CURRENT_TIMESTAMP ('YYYY-MM-DD HH:MM:SS', UTC) or an ISO string → ms.
export function parseTime(value) {
    if (!value) return NaN;
    const s = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Date.parse(s + 'T00:00:00Z');
    return Date.parse(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
}

// IST calendar day 'YYYY-MM-DD' of a stored time (or now).
export function istDay(value = Date.now()) {
    const ms = typeof value === 'number' ? value : parseTime(value);
    return Number.isFinite(ms) ? new Date(ms + IST_MS).toISOString().slice(0, 10) : '';
}
export const todayIST = () => istDay(Date.now());

// 'YYYY-MM-DD' → '28 Dec 2026'
export const formatDay = (day) => day
    ? new Date(String(day).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    : '';

// Stored time → '28 Dec 2026'
export const formatDate = (value) => {
    const ms = parseTime(value);
    return Number.isFinite(ms) ? new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '';
};

// Stored time → '28 Dec 2026, 10:15 am'
export const formatDateTime = (value) => {
    const ms = parseTime(value);
    return Number.isFinite(ms) ? new Date(ms).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }) : '';
};

// Due date passed and not done yet.
export const isOverdue = (dueDate, status) => !!dueDate && status !== 'Completed' && String(dueDate).slice(0, 10) < todayIST();

// 'YYYY-MM-DD' in local time, for file names.
export const dateStamp = (d = new Date()) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// "Today, 2 January 2027" / "Yesterday, …" / "Wednesday, 30 December 2026" for an IST day.
export const dayLabel = (day) => {
    const today = todayIST();
    const yesterday = istDay(Date.now() - 86400000);
    const full = new Date(`${day}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
    return day === today ? `Today, ${full}` : day === yesterday ? `Yesterday, ${full}` : new Date(`${day}T12:00:00+05:30`).toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'Asia/Kolkata' }) + `, ${full}`;
};
