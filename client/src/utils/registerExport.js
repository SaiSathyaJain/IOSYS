/**
 * Excel sheet layouts for the inward and outward registers, shared by the
 * admin portal and the team portals so both downloads look the same.
 */
import { toExcelSerial } from './xlsx.js';
import { isReceiptTracked, receiptSummary, receiptsOf, receiptTeams } from './printoutReceipt.js';

const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

// One line per team, e.g. "UPAS: Sri X, received 31 Dec 2026 · document dated 28 Dec 2026"
// or "DPAS: Not yet received".
// Blank for entries from before receipt tracking began.
function printoutReceived(e) {
    if (!isReceiptTracked(e)) return '';
    const receipts = receiptsOf(e);
    return receiptTeams(e).map(team => {
        const r = receipts[team];
        return `${team}: ${r ? `${r.name}, received ${receiptSummary(r)}` : 'Not yet received'}`;
    }).join('\n');
}

export function inwardSheet(entries, name = 'Inward') {
    const columns = [
        { header: 'Sl. No.',              width: 8,  type: 'number' },
        { header: 'Inward No.',           width: 26 },
        { header: 'Inward Date',          width: 17, type: 'datetime' },
        { header: 'Means',                width: 13 },
        { header: 'From',                 width: 34, wrap: true },
        { header: 'Subject',              width: 60, wrap: true },
        { header: 'Team',                 width: 11 },
        { header: 'Status',               width: 12 },
        { header: 'Assigned On',          width: 17, type: 'datetime' },
        { header: 'Due Date',             width: 12, type: 'date' },
        { header: 'Completed On',         width: 17, type: 'datetime' },
        { header: 'File Reference',       width: 18 },
        { header: 'Instructions',         width: 30, wrap: true },
        { header: 'Remarks',              width: 30, wrap: true },
        { header: 'Printout Received',    width: 44, wrap: true },
    ];
    const rows = entries.map((e, i) => [
        i + 1,
        text(e.inwardNo),
        toExcelSerial(e.signReceiptDatetime || e.signReceiptDateTime),
        text(e.means),
        text(e.particularsFromWhom),
        text(e.subject),
        text(e.assignedTeam) || 'Unassigned',
        text(e.assignmentStatus),
        toExcelSerial(e.assignmentDate),
        toExcelSerial(e.dueDate),
        toExcelSerial(e.completionDate),
        text(e.fileReference),
        text(e.assignmentInstructions),
        text(e.remarks),
        printoutReceived(e),
    ]);
    return { name, columns, rows };
}

export function outwardSheet(entries, name = 'Outward') {
    const columns = [
        { header: 'Sl. No.',        width: 8,  type: 'number' },
        { header: 'Outward No.',    width: 22 },
        { header: 'Date',           width: 17, type: 'datetime' },
        { header: 'To Whom',        width: 34, wrap: true },
        { header: 'Subject',        width: 60, wrap: true },
        { header: 'Means',          width: 13 },
        { header: 'Sent By',        width: 16 },
        { header: 'Team',           width: 10 },
        { header: 'File Reference', width: 18 },
        { header: 'Case',           width: 9 },
        { header: 'Due Date',       width: 12, type: 'date' },
        { header: 'Postal Amount',  width: 13, type: 'number' },
        { header: 'Remarks',        width: 30, wrap: true },
    ];
    const rows = entries.map((e, i) => [
        i + 1,
        text(e.outwardNo),
        toExcelSerial(e.createdAt),
        text(e.toWhom),
        text(e.subject),
        text(e.means),
        text(e.sentBy),
        text(e.createdByTeam),
        text(e.fileReference),
        e.caseClosed ? 'Closed' : 'Open',
        toExcelSerial(e.dueDate),
        e.postalTariff ? Number(e.postalTariff) : null,
        text(e.remarks),
    ]);
    return { name, columns, rows };
}

// 'YYYY-MM-DD' in the browser's local time (IST for users), for file names.
export function localDateStamp(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
