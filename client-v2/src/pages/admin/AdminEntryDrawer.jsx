import { useState } from 'react';
import { Save, Trash2, Printer, CalendarClock, Inbox, FileText } from 'lucide-react';
import { Drawer, TeamCheckboxes } from '../../components/ui.jsx';
import { useTeams } from '../../lib/teams.jsx';
import { inwardAPI, errorMessage } from '../../lib/api.js';
import { toast } from '../../lib/toast.js';
import { formatDateTime, formatDay, isOverdue } from '../../lib/dates.js';
import { statusClass } from '../../lib/status.js';
import { isReceiptTracked, receiptSummary } from '../../lib/receipt.js';

// An entry in the admin register: every team's status and receipt, and the
// admin's changes — teams, instructions, due date — plus delete.
export default function AdminEntryDrawer({ entry, onClose, onChanged }) {
    const { assignableGroups, byCode } = useTeams();
    const current = (entry.teams || []).map(t => t.team);
    const [teams, setTeams] = useState(current);
    const [instructions, setInstructions] = useState(entry.assignmentInstructions || '');
    const [dueDate, setDueDate] = useState(entry.dueDate || '');
    const [busy, setBusy] = useState(false);
    const tracked = isReceiptTracked(entry);

    // Teams that no longer take entries (UPAS) stay listed while the entry still has them.
    const groups = assignableGroups();
    const legacy = current.filter(c => !byCode(c)?.assignable);
    if (legacy.length) groups.unshift({ group: 'Earlier', teams: legacy.map(c => ({ code: c, name: byCode(c)?.name || c })) });

    const changed = teams.slice().sort().join() !== current.slice().sort().join()
        || instructions !== (entry.assignmentInstructions || '') || dueDate !== (entry.dueDate || '');
    const removed = current.filter(c => !teams.includes(c));

    const save = async () => {
        if (!teams.length) { toast('Keep at least one team on the entry.', 'error'); return; }
        if (removed.length && !window.confirm(`Remove ${removed.join(', ')} from ${entry.inwardNo}? Their status and printout receipt on this entry are dropped.`)) return;
        setBusy(true);
        try {
            await inwardAPI.assign(entry.id, { teams, assignmentInstructions: instructions, dueDate: dueDate || null });
            toast(`${entry.inwardNo} updated`, 'success');
            onChanged();
        } catch (err) {
            toast(errorMessage(err), 'error');
        } finally {
            setBusy(false);
        }
    };

    const remove = async () => {
        if (!window.confirm(`Move ${entry.inwardNo} to the recycle bin?`)) return;
        setBusy(true);
        try {
            await inwardAPI.remove(entry.id);
            toast(`${entry.inwardNo} moved to the recycle bin`, 'success');
            onChanged();
        } catch (err) {
            toast(errorMessage(err), 'error');
        } finally {
            setBusy(false);
        }
    };

    const teamsOn = entry.teams || [];
    const done = teamsOn.filter(t => t.status === 'Completed').length;
    const open = teamsOn.some(t => t.status !== 'Completed');

    return (
        <Drawer
            wide
            tag={entry.inwardNo}
            title={entry.subject || 'No subject'}
            subtitle={<>{entry.particularsFromWhom || 'Sender not recorded'}{entry.means && <><span className="sep">·</span>{entry.means}</>}</>}
            onClose={onClose}
            busy={busy}
            footer={<>
                <button className="ad-btn danger" onClick={remove} disabled={busy}><Trash2 size={15} /> Delete</button>
                <span className="spacer" />
                <button className="ad-btn" onClick={onClose} disabled={busy}>Close</button>
                <button className="ad-btn primary" onClick={save} disabled={!changed || busy}><Save size={15} /> Save changes</button>
            </>}
        >
            <section className="ed-mine">
                <div className="ed-mine-top">
                    <span className="ed-team">Team progress</span>
                    {teamsOn.length > 0 && <span className={`reg-pill ${done === teamsOn.length ? 'done' : 'pending'}`}>{done} of {teamsOn.length} completed</span>}
                </div>
                <div className="ed-facts">
                    <div>
                        <span><CalendarClock size={14} /> Due</span>
                        <b className={open && isOverdue(entry.dueDate, 'Pending') ? 'late' : ''}>{entry.dueDate ? formatDay(entry.dueDate) : 'No due date'}</b>
                    </div>
                    <div>
                        <span><Inbox size={14} /> Received</span>
                        <b>{formatDateTime(entry.signReceiptDatetime) || '—'}</b>
                    </div>
                    <div>
                        <span><FileText size={14} /> Created</span>
                        <b>{formatDateTime(entry.createdAt) || '—'}</b>
                    </div>
                </div>
                {teamsOn.length ? (
                    <div className="ed-teamrows">
                        {teamsOn.map(t => (
                            <div key={t.team} className="ed-teamrow">
                                <b>{t.team}</b>
                                <small>
                                    {tracked && <><Printer size={13} /> {t.receipt ? `Received by ${t.receipt.name} · ${receiptSummary(t.receipt)}` : 'Printout not yet received'}</>}
                                    {t.completedAt && <>{tracked ? ' · ' : ''}Completed {formatDateTime(t.completedAt)}</>}
                                </small>
                                <span className={`reg-pill ${statusClass(t.status)}`}>{t.status || 'Pending'}</span>
                            </div>
                        ))}
                    </div>
                ) : <div className="ed-print"><span className="txt"><b>No team on this entry</b><small>Tick one below and save.</small></span></div>}
            </section>

            <section>
                <h3 className="ed-h">Assignment</h3>
                <div className="ed-panel">
                    <div className="field">
                        <span>Teams</span>
                        <TeamCheckboxes groups={groups} value={teams} onChange={setTeams} invalid={!teams.length} />
                        <small>Teams that stay keep their status and receipt. Newly added teams start as pending.</small>
                    </div>
                    <div className="form-grid">
                        <label className="field"><span>Due date</span>
                            <input className="input" type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} />
                        </label>
                        <span />
                        <label className="field full"><span>Instructions for the team</span>
                            <textarea className="textarea" value={instructions} onChange={e => setInstructions(e.target.value)} placeholder="What the team should do with this entry" />
                        </label>
                    </div>
                </div>
            </section>

            <section>
                <h3 className="ed-h">Details</h3>
                <dl className="ed-details">
                    <div><dt>From</dt><dd>{entry.particularsFromWhom || '—'}</dd></div>
                    <div><dt>Mode</dt><dd>{entry.means || '—'}</dd></div>
                    <div><dt>File reference</dt><dd>{entry.fileReference || '—'}</dd></div>
                    <div><dt>Inward no.</dt><dd className="num">{entry.inwardNo}</dd></div>
                    <div className="full"><dt>Remarks</dt><dd className="pre">{entry.remarks || 'No remarks yet.'}</dd></div>
                </dl>
            </section>
        </Drawer>
    );
}
