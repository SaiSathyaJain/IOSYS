import { Link } from 'react-router-dom';
import { GoogleLogin } from '@react-oauth/google';
import { ArrowLeft, ArrowDown, ArrowUp, Search } from 'lucide-react';
import { toast } from '../../lib/toast.js';
import { fromCredential, saveAdmin, ADMIN_EMAILS } from '../../lib/session.js';
import { ThemeToggle } from '../../components/ui.jsx';

// Illustration only: sample rows, not the real register.
const ROWS = [
    ['in', '0412', 'Academic Office', 'Transcript request', 'UPAS 1'],
    ['out', '0411', 'Campus Hostel', 'Hall allocation', 'UPAS 2'],
    ['in', '0410', 'Central Stores', 'Stationery supply', 'DPAS'],
    ['out', '0409', 'Registrar Office', 'Degree verification', 'Digilocker'],
    ['in', '0408', 'Dean Academics', 'Timetable update', 'UPAS 3'],
    ['in', '0407', 'Central Library', 'No-dues clearance', 'UMS'],
    ['out', '0406', 'Accounts Dept', 'Exam fee challan', 'DPAS'],
    ['out', '0405', 'Printing Press', 'Grade card batch', 'UPAS 1'],
    ['in', '0404', 'Science Block', 'Lab practical dates', 'UPAS 2'],
    ['in', '0403', 'Arts Faculty', 'Revaluation list', 'UPAS 3'],
    ['out', '0402', 'Transport Office', 'Dispatch manifest', 'DPAS'],
    ['in', '0401', 'Commerce Dept', 'Provisional roll', 'Digilocker'],
    ['out', '0400', 'Audit Section', 'Receipt voucher', 'UMS'],
    ['in', '0399', 'Music Dept', 'Practical schedule', 'UPAS 1'],
    ['in', '0398', 'Sports Office', 'Attendance waiver', 'UPAS 2'],
];

function RegisterPreview() {
    return (
        <div className="login-preview" aria-hidden="true">
            <div className="lp-side">
                <span className="active">Register</span>
                <span>New entry</span>
                <span>Inbox <b>4</b></span>
                <span>Teams</span>
            </div>
            <div className="login-preview-main">
                <div className="login-preview-head">
                    <span className="title">Register</span>
                    <span className="lp-search"><Search size={14} /> Search entries…</span>
                </div>
                <div className="lp-arow head"><span>No.</span><span>From</span><span>Subject</span><span>Team</span></div>
                {ROWS.map(([dir, no, from, subject, team], i) => (
                    <div key={no} className={`lp-arow${i === 0 ? ' selected' : ''}`}>
                        <span className="lp-no">{dir === 'in' ? <ArrowDown size={13} className="lp-dir in" /> : <ArrowUp size={13} className="lp-dir out" />}{no}</span>
                        <span>{from}</span>
                        <span>{subject}</span>
                        <span className="lp-team">{team}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}

// Same rule as the current admin portal: Google sign-in, office accounts only.
export default function AdminSignIn({ onSignedIn }) {
    const onSuccess = ({ credential }) => {
        const s = fromCredential(credential);
        if (!ADMIN_EMAILS.includes(s.email)) {
            toast(`${s.email} is not allowed to open the admin portal.`, 'error');
            return;
        }
        saveAdmin(s);
        onSignedIn(s);
    };
    return (
        <div className="login">
            <section className="login-left">
                <div className="lp-org">
                    <img src="/sssihl-icon.jpg" alt="SSSIHL" />
                    <span>Controller of Examinations, SSSIHL</span>
                </div>
                <div className="login-form">
                    <Link to="/" className="login-back"><ArrowLeft size={16} /> All portals</Link>
                    <h1>Admin portal</h1>
                    <p>Sign in with the office Google account to open the register.</p>
                    <div className="login-google">
                        <GoogleLogin onSuccess={onSuccess} onError={() => toast('Google sign-in failed.', 'error')}
                            theme="outline" size="large" shape="rectangular" text="signin_with" width="400" />
                    </div>
                    <small>Only authorised office accounts can sign in.</small>
                    {/* Local testing only: Vite removes this from production builds. */}
                    {import.meta.env.DEV && (
                        <button className="btn sm ghost" style={{ alignSelf: 'flex-start', marginTop: 8 }}
                            onClick={() => { const s = { email: 'local-test', name: 'Local test (no Google)', credential: null, exp: 0 }; saveAdmin(s); onSignedIn(s); }}>
                            Continue without Google (localhost only)
                        </button>
                    )}
                </div>
            </section>
            <section className="login-right">
                <ThemeToggle className="login-theme" />
                <RegisterPreview />
            </section>
        </div>
    );
}
