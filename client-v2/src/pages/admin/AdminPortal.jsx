import { useCallback, useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { FileText, Mail, Trash2, Users, LogOut } from 'lucide-react';
import { inboxAPI } from '../../lib/api.js';
import { loadAdmin, saveAdmin } from '../../lib/session.js';
import { ThemeToggle } from '../../components/ui.jsx';
import Register from './Register.jsx';
import Inbox from './Inbox.jsx';
import RecycleBin from './RecycleBin.jsx';
import TeamsAdmin from './TeamsAdmin.jsx';
import AdminSignIn from './AdminSignIn.jsx';

export default function AdminPortal() {
    const [admin, setAdmin] = useState(loadAdmin);
    const [inboxCount, setInboxCount] = useState(null);

    const refreshCounts = useCallback(() => {
        inboxAPI.count().then(res => setInboxCount(res.data.count)).catch(() => {});
    }, []);
    useEffect(() => {
        if (!admin) return undefined;
        refreshCounts();
        const t = setInterval(refreshCounts, 60_000);
        return () => clearInterval(t);
    }, [admin, refreshCounts]);

    if (!admin) return <AdminSignIn onSignedIn={setAdmin} />;

    const NAV = [
        { to: 'register', label: 'Register', icon: FileText },
        { to: 'inbox', label: 'Email inbox', icon: Mail, count: inboxCount || undefined },
        { to: 'recycle', label: 'Recycle bin', icon: Trash2 },
        { to: 'teams', label: 'Teams & leads', icon: Users },
    ];

    return (
        <div className="ad-shell">
            <aside className="ad-side">
                <div className="ad-side-top">
                    <Link to="/" className="ad-brand">
                        <img src="/sssihl-icon.jpg" alt="" />
                        <div><b>IOSYS 2.0</b><small>Admin portal</small></div>
                    </Link>
                    <nav className="ad-nav" aria-label="Admin navigation">
                        {NAV.map(n => (
                            <NavLink key={n.to} to={`/admin/${n.to}`} className={({ isActive }) => `ad-nav-item${isActive ? ' active' : ''}`}>
                                <n.icon size={18} /><span>{n.label}</span>{n.count !== undefined && <span className="count">{n.count}</span>}
                            </NavLink>
                        ))}
                    </nav>
                </div>
                <div className="ad-side-foot">
                    <div className="ad-who" title={admin.email}>
                        <span>{admin.name}</span>
                        <button className="ad-icon-btn" title="Sign out" aria-label="Sign out" onClick={() => { saveAdmin(null); setAdmin(null); }}><LogOut size={16} /></button>
                    </div>
                    <ThemeToggle className="ad-theme" />
                </div>
            </aside>
            <main className="ad-main">
                <Routes>
                    <Route index element={<Navigate to="/admin/register" replace />} />
                    <Route path="register" element={<Register onCountsChanged={refreshCounts} />} />
                    <Route path="inbox" element={<Inbox onCountsChanged={refreshCounts} />} />
                    <Route path="recycle" element={<RecycleBin />} />
                    <Route path="teams" element={<TeamsAdmin admin={admin} setAdmin={setAdmin} />} />
                    <Route path="*" element={<Navigate to="/admin/register" replace />} />
                </Routes>
            </main>
        </div>
    );
}
