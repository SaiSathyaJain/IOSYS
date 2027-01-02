import { useState } from 'react';
import { GoogleLogin } from '@react-oauth/google';
import { UserPlus, X, ShieldCheck } from 'lucide-react';
import { useTeams, teamDisplayName } from '../../lib/teams.jsx';
import { teamsAPI, errorMessage, errorCode } from '../../lib/api.js';
import { toast } from '../../lib/toast.js';
import { adminCredentialValid, fromCredential, saveAdmin, ADMIN_EMAILS } from '../../lib/session.js';
import { Loading, Modal } from '../../components/ui.jsx';

// Team leads: who can mark printouts received for each team. Changes need a
// fresh admin Google sign-in, which the server verifies.
export default function TeamsAdmin({ admin, setAdmin }) {
    const { teams, loading, setTeams } = useTeams();
    const [adding, setAdding] = useState(null);     // team code
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [busy, setBusy] = useState(false);
    const [pending, setPending] = useState(null);   // action waiting for a fresh sign-in

    const withCredential = (action) => {
        if (adminCredentialValid(admin)) return action(admin.credential);
        setPending(() => action);
    };

    const run = async (fn, successMsg) => {
        setBusy(true);
        try {
            const res = await fn();
            setTeams(res.data.teams);
            toast(successMsg, 'success');
            return true;
        } catch (err) {
            if (errorCode(err) === 'SIGNIN_REQUIRED') { setAdmin({ ...admin, credential: null, exp: 0 }); toast('Please sign in again to confirm.', 'error'); }
            else toast(errorMessage(err), 'error');
            return false;
        } finally {
            setBusy(false);
        }
    };

    const addLead = () => withCredential(async (credential) => {
        if (await run(() => teamsAPI.addLead(adding, credential, name, email), `${name} added as ${adding} lead`)) {
            setAdding(null); setName(''); setEmail('');
        }
    });
    const removeLead = (team, lead) => {
        if (!window.confirm(`Remove ${lead.name} as ${team.code} team lead? They will no longer be able to mark printouts received.`)) return;
        withCredential((credential) => run(() => teamsAPI.removeLead(lead.id, credential), `${lead.name} removed`));
    };

    const onFreshSignIn = ({ credential }) => {
        const s = fromCredential(credential);
        if (!ADMIN_EMAILS.includes(s.email)) { toast(`${s.email} is not an admin account.`, 'error'); return; }
        const next = { ...admin, ...s };
        saveAdmin(next); setAdmin(next);
        const action = pending; setPending(null);
        action?.(s.credential);
    };

    const initials = (n) => String(n || '').replace(/^(Sri|Smt|Dr|Prof)\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
    const leadCount = teams.reduce((n, t) => n + t.leads.length, 0);
    const withoutLead = teams.filter(t => t.assignable && !t.leads.length).length;

    return (
        <div className="reg">
            <div className="reg-top">
                <header className="reg-head">
                    <div className="reg-title"><h1>Teams &amp; leads</h1></div>
                </header>
                <p className="reg-lede">Team leads sign in on their team’s portal to mark printouts received. Adding or removing a lead needs a fresh admin sign-in.</p>
                {!loading && (
                    <div className="tl-stats">
                        <div><span>Teams</span><b>{teams.length}</b></div>
                        <div><span>Team leads</span><b>{leadCount}</b></div>
                        <div className={withoutLead ? 'warn' : ''}><span>Teams without a lead</span><b>{withoutLead}</b></div>
                    </div>
                )}
            </div>

            <div className="reg-body tl-body">
                {loading ? <Loading /> : (
                    <div className="tl-grid">
                        {teams.map(t => (
                            <section key={t.code} className={`tl-card${t.assignable ? '' : ' legacy'}`}>
                                <header className="tl-head">
                                    <div>
                                        <h3>{teamDisplayName(t)}</h3>
                                        <div className="tl-tags">
                                            {t.parentCode && <span className="tl-tag">Part of {t.parentCode}</span>}
                                            <span className={`tl-tag${t.assignable ? ' ok' : ' muted'}`}>{t.assignable ? 'Takes new entries' : 'Earlier entries only'}</span>
                                        </div>
                                    </div>
                                    <span className="tl-count">{t.leads.length} lead{t.leads.length === 1 ? '' : 's'}</span>
                                </header>
                                {t.leads.length ? (
                                    <div className="tl-leads">
                                        {t.leads.map(l => (
                                            <div key={l.id} className="tl-lead">
                                                <span className="tl-avatar">{initials(l.name) || <ShieldCheck size={14} />}</span>
                                                <div className="tl-who"><b>{l.name}</b><small>{l.email}</small></div>
                                                <button className="tl-remove" title={`Remove ${l.name}`} aria-label={`Remove ${l.name}`} disabled={busy} onClick={() => removeLead(t, l)}><X size={15} /></button>
                                            </div>
                                        ))}
                                    </div>
                                ) : <div className="ed-note">No lead yet. Nobody can mark {t.code} printouts received.</div>}
                                <button className="tl-add" onClick={() => { setAdding(t.code); setName(''); setEmail(''); }}><UserPlus size={15} /> Add lead</button>
                            </section>
                        ))}
                    </div>
                )}
            </div>

            {adding && (
                <Modal title={`Add ${adding} team lead`} onClose={() => setAdding(null)} busy={busy}
                    footer={<>
                        <span className="spacer" />
                        <button className="ad-btn" onClick={() => setAdding(null)} disabled={busy}>Cancel</button>
                        <button className="ad-btn primary" onClick={addLead} disabled={busy || !name.trim() || !email.trim()}><UserPlus size={15} /> Add lead</button>
                    </>}>
                    <label className="field"><span>Name</span><input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Sri …" autoFocus /></label>
                    <label className="field"><span>SSSIHL Google email</span><input className="input" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@sssihl.edu.in" /></label>
                </Modal>
            )}
            {pending && (
                <Modal title="Confirm with Google" onClose={() => setPending(null)}>
                    <p>Changing team leads needs a fresh admin sign-in.</p>
                    <div style={{ display: 'flex', justifyContent: 'center' }}>
                        <GoogleLogin onSuccess={onFreshSignIn} onError={() => toast('Google sign-in failed.', 'error')} />
                    </div>
                </Modal>
            )}
        </div>
    );
}
