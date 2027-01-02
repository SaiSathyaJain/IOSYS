import { useState } from 'react';
import { Check, CalendarCheck } from 'lucide-react';
import { Modal } from '../../components/ui.jsx';
import { formatDay, todayIST } from '../../lib/dates.js';

// Mark one or more entries' printouts received. The received date is today
// (the server records it); each entry needs the date written on its document,
// which starts as today and is changed only for older documents.
export default function ReceiptModal({ entries, errors = {}, busy, onClose, onConfirm }) {
    const today = todayIST();
    const [dates, setDates] = useState(() => Object.fromEntries(entries.map(e => [e.id, today])));
    const [applyAll, setApplyAll] = useState('');
    const single = entries.length === 1;
    const ready = entries.every(e => dates[e.id]);
    const older = entries.filter(e => dates[e.id] && dates[e.id] < today).length;

    return (
        <Modal
            wide={!single}
            busy={busy}
            title={single ? 'Mark printout received' : `Mark ${entries.length} printouts received`}
            subtitle={single ? 'Check the date written on the document.' : 'Check the date written on each document.'}
            onClose={onClose}
            footer={<>
                <span className="spacer" />
                <button className="ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
                <button className="ad-btn primary" disabled={!ready || busy} onClick={() => onConfirm(entries.map(e => ({ id: e.id, documentDate: dates[e.id] })))}>
                    <Check size={16} /> {busy ? 'Saving…' : single ? 'Confirm received' : `Confirm ${entries.length} received`}
                </button>
            </>}
        >
            <div className="ed-received">
                <CalendarCheck size={18} />
                <div><small>Date received</small><b>{formatDay(today)} · today</b></div>
                <span>Recorded automatically</span>
            </div>
            {!single && (
                <div className="field">
                    <span>Same older date for all <em className="opt">optional</em></span>
                    <div style={{ display: 'flex', gap: 8 }}>
                        <input className="input" type="date" max={today} value={applyAll} onChange={e => setApplyAll(e.target.value)} />
                        <button className="ad-btn" disabled={!applyAll || busy} onClick={() => setDates(Object.fromEntries(entries.map(e => [e.id, applyAll])))}>Apply to all</button>
                    </div>
                </div>
            )}
            <section>
                <h3 className="ed-h">{single ? 'Date on the document' : 'Date on each document'}{!single && older > 0 ? ` · ${older} with an older date` : ''}</h3>
                <small className="ed-hint" style={{ display: 'block', marginBottom: 10 }}>{single ? 'Set to today. Change it only if the document carries an older date.' : 'Each is set to today. Change only the ones whose document carries an older date.'}</small>
                <div className="ed-receipts">
                    {entries.map(e => (
                        <div key={e.id} className={`ed-receipt${errors[e.id] ? ' err' : ''}`}>
                            <div className="txt">
                                <b className="num">{e.inwardNo}</b>
                                <span title={e.subject}>{e.subject}</span>
                                {errors[e.id] && <em>{errors[e.id]}</em>}
                            </div>
                            <input className="input" type="date" required max={today}
                                aria-label={`Date on the document for ${e.inwardNo}`}
                                value={dates[e.id] || ''} onChange={ev => setDates(d => ({ ...d, [e.id]: ev.target.value }))} />
                        </div>
                    ))}
                </div>
            </section>
        </Modal>
    );
}
