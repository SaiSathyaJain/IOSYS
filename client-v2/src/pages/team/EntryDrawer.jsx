import { useState } from 'react';
import { Check, PlayCircle, Send, RotateCcw, Undo2, Save, Printer, CalendarClock, Inbox, UserCheck, FileText } from 'lucide-react';
import { Drawer } from '../../components/ui.jsx';
import { formatDateTime, formatDay, isOverdue } from '../../lib/dates.js';
import { isReceiptTracked, receiptSummary } from '../../lib/receipt.js';
import { statusClass, teamRow } from '../../lib/status.js';

const Pill = ({ status }) => <span className={`reg-pill ${statusClass(status)}`}>{status || 'Pending'}</span>;

// Full details of an entry, as seen from one team's portal, with that team's actions.
export default function EntryDrawer({ entry, team, lead, busy, onClose, onStatus, onSaveRemarks, onMarkReceived, onUndoReceipt, onOutward }) {
    const mine = teamRow(entry, team);
    const others = (entry.teams || []).filter(t => t.team !== team);
    const status = mine?.status || entry.assignmentStatus;
    const [remarks, setRemarks] = useState(entry.remarks || '');
    const [fileRef, setFileRef] = useState(entry.fileReference || '');
    const [completing, setCompleting] = useState(false);
    const tracked = isReceiptTracked(entry);
    const canReceive = !!lead && tracked && mine && !mine.receipt;
    const canUndo = !!lead && mine?.receipt?.by === lead.email;
    const overdue = isOverdue(entry.dueDate, status);

    return (
        <Drawer
            tag={entry.inwardNo}
            title={entry.subject || 'No subject'}
            subtitle={<>{entry.particularsFromWhom || 'Sender not recorded'}{entry.means && <><span className="sep">·</span>{entry.means}</>}</>}
            onClose={onClose}
            busy={busy}
            footer={mine && <>
                <button className="ad-btn" onClick={() => onOutward(entry)}><Send size={15} /> New outward</button>
                <span className="spacer" />
                {status === 'Completed'
                    ? <button className="ad-btn" disabled={busy} onClick={() => onStatus(entry, 'Pending')}><RotateCcw size={15} /> Reopen</button>
                    : <>
                        {status !== 'In Progress' && <button className="ad-btn" disabled={busy} onClick={() => onStatus(entry, 'In Progress')}><PlayCircle size={15} /> In progress</button>}
                        <button className="ad-btn primary" disabled={busy || completing} onClick={() => setCompleting(true)}><Check size={15} /> Mark complete</button>
                    </>}
            </>}
        >
            {completing && (
                <section className="ed-confirm">
                    <div className="ed-confirm-head">
                        <b>Mark complete for {team}</b>
                        {others.length > 0 && <small>{others.map(t => t.team).join(', ')} keep{others.length === 1 ? 's' : ''} its own status.</small>}
                    </div>
                    <label className="ed-field">
                        <span>File reference <em>optional</em></span>
                        <input value={fileRef} onChange={e => setFileRef(e.target.value)} placeholder="e.g. COE/EXAM/2027/12" autoFocus />
                    </label>
                    <div className="ed-row-end">
                        <button className="ad-btn sm" onClick={() => setCompleting(false)} disabled={busy}>Cancel</button>
                        <button className="ad-btn sm primary" disabled={busy} onClick={() => onStatus(entry, 'Completed', fileRef.trim())}><Check size={15} /> Confirm</button>
                    </div>
                </section>
            )}

            {mine && (
                <section className="ed-mine">
                    <div className="ed-mine-top">
                        <span className="ed-team">{team}</span>
                        <Pill status={status} />
                    </div>
                    <div className="ed-facts">
                        <div>
                            <span><CalendarClock size={14} /> Due</span>
                            <b className={overdue ? 'late' : ''}>{entry.dueDate ? formatDay(entry.dueDate) : 'No due date'}</b>
                            {overdue && <small className="ed-late">Overdue</small>}
                        </div>
                        <div>
                            <span><Inbox size={14} /> Received</span>
                            <b>{formatDateTime(entry.signReceiptDatetime) || '—'}</b>
                        </div>
                        <div>
                            <span><UserCheck size={14} /> Assigned</span>
                            <b>{formatDateTime(mine.assignedAt || entry.assignmentDate) || '—'}</b>
                        </div>
                    </div>
                    {tracked && (
                        <div className={`ed-print${mine.receipt ? ' done' : ''}`}>
                            <Printer size={16} />
                            <div className="txt">
                                <b>{mine.receipt ? 'Printout received' : 'Printout not yet received'}</b>
                                <small>
                                    {mine.receipt
                                        ? `by ${mine.receipt.name} · ${receiptSummary(mine.receipt)}`
                                        : lead ? 'Tick it once the printout reaches you.' : `The ${team} team lead signs in to mark it received.`}
                                </small>
                            </div>
                            {canReceive && <button className="ed-print-btn" disabled={busy} onClick={() => onMarkReceived([entry])}><Check size={14} /> Mark received</button>}
                            {canUndo && <button className="ed-print-btn ghost" disabled={busy} onClick={() => onUndoReceipt(entry)}><Undo2 size={14} /> Undo</button>}
                        </div>
                    )}
                    {mine.completedAt && <p className="ed-mine-note">Completed on {formatDateTime(mine.completedAt)}</p>}
                </section>
            )}

            {others.length > 0 && (
                <section>
                    <h3 className="ed-h">Also assigned to</h3>
                    <div className="ed-others">
                        {others.map(t => (
                            <div key={t.team} className="ed-other">
                                <b>{t.team}</b>
                                <small>{tracked ? (t.receipt ? `Printout received by ${t.receipt.name}` : 'Printout not yet received') : ''}</small>
                                <Pill status={t.status} />
                            </div>
                        ))}
                    </div>
                </section>
            )}

            <section>
                <h3 className="ed-h">Details</h3>
                <dl className="ed-details">
                    <div><dt>From</dt><dd>{entry.particularsFromWhom || '—'}</dd></div>
                    <div><dt>Mode</dt><dd>{entry.means || '—'}</dd></div>
                    <div><dt>File reference</dt><dd>{entry.fileReference || '—'}</dd></div>
                    <div><dt>Inward no.</dt><dd className="num">{entry.inwardNo}</dd></div>
                    <div className="full"><dt>Instructions</dt><dd className="pre">{entry.assignmentInstructions || 'No instructions from the admin.'}</dd></div>
                </dl>
            </section>

            <section>
                <h3 className="ed-h">Remarks</h3>
                <div className="ed-remarks">
                    <FileText size={16} />
                    <textarea value={remarks} onChange={e => setRemarks(e.target.value)} placeholder="Add a note for the admin and the other teams…" rows={3} />
                </div>
                <div className="ed-row-end">
                    <button className="ad-btn sm" disabled={busy || remarks === (entry.remarks || '')} onClick={() => onSaveRemarks(entry, remarks)}><Save size={14} /> Save remarks</button>
                </div>
            </section>
        </Drawer>
    );
}
