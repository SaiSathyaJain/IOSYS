/**
 * Calendar-day filtering in Indian Standard Time.
 *
 * Timestamps are stored in UTC, either as ISO ("2026-12-07T03:15:00.000Z") or
 * SQLite's "2026-12-07 03:15:00". Users pick dates in IST, and an entry at
 * 01:30 IST on 7 Dec is 6 Dec 20:00 UTC, so a plain UTC date match would file
 * it under the wrong day. SQLite's date() parses both formats; shifting by
 * +330 minutes gives the IST calendar day.
 */
export const isValidDay = (dateStr) => /^\d{4}-\d{2}-\d{2}$/.test(dateStr || '');

// A YYYY-MM-DD string that is also a real calendar date (rejects 2026-02-30).
export const isRealDay = (dateStr) => isValidDay(dateStr)
    && !isNaN(Date.parse(dateStr + 'T00:00:00Z'))
    && new Date(dateStr + 'T00:00:00Z').toISOString().slice(0, 10) === dateStr;

// IST calendar day ('YYYY-MM-DD') of a UTC epoch-ms value; '' if invalid.
export const istDayOf = (ms) => Number.isFinite(ms) ? new Date(ms + 330 * 60000).toISOString().slice(0, 10) : '';

// 'YYYY-MM-DD' -> 'DD/MM/YYYY', the format used in inward numbers.
export const dmy = (day) => isValidDay(day) ? day.split('-').reverse().join('/') : String(day || '');

// SQL condition matching rows whose `column` falls on the bound IST day (YYYY-MM-DD).
export const istDaySql = (column) => `date(${column}, '+330 minutes') = ?`;
