import { Fragment, useEffect, useMemo, useState } from 'react';
import { Mail, X, Check, Search, Inbox as InboxIcon } from 'lucide-react';
import { inboxAPI, errorMessage } from '../../lib/api.js';
import { toast } from '../../lib/toast.js';
import { istDay, dayLabel } from '../../lib/dates.js';
import { Loading, Empty } from '../../components/ui.jsx';
import EntryForm from './EntryForm.jsx';
import ListFoot, { PAGE_SIZE } from './ListFoot.jsx';

const time = (v) => {
    const d = new Date(v);
    return isNaN(d) ? '' : d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
};
const sender = (i) => i.ai_from || i.from_name || i.from_email || 'Unknown sender';

// Emails picked up from the office inbox, waiting to be accepted as inward entries.
export default function Inbox({ onCountsChanged }) {
    const [items, setItems] = useState(null);
    const [accepting, setAccepting] = useState(null);
    const [reloadKey, setReloadKey] = useState(0);
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);

    useEffect(() => {
        inboxAPI.list('pending')
            .then(res => setItems(res.data.items || []))
            .catch(err => { setItems([]); toast(errorMessage(err), 'error'); });
    }, [reloadKey]);
    const reload = () => { setReloadKey(k => k + 1); onCountsChanged?.(); };

    const matches = useMemo(() => {
        const q = search.trim().toLowerCase();
        const list = items || [];
        return q ? list.filter(i => [i.subject, sender(i), i.from_email, i.body_preview].some(v => String(v || '').toLowerCase().includes(q))) : list;
    }, [items, search]);
    useEffect(() => setPage(1), [search]);
    const rows = matches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

    const reject = async (item) => {
        if (!window.confirm(`Reject “${item.subject}”? It won't become an inward entry.`)) return;
        try {
            await inboxAPI.reject(item.id);
            toast('Email rejected', 'success');
            reload();
        } catch (err) {
            toast(errorMessage(err), 'error');
        }
    };

    let lastDay = null;
    return (
        <div className="reg">
            <div className="reg-top">
                <header className="reg-head">
                    <div className="reg-title">
                        <h1>Email inbox</h1>
                        <span>{items ? `${items.length.toLocaleString('en-IN')} waiting` : 'Loading…'}</span>
                    </div>
                </header>
                <p className="reg-lede">Emails picked up from the office inbox. Accept one to create an inward entry, or reject it.</p>
                <div className="reg-filters">
                    <label className="ad-search">
                        <Search size={16} className="ad-icon-muted" />
                        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search subject, sender or text" aria-label="Search emails" />
                        {search && <button onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>}
                    </label>
                </div>
            </div>

            <div className="reg-body">
                <div className="ib-row reg-th"><span>Received</span><span>Email</span><span /></div>
                {!items ? <Loading /> : !rows.length ? <Empty icon={InboxIcon}>{search ? 'No emails match.' : 'No emails waiting.'}</Empty> : rows.map(item => {
                    const day = istDay(item.received_at);
                    const band = day !== lastDay;
                    lastDay = day;
                    return (
                        <Fragment key={item.id}>
                            {band && <div className="reg-band">{dayLabel(day)}</div>}
                            <div className="ib-row" role="button" tabIndex={0} onClick={() => setAccepting(item)} onKeyDown={ev => { if (ev.key === 'Enter') setAccepting(item); }}>
                                <div className="ib-time"><Mail size={15} /> {time(item.received_at)}</div>
                                <div className="reg-subj">
                                    <b>{item.subject || 'No subject'}</b>
                                    <small>{sender(item)}{item.from_email && sender(item) !== item.from_email ? ` · ${item.from_email}` : ''}</small>
                                    {item.body_preview && <small className="ib-preview">{item.body_preview}</small>}
                                </div>
                                <div className="ib-actions" onClick={e => e.stopPropagation()}>
                                    <button className="ad-btn sm danger" onClick={() => reject(item)}><X size={14} /> Reject</button>
                                    <button className="ad-btn sm primary" onClick={() => setAccepting(item)}><Check size={14} /> Accept</button>
                                </div>
                            </div>
                        </Fragment>
                    );
                })}
            </div>
            {items && <ListFoot total={matches.length} page={page} setPage={setPage} noun="emails" />}

            {accepting && <EntryForm inboxItem={accepting} onClose={() => setAccepting(null)} onSaved={() => { setAccepting(null); reload(); }} />}
        </div>
    );
}
