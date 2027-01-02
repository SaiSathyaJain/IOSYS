import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { GoogleLogin } from '@react-oauth/google';
import {
    LayoutGrid, Clock, CheckCircle2, Layers, Send, ChevronsUpDown, Check, Sheet, Plus, ShieldCheck, LogOut,
    Inbox, ArrowRight, Search, X, CalendarDays, ChevronLeft, ChevronRight,
} from 'lucide-react';
import { useTeams, teamDisplayName } from '../../lib/teams.jsx';
import { inwardAPI, outwardAPI, dashboardAPI, errorMessage, errorCode } from '../../lib/api.js';
import { toast } from '../../lib/toast.js';
import { istDay, formatDate, isOverdue, dateStamp, todayIST } from '../../lib/dates.js';
import { isReceiptTracked } from '../../lib/receipt.js';
import { teamRow } from '../../lib/status.js';
import { loadLead, saveLead, fromCredential } from '../../lib/session.js';
import { downloadXlsx } from '../../lib/xlsx.js';
import { inwardSheet, outwardSheet } from '../../lib/exportRegister.js';
import { Loading, Empty, ThemeToggle, Modal } from '../../components/ui.jsx';
import EntryDrawer from './EntryDrawer.jsx';
import ReceiptModal from './ReceiptModal.jsx';
import OutwardDrawer from './OutwardDrawer.jsx';

const PAGE = 50;
const BULK_LIMIT = 100;

function useDebounced(value, ms = 300) {
    const [v, setV] = useState(value);
    useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
    return v;
}

const matches = (e, q) => !q || [e.inwardNo, e.subject, e.particularsFromWhom].some(v => String(v || '').toLowerCase().includes(q));

export default function TeamPortal() {
    const { slug } = useParams();
    const navigate = useNavigate();
    const { bySlug, loading: teamsLoading } = useTeams();
    const team = bySlug(slug);
    const code = team?.code;

    const [view, setView] = useState('overview');
    const [search, setSearch] = useState('');
    const [date, setDate] = useState('');
    const [overdueOnly, setOverdueOnly] = useState(false);
    const q = useDebounced(search.trim().toLowerCase());

    const [stats, setStats] = useState(null);
    const [pending, setPending] = useState(null);
    const [paged, setPaged] = useState({ entries: null, total: 0, page: 1, totalPages: 1 });
    const [page, setPage] = useState(1);
    const [reloadKey, setReloadKey] = useState(0);
    const refresh = () => setReloadKey(k => k + 1);

    const [open, setOpen] = useState(null);          // entry in the drawer
    const [busy, setBusy] = useState(false);
    const [outwardFor, setOutwardFor] = useState(undefined); // undefined = closed, null = unlinked, entry = linked
    const [lead, setLead] = useState(loadLead);
    const [showSignIn, setShowSignIn] = useState(false);
    const [selection, setSelection] = useState(() => new Set());
    const [receipt, setReceipt] = useState(null);    // { entries, errors }

    const isLead = !!(lead && team?.leads.some(l => l.email === lead.email) && lead.exp * 1000 > Date.now());
    const leadName = isLead ? team.leads.find(l => l.email === lead.email)?.name : null;

    // ── Data ────────────────────────────────────────────────
    useEffect(() => {
        if (!code) return;
        dashboardAPI.team(code).then(res => setStats(res.data.stats)).catch(() => {});
        inwardAPI.list({ team: code, status: 'Pending,In Progress', order: 'desc' })
            .then(res => setPending(res.data.entries))
            .catch(err => { setPending([]); toast(`Could not load pending entries: ${errorMessage(err)}`, 'error'); });
    }, [code, reloadKey]);

    const listStatus = view === 'completed' ? 'Completed' : undefined;
    useEffect(() => { setPage(1); }, [view, q, date]);
    useEffect(() => {
        if (!code || !['completed', 'all', 'outward'].includes(view)) return;
        setPaged(p => ({ ...p, entries: null }));
        const req = view === 'outward'
            ? outwardAPI.list({ team: code, search: q || undefined, date: date || undefined, page, limit: PAGE })
            : inwardAPI.list({ team: code, status: listStatus, search: q || undefined, date: date || undefined, page, limit: PAGE, order: 'desc' });
        req.then(res => setPaged({
            entries: res.data.entries || [],
            total: res.data.total ?? (res.data.entries || []).length,
            page: res.data.page || page,
            totalPages: res.data.totalPages || 1,
        })).catch(err => { setPaged({ entries: [], total: 0, page: 1, totalPages: 1 }); toast(errorMessage(err), 'error'); });
    }, [code, view, listStatus, q, date, page, reloadKey]);

    const visiblePending = useMemo(() => (pending || [])
        .filter(e => !date || istDay(e.signReceiptDatetime) === date)
        .filter(e => matches(e, q))
        .filter(e => !overdueOnly || isOverdue(e.dueDate, teamRow(e, code)?.status)), [pending, date, q, overdueOnly, code]);
    const overdueCount = (pending || []).filter(e => isOverdue(e.dueDate, teamRow(e, code)?.status)).length;

    const canReceive = useCallback((e) => isLead && isReceiptTracked(e) && !teamRow(e, code)?.receipt, [isLead, code]);
    const receivable = visiblePending.filter(canReceive);

    // Keep an updated entry everywhere it is shown.
    const replaceEntry = (entry) => {
        setPending(list => list && list.map(e => (e.id === entry.id ? entry : e)));
        setPaged(p => ({ ...p, entries: p.entries && p.entries.map(e => (e.id === entry.id ? entry : e)) }));
        setOpen(o => (o && o.id === entry.id ? entry : o));
    };
    const reloadEntry = async (id) => {
        const res = await inwardAPI.get(id, code);
        replaceEntry(res.data.entry);
        return res.data.entry;
    };

    // ── Actions ─────────────────────────────────────────────
    const setStatus = async (entry, status, fileReference) => {
        setBusy(true);
        try {
            await inwardAPI.setStatus(entry.id, code, status, { fileReference, actor: `${code} Team` });
            toast(`${entry.inwardNo} marked ${status.toLowerCase()} for ${code}`, 'success');
            if (status === 'Completed') setOpen(null); else await reloadEntry(entry.id);
            refresh();
        } catch (err) {
            toast(errorMessage(err), 'error');
        } finally {
            setBusy(false);
        }
    };

    const saveRemarks = async (entry, remarks) => {
        setBusy(true);
        try {
            await inwardAPI.setRemarks(entry.id, remarks, `${code} Team`);
            await reloadEntry(entry.id);
            toast('Remarks saved', 'success');
        } catch (err) {
            toast(errorMessage(err), 'error');
        } finally {
            setBusy(false);
        }
    };

    const needSignIn = () => { saveLead(null); setLead(null); setShowSignIn(true); };

    const openReceipt = (entries) => {
        if (!isLead) { setShowSignIn(true); return; }
        if (entries.length > BULK_LIMIT) { toast(`You can mark up to ${BULK_LIMIT} entries at a time.`, 'error'); return; }
        setReceipt({ entries, errors: {} });
    };

    const confirmReceipt = async (items) => {
        setBusy(true);
        try {
            const res = await inwardAPI.markReceivedBulk(lead.credential, code, items);
            const { received = [], failed = [] } = res.data;
            received.forEach(replaceEntry);
            setSelection(s => { const n = new Set(s); received.forEach(e => n.delete(e.id)); return n; });
            if (received.length) toast(received.length === 1 ? `${received[0].inwardNo} marked received` : `${received.length} printouts marked received`, 'success');
            if (failed.length) {
                const ids = new Set(failed.map(f => f.id));
                setReceipt(r => ({ entries: r.entries.filter(e => ids.has(e.id)), errors: Object.fromEntries(failed.map(f => [f.id, f.message])) }));
                toast(`${failed.length} could not be marked — see the reasons in the window.`, 'error');
            } else {
                setReceipt(null);
            }
        } catch (err) {
            if (errorCode(err) === 'SIGNIN_REQUIRED') { setReceipt(null); needSignIn(); }
            toast(errorMessage(err), 'error');
        } finally {
            setBusy(false);
        }
    };

    const undoReceipt = async (entry) => {
        setBusy(true);
        try {
            const res = await inwardAPI.undoReceipt(entry.id, lead.credential, code);
            replaceEntry(res.data.entry);
            toast('Receipt withdrawn', 'success');
        } catch (err) {
            if (errorCode(err) === 'SIGNIN_REQUIRED') needSignIn();
            toast(errorMessage(err), 'error');
        } finally {
            setBusy(false);
        }
    };

    const onLeadSignIn = ({ credential }) => {
        const s = fromCredential(credential);
        if (!team.leads.some(l => l.email === s.email)) {
            toast(`${s.email} is not a ${code} team lead.`, 'error');
            return;
        }
        saveLead(s);
        setLead(s);
        setShowSignIn(false);
        toast(`Signed in as ${team.leads.find(l => l.email === s.email).name}`, 'success');
    };

    const exportExcel = async () => {
        try {
            toast('Preparing Excel…');
            const [inw, out] = await Promise.all([
                inwardAPI.list({ team: code, date: date || undefined }),
                outwardAPI.list({ team: code, date: date || undefined }),
            ]);
            const suffix = date || dateStamp();
            await downloadXlsx(`IOSYS ${code} register ${suffix}.xlsx`, [
                inwardSheet(inw.data.entries, 'Inward'),
                outwardSheet(out.data.entries, 'Outward'),
            ]);
        } catch (err) {
            toast(`Could not build the Excel file: ${errorMessage(err)}`, 'error');
        }
    };

    // ── Render ──────────────────────────────────────────────
    if (teamsLoading) return <Loading />;
    if (!team) {
        return (
            <div className="center-page">
                <Empty icon={Inbox}>No team called “{slug}”. <Link to="/team">Choose a team</Link></Empty>
            </div>
        );
    }

    const pendingCount = stats ? stats.pending + stats.inProgress : null;
    const NAV = [
        { id: 'overview', label: 'Overview', icon: LayoutGrid },
        { id: 'pending', label: 'Pending', icon: Clock, count: pendingCount },
        { id: 'completed', label: 'Completed', icon: CheckCircle2, count: stats?.completed },
        { id: 'all', label: 'All assigned', icon: Layers, count: stats?.totalAssigned },
        { id: 'outward', label: 'Outward', icon: Send, count: stats?.totalOutward },
    ];
    const TITLES = { overview: `${teamDisplayName(team)} overview`, pending: 'Pending', completed: 'Completed', all: 'All assigned', outward: 'Outward sent' };
    const fmt = (n) => (n === null || n === undefined ? '–' : Number(n).toLocaleString('en-IN'));
    const go = (v) => { setView(v); setOverdueOnly(false); };

    const selectedEntries = receivable.filter(e => selection.has(e.id));
    const allSelected = receivable.length > 0 && selectedEntries.length === receivable.length;
    const withCheck = view === 'pending' && isLead && receivable.length > 0;
    const toggle = (id) => setSelection(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

    // One inward row. lastCol: 'printout' (pending lists) or 'status' (completed / all).
    const renderRow = (e, lastCol) => {
        const mine = teamRow(e, code);
        const status = mine?.status || e.assignmentStatus;
        const overdue = isOverdue(e.dueDate, status);
        const others = (e.teams || []).map(t => t.team).filter(t => t !== code);
        return (
            <div key={e.id} className={`tm-row${withCheck ? ' with-check' : ''}${selection.has(e.id) ? ' selected' : ''}`} role="button" tabIndex={0}
                onClick={() => setOpen(e)} onKeyDown={ev => { if (ev.key === 'Enter') setOpen(e); }}>
                {withCheck && (
                    <span onClick={ev => ev.stopPropagation()}>
                        {canReceive(e) && <input type="checkbox" checked={selection.has(e.id)} onChange={() => toggle(e.id)} aria-label={`Select ${e.inwardNo}`} />}
                    </span>
                )}
                <span className="tm-no" title={e.inwardNo}>{e.inwardNo}</span>
                <span className="tm-subj"><b>{e.subject || 'No subject'}</b><small>{e.particularsFromWhom || '—'}{others.length ? ` · also ${others.join(', ')}` : ''}</small></span>
                <span>{modeLabel(e.means)}</span>
                <span className="tm-dim">{shortDay(e.signReceiptDatetime)}</span>
                <span className={overdue ? 'tm-overdue' : e.dueDate ? '' : 'tm-dim'}>{e.dueDate ? shortDay(e.dueDate) : '—'}</span>
                <span onClick={ev => ev.stopPropagation()}>
                    {lastCol === 'status' ? <span className={`reg-pill ${statusTone(status)}`}>{status}</span>
                        : !isReceiptTracked(e) ? <span className="tm-dim">—</span>
                            : mine?.receipt ? <span className="reg-pill done" title={`Received by ${mine.receipt.name}`}>Received</span>
                                : canReceive(e) ? <button className="ad-btn sm" onClick={() => openReceipt([e])}><Check size={14} /> Received</button>
                                    : <span className="reg-pill none">Not received</span>}
                </span>
            </div>
        );
    };

    const renderHead = (lastCol) => (
        <div className={`tm-row tm-th${withCheck ? ' with-check' : ''}`}>
            {withCheck && <span><input type="checkbox" checked={allSelected} onChange={() => setSelection(allSelected ? new Set() : new Set(receivable.map(e => e.id)))} aria-label="Select all not received" /></span>}
            <span>Inward no.</span><span>Subject</span><span>Mode</span><span>Received</span><span>Due</span><span>{lastCol === 'status' ? 'Status' : 'Printout'}</span>
        </div>
    );

    const pendingTable = (items, limit) => {
        if (!pending) return <Loading />;
        if (!items.length) return <Empty icon={CheckCircle2}>{date ? `No pending entries on ${formatDate(date)}.` : q ? 'No pending entries match your search.' : overdueOnly ? 'Nothing overdue.' : 'All caught up — nothing pending.'}</Empty>;
        return <>{renderHead('printout')}{(limit ? items.slice(0, limit) : items).map(e => renderRow(e, 'printout'))}</>;
    };

    return (
        <div className="tm-shell">
            <aside className="tm-side">
                <div className="ad-side-top">
                    <Link to="/" className="tm-brand">
                        <img src="/sssihl-icon.jpg" alt="" />
                        <div><b>IOSYS 2.0</b><small>Team portal</small></div>
                    </Link>
                    <button className="tm-switch" onClick={() => navigate('/team')} aria-label={`Switch team, currently ${teamDisplayName(team)}`}>
                        <span><small>Team</small><b>{teamDisplayName(team)}</b></span>
                        <ChevronsUpDown size={16} />
                    </button>
                    <nav className="tm-nav" aria-label="Team navigation">
                        {NAV.map(n => (
                            <button key={n.id} className={`tm-nav-item${view === n.id ? ' active' : ''}`} onClick={() => go(n.id)} aria-current={view === n.id ? 'page' : undefined}>
                                <n.icon size={18} /><span>{n.label}</span>{n.count !== undefined && <span className="count">{fmt(n.count)}</span>}
                            </button>
                        ))}
                    </nav>
                </div>
                <div className="tm-side-foot">
                    {isLead ? (
                        <div className="tm-lead" title={lead.email}>
                            <ShieldCheck size={16} className="ok" />
                            <span><b>{leadName}</b><small>Team lead</small></span>
                            <button className="tm-icon-btn" title="Sign out" aria-label="Sign out" onClick={() => { saveLead(null); setLead(null); setSelection(new Set()); }}><LogOut size={15} /></button>
                        </div>
                    ) : (
                        <button className="tm-signin" onClick={() => setShowSignIn(true)}><ShieldCheck size={16} /> Team lead sign-in</button>
                    )}
                    <ThemeToggle className="tm-theme" />
                </div>
            </aside>

            <main className="tm-main">
                <div className="tm-page">
                    <header className="tm-head">
                        <h1>{TITLES[view]}</h1>
                        <div className="reg-actions">
                            <DayPicker value={date} onChange={setDate} />
                            <button className="ad-btn" onClick={exportExcel}><Sheet size={16} /> Excel</button>
                            <button className="ad-btn primary" onClick={() => setOutwardFor(null)}><Plus size={16} /> New outward</button>
                        </div>
                    </header>
                    {!team.assignable && <div className="callout" style={{ marginTop: 16 }}>No new entries are assigned to {teamDisplayName(team)}. Finish the open ones here and look up earlier work.</div>}

                    <section className="tm-band" aria-label="Team summary">
                        <div className={`tm-pending${view === 'pending' ? ' active' : ''}`} role="button" tabIndex={0} aria-label={`Open ${fmt(pendingCount)} pending entries`}
                            onClick={() => go('pending')} onKeyDown={ev => { if (ev.key === 'Enter') go('pending'); }}>
                            <span className="tm-go"><ArrowRight size={18} /></span>
                            <div className="tm-pending-metric">
                                <span className="num">{fmt(pendingCount)}</span>
                                <span className="txt">
                                    <b>pending</b>
                                    {overdueCount
                                        ? <button className="tm-overdue-link" onClick={ev => { ev.stopPropagation(); setView('pending'); setOverdueOnly(true); }}>{overdueCount} overdue</button>
                                        : <small>Nothing overdue</small>}
                                </span>
                            </div>
                        </div>
                        <div className="tm-stats">
                            {[['completed', 'Completed', stats?.completed], ['all', 'All assigned', stats?.totalAssigned], ['outward', 'Outward sent', stats?.totalOutward]].map(([id, label, value]) => (
                                <button key={id} className={view === id ? 'active' : ''} onClick={() => go(id)}>
                                    <span>{label}</span><b>{fmt(value)}</b>
                                </button>
                            ))}
                        </div>
                    </section>

                    {view === 'overview' ? (
                        <section className="tm-list">
                            <div className="tm-list-head">
                                <h2>Newest pending</h2>
                                <button className="tm-link" onClick={() => go('pending')}>View all <ArrowRight size={16} /></button>
                            </div>
                            {pendingTable(visiblePending, 8)}
                        </section>
                    ) : (
                        <section className="tm-list">
                            <div className="tm-tools">
                                {view === 'pending' && (
                                    <div className="ad-seg" role="group" aria-label="Pending filter">
                                        <button className={!overdueOnly ? 'active' : ''} onClick={() => setOverdueOnly(false)}>All {pending ? `(${(pending || []).length})` : ''}</button>
                                        <button className={overdueOnly ? 'active' : ''} onClick={() => setOverdueOnly(true)}>Overdue ({overdueCount})</button>
                                    </div>
                                )}
                                <label className="ad-search">
                                    <Search size={16} className="ad-icon-muted" />
                                    <input value={search} onChange={ev => setSearch(ev.target.value)} placeholder={view === 'outward' ? 'Search outward number, subject or recipient' : 'Search number, subject or sender'} />
                                    {search && <button onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>}
                                </label>
                                {withCheck && (
                                    <div className="tm-bulk">
                                        <span>{selectedEntries.length ? `${selectedEntries.length} selected` : `${receivable.length} not received`}</span>
                                        {selectedEntries.length > 0 && <button className="ad-btn sm" onClick={() => setSelection(new Set())}>Clear</button>}
                                        <button className="ad-btn sm primary" disabled={!selectedEntries.length} onClick={() => openReceipt(selectedEntries)}><Check size={14} /> Mark {selectedEntries.length || ''} received</button>
                                    </div>
                                )}
                            </div>

                            {view === 'pending' && pendingTable(visiblePending)}

                            {(view === 'completed' || view === 'all') && (!paged.entries ? <Loading /> : !paged.entries.length
                                ? <Empty icon={Layers}>{date ? `No entries on ${formatDate(date)}.` : q ? 'Nothing matches your search.' : 'No entries yet.'}</Empty>
                                : <>{renderHead('status')}{paged.entries.map(e => renderRow(e, 'status'))}</>)}

                            {view === 'outward' && (!paged.entries ? <Loading /> : !paged.entries.length
                                ? <Empty icon={Send}>{date ? `No outward on ${formatDate(date)}.` : q ? 'Nothing matches your search.' : 'No outward entries yet.'}</Empty>
                                : <>
                                    <div className="tm-row tm-th tm-out"><span>Outward no.</span><span>Subject</span><span>Mode</span><span>Date</span><span>Sent by</span><span>Reply to</span></div>
                                    {paged.entries.map(o => (
                                        <div key={o.id} className="tm-row tm-out" style={{ cursor: 'default' }}>
                                            <span className="tm-no" title={o.outwardNo}>{o.outwardNo}</span>
                                            <span className="tm-subj"><b>{o.subject || 'No subject'}</b><small>To {o.toWhom || '—'}</small></span>
                                            <span>{modeLabel(o.means)}</span>
                                            <span className="tm-dim">{shortDay(o.createdAt)}</span>
                                            <span className="tm-ellipsis">{o.sentBy || '—'}</span>
                                            <span className="tm-ellipsis tm-dim" title={o.inward?.inwardNo}>{o.inward?.inwardNo || '—'}</span>
                                        </div>
                                    ))}
                                </>)}
                        </section>
                    )}
                </div>
                {['completed', 'all', 'outward'].includes(view) && <Pager paged={paged} page={page} setPage={setPage} />}
            </main>

            {open && (
                <EntryDrawer key={open.id} entry={open} team={code} lead={isLead ? lead : null} busy={busy}
                    onClose={() => setOpen(null)} onStatus={setStatus} onSaveRemarks={saveRemarks}
                    onMarkReceived={openReceipt} onUndoReceipt={undoReceipt}
                    onOutward={(e) => { setOpen(null); setOutwardFor(e); }} />
            )}
            {receipt && <ReceiptModal entries={receipt.entries} errors={receipt.errors} busy={busy} onClose={() => setReceipt(null)} onConfirm={confirmReceipt} />}
            {outwardFor !== undefined && (
                <OutwardDrawer team={code} linkable={pending || []} linkTo={outwardFor}
                    onClose={() => setOutwardFor(undefined)} onCreated={() => { setOutwardFor(undefined); refresh(); }} />
            )}
            {showSignIn && (
                <Modal title="Team lead sign-in" onClose={() => setShowSignIn(false)}>
                    {team.leads.length ? (
                        <>
                            <p>Only the {code} team lead{team.leads.length > 1 ? 's' : ''} can mark printouts received.</p>
                            <div className="ed-leads">
                                {team.leads.map(l => <div key={l.email}><b>{l.name}</b><small>{l.email}</small></div>)}
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'center', padding: '6px 0' }}>
                                <GoogleLogin onSuccess={onLeadSignIn} onError={() => toast('Google sign-in failed. Please try again.', 'error')} />
                            </div>
                        </>
                    ) : (
                        <div className="ed-note">No team lead has been added for {code} yet. The admin adds leads under Admin → Teams &amp; leads.</div>
                    )}
                </Modal>
            )}
        </div>
    );
}

const modeLabel = (m) => (m === 'Hand Delivery' ? 'Hand delivery' : m || '—');
const shortDay = (value) => {
    if (!value) return '—';
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? String(value) : istDay(value);
    return day ? new Date(`${day}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' }) : '—';
};
const statusTone = (s) => s === 'Completed' ? 'done' : s === 'In Progress' ? 'progress' : 'pending';

// "All dates" button with a single-day picker.
function DayPicker({ value, onChange }) {
    const [open, setOpen] = useState(false);
    const ref = useRef(null);
    useEffect(() => {
        if (!open) return undefined;
        const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [open]);
    return (
        <div className="ad-pop-wrap" ref={ref}>
            <button className={`ad-btn${value ? ' on' : ''}`} onClick={() => setOpen(o => !o)} aria-expanded={open}>
                <CalendarDays size={16} className="ad-icon-muted" /> {value ? formatDate(`${value}T12:00:00+05:30`) : 'All dates'}
            </button>
            {open && (
                <div className="ad-pop" style={{ left: 'auto', right: 0 }} role="dialog" aria-label="Show entries from one day">
                    <label className="field"><span>Show entries from</span><input className="input" type="date" value={value} onChange={e => onChange(e.target.value)} autoFocus /></label>
                    <div className="ad-pop-foot">
                        <button className="ad-btn sm" onClick={() => onChange(todayIST())}>Today</button>
                        <span style={{ flex: 1 }} />
                        {value && <button className="ad-btn sm" onClick={() => onChange('')}>All dates</button>}
                        <button className="ad-btn sm primary" onClick={() => setOpen(false)}>Done</button>
                    </div>
                </div>
            )}
        </div>
    );
}

function Pager({ paged, page, setPage }) {
    if (!paged.entries) return null;
    const from = paged.total ? (page - 1) * PAGE + 1 : 0;
    const to = Math.min(page * PAGE, paged.total);
    const f = (n) => n.toLocaleString('en-IN');
    return (
        <footer className="reg-foot">
            <span>{paged.total ? `Showing ${f(from)} to ${f(to)} of ${f(paged.total)}` : 'No entries'}</span>
            <div className="reg-pager">
                <button className="ad-btn sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft size={14} /> Previous</button>
                <button className="ad-btn sm" disabled={page >= paged.totalPages} onClick={() => setPage(p => p + 1)}>Next <ChevronRight size={14} /></button>
            </div>
        </footer>
    );
}
