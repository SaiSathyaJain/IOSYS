import { useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import { Drawer } from '../../components/ui.jsx';
import { outwardAPI, errorMessage } from '../../lib/api.js';
import { toast } from '../../lib/toast.js';

const MEANS = ['Email', 'Post', 'Courier', 'Hand Delivery'];
const POSTAL = ['Post', 'Courier'];

// New outward entry, recorded against this team (e.g. "UPAS 2").
// Linking it to an inward entry completes that entry for this team.
export default function OutwardDrawer({ team, linkable, linkTo, onClose, onCreated }) {
    const [nextNo, setNextNo] = useState('');
    const [busy, setBusy] = useState(false);
    const [form, setForm] = useState(() => ({
        means: 'Email', toWhom: '', subject: linkTo ? `Re: ${linkTo.subject || ''}` : '', sentBy: '',
        teamMemberEmail: localStorage.getItem('iosys2.memberEmail') || '',
        linkedInwardId: linkTo ? String(linkTo.id) : '', fileReference: '', postalTariff: '', dueDate: '', remarks: '',
    }));
    const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));

    useEffect(() => {
        outwardAPI.nextNo().then(res => setNextNo(res.data.nextNo)).catch(() => {});
    }, []);

    const options = linkTo && !linkable.some(e => e.id === linkTo.id) ? [linkTo, ...linkable] : linkable;
    const ready = form.means && form.toWhom.trim() && form.subject.trim() && form.sentBy.trim();

    const submit = async (e) => {
        e.preventDefault();
        if (!ready) return;
        setBusy(true);
        try {
            await outwardAPI.create({
                ...form,
                linkedInwardId: form.linkedInwardId ? Number(form.linkedInwardId) : null,
                postalTariff: POSTAL.includes(form.means) ? Number(form.postalTariff) || 0 : 0,
                createdByTeam: team,
                signReceiptDateTime: new Date().toISOString(),
            });
            if (form.teamMemberEmail.trim()) localStorage.setItem('iosys2.memberEmail', form.teamMemberEmail.trim());
            toast('Outward entry created', 'success');
            onCreated();
        } catch (err) {
            toast(`Could not create the outward entry: ${errorMessage(err)}`, 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <Drawer
            tag={team}
            title="New outward"
            subtitle={nextNo ? <>The next outward number is <b className="num">{nextNo}</b></> : <>Recorded for {team}</>}
            onClose={onClose}
            busy={busy}
            footer={<>
                <span className="spacer" />
                <button className="ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
                <button className="ad-btn primary" form="outward-form" disabled={!ready || busy}><Send size={15} /> {busy ? 'Saving…' : 'Create outward'}</button>
            </>}
        >
            <form id="outward-form" className="ed-form" onSubmit={submit}>
                <section>
                    <h3 className="ed-h">Reply to an inward entry</h3>
                    <div className="ed-panel">
                        <select className="select" value={form.linkedInwardId} onChange={set('linkedInwardId')} aria-label="Reply to inward entry">
                            <option value="">Not linked to an inward entry</option>
                            {options.map(e => <option key={e.id} value={e.id}>{e.inwardNo} · {(e.subject || '').slice(0, 70)}</option>)}
                        </select>
                        <small className="ed-hint">Linking completes that inward entry for {team}.</small>
                    </div>
                </section>

                <section>
                    <h3 className="ed-h">Document</h3>
                    <div className="form-grid">
                        <label className="field"><span>Mode <em>*</em></span>
                            <select className="select" value={form.means} onChange={set('means')}>{MEANS.map(m => <option key={m}>{m}</option>)}</select>
                        </label>
                        {POSTAL.includes(form.means) ? (
                            <label className="field"><span>Postal amount (₹)</span>
                                <input className="input" type="number" min="0" value={form.postalTariff} onChange={set('postalTariff')} />
                            </label>
                        ) : <span />}
                        <label className="field full"><span>To whom <em>*</em></span>
                            <input className="input" value={form.toWhom} onChange={set('toWhom')} placeholder="Recipient name or office" />
                        </label>
                        <label className="field full"><span>Subject <em>*</em></span>
                            <input className="input" value={form.subject} onChange={set('subject')} />
                        </label>
                        <label className="field"><span>File reference</span>
                            <input className="input" value={form.fileReference} onChange={set('fileReference')} />
                        </label>
                        <label className="field"><span>Due date</span>
                            <input className="input" type="date" value={form.dueDate} onChange={set('dueDate')} />
                        </label>
                    </div>
                </section>

                <section>
                    <h3 className="ed-h">Sent by</h3>
                    <div className="form-grid">
                        <label className="field"><span>Your name <em>*</em></span>
                            <input className="input" value={form.sentBy} onChange={set('sentBy')} placeholder="Your name" />
                        </label>
                        <label className="field"><span>Your email</span>
                            <input className="input" type="email" value={form.teamMemberEmail} onChange={set('teamMemberEmail')} placeholder="name@sssihl.edu.in" />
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
