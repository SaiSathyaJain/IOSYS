import { useEffect, useMemo, useState } from 'react';
import { Trash2, RotateCcw, Search, X } from 'lucide-react';
import { recycleAPI, errorMessage } from '../../lib/api.js';
import { toast } from '../../lib/toast.js';
import { formatDateTime } from '../../lib/dates.js';
import { Loading, Empty } from '../../components/ui.jsx';
import ListFoot, { PAGE_SIZE } from './ListFoot.jsx';

const teamsOf = (e) => {
    try { const rows = JSON.parse(e.teamsJson || 'null'); if (rows?.length) return rows.map(r => r.team_code); } catch { /* older entries */ }
    return e.assignedTeam ? [e.assignedTeam] : [];
};

export default function RecycleBin() {
    const [items, setItems] = useState(null);
    const [reloadKey, setReloadKey] = useState(0);
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const [busy, setBusy] = useState(null);
    useEffect(() => {
        recycleAPI.list().then(res => setItems(res.data.entries || [])).catch(err => { setItems([]); toast(errorMessage(err), 'error'); });
    }, [reloadKey]);

    const matches = useMemo(() => {
        const q = search.trim().toLowerCase();
        const list = items || [];
        return q ? list.filter(e => [e.inwardNo, e.subject, e.particularsFromWhom].some(v => String(v || '').toLowerCase().includes(q))) : list;
    }, [items, search]);
    useEffect(() => setPage(1), [search]);
    const rows = matches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

    const act = async (id, fn, msg) => {
        setBusy(id);
        try { await fn(); toast(msg, 'success'); setReloadKey(k => k + 1); } catch (err) { toast(errorMessage(err), 'error'); } finally { setBusy(null); }
    };

    return (
        <div className="reg">
            <div className="reg-top">
                <header className="reg-head">
                    <div className="reg-title">
                        <h1>Recycle bin</h1>
                        <span>{items ? `${items.length.toLocaleString('en-IN')} deleted ${items.length === 1 ? 'entry' : 'entries'}` : 'Loading…'}</span>
                    </div>
                </header>
                <p className="reg-lede">Deleted entries keep their number, so it is never reused. Restoring brings back their teams and statuses.</p>
                <div className="reg-filters">
                    <label className="ad-search">
                        <Search size={16} className="ad-icon-muted" />
                        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search number, subject or sender" aria-label="Search deleted entries" />
                        {search && <button onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>}
                    </label>
                </div>
            </div>

            <div className="reg-body">
                <div className="rb-row reg-th"><span>Inward no.</span><span>Subject</span><span>Teams</span><span>Deleted</span><span /></div>
                {!items ? <Loading /> : !rows.length ? <Empty icon={Trash2}>{search ? 'No deleted entries match.' : 'The recycle bin is empty.'}</Empty> : rows.map(e => {
                    const teams = teamsOf(e);
                    return (
                        <div key={e.id} className="rb-row">
                            <div className="reg-no" title={e.inwardNo}>{e.inwardNo}</div>
                            <div className="reg-subj"><b>{e.subject || 'No subject'}</b><small>{e.particularsFromWhom || '—'}</small></div>
                            <div className="reg-team">{teams.length ? teams.join(', ') : <span className="reg-pill none">Unassigned</span>}</div>
                            <div className="rb-when">{formatDateTime(e.deletedAt)}</div>
                            <div className="ib-actions">
                                <button className="ad-btn sm danger" disabled={busy === e.id}
                                    onClick={() => window.confirm(`Permanently delete ${e.inwardNo}? This can't be undone.`) && act(e.id, () => recycleAPI.purge(e.id), `${e.inwardNo} deleted permanently`)}>Delete forever</button>
                                <button className="ad-btn sm" disabled={busy === e.id} onClick={() => act(e.id, () => recycleAPI.restore(e.id), `${e.inwardNo} restored`)}><RotateCcw size={14} /> Restore</button>
                            </div>
                        </div>
                    );
                })}
            </div>
            {items && <ListFoot total={matches.length} page={page} setPage={setPage} />}
        </div>
    );
}
