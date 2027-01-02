import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useTeams, teamSlug, teamDisplayName } from '../../lib/teams.jsx';
import { dashboardAPI } from '../../lib/api.js';
import { Loading, ThemeToggle } from '../../components/ui.jsx';

const fmt = (n) => (n ?? 0).toLocaleString('en-IN');
const portal = (code) => `/team/${teamSlug(code)}`;

export default function TeamPicker() {
    const { teams, loading } = useTeams();
    const [counts, setCounts] = useState({});

    useEffect(() => {
        dashboardAPI.teams()
            .then(res => setCounts(Object.fromEntries(res.data.teamStats.map(s => [s.team, s]))))
            .catch(() => {});
    }, []);

    // Layout: the team with sub-teams (UPAS) gets the big navy panel; the next
    // top-level team (DPAS) the light panel; every other team a small tile.
    const parent = teams.find(t => teams.some(s => s.parentCode === t.code));
    const subTeams = parent ? teams.filter(t => t.parentCode === parent.code) : [];
    const others = teams.filter(t => !t.parentCode && t.code !== parent?.code);
    const [feature, ...tiles] = others;
    const c = (code) => counts[code] || {};

    return (
        <div className="lp tp">
            <header className="lp-header">
                <div className="lp-org">
                    <img src="/sssihl-icon.jpg" alt="SSSIHL" />
                    <span>Controller of Examinations, SSSIHL</span>
                </div>
                <ThemeToggle className="lp-theme" />
            </header>

            <section className="tp-title">
                <h1>Choose your team</h1>
                <Link to="/" className="tp-home"><ArrowLeft size={16} /> Home</Link>
            </section>

            {loading ? <Loading /> : (
                <main className="tp-grid">
                    {parent && (
                        <section className="tp-panel navy" aria-label={`${parent.code} team`}>
                            <div className="tp-panel-head">
                                <h2>{teamDisplayName(parent)}</h2>
                                <Link to={portal(parent.code)} className="tp-go light" aria-label={`Open ${teamDisplayName(parent)} team portal`}><ArrowRight size={20} /></Link>
                            </div>
                            <Link to={portal(parent.code)} className="tp-metric" tabIndex={-1}>
                                <span className="num">{fmt(c(parent.code).pending)}</span>
                                <span className="txt"><b>pending</b><small>{fmt(c(parent.code).total)} entries in total</small></span>
                            </Link>
                            <div className="tp-subs" style={{ gridTemplateColumns: `repeat(${Math.max(subTeams.length, 1)}, minmax(0, 1fr))` }}>
                                {subTeams.map(t => (
                                    <Link key={t.code} to={portal(t.code)} className="tp-sub">
                                        <span><b>{t.name}</b><small>{fmt(c(t.code).pending)} pending</small></span>
                                        <ArrowRight size={16} />
                                    </Link>
                                ))}
                            </div>
                        </section>
                    )}
                    <div className="tp-right">
                        {feature && (
                            <Link to={portal(feature.code)} className="tp-panel sky" aria-label={`Open ${feature.name} team portal`}>
                                <div className="tp-panel-head">
                                    <h2>{feature.name}</h2>
                                    <span className="tp-go dark"><ArrowRight size={20} /></span>
                                </div>
                                <div className="tp-metric small">
                                    <span className="num">{fmt(c(feature.code).pending)}</span>
                                    <span className="txt"><b>pending</b><small>{fmt(c(feature.code).total)} entries in total</small></span>
                                </div>
                            </Link>
                        )}
                        {tiles.length > 0 && (
                            <div className="tp-tiles" style={{ '--tp-cols': tiles.length === 4 ? 2 : Math.min(tiles.length, 3) }}>
                                {tiles.map(t => (
                                    <Link key={t.code} to={portal(t.code)} className="tp-tile">
                                        <h3>{t.name}</h3>
                                        <span><small>{fmt(c(t.code).pending)} pending</small><ArrowRight size={16} /></span>
                                    </Link>
                                ))}
                            </div>
                        )}
                    </div>
                </main>
            )}
        </div>
    );
}
