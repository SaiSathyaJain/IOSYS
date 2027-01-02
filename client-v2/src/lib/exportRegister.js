// Excel layouts for the inward and outward registers (2.0: one status and
// receipt line per team).
import { toExcelSerial } from './xlsx.js';
import { isReceiptTracked, receiptSummary } from './receipt.js';

const text = (v) => (v === null || v === undefined ? '' : String(v).trim());
const teamsText = (e) => (e.teams || []).map(t => t.team).join(', ') || 'Unassigned';
const statusText = (e) => (e.teams || []).length > 1
    ? e.teams.map(t => `${t.team}: ${t.status}`).join('\n')
    : text(e.assignmentStatus);
const receiptText = (e) => !isReceiptTracked(e) ? '' :
    (e.teams || []).map(t => `${t.team}: ${t.receipt ? `${t.receipt.name}, received ${receiptSummary(t.receipt)}` : 'Not yet received'}`).join('\n');

export function inwardSheet(entries, name = 'Inward') {
    const columns = [
        { header: 'Sl. No.', width: 8, type: 'number' },
        { header: 'Inward No.', width: 26 },
        { header: 'Inward Date', width: 17, type: 'datetime' },
        { header: 'Means', width: 13 },
        { header: 'From', width: 34, wrap: true },
        { header: 'Subject', width: 60, wrap: true },
        { header: 'Teams', width: 18, wrap: true },
        { header: 'Status', width: 20, wrap: true },
        { header: 'Assigned On', width: 17, type: 'datetime' },
        { header: 'Due Date', width: 12, type: 'date' },
        { header: 'Completed On', width: 17, type: 'datetime' },
        { header: 'File Reference', width: 18 },
        { header: 'Instructions', width: 30, wrap: true },
        { header: 'Remarks', width: 30, wrap: true },
        { header: 'Printout Received', width: 44, wrap: true },
    ];
    const rows = entries.map((e, i) => [
        i + 1, text(e.inwardNo), toExcelSerial(e.signReceiptDatetime), text(e.means),
        text(e.particularsFromWhom), text(e.subject), teamsText(e), statusText(e),
        toExcelSerial(e.assignmentDate), toExcelSerial(e.dueDate), toExcelSerial(e.completionDate),
        text(e.fileReference), text(e.assignmentInstructions), text(e.remarks), receiptText(e),
    ]);
    return { name, columns, rows };
}

export function outwardSheet(entries, name = 'Outward') {
    const columns = [
        { header: 'Sl. No.', width: 8, type: 'number' },
        { header: 'Outward No.', width: 22 },
        { header: 'Date', width: 17, type: 'datetime' },
        { header: 'To Whom', width: 34, wrap: true },
        { header: 'Subject', width: 60, wrap: true },
        { header: 'Means', width: 13 },
        { header: 'Sent By', width: 16 },
        { header: 'Team', width: 12 },
        { header: 'File Reference', width: 18 },
        { header: 'Due Date', width: 12, type: 'date' },
        { header: 'Postal Amount', width: 13, type: 'number' },
        { header: 'Remarks', width: 30, wrap: true },
    ];
    const rows = entries.map((e, i) => [
        i + 1, text(e.outwardNo), toExcelSerial(e.createdAt), text(e.toWhom), text(e.subject),
        text(e.means), text(e.sentBy), text(e.createdByTeam), text(e.fileReference),
        toExcelSerial(e.dueDate), e.postalTariff ? Number(e.postalTariff) : null, text(e.remarks),
    ]);
    return { name, columns, rows };
}
