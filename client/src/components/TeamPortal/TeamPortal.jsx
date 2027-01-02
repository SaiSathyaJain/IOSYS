import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { GoogleLogin, googleLogout } from '@react-oauth/google';
import { outwardAPI, inwardAPI, dashboardAPI } from '../../services/api';
import {
    Clock, CheckCircle2, ArrowRight, Calendar, Plus, X,
    ClipboardList, Check, FileText, Search, RefreshCw, Eye,
    ArrowUpFromLine, ArrowLeft, Loader2, AlertTriangle, Link2, Lock,
    Sun, Moon, LayoutDashboard, Send, History, User, Download, Pencil,
    ShieldCheck, LogOut
} from 'lucide-react';
import ChatBot from '../ChatBot/ChatBot';
import NotificationBell from '../NotificationBell/NotificationBell';
import { showToast } from '../Toast/toastBus';
import { isReceiptTracked, receiptsOf, receiptSummary, formatDay } from '../../utils/printoutReceipt';
import { downloadXlsx } from '../../utils/xlsx';
import { inwardSheet, outwardSheet, localDateStamp } from '../../utils/registerExport';
import './TeamPortal.css';

const TEAM_MAP = { 'upas': 'UPAS', 'dpas': 'DPAS' };
// PPAS and UPAS/PPAS were merged into UPAS — keep old bookmarks working
const LEGACY_TEAM_SLUGS = { 'ppas': 'upas', 'upas-ppas': 'upas' };

// Only these people can confirm their team received an entry's printout.
// Keep in sync with TEAM_LEADS in server/src/utils/teams.js (the server enforces it).
// The first lead of each team is the one named in the sign-in prompt.
const TEAM_LEADS = {
    UPAS: [
        { name: 'Sri Vemula Ajay Kumar', email: 'vemulaajaykumar@sssihl.edu.in' },
    ],
    DPAS: [
        { name: 'Sri P Chandra Sekhar', email: 'pchandrasekhar@sssihl.edu.in' },
        { name: 'Sri K Shanmukha Rao', email: 'shanmukharaok@sssihl.edu.in' },
    ],
};
const LEAD_STORAGE_KEY = 'teamLead';

// Payload of a Google ID token (JWT, base64url-encoded)
function decodeJwtPayload(token) {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = part + '='.repeat((4 - part.length % 4) % 4);
    const bytes = Uint8Array.from(atob(padded), ch => ch.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
}

function loadStoredLead() {
    try { return JSON.parse(localStorage.getItem(LEAD_STORAGE_KEY)) || null; } catch { return null; }
}

// IST calendar day ('YYYY-MM-DD') of a stored UTC timestamp. Values without a
// zone ("2026-12-07 03:15:00") are UTC, as SQLite stores them. Must agree with
// the server's date filter (server/src/utils/dateRange.js).
// Matches the server's limit for one "mark received" request
const BULK_RECEIPT_LIMIT = 100;

const istDay = (value) => {
    if (!value) return '';
    const s = String(value);
    const t = Date.parse(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s) ? s : s.replace(' ', 'T') + 'Z');
    return isNaN(t) ? '' : new Date(t + 330 * 60000).toISOString().slice(0, 10);
};

function TeamPortal() {
    const { teamSlug } = useParams();
    const navigate = useNavigate();
    const selectedTeam = TEAM_MAP[teamSlug] || '';

    useEffect(() => {
        const target = LEGACY_TEAM_SLUGS[teamSlug];
        if (target) navigate(`/team/${target}`, { replace: true });
    }, [teamSlug, navigate]);

    // Set when a member submits an outward entry — lets notifications addressed
    // to them personally show up alongside the team-wide feed
    const [teamMemberIdentity] = useState(() => {
        try { return JSON.parse(localStorage.getItem('teamUser'))?.email || null; } catch { return null; }
    });

    const [isDarkMode, setIsDarkMode] = useState(() => localStorage.getItem('theme') !== 'light');
    const [activePage, setActivePage] = useState('dashboard');
    const [pendingFilter, setPendingFilter] = useState('all');
    const [showLimit, setShowLimit] = useState(5);
    const [filteredEntries, setFilteredEntries] = useState([]);
    const [outwardTotal, setOutwardTotal] = useState(0);
    const [outwardTotalPages, setOutwardTotalPages] = useState(1);
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [pendingInward, setPendingInward] = useState([]);
    const [teamStats, setTeamStats] = useState(null);
    const [viewTeam, setViewTeam] = useState(selectedTeam);
    const [showForm, setShowForm] = useState(false);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [pendingSearch, setPendingSearch] = useState('');
    const [completedSearch, setCompletedSearch] = useState('');
    // One date filter shared by every list in the portal ('' = all dates)
    const [filterDate, setFilterDate] = useState('');
    const [exportBusy, setExportBusy] = useState(false);
    const [outwardPage, setOutwardPage] = useState(1);
    const OUTWARD_PAGE_SIZE = 20;
    const [showDetailsModal, setShowDetailsModal] = useState(false);
    const [selectedEntry, setSelectedEntry] = useState(null);
    const [showInwardModal, setShowInwardModal] = useState(false);
    const [completeModal, setCompleteModal] = useState(null); // holds entry id
    const [completeFileRef, setCompleteFileRef] = useState('');
    const [remarksModal, setRemarksModal] = useState(null); // holds entry
    const [remarksText, setRemarksText] = useState('');
    const [selectedInwardEntry, setSelectedInwardEntry] = useState(null);
    const [completedInward, setCompletedInward] = useState([]);
    const [completedTotal, setCompletedTotal] = useState(0);
    const [completedTotalPages, setCompletedTotalPages] = useState(1);
    const [completedPage, setCompletedPage] = useState(1);
    // 'completed' lists finished entries; 'all' lists every entry assigned to the team.
    const [completedScope, setCompletedScope] = useState('completed');
    const [debouncedCompletedSearch, setDebouncedCompletedSearch] = useState('');
    const COMPLETED_PAGE_SIZE = 10;
    const [nextOutwardNo, setNextOutwardNo] = useState('');
    const [editingEntry, setEditingEntry] = useState(null);
    // Entries are closed as soon as they are submitted. A closed entry's dispatch
    // details are final — only the tracking numbers that arrive later stay editable.
    const lockedToTracking = !!editingEntry?.caseClosed;
    const [ccInput, setCcInput] = useState('');
    const [ccEntries, setCcEntries] = useState([]);
    const [formData, setFormData] = useState({
        means: '', toWhom: '', subject: '', sentBy: '',
        signReceiptDateTime: '', caseClosed: false, fileReference: '',
        postalTariff: '', dueDate: '', linkedInwardId: '',
        createdByTeam: selectedTeam || '', teamMemberEmail: '',
        ackRec: '', crossNo: '', receiptNo: '', remarks: ''
    });

    // Team lead sign-in (Google). Holds { email, name, credential, exp }; the
    // credential is a Google ID token, valid for about an hour.
    const [teamLead, setTeamLead] = useState(loadStoredLead);
    const [showLeadSignIn, setShowLeadSignIn] = useState(false);
    const [receiptBusyId, setReceiptBusyId] = useState(null);
    // "Mark received" dialog, for one entry or several:
    // { entries, dates: { [id]: 'YYYY-MM-DD' }, applyAll, errors: { [id]: message } }
    const [receiptForm, setReceiptForm] = useState(null);
    // Entries ticked for "mark selected received"
    const [receiptSelection, setReceiptSelection] = useState(() => new Set());
    const portalLeads = TEAM_LEADS[selectedTeam] || [];
    const portalLead = portalLeads[0] || null;
    // "A", "A or B", "A, B or C" — every lead of this portal's team
    const joinOr = (items) => items.length > 1 ? `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}` : (items[0] || '');
    const portalLeadNames = joinOr(portalLeads.map(l => l.name));
    const isLeadSignedIn = !!(teamLead
        && portalLeads.some(l => l.email === teamLead.email)
        && teamLead.exp * 1000 > Date.now());

    const signOutLead = () => {
        setTeamLead(null);
        try { localStorage.removeItem(LEAD_STORAGE_KEY); } catch { /* ignore */ }
        googleLogout();
    };

    const handleLeadSignIn = (credentialResponse) => {
        try {
            const payload = decodeJwtPayload(credentialResponse.credential);
            const email = String(payload.email || '').toLowerCase();
            const match = portalLeads.find(l => l.email === email);
            if (!match) {
                showToast(`${payload.email} is not a ${selectedTeam} team lead. Only ${portalLeadNames || 'the team lead'} can sign in here.`, 'error');
                googleLogout();
                return;
            }
            const lead = { email, name: match.name, credential: credentialResponse.credential, exp: payload.exp };
            setTeamLead(lead);
            try { localStorage.setItem(LEAD_STORAGE_KEY, JSON.stringify(lead)); } catch { /* ignore */ }
            setShowLeadSignIn(false);
            showToast(`Signed in as ${match.name}`, 'success');
        } catch {
            showToast('Sign-in failed. Please try again.', 'error');
        }
    };

    const replaceInwardEntry = (updated) => {
        const swap = list => list.map(e => (e.id === updated.id ? updated : e));
        setPendingInward(swap);
        setCompletedInward(swap);
        setSelectedInwardEntry(prev => (prev && prev.id === updated.id ? updated : prev));
    };

    // Marking received records the date written on each document. It starts as
    // today, so the lead only changes it for a document carrying an older date.
    // The received date is always today; the server sets it.
    const openReceiptForm = (entries) => {
        if (!isLeadSignedIn) { setShowLeadSignIn(true); return; }
        if (!entries.length) return;
        if (entries.length > BULK_RECEIPT_LIMIT) {
            showToast(`You can mark up to ${BULK_RECEIPT_LIMIT} entries at a time. Please select fewer.`, 'warning');
            return;
        }
        const today = istDay(new Date().toISOString());
        setReceiptForm({ entries, dates: Object.fromEntries(entries.map(e => [e.id, today])), applyAll: '', errors: {} });
    };

    const toggleReceiptSelection = (id) => setReceiptSelection(prev => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });

    // Saves every entry in the dialog in one request. Entries the server couldn't
    // mark stay in the dialog with the reason; the rest leave the list.
    const submitReceiptForm = async () => {
        const { entries, dates } = receiptForm;
        const ids = entries.map(e => e.id);
        setReceiptBusyId(ids.length === 1 ? ids[0] : 'bulk');
        try {
            const res = await inwardAPI.markReceivedBulk(teamLead.credential, entries.map(e => ({ id: e.id, documentDate: dates[e.id] })));
            const { received = [], failed = [] } = res.data;
            received.forEach(replaceInwardEntry);
            setReceiptSelection(prev => {
                const next = new Set(prev);
                received.forEach(e => next.delete(e.id));
                return next;
            });
            if (received.length) {
                showToast(received.length === 1 ? `${received[0].inwardNo} marked as received` : `${received.length} entries marked as received`, 'success');
            }
            if (failed.length) {
                const failedIds = new Set(failed.map(f => f.id));
                setReceiptForm(f => ({
                    ...f,
                    entries: f.entries.filter(e => failedIds.has(e.id)),
                    errors: Object.fromEntries(failed.map(x => [x.id, x.message])),
                }));
                showToast(`${failed.length} ${failed.length === 1 ? 'entry' : 'entries'} could not be marked — see the reasons in the window.`, 'error');
            } else {
                setReceiptForm(null);
            }
        } catch (error) {
            const data = error.response?.data;
            if (data?.code === 'SIGNIN_REQUIRED') {
                setReceiptForm(null);
                signOutLead();
                setShowLeadSignIn(true);
            }
            showToast(data?.message || 'Could not update receipt: ' + error.message, 'error');
        } finally {
            setReceiptBusyId(null);
        }
    };

    // Used for Undo; marking received goes through the dialog (submitReceiptForm).
    const handleReceipt = async (entry, received) => {
        if (!isLeadSignedIn) { setShowLeadSignIn(true); return; }
        if (!received && !window.confirm(`Undo the receipt for ${entry.inwardNo}? It will show as not received again.`)) return;
        setReceiptBusyId(entry.id);
        try {
            const res = await inwardAPI.markReceived(entry.id, teamLead.credential, received);
            replaceInwardEntry(res.data.entry);
            showToast(received ? `${entry.inwardNo} marked as received` : `Receipt undone for ${entry.inwardNo}`, 'success');
        } catch (error) {
            const data = error.response?.data;
            if (data?.code === 'SIGNIN_REQUIRED') {
                signOutLead();
                setShowLeadSignIn(true);
            }
            showToast(data?.message || 'Could not update receipt: ' + error.message, 'error');
        } finally {
            setReceiptBusyId(null);
        }
    };

    // This portal's own team receipt. Receipts are per team, so on an "All Team"
    // entry UPAS's tick doesn't mark it received for DPAS (and vice versa).
    const teamReceipt = (entry) => receiptsOf(entry)[selectedTeam] || null;

    // Entries the signed-in lead can still mark received for this team
    const canMarkReceived = (entry) => isLeadSignedIn && isReceiptTracked(entry) && !teamReceipt(entry);

    // Checkbox on each card the lead can mark received
    const renderReceiptCheckbox = (entry) => !canMarkReceived(entry) ? null : (
        <input type="checkbox" className="tp-receipt-check" checked={receiptSelection.has(entry.id)}
            onChange={() => toggleReceiptSelection(entry.id)} aria-label={`Select ${entry.inwardNo} to mark received`}
            title="Select to mark received together with others"/>
    );

    // Received / Not received chip shown on every assigned entry
    // Entries created before receipt tracking began show neither chip nor button.
    const renderReceiptChip = (entry) => {
        if (!isReceiptTracked(entry)) return null;
        const r = teamReceipt(entry);
        return r
        ? <span className="tp-receipt-chip received" title={`Printout received by ${r.name} on ${receiptSummary(r)}`}><Check size={10}/> RECEIVED</span>
        : <span className="tp-receipt-chip" title="The team lead has not yet confirmed receiving the printout">NOT RECEIVED</span>;
    };

    // Tick button, only for the signed-in lead of this portal
    const renderReceiptAction = (entry) => {
        if (!isLeadSignedIn || !isReceiptTracked(entry)) return null;
        const busy = receiptBusyId === entry.id;
        const r = teamReceipt(entry);
        if (!r) {
            return <button className="tp-ac-btn received" disabled={busy} onClick={() => openReceiptForm([entry])}>{busy ? 'SAVING…' : '✓ MARK RECEIVED'}</button>;
        }
        if (r.by === teamLead.email) {
            return <button className="tp-ac-btn undo" disabled={busy} onClick={() => handleReceipt(entry, false)}>{busy ? 'SAVING…' : 'UNDO RECEIVED'}</button>;
        }
        return null;
    };

    // Close topmost open modal on Escape
    useEffect(() => {
        const onEsc = (e) => {
            if (e.key !== 'Escape') return;
            if (showLeadSignIn)   { setShowLeadSignIn(false); return; }
            if (completeModal)    { setCompleteModal(null); return; }
            if (remarksModal)     { setRemarksModal(null); return; }
            if (showInwardModal)  { setShowInwardModal(false); return; }
            if (showDetailsModal) { setShowDetailsModal(false); return; }
            if (showForm)         { setShowForm(false); }
        };
        document.addEventListener('keydown', onEsc);
        return () => document.removeEventListener('keydown', onEsc);
    }, [showLeadSignIn, completeModal, remarksModal, showInwardModal, showDetailsModal, showForm]);

    useEffect(() => {
        localStorage.setItem('theme', isDarkMode ? 'dark' : 'light');
        document.body.setAttribute('data-theme', isDarkMode ? 'dark' : 'light');
    }, [isDarkMode]);

    useEffect(() => { loadData(); }, [selectedTeam]);
    useEffect(() => {
        const t = setTimeout(() => setDebouncedSearch(searchTerm), 300);
        return () => clearTimeout(t);
    }, [searchTerm]);
    useEffect(() => { setOutwardPage(1); }, [viewTeam, debouncedSearch, filterDate]);
    useEffect(() => { loadEntries(); }, [viewTeam, debouncedSearch, outwardPage, filterDate]);
    useEffect(() => {
        const t = setTimeout(() => setDebouncedCompletedSearch(completedSearch), 300);
        return () => clearTimeout(t);
    }, [completedSearch]);
    useEffect(() => { setCompletedPage(1); }, [selectedTeam, debouncedCompletedSearch, filterDate, completedScope]);
    useEffect(() => { loadCompletedInward(); }, [selectedTeam, debouncedCompletedSearch, completedPage, filterDate, completedScope]);
    useEffect(() => { setShowLimit(5); }, [filterDate]);
    const [pushEnabled, setPushEnabled] = useState(false);
    useEffect(() => {
        if (selectedTeam) checkPushStatus();
    }, [selectedTeam]);

    const loadData = async () => {
        setLoading(true);
        try {
            // Ask the server for open entries only — loading the team's whole history
            // (1,700+ rows) just to show the pending ones made every load take seconds.
            const inwardRes = await inwardAPI.getAll({ team: selectedTeam || undefined, status: 'Pending,In Progress' });
            // Newest first: the server returns oldest-first, which buried today's
            // entries behind "Load more" and made the "Recent" tab show the oldest five.
            const pending = (inwardRes.data.entries || []).filter(e => e.assignedTeam).reverse();
            setPendingInward(pending);
            if (selectedTeam) {
                const statsRes = await dashboardAPI.getTeamStats(selectedTeam);
                setTeamStats(statsRes.data.stats || {});
            } else {
                const statsRes = await dashboardAPI.getStats();
                const stats = statsRes.data.stats || {};
                setTeamStats({
                    totalAssigned: (stats.pendingWork || 0) + (stats.completedWork || 0),
                    pending: stats.pendingWork || 0,
                    completed: stats.completedWork || 0,
                    totalOutward: stats.totalOutward || 0
                });
            }
        } catch (error) {
            console.error('Error loading data:', error);
        } finally {
            setLoading(false);
        }
    };

    const loadCompletedInward = async () => {
        try {
            const res = await inwardAPI.getAll({
                team: selectedTeam || undefined,
                status: completedScope === 'all' ? undefined : 'Completed',
                search: debouncedCompletedSearch || undefined,
                date: filterDate || undefined,
                page: completedPage,
                limit: COMPLETED_PAGE_SIZE
            });
            setCompletedInward(res.data.entries || []);
            setCompletedTotal(res.data.total || 0);
            setCompletedTotalPages(res.data.totalPages || 1);
        } catch (error) {
            console.error('Error loading completed entries:', error);
        }
    };

    const loadEntries = async () => {
        try {
            const outwardRes = await outwardAPI.getAll({
                team: viewTeam,
                search: debouncedSearch || undefined,
                date: filterDate || undefined,
                page: outwardPage,
                limit: OUTWARD_PAGE_SIZE
            });
            setFilteredEntries(outwardRes.data.entries || []);
            setOutwardTotal(outwardRes.data.total || 0);
            setOutwardTotalPages(outwardRes.data.totalPages || 1);
        } catch (error) {
            console.error('Error loading entries:', error);
        }
    };

    const openForm = async (patch = {}) => {
        try {
            const res = await outwardAPI.nextNo();
            const no = res.data?.nextNo || '';
            setNextOutwardNo(no);
            if (patch.linkedInwardId) {
                const linked = pendingInward.find(e => String(e.id) === String(patch.linkedInwardId));
                if (linked) patch.crossNo = `${linked.inwardNo} ↔ ${no}`;
            }
            setFormData(prev => ({ ...prev, ...patch }));
        } catch {
            setNextOutwardNo('');
            setFormData(prev => ({ ...prev, ...patch }));
        }
        setShowForm(true);
    };

    const openEditForm = (entry) => {
        setEditingEntry(entry);
        setNextOutwardNo(entry.outwardNo);
        setCcInput('');
        setCcEntries(entry.cc ? JSON.parse(entry.cc) : []);
        setFormData({
            means: entry.means || '',
            toWhom: entry.toWhom || '',
            subject: entry.subject || '',
            sentBy: entry.sentBy || '',
            signReceiptDateTime: entry.signReceiptDatetime || '',
            caseClosed: !!entry.caseClosed,
            fileReference: entry.fileReference || '',
            postalTariff: entry.postalTariff || '',
            dueDate: entry.dueDate || '',
            linkedInwardId: entry.linkedInwardId || '',
            createdByTeam: entry.createdByTeam || selectedTeam || '',
            teamMemberEmail: entry.teamMemberEmail || '',
            ackRec: entry.ackRec || '',
            crossNo: entry.crossNo || '',
            receiptNo: entry.receiptNo || '',
            remarks: entry.remarks || ''
        });
        setShowDetailsModal(false);
        setShowForm(true);
    };

    const handleProcess = (inwardEntry) => {
        openForm({
            subject: `Re: ${inwardEntry.subject}`,
            toWhom: inwardEntry.particularsFromWhom,
            linkedInwardId: inwardEntry.id,
            createdByTeam: selectedTeam || inwardEntry.assignedTeam || '',
            fileReference: inwardEntry.fileReference || ''
        });
    };

    const handleStatusUpdate = async (id, status) => {
        try {
            await inwardAPI.updateStatus(id, status);
            loadData();
            loadCompletedInward();
        } catch (error) {
            showToast('Error updating status: ' + error.message, 'error');
        }
    };

    const handleMarkComplete = (id) => {
        setCompleteFileRef('');
        setCompleteModal(id);
    };

    const submitMarkComplete = async (e) => {
        e.preventDefault();
        try {
            await inwardAPI.updateStatus(completeModal, 'Completed', completeFileRef, `${selectedTeam} Team`);
            setCompleteModal(null);
            loadData();
            loadCompletedInward();
        } catch (error) {
            showToast('Error marking complete: ' + error.message, 'error');
        }
    };

    const openRemarksModal = (entry) => {
        setRemarksText(entry.remarks || '');
        setRemarksModal(entry);
    };

    const submitRemarks = async (e) => {
        e.preventDefault();
        try {
            await inwardAPI.updateRemarks(remarksModal.id, remarksText, `${selectedTeam} Team`);
            setRemarksModal(null);
            loadData();
            loadCompletedInward();
        } catch (error) {
            showToast('Error saving remarks: ' + error.message, 'error');
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        try {
            const payload = {
                ...formData,
                outwardNo: nextOutwardNo,
                cc: ccEntries.length ? JSON.stringify(ccEntries) : null
            };
            if (editingEntry) {
                await outwardAPI.update(editingEntry.id, payload);
                showToast('Outward entry updated successfully!', 'success');
            } else {
                await outwardAPI.create({ ...payload, signReceiptDateTime: new Date().toISOString() });
                if (formData.teamMemberEmail) {
                    localStorage.setItem('teamUser', JSON.stringify({ email: formData.teamMemberEmail.trim(), type: 'team' }));
                }
                showToast('Outward entry created successfully!', 'success');
            }
            setShowForm(false);
            resetForm();
            loadData();
            loadEntries();
        } catch (error) {
            showToast(`Error ${editingEntry ? 'updating' : 'creating'} entry: ` + error.message, 'error');
        }
    };

    const handleCloseCase = async (id) => {
        if (!window.confirm('Are you sure you want to close this case?')) return;
        try {
            await outwardAPI.closeCase(id);
            showToast('Case closed successfully!', 'success');
            loadEntries();
            setShowDetailsModal(false);
        } catch (error) {
            showToast('Error closing case: ' + error.message, 'error');
        }
    };

    const handleChatReply = async (inwardNo) => {
        const found = pendingInward.find(e => e.inwardNo === inwardNo) || completedInward.find(e => e.inwardNo === inwardNo);
        if (found) { handleProcess(found); return; }
        try {
            const res = await inwardAPI.getAll({ team: selectedTeam || undefined, search: inwardNo });
            const serverFound = (res.data.entries || []).find(e => e.inwardNo === inwardNo);
            if (serverFound) handleProcess(serverFound);
            else showToast(`Could not find entry ${inwardNo}`, 'warning');
        } catch {
            showToast(`Could not find entry ${inwardNo}`, 'warning');
        }
    };

    const handleChatMarkComplete = (inwardNo) => {
        const found = pendingInward.find(e => e.inwardNo === inwardNo);
        if (found) handleMarkComplete(found.id);
        else showToast(`Could not find entry ${inwardNo}`, 'warning');
    };

    const handleChatCloseCase = async (outwardNo) => {
        try {
            const res = await outwardAPI.getAll({ team: viewTeam, search: outwardNo });
            const found = (res.data.entries || []).find(e => e.outwardNo === outwardNo);
            if (found) handleCloseCase(found.id);
            else showToast(`Could not find entry ${outwardNo}`, 'warning');
        } catch {
            showToast(`Could not find entry ${outwardNo}`, 'warning');
        }
    };

    const checkPushStatus = async () => {
        if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
        if (Notification.permission === 'granted') {
            await navigator.serviceWorker.register('/sw.js');
            const reg = await navigator.serviceWorker.ready;
            const existing = await reg.pushManager.getSubscription();
            if (existing) setPushEnabled(true);
        }
    };

    const registerPush = async () => {
        try {
            if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
                showToast('Push notifications are not supported in this browser.', 'warning');
                return;
            }
            const vapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
            if (!vapidKey) { console.error('VAPID public key not configured'); return; }

            const permission = await Notification.requestPermission();
            if (permission !== 'granted') { showToast('Notification permission denied.', 'warning'); return; }

            await navigator.serviceWorker.register('/sw.js');
            const reg = await navigator.serviceWorker.ready;
            const keyBytes = Uint8Array.from(
                atob(vapidKey.replace(/-/g, '+').replace(/_/g, '/')),
                c => c.charCodeAt(0)
            );

            const subscription = await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: keyBytes
            });

            const sub = subscription.toJSON();
            await fetch(`${import.meta.env.VITE_API_URL || '/api'}/push/subscribe`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ endpoint: sub.endpoint, keys: sub.keys, team: selectedTeam })
            });
            setPushEnabled(true);
        } catch (err) {
            console.error('Push registration failed:', err.message);
            showToast('Could not enable notifications: ' + err.message, 'error');
        }
    };

    const resetForm = () => {
        setNextOutwardNo('');
        setEditingEntry(null);
        setCcInput('');
        setCcEntries([]);
        setFormData({
            means: '', toWhom: '', subject: '', sentBy: '',
            signReceiptDateTime: '', caseClosed: false, fileReference: '',
            postalTariff: '', dueDate: '', linkedInwardId: '',
            createdByTeam: selectedTeam || '', teamMemberEmail: '',
            ackRec: '', crossNo: '', receiptNo: '', remarks: ''
        });
    };

    const handleAddCC = () => {
        if (!ccInput.trim()) return;
        const suffix = String.fromCharCode(65 + ccEntries.length); // A, B, C...
        setCcEntries(prev => [...prev, { name: ccInput.trim(), outwardNo: `${nextOutwardNo}-${suffix}` }]);
        setCcInput('');
    };

    const handleRemoveCC = (idx) => {
        setCcEntries(prev => {
            const updated = prev.filter((_, i) => i !== idx);
            return updated.map((e, i) => ({ ...e, outwardNo: `${nextOutwardNo}-${String.fromCharCode(65 + i)}` }));
        });
    };

    const handleChange = (e) => {
        const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
        const updated = { ...formData, [e.target.name]: value };
        if (e.target.name === 'linkedInwardId') {
            if (value) {
                const linked = pendingInward.find(en => String(en.id) === String(value));
                updated.crossNo = linked ? `${linked.inwardNo} ↔ ${nextOutwardNo}` : updated.crossNo;
            } else {
                updated.crossNo = '';
            }
        }
        setFormData(updated);
    };

    const formatDate = (dateValue) => {
        if (!dateValue) return '-';
        try {
            const date = dateValue._seconds ? new Date(dateValue._seconds * 1000) : new Date(dateValue);
            return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
        } catch { return '-'; }
    };

    const formatHeaderDate = () => new Date().toLocaleDateString('en-US', {
        weekday: 'long', day: 'numeric', month: 'short', year: 'numeric'
    });

    const isOverdue = (dueDate) => {
        if (!dueDate) return false;
        const due = dueDate._seconds ? new Date(dueDate._seconds * 1000) : new Date(dueDate);
        return due < new Date();
    };

    const isDueSoon = (dueDate) => {
        if (!dueDate) return false;
        const due = dueDate._seconds ? new Date(dueDate._seconds * 1000) : new Date(dueDate);
        const diffDays = Math.ceil((due - new Date()) / (1000 * 60 * 60 * 24));
        return diffDays >= 0 && diffDays <= 3;
    };

    const applyInwardSearch = (list, term) => {
        if (!term) return list;
        const t = term.toLowerCase();
        return list.filter(e =>
            e.inwardNo?.toLowerCase().includes(t) ||
            e.subject?.toLowerCase().includes(t) ||
            e.particularsFromWhom?.toLowerCase().includes(t)
        );
    };

    // Pending entries are all loaded up front, so the date filter is applied here;
    // completed and outward lists are paginated and filtered by the server.
    const datedPending = filterDate
        ? pendingInward.filter(e => istDay(e.signReceiptDatetime) === filterDate)
        : pendingInward;

    const getFilteredPending = () => {
        let base;
        switch (pendingFilter) {
            case 'overdue': base = datedPending.filter(e => isOverdue(e.dueDate)); break;
            case 'recent':  base = [...datedPending].slice(0, 5); break;
            default:        base = datedPending;
        }
        return applyInwardSearch(base, pendingSearch);
    };

    const filterDateLabel = filterDate
        ? new Date(`${filterDate}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
        : '';

    const renderDateFilter = () => (
        <div className={`tp-date-filter${filterDate ? ' active' : ''}`} title="Show only entries from this date">
            <Calendar size={13}/>
            <input type="date" value={filterDate} max={istDay(new Date().toISOString())}
                onChange={e => setFilterDate(e.target.value)} aria-label="Filter by date"/>
            {filterDate && (
                <button type="button" onClick={() => setFilterDate('')} title="Show all dates" aria-label="Clear date filter">
                    <X size={12}/>
                </button>
            )}
        </div>
    );

    // Excel download: the team's inward entries (every status) and its outward
    // entries, one sheet each. Follows the portal's date filter when one is set.
    const handleExport = async () => {
        setExportBusy(true);
        try {
            const date = filterDate || undefined;
            const [inRes, outRes] = await Promise.all([
                inwardAPI.getAll({ team: selectedTeam || undefined, date }),
                outwardAPI.getAll({ team: selectedTeam || undefined, date }),
            ]);
            const inward = inRes.data.entries || [];
            // Outward comes newest-first; list it oldest-first like the inward sheet
            const outward = [...(outRes.data.entries || [])].reverse();
            if (inward.length === 0 && outward.length === 0) {
                showToast(filterDate ? `No entries on ${filterDateLabel} to download.` : 'No entries to download.', 'warning');
                return;
            }
            const who = selectedTeam || 'All_Teams';
            await downloadXlsx(
                `${who}_Register_${filterDate || `All_${localDateStamp()}`}.xlsx`,
                [inwardSheet(inward, 'Inward'), outwardSheet(outward, 'Outward')]
            );
            showToast(`Downloaded ${inward.length} inward and ${outward.length} outward entries.`, 'success');
        } catch (error) {
            showToast('Could not download the Excel file: ' + (error.response?.data?.message || error.message), 'error');
        } finally {
            setExportBusy(false);
        }
    };

    // Empty-state text for the inward lists, mentioning whichever filters are active
    const emptyInwardText = (search, fallback) => {
        if (filterDate) return search ? `No matches on ${filterDateLabel}.` : `No entries on ${filterDateLabel}.`;
        return search ? 'No matches found.' : fallback;
    };

    const overdueCount     = pendingInward.filter(e => isOverdue(e.dueDate)).length;
    const datedOverdueCount = datedPending.filter(e => isOverdue(e.dueDate)).length;
    const displayedPending = getFilteredPending().slice(0, showLimit);
    const totalFiltered   = getFilteredPending().length;

    // "Select all / Mark selected received" bar above the pending lists, for the
    // signed-in lead. Covers every pending entry matching the current filters,
    // not only the ones loaded on screen.
    const renderReceiptBulkBar = () => {
        const receivable = getFilteredPending().filter(canMarkReceived);
        if (!receivable.length) return null;
        const chosen = receivable.filter(e => receiptSelection.has(e.id));
        const allChosen = chosen.length === receivable.length;
        return (
            <div className="tp-bulk-bar">
                <label className="tp-bulk-all">
                    <input type="checkbox" checked={allChosen}
                        onChange={() => setReceiptSelection(allChosen ? new Set() : new Set(receivable.map(e => e.id)))}/>
                    Select all not received ({receivable.length})
                </label>
                {chosen.length > 0 && <span className="tp-bulk-count">{chosen.length} selected</span>}
                <div className="tp-bulk-actions">
                    {chosen.length > 0 && <button className="tp-ac-btn undo" onClick={() => setReceiptSelection(new Set())}>CLEAR</button>}
                    <button className="tp-ac-btn received" disabled={!chosen.length || receiptBusyId === 'bulk'} onClick={() => openReceiptForm(chosen)}>
                        ✓ MARK {chosen.length > 1 ? `${chosen.length} ` : ''}SELECTED RECEIVED
                    </button>
                </div>
            </div>
        );
    };
    const completionRate  = teamStats?.totalAssigned > 0
        ? ((teamStats.completed || 0) / teamStats.totalAssigned * 100).toFixed(1)
        : '0.0';
    const linkedInwardEntry = formData.linkedInwardId
        ? pendingInward.find(e => String(e.id) === String(formData.linkedInwardId))
        : null;

    // Dashboard stat cards open the matching list.
    const openStatCard = (card) => {
        if (card === 'pending' || card === 'overdue') {
            setPendingFilter(card === 'overdue' ? 'overdue' : 'all');
            setShowLimit(5);
            setActivePage('pending');
        } else if (card === 'all' || card === 'completed') {
            setCompletedScope(card);
            setActivePage('completed');
        } else if (card === 'outward') {
            setViewTeam(selectedTeam);
            setActivePage('history');
        }
    };

    // The stat cards sit above every list page and switch between the lists;
    // the card for the list on screen is highlighted.
    const activeStatCard = activePage === 'pending' ? 'pending'
        : activePage === 'completed' ? (completedScope === 'all' ? 'all' : 'completed')
        : activePage === 'history' ? 'outward'
        : null;

    const renderStatCards = () => (
        <div className="tp-stats-row">
            <div className={`tp-stat-card clickable${activeStatCard === 'all' ? ' active' : ''}`} role="button" tabIndex={0} aria-pressed={activeStatCard === 'all'} title="Show every entry assigned to the team"
                onClick={() => openStatCard('all')} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openStatCard('all'); } }}>
                <div className="tp-stat-lbl">TOTAL ASSIGNED</div>
                <div className="tp-stat-val">{teamStats?.totalAssigned || 0}</div>
                <div className="tp-stat-sub">All time total</div>
                <div className="tp-stat-bar"><div className="tp-bar-fill blue" style={{width:'70%'}}/></div>
            </div>
            <div className={`tp-stat-card clickable${activeStatCard === 'pending' ? ' active' : ''}`} role="button" tabIndex={0} aria-pressed={activeStatCard === 'pending'} title="Show pending entries"
                onClick={() => openStatCard('pending')} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openStatCard('pending'); } }}>
                <div className="tp-stat-lbl">PENDING</div>
                <div className="tp-stat-val orange">{teamStats?.pending || 0}</div>
                {overdueCount > 0
                    ? <div className="tp-stat-sub warn clickable" title="Show overdue entries" onClick={e => { e.stopPropagation(); openStatCard('overdue'); }}><AlertTriangle size={11}/> {overdueCount} overdue</div>
                    : <div className="tp-stat-sub">Active tasks</div>}
                <div className="tp-stat-bar"><div className="tp-bar-fill orange" style={{width: teamStats?.totalAssigned ? `${(teamStats.pending/teamStats.totalAssigned)*100}%` : '0%'}}/></div>
            </div>
            <div className={`tp-stat-card clickable${activeStatCard === 'completed' ? ' active' : ''}`} role="button" tabIndex={0} aria-pressed={activeStatCard === 'completed'} title="Show completed entries"
                onClick={() => openStatCard('completed')} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openStatCard('completed'); } }}>
                <div className="tp-stat-lbl">COMPLETED</div>
                <div className="tp-stat-val green">{teamStats?.completed || 0}</div>
                <div className="tp-stat-sub green">{completionRate}% completion rate</div>
                <div className="tp-stat-bar"><div className="tp-bar-fill green" style={{width:`${completionRate}%`}}/></div>
            </div>
            <div className={`tp-stat-card clickable${activeStatCard === 'outward' ? ' active' : ''}`} role="button" tabIndex={0} aria-pressed={activeStatCard === 'outward'} title="Show outward entries sent"
                onClick={() => openStatCard('outward')} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openStatCard('outward'); } }}>
                <div className="tp-stat-lbl">OUTWARD SENT</div>
                <div className="tp-stat-val purple">{teamStats?.totalOutward || 0}</div>
                <div className="tp-stat-sub">This session activity</div>
                <div className="tp-stat-bar"><div className="tp-bar-fill purple" style={{width:'30%'}}/></div>
            </div>
        </div>
    );

    const navItems = [
        { id: 'dashboard', label: 'DASHBOARD', icon: <LayoutDashboard size={15} /> },
        { id: 'pending',   label: 'PENDING',   icon: <Clock size={15} /> },
        { id: 'completed', label: 'COMPLETED', icon: <CheckCircle2 size={15} /> },
        { id: 'history',   label: 'HISTORY',   icon: <History size={15} /> },
        { id: 'profile',   label: 'PROFILE',   icon: <User size={15} /> },
    ];

    return (
        <motion.div
            className={`tp-app${isDarkMode ? ' dark' : ''}`}
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
        >
            {/* ── Sidebar ── */}
            <aside className="tp-sidebar">
                <div className="tp-sidebar-logo">
                    <img src="/sssihl-icon.jpg" alt="SSSIHL" className="tp-sidebar-logo-img" />
                    <div>
                        <div className="tp-logo-title">SSSIHL · IOSYS</div>
                        <div className="tp-logo-sub">INWARD OUTWARD</div>
                    </div>
                </div>
                <nav className="tp-sidebar-nav">
                    {navItems.map(item => (
                        <button
                            key={item.id}
                            className={`tp-nav-item${activePage === item.id ? ' active' : ''}`}
                            onClick={() => { if (item.id === 'completed') setCompletedScope('completed'); setActivePage(item.id); }}
                        >
                            {item.icon}
                            <span>{item.label}</span>
                        </button>
                    ))}
                </nav>
                <div className="tp-sidebar-footer" onClick={() => navigate('/team')} title="Back to team selection">
                    {selectedTeam} TEAM
                </div>
            </aside>

            {/* ── Main ── */}
            <main className="tp-main">
                {/* Header */}
                <div className="tp-main-header">
                    <div className="tp-main-header-left">
                        {/* From a list page, back returns to the dashboard; from the dashboard, to team selection. */}
                        <button className="tp-back-btn"
                            onClick={() => activePage === 'dashboard' ? navigate('/team') : setActivePage('dashboard')}
                            title={activePage === 'dashboard' ? 'Back to team selection' : 'Back to dashboard'}>
                            <ArrowLeft size={15} />
                        </button>
                        <h1 className="tp-main-title">{navItems.find(n => n.id === activePage)?.label.charAt(0) + navItems.find(n => n.id === activePage)?.label.slice(1).toLowerCase() || 'Dashboard'}</h1>
                        <span className="tp-main-date">{formatHeaderDate()}</span>
                    </div>
                    <div className="tp-main-header-right">
                        {isLeadSignedIn ? (
                            <span className="tp-lead-pill" title={`Signed in as ${teamLead.email}`}>
                                <ShieldCheck size={14} /> {teamLead.name}
                                <button className="tp-lead-signout" onClick={signOutLead} title="Sign out team lead"><LogOut size={13} /></button>
                            </span>
                        ) : portalLead && (
                            <button className="tp-export-btn" onClick={() => setShowLeadSignIn(true)} title="Team lead sign-in to confirm printouts received">
                                <ShieldCheck size={14} /> Team Lead Sign-in
                            </button>
                        )}
                        <button className="tp-export-btn" onClick={handleExport} disabled={exportBusy}
                            title={filterDate
                                ? `Download this team's inward and outward entries for ${filterDateLabel} as an Excel (.xlsx) file`
                                : "Download all of this team's inward and outward entries as an Excel (.xlsx) file (pick a date to limit it)"}>
                            {exportBusy ? <Loader2 size={14} className="spin" /> : <Download size={14} />} Export Excel
                        </button>
                        {!pushEnabled && 'Notification' in window && Notification.permission !== 'denied' && (
                            <button className="tp-export-btn" onClick={registerPush} title="Enable push notifications" style={{ gap: '0.35rem' }}>
                                🔔 Enable Notifications
                            </button>
                        )}
                        <button className="tp-new-outward-btn" onClick={() => openForm()}>
                            <Plus size={15} /> + New Outward
                        </button>
                        <NotificationBell email={teamMemberIdentity} team={selectedTeam} />
<button className="tp-theme-btn" onClick={() => { document.body.classList.add('theme-transitioning'); setIsDarkMode(v => !v); setTimeout(() => document.body.classList.remove('theme-transitioning'), 350); }} title="Toggle theme">
                            {isDarkMode ? <Sun size={16} /> : <Moon size={16} />}
                        </button>
                    </div>
                </div>

                <div className="tp-content">
                {activePage !== 'profile' && renderStatCards()}
                <AnimatePresence mode="wait">

                {/* ── PROFILE page ── */}
                {activePage === 'profile' && (
                    <motion.div key="profile" className="tp-card" style={{maxWidth:480}} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18, ease: 'easeOut' }}>
                        <div className="tp-card-header">
                            <div className="tp-card-title-row"><User size={16} className="tp-icon-muted"/><h3>Team Profile</h3></div>
                        </div>
                        <div style={{padding:'1rem 1.25rem',display:'flex',flexDirection:'column',gap:'0.75rem'}}>
                            <div className="detail-item"><label>Team</label><span className="badge badge-team">{selectedTeam}</span></div>
                            <div className="detail-item"><label>Portal</label><span>{selectedTeam} Team Portal</span></div>
                            <div className="detail-item"><label>Total Assigned</label><span>{teamStats?.totalAssigned || 0}</span></div>
                            <div className="detail-item"><label>Pending</label><span>{teamStats?.pending || 0}</span></div>
                            <div className="detail-item"><label>Completed</label><span>{teamStats?.completed || 0}</span></div>
                            <div className="detail-item"><label>Outward Sent</label><span>{teamStats?.totalOutward || 0}</span></div>
                            <div className="detail-item"><label>Completion Rate</label><span>{completionRate}%</span></div>
                        </div>
                    </motion.div>
                )}

                {/* ── COMPLETED page ── */}
                {activePage === 'completed' && (
                    <motion.div key="completed" className="tp-card" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18, ease: 'easeOut' }}>
                        <div className="tp-card-header">
                            <div className="tp-card-title-row">
                                <CheckCircle2 size={16} className="tp-icon-muted"/>
                                <h3>{completedScope === 'all' ? 'All Assigned Entries' : 'Completed Assignments'}</h3>
                                <span className="tp-count-pill">{completedTotal}</span>
                            </div>
                            <div className="tp-history-controls">
                                <div className="tp-team-tabs">
                                    {[['completed', 'Completed'], ['all', 'All assigned']].map(([id, label]) => (
                                        <button key={id} className={`tp-team-tab${completedScope === id ? ' active' : ''}`}
                                            onClick={() => setCompletedScope(id)}>{label}</button>
                                    ))}
                                </div>
                                {renderDateFilter()}
                                <div className="tp-search-wrap">
                                    <Search size={13}/>
                                    <input type="text" placeholder="Search completed..."
                                        value={completedSearch} onChange={e => setCompletedSearch(e.target.value)}/>
                                </div>
                            </div>
                        </div>
                        {loading ? (
                            <div className="tp-center-state"><Loader2 size={24} className="spin"/></div>
                        ) : completedInward.length === 0 ? (
                            <div className="tp-center-state"><CheckCircle2 size={32} style={{opacity:0.3}}/><p>{emptyInwardText(completedSearch, completedScope === 'all' ? 'No entries assigned yet.' : 'No completed assignments yet.')}</p></div>
                        ) : (
                            <>
                                <motion.div className="tp-assign-list" variants={{ animate: { transition: { staggerChildren: 0.05 } } }} initial="initial" animate="animate">
                                    {completedInward.map(entry => (
                                        <motion.div key={entry.id} className="tp-assign-card" variants={{ initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0, transition: { duration: 0.16 } } }}>
                                            <div className="tp-ac-row">
                                                <div className="tp-ac-badges">
                                                    <span className="tp-inward-no">{entry.inwardNo}</span>
                                                    <span className="tp-team-chip">{entry.assignedTeam}</span>
                                                    {renderReceiptChip(entry)}
                                                </div>
                                                {entry.assignmentStatus === 'Completed'
                                                    ? <span className="tp-status-chip" style={{background:'#d1fae5',color:'#065f46'}}>COMPLETED</span>
                                                    : <span className="tp-status-chip">{(entry.assignmentStatus || 'Pending').toUpperCase()}</span>}
                                            </div>
                                            <h4 className="tp-ac-subject">{entry.subject}</h4>
                                            <p className="tp-ac-from">From: <strong>{entry.particularsFromWhom}</strong></p>
                                            <div className="tp-ac-actions">
                                                <button className="tp-ac-btn view" onClick={() => { setSelectedInwardEntry(entry); setShowInwardModal(true); }}>VIEW DETAILS</button>
                                            </div>
                                        </motion.div>
                                    ))}
                                </motion.div>
                                {completedTotal > COMPLETED_PAGE_SIZE && (() => {
                                    const totalPages = completedTotalPages;
                                    const pct = totalPages > 1 ? ((completedPage - 1) / (totalPages - 1)) * 100 : 0;
                                    return (
                                        <div className="table-pagination">
                                            <span className="table-note">
                                                Showing {(completedPage - 1) * COMPLETED_PAGE_SIZE + 1}–{Math.min(completedPage * COMPLETED_PAGE_SIZE, completedTotal)} of {completedTotal}
                                            </span>
                                            <div className="slider-pagination">
                                                <button className="page-arrow" disabled={completedPage === 1} onClick={() => setCompletedPage(p => p - 1)}>‹</button>
                                                <div className="slider-wrap">
                                                    <input
                                                        type="range"
                                                        className="page-slider"
                                                        min={1} max={totalPages} value={completedPage}
                                                        style={{ '--pct': `${pct}%` }}
                                                        onChange={e => setCompletedPage(Number(e.target.value))}
                                                    />
                                                </div>
                                                <button className="page-arrow" disabled={completedPage === totalPages} onClick={() => setCompletedPage(p => p + 1)}>›</button>
                                                <span className="page-badge">{completedPage} <span className="page-of">/ {totalPages}</span></span>
                                            </div>
                                        </div>
                                    );
                                })()}
                            </>
                        )}
                    </motion.div>
                )}

                {/* ── PENDING page ── */}
                {activePage === 'pending' && (
                    <motion.div key="pending" className="tp-card" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18, ease: 'easeOut' }}>
                        <div className="tp-card-header">
                            <div className="tp-card-title-row">
                                <Clock size={16} className="tp-icon-muted"/>
                                <h3>Pending Assignments</h3>
                                <span className="tp-count-pill">{datedPending.length}</span>
                                {datedOverdueCount > 0 && <span className="tp-overdue-pill">{datedOverdueCount} OVERDUE</span>}
                            </div>
                            <div className="tp-history-controls">
                                <div className="tp-filter-tabs">
                                    {['all','overdue','recent'].map(f => (
                                        <button key={f} className={`tp-ftab${pendingFilter===f?' active':''}`}
                                            onClick={() => { setPendingFilter(f); setShowLimit(5); }}>
                                            {f.charAt(0).toUpperCase()+f.slice(1)}
                                        </button>
                                    ))}
                                </div>
                                {renderDateFilter()}
                                <div className="tp-search-wrap">
                                    <Search size={13}/>
                                    <input type="text" placeholder="Search pending..."
                                        value={pendingSearch} onChange={e => setPendingSearch(e.target.value)}/>
                                </div>
                            </div>
                        </div>
                        {loading ? (
                            <div className="tp-center-state"><Loader2 size={24} className="spin"/></div>
                        ) : displayedPending.length === 0 ? (
                            <div className="tp-center-state"><CheckCircle2 size={32} style={{opacity:0.3}}/><p>{emptyInwardText(pendingSearch, `No ${pendingFilter !== 'all' ? pendingFilter : 'pending'} assignments.`)}</p></div>
                        ) : (
                            <>
                            {renderReceiptBulkBar()}
                            <motion.div className="tp-assign-list" variants={{ animate: { transition: { staggerChildren: 0.05 } } }} initial="initial" animate="animate">
                                {displayedPending.map(entry => (
                                    <motion.div key={entry.id} className={`tp-assign-card${isOverdue(entry.dueDate)?' overdue':isDueSoon(entry.dueDate)?' due-soon':''}`} variants={{ initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0, transition: { duration: 0.16 } } }}>
                                        <div className="tp-ac-row">
                                            <div className="tp-ac-badges">
                                                {renderReceiptCheckbox(entry)}
                                                <span className="tp-inward-no">{entry.inwardNo}</span>
                                                <span className="tp-team-chip">{entry.assignedTeam}</span>
                                                {renderReceiptChip(entry)}
                                                {entry.dueDate && (
                                                    <span className={`tp-due-chip${isOverdue(entry.dueDate)?' overdue':isDueSoon(entry.dueDate)?' soon':''}`}>
                                                        {isOverdue(entry.dueDate) ? <AlertTriangle size={10}/> : <Calendar size={10}/>}
                                                        {isOverdue(entry.dueDate) ? `Overdue · ${formatDate(entry.dueDate)}` : `Due Soon · ${formatDate(entry.dueDate)}`}
                                                    </span>
                                                )}
                                            </div>
                                            <span className="tp-status-chip">{entry.assignmentStatus || 'PENDING'}</span>
                                        </div>
                                        <h4 className="tp-ac-subject">{entry.subject}</h4>
                                        <p className="tp-ac-from">From: <strong>{entry.particularsFromWhom}</strong>{entry.assignmentInstructions && <> · <em>{entry.assignmentInstructions}</em></>}</p>
                                        <div className="tp-ac-actions">
                                            <button className="tp-ac-btn view" onClick={() => { setSelectedInwardEntry(entry); setShowInwardModal(true); }}>VIEW DETAILS</button>
                                            <button className="tp-ac-btn complete" onClick={() => handleMarkComplete(entry.id)}>MARK COMPLETE</button>
                                            {renderReceiptAction(entry)}
                                            <button className="tp-ac-btn forward" onClick={() => handleProcess(entry)}>OUTWARD</button>
                                        </div>
                                    </motion.div>
                                ))}
                                {totalFiltered > showLimit && (
                                    <button className="tp-load-more" onClick={() => setShowLimit(showLimit + 5)}>
                                        Showing {showLimit} of {totalFiltered} — Load more
                                    </button>
                                )}
                            </motion.div>
                            </>
                        )}
                    </motion.div>
                )}

                {/* ── OUTWARD / HISTORY page ── */}
                {activePage === 'history' && (
                    <motion.div key="history" className="tp-card" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18, ease: 'easeOut' }}>
                        <div className="tp-card-header">
                            <div className="tp-card-title-row">
                                <Send size={16} className="tp-icon-muted"/>
                                <h3>Outward History</h3>
                                <span className="tp-count-pill">{outwardTotal}</span>
                            </div>
                            <div className="tp-history-controls">
                                <div className="tp-team-tabs">
                                    {Object.entries(TEAM_MAP).filter(([,n]) => n !== selectedTeam).map(([slug, name]) => (
                                        <button key={slug}
                                            className={`tp-team-tab${viewTeam === name ? ' active' : ''}`}
                                            onClick={() => setViewTeam(viewTeam === name ? selectedTeam : name)}>
                                            {name}
                                        </button>
                                    ))}
                                </div>
                                {renderDateFilter()}
                                <div className="tp-search-wrap">
                                    <Search size={13}/>
                                    <input type="text" placeholder="Search history..."
                                        value={searchTerm} onChange={e => setSearchTerm(e.target.value)}/>
                                </div>
                            </div>
                        </div>
                        {filteredEntries.length === 0 ? (
                            <div className="tp-center-state"><ArrowUpFromLine size={28} style={{opacity:0.3}}/><p>{filterDate ? `No outward entries on ${filterDateLabel}.` : 'No outward entries yet.'}</p></div>
                        ) : (
                            <div className="tp-table-wrap">
                                <table className="tp-history-table">
                                    <thead><tr>
                                        <th>OUTWARD NO</th><th>SUBJECT</th><th>RECIPIENT</th>
                                        <th>TEAM</th><th>STATUS</th><th>DATE</th><th>ACTIONS</th>
                                    </tr></thead>
                                    <tbody>
                                        {filteredEntries.map(entry => (
                                            <tr key={entry.id}>
                                                <td className="tp-outward-link">{entry.outwardNo}</td>
                                                <td className="tp-subject-cell">{entry.subject?.length > 50 ? entry.subject.slice(0,50)+'...' : entry.subject}</td>
                                                <td>{entry.toWhom}</td>
                                                <td><span className="tp-team-chip">{entry.createdByTeam}</span></td>
                                                <td>
                                                    <div className="tp-status-tags">
                                                        {entry.caseClosed ? <span className="tp-badge-closed">CLOSED</span> : <span className="tp-badge-open">OPEN</span>}
                                                        {entry.linkedInwardId && <span className="tp-badge-linked">LINKED</span>}
                                                    </div>
                                                </td>
                                                <td className="tp-date-cell">{formatDate(entry.createdAt)}</td>
                                                <td>
                                                    <div className="tp-row-btns">
                                                        <button onClick={() => { setSelectedEntry(entry); setShowDetailsModal(true); }} title="View"><Eye size={13}/></button>
                                                        {viewTeam === selectedTeam && (
                                                            <button onClick={() => openEditForm(entry)} title={entry.caseClosed ? 'Update tracking details' : 'Edit'} className="edit-btn"><Pencil size={13}/></button>
                                                        )}
                                                        {!entry.caseClosed && viewTeam === selectedTeam && (
                                                            <button onClick={() => handleCloseCase(entry.id)} title="Close" className="close-btn"><Lock size={13}/></button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                                {outwardTotal > OUTWARD_PAGE_SIZE && (() => {
                                    const totalPages = outwardTotalPages;
                                    const pct = totalPages > 1 ? ((outwardPage - 1) / (totalPages - 1)) * 100 : 0;
                                    return (
                                        <div className="table-pagination">
                                            <span className="table-note">
                                                Showing {(outwardPage - 1) * OUTWARD_PAGE_SIZE + 1}–{Math.min(outwardPage * OUTWARD_PAGE_SIZE, outwardTotal)} of {outwardTotal}
                                            </span>
                                            <div className="slider-pagination">
                                                <button className="page-arrow" disabled={outwardPage === 1} onClick={() => setOutwardPage(p => p - 1)}>‹</button>
                                                <div className="slider-wrap">
                                                    <input
                                                        type="range"
                                                        className="page-slider"
                                                        min={1} max={totalPages} value={outwardPage}
                                                        style={{ '--pct': `${pct}%` }}
                                                        onChange={e => setOutwardPage(Number(e.target.value))}
                                                    />
                                                </div>
                                                <button className="page-arrow" disabled={outwardPage === totalPages} onClick={() => setOutwardPage(p => p + 1)}>›</button>
                                                <span className="page-badge">{outwardPage} <span className="page-of">/ {totalPages}</span></span>
                                            </div>
                                        </div>
                                    );
                                })()}
                            </div>
                        )}
                        <div className="tp-table-footer">Showing {Math.min(outwardPage * OUTWARD_PAGE_SIZE, outwardTotal)} of {outwardTotal} results</div>
                    </motion.div>
                )}

                {/* ── DASHBOARD page ── */}
                {activePage === 'dashboard' && (
                <motion.div key="dashboard" style={{ width: '100%' }} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18, ease: 'easeOut' }}>
                    {/* Pending Assignments */}
                    <div className="tp-card">
                            <div className="tp-card-header">
                                <div className="tp-card-title-row">
                                    <Clock size={16} className="tp-icon-muted"/>
                                    <h3>Pending Assignments</h3>
                                    <span className="tp-count-pill">{datedPending.length}</span>
                                    {datedOverdueCount > 0 && <span className="tp-overdue-pill">{datedOverdueCount} OVERDUE</span>}
                                </div>
                                <div className="tp-history-controls">
                                    <div className="tp-filter-tabs">
                                        {['all','overdue','recent'].map(f => (
                                            <button key={f}
                                                className={`tp-ftab${pendingFilter===f?' active':''}`}
                                                onClick={() => { setPendingFilter(f); setShowLimit(5); }}>
                                                {f.charAt(0).toUpperCase()+f.slice(1)}
                                            </button>
                                        ))}
                                    </div>
                                    {renderDateFilter()}
                                    <div className="tp-search-wrap">
                                        <Search size={13}/>
                                        <input type="text" placeholder="Search pending..."
                                            value={pendingSearch} onChange={e => setPendingSearch(e.target.value)}/>
                                    </div>
                                </div>
                            </div>

                            {loading ? (
                                <div className="tp-center-state"><Loader2 size={24} className="spin"/></div>
                            ) : displayedPending.length === 0 ? (
                                <div className="tp-center-state">
                                    <CheckCircle2 size={32} style={{opacity:0.3}}/>
                                    <p>{emptyInwardText(pendingSearch, `No ${pendingFilter !== 'all' ? pendingFilter : 'pending'} assignments.`)}</p>
                                </div>
                            ) : (
                                <>
                                {renderReceiptBulkBar()}
                                <div className="tp-assign-list">
                                    {displayedPending.map(entry => (
                                        <div key={entry.id} className={`tp-assign-card${isOverdue(entry.dueDate)?' overdue':isDueSoon(entry.dueDate)?' due-soon':''}`}>
                                            <div className="tp-ac-row">
                                                <div className="tp-ac-badges">
                                                    {renderReceiptCheckbox(entry)}
                                                    <span className="tp-inward-no">{entry.inwardNo}</span>
                                                    <span className="tp-team-chip">{entry.assignedTeam}</span>
                                                    {renderReceiptChip(entry)}
                                                    {entry.dueDate && (
                                                        <span className={`tp-due-chip${isOverdue(entry.dueDate)?' overdue':isDueSoon(entry.dueDate)?' soon':''}`}>
                                                            {isOverdue(entry.dueDate) ? <AlertTriangle size={10}/> : <Calendar size={10}/>}
                                                            {isOverdue(entry.dueDate) ? `Overdue · ${formatDate(entry.dueDate)}` : `Due Soon · ${formatDate(entry.dueDate)}`}
                                                        </span>
                                                    )}
                                                </div>
                                                <span className="tp-status-chip">{entry.assignmentStatus || 'PENDING'}</span>
                                            </div>
                                            <h4 className="tp-ac-subject">{entry.subject}</h4>
                                            <p className="tp-ac-from">
                                                From: <strong>{entry.particularsFromWhom}</strong>
                                                {entry.assignmentInstructions && <> · <em>{entry.assignmentInstructions}</em></>}
                                            </p>
                                            <div className="tp-ac-actions">
                                                <button className="tp-ac-btn view" onClick={() => { setSelectedInwardEntry(entry); setShowInwardModal(true); }}>VIEW DETAILS</button>
                                                <button className="tp-ac-btn complete" onClick={() => handleMarkComplete(entry.id)}>MARK COMPLETE</button>
                                                {renderReceiptAction(entry)}
                                                <button className="tp-ac-btn remarks" onClick={() => openRemarksModal(entry)}>REMARKS</button>
                                                <button className="tp-ac-btn forward" onClick={() => handleProcess(entry)}>OUTWARD</button>
                                            </div>
                                        </div>
                                    ))}
                                    {totalFiltered > showLimit && (
                                        <button className="tp-load-more" onClick={() => setShowLimit(showLimit + 5)}>
                                            Showing {showLimit} of {totalFiltered} — Load more
                                        </button>
                                    )}
                                </div>
                                </>
                            )}
                        </div>


                    {/* Outward History */}
                    <div className="tp-card">
                        <div className="tp-card-header">
                            <div className="tp-card-title-row">
                                <Send size={16} className="tp-icon-muted"/>
                                <h3>Outward History</h3>
                                <span className="tp-count-pill">{outwardTotal}</span>
                            </div>
                            <div className="tp-history-controls">
                                <div className="tp-team-tabs">
                                    {Object.entries(TEAM_MAP).filter(([,n]) => n !== selectedTeam).map(([slug, name]) => (
                                        <button key={slug}
                                            className={`tp-team-tab${viewTeam === name ? ' active' : ''}`}
                                            onClick={() => setViewTeam(viewTeam === name ? selectedTeam : name)}>
                                            {name}
                                        </button>
                                    ))}
                                </div>
                                {renderDateFilter()}
                                <div className="tp-search-wrap">
                                    <Search size={13}/>
                                    <input type="text" placeholder="Search history..."
                                        value={searchTerm} onChange={e => setSearchTerm(e.target.value)}/>
                                </div>
                            </div>
                        </div>

                        {filteredEntries.length === 0 ? (
                            <div className="tp-center-state">
                                <ArrowUpFromLine size={28} style={{opacity:0.3}}/>
                                <p>{filterDate ? `No outward entries on ${filterDateLabel}.` : 'No outward entries yet.'}</p>
                            </div>
                        ) : (
                            <div className="tp-table-wrap">
                                <table className="tp-history-table">
                                    <thead>
                                        <tr>
                                            <th>OUTWARD NO</th>
                                            <th>SUBJECT</th>
                                            <th>RECIPIENT</th>
                                            <th>TEAM</th>
                                            <th>STATUS</th>
                                            <th>DATE</th>
                                            <th>ACTIONS</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredEntries.map(entry => (
                                            <tr key={entry.id}>
                                                <td className="tp-outward-link">{entry.outwardNo}</td>
                                                <td className="tp-subject-cell">{entry.subject?.length > 50 ? entry.subject.slice(0,50)+'...' : entry.subject}</td>
                                                <td>{entry.toWhom}</td>
                                                <td><span className="tp-team-chip">{entry.createdByTeam}</span></td>
                                                <td>
                                                    <div className="tp-status-tags">
                                                        {entry.caseClosed
                                                            ? <span className="tp-badge-closed">CLOSED</span>
                                                            : <span className="tp-badge-open">OPEN</span>}
                                                        {entry.linkedInwardId && <span className="tp-badge-linked">LINKED</span>}
                                                    </div>
                                                </td>
                                                <td className="tp-date-cell">{formatDate(entry.createdAt)}</td>
                                                <td>
                                                    <div className="tp-row-btns">
                                                        <button onClick={() => { setSelectedEntry(entry); setShowDetailsModal(true); }} title="View"><Eye size={13}/></button>
                                                        {viewTeam === selectedTeam && (
                                                            <button onClick={() => openEditForm(entry)} title={entry.caseClosed ? 'Update tracking details' : 'Edit'} className="edit-btn"><Pencil size={13}/></button>
                                                        )}
                                                        {!entry.caseClosed && viewTeam === selectedTeam && (
                                                            <button onClick={() => handleCloseCase(entry.id)} title="Close" className="close-btn"><Lock size={13}/></button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                                {outwardTotal > OUTWARD_PAGE_SIZE && (() => {
                                    const totalPages = outwardTotalPages;
                                    const pct = totalPages > 1 ? ((outwardPage - 1) / (totalPages - 1)) * 100 : 0;
                                    return (
                                        <div className="table-pagination">
                                            <span className="table-note">
                                                Showing {(outwardPage - 1) * OUTWARD_PAGE_SIZE + 1}–{Math.min(outwardPage * OUTWARD_PAGE_SIZE, outwardTotal)} of {outwardTotal}
                                            </span>
                                            <div className="slider-pagination">
                                                <button className="page-arrow" disabled={outwardPage === 1} onClick={() => setOutwardPage(p => p - 1)}>‹</button>
                                                <div className="slider-wrap">
                                                    <input
                                                        type="range"
                                                        className="page-slider"
                                                        min={1} max={totalPages} value={outwardPage}
                                                        style={{ '--pct': `${pct}%` }}
                                                        onChange={e => setOutwardPage(Number(e.target.value))}
                                                    />
                                                </div>
                                                <button className="page-arrow" disabled={outwardPage === totalPages} onClick={() => setOutwardPage(p => p + 1)}>›</button>
                                                <span className="page-badge">{outwardPage} <span className="page-of">/ {totalPages}</span></span>
                                            </div>
                                        </div>
                                    );
                                })()}
                            </div>
                        )}
                        <div className="tp-table-footer">Showing {Math.min(outwardPage * OUTWARD_PAGE_SIZE, outwardTotal)} of {outwardTotal} results</div>
                    </div>
                </motion.div>)}
                </AnimatePresence>

                </div>
            </main>

            {/* Create Outward Modal — Two-panel drawer */}
            {showForm && (
                <div className="modal-overlay drawer-overlay" onClick={() => { setShowForm(false); resetForm(); }}>
                    <div className="modal drawer tp-two-panel-drawer" onClick={e => e.stopPropagation()}>

                        {/* LEFT PANEL — inward context */}
                        <div className="tp-drawer-left">
                            <div className="tp-dl-header">
                                <Link2 size={14}/>
                                <span>Linked Inward</span>
                            </div>

                            {linkedInwardEntry ? (
                                <div className="tp-dl-body">
                                    <div className="tp-dl-badge">{linkedInwardEntry.inwardNo}</div>
                                    <div className="tp-dl-field">
                                        <span className="tp-dl-key">Subject</span>
                                        <span className="tp-dl-val">{linkedInwardEntry.subject}</span>
                                    </div>
                                    <div className="tp-dl-field">
                                        <span className="tp-dl-key">From</span>
                                        <span className="tp-dl-val">{linkedInwardEntry.particularsFromWhom}</span>
                                    </div>
                                    <div className="tp-dl-field">
                                        <span className="tp-dl-key">Team</span>
                                        <span className="tp-dl-val">{linkedInwardEntry.assignedTeam}</span>
                                    </div>
                                    <div className="tp-dl-field">
                                        <span className="tp-dl-key">Due</span>
                                        <span className="tp-dl-val">{formatDate(linkedInwardEntry.dueDate)}</span>
                                    </div>
                                    {linkedInwardEntry.assignmentInstructions && (
                                        <div className="tp-dl-field">
                                            <span className="tp-dl-key">Instructions</span>
                                            <span className="tp-dl-val">{linkedInwardEntry.assignmentInstructions}</span>
                                        </div>
                                    )}
                                    <div className="tp-dl-notice"><CheckCircle2 size={13}/> Submitting will mark this as Completed</div>
                                </div>
                            ) : (
                                <div className="tp-dl-empty">
                                    <FileText size={28}/>
                                    <p>No inward entry linked</p>
                                    <span>This will be an independent outward entry</span>
                                </div>
                            )}

                        </div>

                        {/* RIGHT PANEL — form */}
                        <div className="tp-drawer-right">
                            <div className="modal-header">
                                <h3>{editingEntry ? <><Pencil size={18}/> Edit Outward Entry</> : <><Plus size={18}/> Create Outward Entry</>}</h3>
                                <button className="btn-close" onClick={() => { setShowForm(false); resetForm(); }}><X size={18}/></button>
                            </div>
                            <div className="modal-body">
                                <form id="outward-form" onSubmit={handleSubmit}>
                                    {lockedToTracking && (
                                        <div className="tp-locked-notice">
                                            <Lock size={14}/>
                                            This case is closed — only Ack Rec, Cross No. and Receipt No. can still be updated.
                                        </div>
                                    )}
                                    <div className="grid-2">
                                        <div className="form-group">
                                            <label className="form-label">Your Team</label>
                                            <input type="text" className="form-input tp-outward-no-preview" value={`${selectedTeam} Team`} readOnly disabled/>
                                        </div>
                                        <div className="form-group">
                                            <label className="form-label">Outward No.</label>
                                            <input type="text" name="outwardNo" className="form-input tp-outward-no-preview" value={nextOutwardNo} onChange={e => setNextOutwardNo(e.target.value)} disabled={lockedToTracking} placeholder="Generating…"/>
                                        </div>
                                    </div>
                                    <div className="grid-2">
                                        <div className="form-group">
                                            <label className="form-label">Means *</label>
                                            <select name="means" className="form-select" value={formData.means} onChange={handleChange} required disabled={lockedToTracking}>
                                                <option value="">Select...</option>
                                                <option value="Post">Post</option>
                                                <option value="Email">Email</option>
                                                <option value="Hand Delivery">Hand Delivery</option>
                                                <option value="Courier">Courier</option>
                                            </select>
                                        </div>
                                        <div className="form-group">
                                            <label className="form-label">CC</label>
                                            <div className="cc-row">
                                                <input
                                                    type="text"
                                                    className="form-input cc-text-input"
                                                    value={ccInput}
                                                    onChange={e => setCcInput(e.target.value)}
                                                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddCC(); } }}
                                                    disabled={lockedToTracking}
                                                    placeholder="Enter name..."
                                                />
                                                <button type="button" className="cc-arrow-btn" onClick={handleAddCC} disabled={lockedToTracking} title="Add CC">
                                                    <ArrowRight size={15}/>
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                    {ccEntries.length > 0 && (
                                        <div className="cc-entries-section">
                                            {ccEntries.map((entry, i) => (
                                                <div key={i} className="cc-entry-row">
                                                    <input type="text" className="form-input cc-entry-name" value={entry.name} readOnly/>
                                                    <input type="text" className="form-input cc-entry-no" value={entry.outwardNo} readOnly/>
                                                    <button type="button" className="cc-remove-btn" onClick={() => handleRemoveCC(i)} disabled={lockedToTracking} title="Remove">
                                                        <X size={13}/>
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                    <div className="form-group">
                                        <label className="form-label">Link to Inward</label>
                                        <select name="linkedInwardId" className="form-select" value={formData.linkedInwardId} onChange={handleChange} disabled={lockedToTracking}>
                                            <option value="">None (independent)</option>
                                            {pendingInward.map(e => <option key={e.id} value={e.id}>{e.inwardNo} – {e.subject?.slice(0, 40)}</option>)}
                                        </select>
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label">To Whom</label>
                                        <input type="text" name="toWhom" className="form-input" value={formData.toWhom} onChange={handleChange} disabled={lockedToTracking} placeholder="Recipient name or organization"/>
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label">Subject</label>
                                        <input type="text" name="subject" className="form-input" value={formData.subject} onChange={handleChange} disabled={lockedToTracking} placeholder="Subject"/>
                                    </div>
                                    <div className="grid-2">
                                        <div className="form-group">
                                            <label className="form-label">Sent By *</label>
                                            <input type="text" name="sentBy" className="form-input" value={formData.sentBy} onChange={handleChange} required disabled={lockedToTracking} placeholder="Your name"/>
                                        </div>
                                        <div className="form-group">
                                            <label className="form-label">File Reference *</label>
                                            <input type="text" name="fileReference" className="form-input" value={formData.fileReference} onChange={handleChange} required disabled={lockedToTracking} placeholder="e.g. F/2024/001"/>
                                        </div>
                                    </div>
                                    <div className="grid-2">
                                        <div className="form-group">
                                            <label className="form-label">Postal Tariff (Rs.)</label>
                                            <input type="number" name="postalTariff" className="form-input" value={formData.postalTariff} onChange={handleChange} disabled={lockedToTracking} placeholder="0" min="0"/>
                                        </div>
                                    </div>
                                    <div className="grid-2">
                                        <div className="form-group">
                                            <label className="form-label">Ack Rec</label>
                                            <input type="text" name="ackRec" className="form-input" value={formData.ackRec} onChange={handleChange} placeholder="Acknowledgement received"/>
                                        </div>
                                        <div className="form-group">
                                            <label className="form-label" style={{display:'flex', alignItems:'center', gap:'0.4rem'}}>
                                                Cross No.
                                                {formData.linkedInwardId && <span className="tp-linked-badge">🔗 Linked</span>}
                                            </label>
                                            <input type="text" name="crossNo" className="form-input" value={formData.crossNo} onChange={handleChange} placeholder="Cross reference"/>
                                        </div>
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label">Receipt No.</label>
                                        <input type="text" name="receiptNo" className="form-input" value={formData.receiptNo} onChange={handleChange} placeholder="Receipt number"/>
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label">Remarks</label>
                                        <textarea name="remarks" className="form-input" value={formData.remarks} onChange={handleChange} disabled={lockedToTracking} placeholder="Enter remarks..." rows="2"/>
                                    </div>
                                </form>
                            </div>
                            <div className="modal-footer">
                                <button type="button" className="btn btn-secondary" onClick={() => { setShowForm(false); resetForm(); }}>Cancel</button>
                                <button type="submit" form="outward-form" className="btn btn-primary">{editingEntry ? <><Check size={16}/> Save Changes</> : <><Check size={16}/> Create Outward Entry</>}</button>
                            </div>
                        </div>

                    </div>
                </div>
            )}

            {/* Outward Details Modal */}
            {showDetailsModal && selectedEntry && (
                <div className="modal-overlay" onClick={() => setShowDetailsModal(false)}>
                    <div className="modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3><FileText size={20}/> Outward Details</h3>
                            <button className="btn-close" onClick={() => setShowDetailsModal(false)}><X size={20}/></button>
                        </div>
                        <div className="modal-body">
                            <div className="detail-grid">
                                <div className="detail-item"><label>Outward No</label><span className="detail-value highlight">{selectedEntry.outwardNo}</span></div>
                                <div className="detail-item"><label>Team</label><span className="badge badge-team">{selectedEntry.createdByTeam}</span></div>
                                <div className="detail-item full"><label>Subject</label><span>{selectedEntry.subject}</span></div>
                                <div className="detail-item"><label>To</label><span>{selectedEntry.toWhom}</span></div>
                                <div className="detail-item"><label>Sent By</label><span>{selectedEntry.sentBy}</span></div>
                                <div className="detail-item"><label>Means</label><span>{selectedEntry.means}</span></div>
                                <div className="detail-item"><label>Date</label><span>{formatDate(selectedEntry.signReceiptDateTime)}</span></div>
                                {selectedEntry.postalTariff > 0 && <div className="detail-item"><label>Postal Tariff</label><span>Rs. {selectedEntry.postalTariff}</span></div>}
                                <div className="detail-item"><label>Case Closed</label><span>{selectedEntry.caseClosed ? 'Yes' : 'No'}</span></div>
                                {selectedEntry.remarks && <div className="detail-item full"><label>Remarks</label><span>{selectedEntry.remarks}</span></div>}
                            </div>
                        </div>
                        <div className="modal-footer">
                            {viewTeam === selectedTeam && (
                                <button className="btn btn-secondary" onClick={() => openEditForm(selectedEntry)}>
                                    <Pencil size={16}/> {selectedEntry.caseClosed ? 'Update Tracking' : 'Edit'}
                                </button>
                            )}
                            {!selectedEntry.caseClosed && viewTeam === selectedTeam && (
                                <button className="btn btn-primary" onClick={() => handleCloseCase(selectedEntry.id)}><Lock size={16}/> Close Case</button>
                            )}
                            <button className="btn btn-secondary" onClick={() => setShowDetailsModal(false)}>Close</button>
                        </div>
                    </div>
                </div>
            )}

            {/* Remarks Modal */}
            {remarksModal && (
                <div className="modal-overlay" onClick={() => setRemarksModal(null)}>
                    <div className="modal" style={{maxWidth: 460}} onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h2 className="modal-title">Remarks — {remarksModal.inwardNo}</h2>
                            <button className="modal-close" onClick={() => setRemarksModal(null)}><X size={18}/></button>
                        </div>
                        <form onSubmit={submitRemarks}>
                            <div style={{padding: '1.25rem 1.5rem', display: 'flex', flexDirection: 'column', gap: '0.75rem'}}>
                                <p style={{margin: 0, fontSize: '0.8125rem', color: 'var(--text-secondary)'}}>
                                    {remarksModal.subject}
                                </p>
                                <div className="form-group" style={{margin: 0}}>
                                    <label className="form-label">Remarks</label>
                                    <textarea
                                        className="form-textarea"
                                        rows={5}
                                        placeholder="Add your remarks here..."
                                        value={remarksText}
                                        onChange={e => setRemarksText(e.target.value)}
                                        autoFocus
                                    />
                                </div>
                            </div>
                            <div className="modal-footer">
                                <button type="button" className="btn btn-secondary" onClick={() => setRemarksModal(null)}>Cancel</button>
                                <button type="submit" className="btn btn-primary">Save Remarks</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Mark Complete — File Reference Modal */}
            {completeModal && (
                <div className="modal-overlay" onClick={() => setCompleteModal(null)}>
                    <div className="modal" style={{maxWidth: 420}} onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h2 className="modal-title"><CheckCircle2 size={16}/> Mark as Complete</h2>
                            <button className="modal-close" onClick={() => setCompleteModal(null)}><X size={18}/></button>
                        </div>
                        <form onSubmit={submitMarkComplete}>
                            <div style={{padding: '1.25rem 1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem'}}>
                                <div style={{background: 'rgba(234,179,8,0.08)', border: '1px solid rgba(234,179,8,0.3)', borderRadius: '8px', padding: '0.75rem 1rem', display: 'flex', gap: '0.6rem', alignItems: 'flex-start'}}>
                                    <AlertTriangle size={15} style={{color: '#ca8a04', flexShrink: 0, marginTop: '1px'}}/>
                                    <div style={{fontSize: '0.82rem', color: '#92400e', lineHeight: 1.5}}>
                                        <strong>Are you sure?</strong> Please recheck the entry before proceeding. This action will move the entry to Completed and cannot be easily undone.
                                    </div>
                                </div>
                                <p style={{margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)'}}>
                                    Enter the file reference to confirm completion.
                                </p>
                                <div className="form-group" style={{margin: 0}}>
                                    <label className="form-label">File Reference *</label>
                                    <input
                                        type="text"
                                        className="form-input"
                                        placeholder="e.g. F/2024/001"
                                        value={completeFileRef}
                                        onChange={e => setCompleteFileRef(e.target.value)}
                                        required
                                        autoFocus
                                    />
                                </div>
                            </div>
                            <div className="modal-footer">
                                <button type="button" className="btn btn-secondary" onClick={() => setCompleteModal(null)}>Cancel</button>
                                <button type="submit" className="btn btn-primary">Mark Complete</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Inward Details Modal */}
            {showInwardModal && selectedInwardEntry && (
                <div className="modal-overlay" onClick={() => setShowInwardModal(false)}>
                    <div className="modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3><FileText size={20}/> Assignment Details</h3>
                            <button className="btn-close" onClick={() => setShowInwardModal(false)}><X size={20}/></button>
                        </div>
                        <div className="modal-body">
                            <div className="detail-grid">
                                <div className="detail-item"><label>Inward No</label><span className="detail-value highlight">{selectedInwardEntry.inwardNo}</span></div>
                                <div className="detail-item"><label>Team</label><span className="badge badge-team">{selectedInwardEntry.assignedTeam}</span></div>
                                <div className="detail-item full"><label>Subject</label><span>{selectedInwardEntry.subject}</span></div>
                                <div className="detail-item"><label>From</label><span>{selectedInwardEntry.particularsFromWhom}</span></div>
                                <div className="detail-item"><label>Status</label><span>{selectedInwardEntry.assignmentStatus}</span></div>
                                <div className="detail-item"><label>Due Date</label><span>{formatDate(selectedInwardEntry.dueDate)}</span></div>
                                {selectedInwardEntry.fileReference && <div className="detail-item"><label>File Reference</label><span>{selectedInwardEntry.fileReference}</span></div>}
                                {selectedInwardEntry.assignmentInstructions && <div className="detail-item full"><label>Instructions</label><span>{selectedInwardEntry.assignmentInstructions}</span></div>}
                                {selectedInwardEntry.remarks && <div className="detail-item full"><label>Remarks</label><span>{selectedInwardEntry.remarks}</span></div>}
                                {isReceiptTracked(selectedInwardEntry) && <div className="detail-item full"><label>Printout Received</label><span>{teamReceipt(selectedInwardEntry)
                                    ? `Received by ${teamReceipt(selectedInwardEntry).name} on ${receiptSummary(teamReceipt(selectedInwardEntry))}`
                                    : 'Not yet confirmed by the team lead'}</span></div>}
                            </div>
                        </div>
                        <div className="modal-footer">
                            {isLeadSignedIn && isReceiptTracked(selectedInwardEntry) && !teamReceipt(selectedInwardEntry) && (
                                <button className="btn btn-secondary" disabled={receiptBusyId === selectedInwardEntry.id} onClick={() => { setShowInwardModal(false); openReceiptForm([selectedInwardEntry]); }}><Check size={16}/> Mark Received</button>
                            )}
                            <button className="btn btn-primary" onClick={() => { setShowInwardModal(false); handleProcess(selectedInwardEntry); }}><ArrowRight size={16}/> Forward</button>
                            <button className="btn btn-secondary" onClick={() => setShowInwardModal(false)}>Close</button>
                        </div>
                    </div>
                </div>
            )}

            {/* Team Lead Sign-in Modal */}
            {receiptForm && (() => {
                const { entries, dates, applyAll, errors } = receiptForm;
                const today = istDay(new Date().toISOString());
                const busy = receiptBusyId !== null;
                const single = entries.length === 1;
                const ready = entries.every(e => dates[e.id]);
                const older = entries.filter(e => dates[e.id] && dates[e.id] < today).length;
                const close = () => { if (!busy) setReceiptForm(null); };
                const setDate = (id, value) => setReceiptForm(f => ({ ...f, dates: { ...f.dates, [id]: value } }));
                const applyToAll = () => setReceiptForm(f => ({ ...f, dates: Object.fromEntries(f.entries.map(e => [e.id, f.applyAll])) }));
                return (
                    <div className="modal-overlay" onClick={close}>
                        <div className="modal" style={{maxWidth: single ? 440 : 600}} onClick={e => e.stopPropagation()}>
                            <div className="modal-header">
                                <h3><Check size={20}/> {single ? 'Mark Printout Received' : `Mark ${entries.length} Printouts Received`}</h3>
                                <button className="btn-close" onClick={close} disabled={busy}><X size={20}/></button>
                            </div>
                            <form onSubmit={e => { e.preventDefault(); if (ready && !busy) submitReceiptForm(); }}>
                                <div className="modal-body">
                                    <div className="form-group">
                                        <label className="form-label" htmlFor="receipt-received-on">Date received</label>
                                        <input id="receipt-received-on" type="text" className="form-input tp-outward-no-preview" readOnly disabled
                                            value={`${formatDay(today)} (today)`} title="Recorded automatically as the day you mark it received"/>
                                    </div>
                                    {!single && (
                                        <div className="form-group">
                                            <label className="form-label" htmlFor="receipt-apply-all">Same older date for all (optional)</label>
                                            <div className="tp-receipt-apply">
                                                <input id="receipt-apply-all" type="date" className="form-input" max={today} value={applyAll}
                                                    onChange={e => setReceiptForm(f => ({ ...f, applyAll: e.target.value }))}/>
                                                <button type="button" className="btn btn-secondary" disabled={!applyAll || busy} onClick={applyToAll}>Apply to all</button>
                                            </div>
                                        </div>
                                    )}
                                    <label className="form-label">
                                        {single ? 'Date mentioned on the document' : 'Date mentioned on each document'}
                                        {!single && older > 0 && ` (${older} with an older date)`}
                                    </label>
                                    <p className="tp-receipt-hint">
                                        {single
                                            ? "Set to today. Change it only if the document carries an older date."
                                            : "Each is set to today. Change only the ones whose document carries an older date."}
                                    </p>
                                    <div className={`tp-receipt-rows${single ? ' single' : ''}`}>
                                        {entries.map(e => (
                                            <div key={e.id} className={`tp-receipt-row${errors[e.id] ? ' has-error' : ''}`}>
                                                <div className="tp-receipt-row-info">
                                                    <strong>{e.inwardNo}</strong>
                                                    {e.subject && <span title={e.subject}>{e.subject}</span>}
                                                    {errors[e.id] && <em>{errors[e.id]}</em>}
                                                </div>
                                                <input type="date" className="form-input" required max={today}
                                                    aria-label={`Date on the document for ${e.inwardNo}`}
                                                    value={dates[e.id] || ''} onChange={ev => setDate(e.id, ev.target.value)}/>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                                <div className="modal-footer">
                                    <button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>Cancel</button>
                                    <button type="submit" className="btn btn-primary" disabled={!ready || busy}>
                                        <Check size={16}/> {busy ? 'Saving…' : single ? 'Confirm Received' : `Confirm ${entries.length} Received`}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                );
            })()}

            {showLeadSignIn && (
                <div className="modal-overlay" onClick={() => setShowLeadSignIn(false)}>
                    <div className="modal" style={{maxWidth: 440}} onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3><ShieldCheck size={20}/> Team Lead Sign-in</h3>
                            <button className="btn-close" onClick={() => setShowLeadSignIn(false)}><X size={20}/></button>
                        </div>
                        <div className="modal-body">
                            {portalLead ? (
                                <>
                                    {portalLeads.length === 1 ? (
                                        <p className="tp-lead-signin-text">
                                            Only the {selectedTeam} team lead, <strong>{portalLead.name}</strong>, can mark entries as received.
                                            Sign in with <strong>{portalLead.email}</strong>.
                                        </p>
                                    ) : (
                                        <p className="tp-lead-signin-text">
                                            Only the {selectedTeam} team leads can mark entries as received. Sign in with one of:
                                            {portalLeads.map(l => (
                                                <span key={l.email} style={{ display: 'block', marginTop: '0.3rem' }}>
                                                    <strong>{l.name}</strong> — {l.email}
                                                </span>
                                            ))}
                                        </p>
                                    )}
                                    <div className="tp-lead-signin-btn">
                                        <GoogleLogin
                                            onSuccess={handleLeadSignIn}
                                            onError={() => showToast('Google sign-in failed. Please try again.', 'error')}
                                            theme={isDarkMode ? 'filled_black' : 'outline'}
                                            shape="pill"
                                        />
                                    </div>
                                </>
                            ) : (
                                <p className="tp-lead-signin-text">This portal has no team lead configured.</p>
                            )}
                        </div>
                    </div>
                </div>
            )}

            <ChatBot
                storageKey="iosys_chat_team"
                hidden={showForm || showDetailsModal || !!completeModal || !!remarksModal || showInwardModal || showLeadSignIn}
                onReply={handleChatReply}
                onMarkComplete={handleChatMarkComplete}
                onCloseCase={handleChatCloseCase}
            />
        </motion.div>
    );
}

export default TeamPortal;
