/**
 * Inward number generation — the single source of truth.
 *
 * Every code path that creates an inward entry with an auto-generated number
 * (admin "New Entry" and inbox-queue "Accept") must use these helpers.
 * The inbox route used to number entries as COUNT(*) + 1, which drifted far
 * behind the real sequence once entries were deleted or hand-delivered numbers
 * were added, producing numbers like -2694 when the series was already at -3053.
 *
 * Format: INW/DD/MM/YYYY-NNNN, where NNNN = highest NNNN ever issued + 1
 * (live table AND recycle bin, so a deleted entry's number is never reused).
 */

// Highest NNNN across live + deleted entries (NNNN = the 4 digits after the first '-').
const MAX_INWARD_SEQ_SQL = `
    SELECT MAX(seq) as max_seq FROM (
        SELECT MAX(CAST(SUBSTR(inward_no, INSTR(inward_no, '-') + 1, 4) AS INTEGER)) as seq
        FROM inward WHERE inward_no LIKE 'INW/%'
        UNION ALL
        SELECT MAX(CAST(SUBSTR(inward_no, INSTR(inward_no, '-') + 1, 4) AS INTEGER)) as seq
        FROM inward_deleted WHERE inward_no LIKE 'INW/%'
    )
`;

const MAX_SEQUENCE_NO_SQL = `
    SELECT MAX(seq) as max_seq FROM (
        SELECT MAX(sequence_no) as seq FROM inward WHERE inward_no NOT LIKE 'NOINW-%'
        UNION ALL
        SELECT MAX(sequence_no) as seq FROM inward_deleted WHERE inward_no NOT LIKE 'NOINW-%'
    )
`;

// Next NNNN as a zero-padded string, e.g. "3154".
export async function nextInwardSeq(db) {
    const row = await db.prepare(MAX_INWARD_SEQ_SQL).first();
    return ((row?.max_seq || 0) + 1).toString().padStart(4, '0');
}

export async function nextInwardNo(db, dateInput) {
    const parsed = new Date(dateInput);
    const date = isNaN(parsed) ? new Date() : parsed;
    const dd   = date.getDate().toString().padStart(2, '0');
    const mm   = (date.getMonth() + 1).toString().padStart(2, '0');
    const yyyy = date.getFullYear();
    return `INW/${dd}/${mm}/${yyyy}-${await nextInwardSeq(db)}`;
}

// Manual entries (Post / Hand Delivery / Courier) arrive as
// "INW/DD/MM/YYYY-NNNN" or "INW/DD/MM/YYYY-NNNN-suffix". The admin picks the
// date and the optional suffix, but NNNN is always assigned here, so a stale
// form or a typed number can never skip ahead or reuse a number.
// Returns null if the value isn't in that shape.
export async function assignManualInwardNo(db, supplied) {
    const m = /^(INW\/\d{2}\/\d{2}\/\d{4}-)\d+(-.+)?$/.exec(String(supplied || '').trim());
    if (!m) return null;
    return `${m[1]}${await nextInwardSeq(db)}${m[2] || ''}`;
}

// sequence_no only counts real entries (not NOINW placeholders).
export async function nextSequenceNo(db) {
    const row = await db.prepare(MAX_SEQUENCE_NO_SQL).first();
    return (row?.max_seq || 0) + 1;
}
