import { Link } from 'react-router-dom';
import { ArrowRight, ArrowDown, ArrowUp } from 'lucide-react';
import { ThemeToggle } from '../components/ui.jsx';

// Illustrations only: these rows are sample data, not the real register.
const TEAM_ROWS = [
    { dir: 'in', no: 'INW-0412', subject: 'Transcript request', date: '02 Jan', tag: 'Due today', tone: 'due' },
    { dir: 'out', no: 'OUT-0411', subject: 'Provisional certificate', date: '02 Jan', tag: 'New', tone: 'new' },
    { dir: 'in', no: 'INW-0409', subject: 'Degree verification', date: '02 Jan', tag: 'In progress', tone: 'wip' },
    { dir: 'out', no: 'OUT-0407', subject: 'Exam hall allocation', date: '01 Jan', tag: 'Due today', tone: 'due' },
    { dir: 'in', no: 'INW-0405', subject: 'Migration certificate', date: '01 Jan', tag: 'In progress', tone: 'wip' },
    { dir: 'in', no: 'INW-0403', subject: 'Revaluation application', date: '01 Jan', tag: 'New', tone: 'new' },
    { dir: 'in', no: 'INW-0401', subject: 'Marks memo correction', date: '31 Dec', tag: 'New', tone: 'new' },
];
const ADMIN_ROWS = [
    { dir: 'in', no: '0412', from: 'Academic Office', subject: 'Transcript request', team: 'UPAS 1' },
    { dir: 'out', no: '0411', from: 'Campus Hostel', subject: 'Hall allocation', team: 'UPAS 2' },
    { dir: 'in', no: '0410', from: 'Central Stores', subject: 'Stationery supply', team: 'DPAS' },
    { dir: 'out', no: '0409', from: 'Registrar Office', subject: 'Degree verification', team: 'Digilocker' },
    { dir: 'in', no: '0408', from: 'Dean Academics', subject: 'Timetable update', team: 'UPAS 3' },
    { dir: 'in', no: '0407', from: 'Central Library', subject: 'No-dues clearance', team: 'UMS' },
    { dir: 'out', no: '0406', from: 'Accounts Dept', subject: 'Exam fee challan', team: 'DPAS' },
    { dir: 'in', no: '0405', from: 'Examinations', subject: 'Result moderation', team: 'UPAS 1' },
];

const Dir = ({ dir }) => dir === 'in'
    ? <ArrowDown size={13} className="lp-dir in" />
    : <ArrowUp size={13} className="lp-dir out" />;

function TeamPreview() {
    return (
        <div className="lp-preview" aria-hidden="true">
            <div className="lp-tabs">
                <span className="active">Pending <b>7</b></span>
                <span>Completed <b>14</b></span>
                <span>Outward <b>5</b></span>
                <span>Receipts <b>12</b></span>
            </div>
            {TEAM_ROWS.map(r => (
                <div key={r.no} className="lp-trow">
                    <Dir dir={r.dir} />
                    <span className="lp-no">{r.no}</span>
                    <span className="lp-subject">{r.subject}</span>
                    <span className="lp-date">{r.date}</span>
                    <span className={`lp-tag ${r.tone}`}>{r.tag}</span>
                </div>
            ))}
        </div>
    );
}

function AdminPreview() {
    return (
        <div className="lp-preview lp-admin-preview" aria-hidden="true">
            <div className="lp-side">
                <span className="active">Register</span>
                <span>New entry</span>
                <span>Inbox <b>4</b></span>
                <span>Teams</span>
            </div>
            <div className="lp-table">
                <div className="lp-arow head"><span>No.</span><span>From</span><span>Subject</span><span>Team</span></div>
                {ADMIN_ROWS.map((r, i) => (
                    <div key={r.no} className={`lp-arow${i === 0 ? ' selected' : ''}`}>
                        <span className="lp-no"><Dir dir={r.dir} />{r.no}</span>
                        <span>{r.from}</span>
                        <span>{r.subject}</span>
                        <span className="lp-team">{r.team}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}

export default function Home() {
    return (
        <div className="lp">
            <header className="lp-header">
                <div className="lp-org">
                    <img src="/sssihl-icon.jpg" alt="SSSIHL" />
                    <span>Controller of Examinations, SSSIHL</span>
                </div>
                <ThemeToggle className="lp-theme" />
            </header>

            <div className="lp-hero">
                <h1 className="lp-title">IOSYS <span>2.0</span></h1>
                <p className="lp-sub">
                    Every document that comes into or goes out of the <strong>Controller of Examinations office</strong>, assigned, tracked and closed team by team.
                </p>
            </div>

            <div className="lp-cards">
                <Link to="/team" className="lp-card team">
                    <div className="lp-card-head">
                        <div>
                            <h2>Team portal</h2>
                            <p>Pending work, completed entries, outward and printout receipts for your team.</p>
                        </div>
                        <span className="lp-go"><ArrowRight size={20} /></span>
                    </div>
                    <TeamPreview />
                </Link>
                <Link to="/admin" className="lp-card admin">
                    <div className="lp-card-head">
                        <div>
                            <h2>Admin portal</h2>
                            <p>Register, new entries, email inbox, team assignment and team leads.</p>
                        </div>
                        <span className="lp-go"><ArrowRight size={20} /></span>
                    </div>
                    <AdminPreview />
                </Link>
            </div>
        </div>
    );
}
