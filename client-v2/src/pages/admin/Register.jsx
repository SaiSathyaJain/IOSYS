import { Fragment, useEffect, useRef, useState } from 'react';
import { Plus, Sheet, Printer, BookOpen, Search, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Mail, Package, AtSign, Truck, X } from 'lucide-react';
import { inwardAPI, errorMessage } from '../../lib/api.js';
import { toast } from '../../lib/toast.js';
import { useTeams, teamDisplayName } from '../../lib/teams.jsx';
import { formatDateTime, dateStamp, todayIST, formatDay, istDay, dayLabel } from '../../lib/dates.js';
import { downloadXlsx } from '../../lib/xlsx.js';
import { inwardSheet } from '../../lib/exportRegister.js';
import { Loading, Empty } from '../../components/ui.jsx';
import EntryForm from './EntryForm.jsx';
import AdminEntryDrawer from './AdminEntryDrawer.jsx';

const PAGE = 50;
const STATUS_TABS = [
    { id: '', label: 'All' },
    { id: 'Pending,In Progress', label: 'Pending' },
    { id: 'Completed', label: 'Completed' },
];
const MODE_ICON = { Post: Mail, 'Hand Delivery': Package, Email: AtSign, Courier: Truck };

function useDebounced(value, ms = 300) {
    const [v, setV] = useState(value);
    useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
    return v;
}


const statusTone = (s) => s === 'Completed' ? 'done' : s === 'In Progress' ? 'progress' : s === 'Unassigned' ? 'none' : 'pending';

// "Received date" button with a small From/To panel.
function DateRange({ from, to, onChange }) {
    const [open, setOpen] = useState(false);
    const ref = useRef(null);
    useEffect(() => {
        if (!open) return undefined;
        const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [open]);
    const label = from || to
        ? from && to && from === to ? formatDay(from) : `${from ? formatDay(from) : 'Start'} – ${to ? formatDay(to) : 'today'}`
        : 'Received date';
    return (
        <div className="ad-pop-wrap" ref={ref}>
            <button className={`ad-btn${from || to ? ' on' : ''}`} onClick={() => setOpen(o => !o)} aria-expanded={open}>
                <CalendarDays size={16} className="ad-icon-muted" /> {label}
            </button>
            {open && (
                <div className="ad-pop" role="dialog" aria-label="Received date range">
                    <label className="field"><span>From</span><input className="input" type="date" value={from} max={to || undefined} onChange={e => onChange(e.target.value, to)} /></label>
                    <label className="field"><span>To</span><input className="input" type="date" value={to} min={from || undefined} onChange={e => onChange(from, e.target.value)} /></label>
                    <div className="ad-pop-foot">
                        <button className="ad-btn sm" onClick={() => onChange(todayIST(), todayIST())}>Today</button>
                        <span style={{ flex: 1 }} />
                        {(from || to) && <button className="ad-btn sm" onClick={() => onChange('', '')}>Clear</button>}
                        <button className="ad-btn sm primary" onClick={() => setOpen(false)}>Done</button>
                    </div>
                </div>
            )}
        </div>
    );
}

// The inward register: every entry, newest first, grouped by day.
export default function Register({ onCountsChanged }) {
    const { teams } = useTeams();
    const [search, setSearch] = useState('');
    const q = useDebounced(search.trim());
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [status, setStatus] = useState('');
    const [team, setTeam] = useState('');     // a team code, '' for all, or '__unassigned'
    const [manualOnly, setManualOnly] = useState(false);
    const [page, setPage] = useState(1);
    const [data, setData] = useState({ entries: null, total: 0, totalPages: 1 });
    const [reloadKey, setReloadKey] = useState(0);
    const [creating, setCreating] = useState(false);
    const [open, setOpen] = useState(null);
    const [printRows, setPrintRows] = useState(null);

    // From/To are IST days; the server compares stored UTC times, so send IST-day bounds.
    const filters = () => ({
        search: q || undefined,
        dateFrom: from ? new Date(`${from}T00:00:00+05:30`).toISOString() : undefined,
        dateTo: to ? new Date(`${to}T23:59:59.999+05:30`).toISOString() : undefined,
        status: team === '__unassigned' ? 'Unassigned' : status || undefined,
        team: team && team !== '__unassigned' ? team : undefined,
        manualOnly: manualOnly ? '1' : undefined,
    });

    useEffect(() => { setPage(1); }, [q, from, to, status, team, manualOnly]);
    useEffect(() => {
        setData(d => ({ ...d, entries: null }));
        inwardAPI.list({ ...filters(), page, limit: PAGE, order: 'desc' })
            .then(res => setData({ entries: res.data.entries, total: res.data.total, totalPages: res.data.totalPages }))
            .catch(err => { setData({ entries: [], total: 0, totalPages: 1 }); toast(errorMessage(err), 'error'); });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [q, from, to, status, team, manualOnly, page, reloadKey]);

    const reload = () => { setReloadKey(k => k + 1); onCountsChanged?.(); };
    const loadAll = async () => (await inwardAPI.list(filters())).data.entries;

    const exportExcel = async () => {
        try {
            toast('Preparing Excel…');
            const entries = await loadAll();
            const label = from || to ? `${from || 'start'} to ${to || 'today'}` : dateStamp();
            await downloadXlsx(`IOSYS inward register ${label}.xlsx`, [inwardSheet(entries)]);
        } catch (err) {
            toast(`Could not build the Excel file: ${errorMessage(err)}`, 'error');
        }
    };

    // Print the filtered register; with no dates, today's entries.
    const print = async () => {
        try {
            const params = filters();
            if (!from && !to) {
                params.dateFrom = new Date(`${todayIST()}T00:00:00+05:30`).toISOString();
                params.dateTo = new Date(`${todayIST()}T23:59:59.999+05:30`).toISOString();
            }
            setPrintRows((await inwardAPI.list(params)).data.entries);
            setTimeout(() => { window.print(); setPrintRows(null); }, 100);
        } catch (err) {
            toast(errorMessage(err), 'error');
        }
    };
    const printLabel = from || to ? `${from ? formatDay(from) : 'Start'} – ${to ? formatDay(to) : 'today'}` : formatDay(todayIST());

    const filtered = !!(q || from || to || status || team || manualOnly);
    const rows = data.entries || [];
    const first = data.total ? (page - 1) * PAGE + 1 : 0;
    const last = Math.min(page * PAGE, data.total);
    const fmt = (n) => n.toLocaleString('en-IN');

    let lastDay = null;
    return (
        <div className="reg">
            <div className="reg-top no-print">
                <header className="reg-head">
                    <div className="reg-title">
                        <h1>Inward register</h1>
                        <span>{fmt(data.total)} {filtered ? `match${data.total === 1 ? 'es' : ''}` : 'entries'}</span>
                    </div>
                    <div className="reg-actions">
                        <button className="ad-btn" onClick={print} title="Print the filtered register (today's entries if no dates are set)"><Printer size={16} /> Print</button>
                        <button className="ad-btn" onClick={exportExcel}><Sheet size={16} /> Excel</button>
                        <button className="ad-btn primary" onClick={() => setCreating(true)}><Plus size={16} /> New entry</button>
                    </div>
                </header>

                <div className="reg-filters">
                    <div className="ad-seg" role="group" aria-label="Status filter">
                        {STATUS_TABS.map(t => (
                            <button key={t.label} className={status === t.id && team !== '__unassigned' ? 'active' : ''} onClick={() => { setStatus(t.id); if (team === '__unassigned') setTeam(''); }}>{t.label}</button>
                        ))}
                    </div>
                    <label className="ad-search">
                        <Search size={16} className="ad-icon-muted" />
                        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search number, subject or sender" aria-label="Search number, subject or sender" />
                        {search && <button onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>}
                    </label>
                    <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
                    <div className={`ad-select${team ? ' on' : ''}`}>
                        <select value={team} onChange={e => setTeam(e.target.value)} aria-label="Team">
                            <option value="">All teams</option>
                            {teams.map(t => <option key={t.code} value={t.code}>{teamDisplayName(t)}</option>)}
                            <option value="__unassigned">Unassigned</option>
                        </select>
                        <ChevronDown size={14} className="ad-icon-muted" />
                    </div>
                    <label className="ad-check">
                        <input type="checkbox" checked={manualOnly} onChange={e => setManualOnly(e.target.checked)} /> Manual only
                    </label>
                </div>
            </div>

            <div className="reg-body no-print">
                <div className="reg-row reg-th">
                    <span>Inward no.</span><span>Subject</span><span>Mode</span><span>Team</span><span>Status</span><span>Due</span>
                </div>
                {!data.entries ? <Loading /> : !rows.length ? <Empty icon={BookOpen}>No entries match.</Empty> : rows.map(e => {
                    const day = istDay(e.signReceiptDatetime || e.createdAt);
                    const band = day !== lastDay;
                    lastDay = day;
                    const Mode = MODE_ICON[e.means] || Mail;
                    const teamCodes = (e.teams || []).map(t => t.team);
                    const st = e.assignmentStatus || 'Pending';
                    return (
                        <Fragment key={e.id}>
                            {band && <div className="reg-band">{dayLabel(day)}</div>}
                            <div className="reg-row" role="button" tabIndex={0} onClick={() => setOpen(e)} onKeyDown={ev => { if (ev.key === 'Enter') setOpen(e); }}>
                                <div className="reg-no" title={e.inwardNo}>{e.inwardNo}</div>
                                <div className="reg-subj"><b>{e.subject}</b><small>{e.particularsFromWhom}</small></div>
                                <div className="reg-mode"><Mode size={14} />{e.means === 'Hand Delivery' ? 'Hand delivery' : e.means}</div>
                                <div className="reg-team" title={teamCodes.join(', ')}>{teamCodes.length ? teamCodes.join(', ') : <span className="ad-dim">—</span>}</div>
                                <div><span className={`reg-pill ${statusTone(st)}`}>{st}</span></div>
                                <div className={e.dueDate ? 'reg-due' : 'reg-due ad-dim'}>{e.dueDate ? new Date(`${String(e.dueDate).slice(0, 10)}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' }) : '—'}</div>
                            </div>
                        </Fragment>
                    );
                })}
            </div>

            <footer className="reg-foot no-print">
                <span>{data.total ? `Showing ${fmt(first)} to ${fmt(last)} of ${fmt(data.total)}` : 'No entries'}</span>
                <div className="reg-pager">
                    <button className="ad-btn sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft size={14} /> Previous</button>
                    <button className="ad-btn sm" disabled={page >= data.totalPages} onClick={() => setPage(p => p + 1)}>Next <ChevronRight size={14} /></button>
                </div>
            </footer>

            {printRows && (
                <div className="print-only">
                    <h2 style={{ margin: '0 0 4px' }}>Inward register — {printLabel}</h2>
                    <p style={{ margin: '0 0 12px' }}>{printRows.length} entries{manualOnly ? ' · manual entries only' : ''}</p>
                    <table className="table">
                        <thead><tr><th>#</th><th>Inward no.</th><th>Received</th><th>From</th><th>Subject</th><th>Teams</th><th>Signature</th></tr></thead>
                        <tbody>
                            {printRows.map((e, i) => (
                                <tr key={e.id}>
                                    <td>{i + 1}</td><td className="mono">{e.inwardNo}</td><td>{formatDateTime(e.signReceiptDatetime)}</td>
                                    <td>{e.particularsFromWhom}</td><td>{e.subject}</td><td>{(e.teams || []).map(t => t.team).join(', ')}</td><td style={{ width: 110 }} />
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {creating && <EntryForm onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload(); }} />}
            {open && <AdminEntryDrawer key={open.id} entry={open} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); reload(); }} />}
        </div>
    );
}
