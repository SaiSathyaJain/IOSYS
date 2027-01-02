import { parseTime, formatDay, formatDateTime } from './dates.js';

// Printout receipts are tracked only for entries created on or after
// 7 Dec 2026, 9:00 AM IST (server/src/utils/receipt.js enforces it).
export const RECEIPT_TRACKING_START = Date.parse('2026-12-07T09:00:00+05:30');
export const isReceiptTracked = (entry) => parseTime(entry?.createdAt) >= RECEIPT_TRACKING_START;

// "31 Dec 2026 · document dated 28 Dec 2026". Older receipts have no dates and
// fall back to when the lead ticked it.
export const receiptSummary = (r) => !r ? '' :
    (r.receivedOn ? formatDay(r.receivedOn) : formatDateTime(r.at))
    + (r.documentDate ? ` · document dated ${formatDay(r.documentDate)}` : '');
