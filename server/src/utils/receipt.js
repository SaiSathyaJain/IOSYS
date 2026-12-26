// Printout receipts are tracked only for inward entries created on or after
// Monday 7 Dec 2026, 9:00 AM IST. Older entries were handed over before the
// feature existed, so they carry no receipt status and can't be ticked.
// Keep in sync with client/src/utils/printoutReceipt.js.
export const RECEIPT_TRACKING_START = Date.parse('2026-12-07T09:00:00+05:30');

// created_at is either SQLite's CURRENT_TIMESTAMP ('YYYY-MM-DD HH:MM:SS', UTC)
// or an ISO string ('YYYY-MM-DDTHH:MM:SS.sssZ').
export function parseDbTime(value) {
    if (!value) return NaN;
    const s = String(value).trim();
    return Date.parse(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
}

export const isReceiptTracked = (createdAt) => parseDbTime(createdAt) >= RECEIPT_TRACKING_START;

// team_receipts is a JSON object keyed by team, one receipt per team:
//   {"UPAS": {"at": ISO, "by": email, "name": "Sri …"}, "DPAS": {…}}
// An All Team entry is received separately by each team's lead.
export function parseTeamReceipts(value) {
    if (!value) return {};
    try {
        const r = typeof value === 'string' ? JSON.parse(value) : value;
        return r && typeof r === 'object' && !Array.isArray(r) ? r : {};
    } catch {
        return {};
    }
}
