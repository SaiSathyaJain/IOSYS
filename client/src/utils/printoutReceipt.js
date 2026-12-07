// Printout receipts are tracked only for inward entries created on or after
// Monday 7 Dec 2026, 9:00 AM IST. Older entries show no receipt status and no
// tick button. Keep in sync with server/src/utils/receipt.js (the server enforces it).
export const RECEIPT_TRACKING_START = Date.parse('2026-12-07T09:00:00+05:30');

// createdAt is either SQLite's CURRENT_TIMESTAMP ('YYYY-MM-DD HH:MM:SS', UTC)
// or an ISO string. A bare SQLite timestamp must be read as UTC, not local time.
export function parseDbTime(value) {
    if (!value) return NaN;
    const s = String(value).trim();
    return Date.parse(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
}

export const isReceiptTracked = (entry) => parseDbTime(entry?.createdAt) >= RECEIPT_TRACKING_START;

// When the lead confirmed receipt, e.g. "7 Dec 2026, 10:15 am" (lead_received_at is ISO)
export const formatReceiptTime = (iso) => iso
    ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })
    : '';
