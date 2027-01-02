import { useEffect, useState } from 'react';
import { Sparkles, Plus, Loader2, Mail } from 'lucide-react';
import { Drawer, TeamCheckboxes } from '../../components/ui.jsx';
import { useTeams } from '../../lib/teams.jsx';
import { inwardAPI, aiAPI, inboxAPI, errorMessage } from '../../lib/api.js';
import { toast } from '../../lib/toast.js';

const MEANS = ['Email', 'Post', 'Hand Delivery', 'Courier'];
const MANUAL = ['Post', 'Hand Delivery', 'Courier'];

// 'YYYY-MM-DDTHH:MM' in local time, for <input type="datetime-local">.
const localNow = () => {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
};
const dmy = (localDateTime) => localDateTime.slice(0, 10).split('-').reverse().join('/');

// New inward entry (admin), or accepting an email from the inbox queue (`inboxItem`).
// Every entry needs at least one team; the admin ticks one or more.
export default function EntryForm({ inboxItem, onClose, onSaved }) {
    const { assignableGroups } = useTeams();
    const [form, setForm] = useState(() => ({
        means: inboxItem ? 'Email' : 'Email',
        particularsFromWhom: inboxItem ? (inboxItem.ai_from || inboxItem.from_name || inboxItem.from_email || '') : '',
        subject: inboxItem?.subject || '',
        receivedAt: inboxItem ? toLocal(inboxItem.received_at) : localNow(),
        suffix: '',
        teams: [],
        assignmentInstructions: '',
        dueDate: inboxItem?.ai_due_date || '',
        remarks: inboxItem?.ai_remarks || '',
    }));
    const [nextNo, setNextNo] = useState('');
    const [pasted, setPasted] = useState('');
    const [aiBusy, setAiBusy] = useState(false);
    const [busy, setBusy] = useState(false);
    const [teamError, setTeamError] = useState(false);
    const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));
    const manual = MANUAL.includes(form.means);

    useEffect(() => {
        inwardAPI.nextNo().then(res => setNextNo(res.data.nextNo)).catch(() => {});
    }, []);

    const fillWithAI = async () => {
        if (!pasted.trim()) return;
        setAiBusy(true);
        try {
            const { fields } = (await aiAPI.extract(pasted)).data;
            setForm(f => ({
                ...f,
                particularsFromWhom: fields.particularsFromWhom || f.particularsFromWhom,
                subject: fields.subject || f.subject,
                means: MEANS.includes(fields.means) ? fields.means : f.means,
                dueDate: fields.dueDate || f.dueDate,
                remarks: fields.remarks || f.remarks,
            }));
            toast('Filled from the text — check the fields and pick the team.', 'success');
        } catch (err) {
            toast(`AI fill failed: ${errorMessage(err)}`, 'error');
        } finally {
            setAiBusy(false);
        }
    };

    const submit = async (e) => {
        e.preventDefault();
        if (!form.teams.length) { setTeamError(true); toast('Choose at least one team for this entry.', 'error'); return; }
        if (!form.subject.trim()) { toast('Enter the subject.', 'error'); return; }
        setBusy(true);
        const signReceiptDateTime = new Date(form.receivedAt).toISOString();
        const common = {
            means: form.means,
            particularsFromWhom: form.particularsFromWhom.trim(),
            subject: form.subject.trim(),
            signReceiptDateTime,
            teams: form.teams,
            assignmentInstructions: form.assignmentInstructions.trim(),
            dueDate: form.dueDate || null,
            remarks: form.remarks.trim(),
        };
        try {
            let inwardNo;
            if (inboxItem) {
                inwardNo = (await inboxAPI.accept(inboxItem.id, common)).data.inwardNo;
            } else {
                // For manual means the server assigns NNNN; the date and suffix come from here.
                const manualNo = manual ? `INW/${dmy(form.receivedAt)}-${nextNo || '0000'}${form.suffix.trim() ? `-${form.suffix.trim()}` : ''}` : undefined;
                inwardNo = (await inwardAPI.create({ ...common, inwardNo: manualNo })).data.inwardNo;
            }
            toast(`${inwardNo} created for ${form.teams.join(', ')}`, 'success');
            onSaved();
        } catch (err) {
            toast(errorMessage(err), 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <Drawer
            wide
            title={inboxItem ? 'Accept email as inward entry' : 'New inward entry'}
            subtitle={nextNo ? <>The next inward number is <b className="num">{nextNo}</b></> : 'Fill in the details and pick the team.'}
            onClose={onClose}
            busy={busy}
            footer={<>
                <span className="spacer" />
                <button className="ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
                <button className="ad-btn primary" form="entry-form" disabled={busy}><Plus size={16} /> {busy ? 'Saving…' : 'Create entry'}</button>
            </>}
        >
            {inboxItem ? (
                <section className="ed-panel">
                    <div className="ed-mail-from"><Mail size={15} /> {inboxItem.from_name || ''} <span>&lt;{inboxItem.from_email}&gt;</span></div>
                    <div className="ed-mail-body">{inboxItem.body_preview}</div>
                </section>
            ) : (
                <section className="ed-ai">
                    <div className="ed-ai-head"><Sparkles size={16} /><b>Fill from a letter or email</b><small>optional</small></div>
                    <textarea className="textarea" value={pasted} onChange={e => setPasted(e.target.value)} placeholder="Paste the text here and the AI fills in the sender, subject, due date and remarks." style={{ minHeight: 72 }} />
                    <div className="ed-row-end" style={{ marginTop: 0 }}>
                        <button type="button" className="ad-btn sm" onClick={fillWithAI} disabled={!pasted.trim() || aiBusy}>
                            {aiBusy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} Fill with AI
                        </button>
                    </div>
                </section>
            )}

            <form id="entry-form" className="ed-form" onSubmit={submit}>
                <section>
                    <h3 className="ed-h">Assign to <em>*</em></h3>
                    <div className="ed-panel">
                        <TeamCheckboxes groups={assignableGroups()} value={form.teams} invalid={teamError}
                            onChange={teams => { setForm(f => ({ ...f, teams })); if (teams.length) setTeamError(false); }} />
                        {teamError ? <span className="ed-error">Choose at least one team. Entries can't be saved without one.</span>
                            : <small className="ed-hint">Tick more than one team to share the entry; each team keeps its own status.</small>}
                    </div>
                </section>

                <section>
                    <h3 className="ed-h">Document</h3>
                    <div className="form-grid">
                        {!inboxItem && (
                            <label className="field"><span>Mode</span>
                                <select className="select" value={form.means} onChange={set('means')}>{MEANS.map(m => <option key={m}>{m}</option>)}</select>
                            </label>
                        )}
                        <label className="field"><span>Received on</span>
                            <input className="input" type="datetime-local" value={form.receivedAt} onChange={set('receivedAt')} />
                        </label>
                        {manual && !inboxItem && (
                            <div className="field full">
                                <span>Inward number</span>
                                <div style={{ display: 'flex', gap: 8 }}>
                                    <input className="input num" readOnly value={`INW/${dmy(form.receivedAt)}-${nextNo || '····'}`} title="The number is assigned automatically when the entry is saved" />
                                    <input className="input" style={{ width: 160 }} value={form.suffix} onChange={set('suffix')} placeholder="Suffix (optional)" />
                                </div>
                                <small>The number is assigned automatically when you save.</small>
                            </div>
                        )}
                        <label className="field full"><span>From</span>
                            <input className="input" value={form.particularsFromWhom} onChange={set('particularsFromWhom')} placeholder="Sender name or office" />
                        </label>
                        <label className="field full"><span>Subject <em>*</em></span>
                            <input className="input" value={form.subject} onChange={set('subject')} placeholder="What the document is about" />
                        </label>
                    </div>
                </section>

                <section>
                    <h3 className="ed-h">For the team</h3>
                    <div className="form-grid">
                        <label className="field"><span>Due date</span>
                            <input className="input" type="date" value={form.dueDate || ''} onChange={set('dueDate')} />
                        </label>
                        <span />
                        <label className="field full"><span>Instructions</span>
                            <textarea className="textarea" value={form.assignmentInstructions} onChange={set('assignmentInstructions')} placeholder="What the team should do with this entry" />
                        </label>
                        <label className="field full"><span>Remarks</span>
                            <textarea className="textarea" value={form.remarks} onChange={set('remarks')} />
                        </label>
                    </div>
                </section>
            </form>
        </Drawer>
    );
}

function toLocal(value) {
    const d = new Date(value);
    if (isNaN(d)) return localNow();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
}
