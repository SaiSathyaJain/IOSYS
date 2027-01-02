import { useEffect, useState } from 'react';
import { X, Search, Loader2, CheckCircle2, AlertCircle, Info, Moon, Sun } from 'lucide-react';
import { onToast } from '../lib/toast.js';
import { statusClass } from '../lib/status.js';
import { useTheme } from '../lib/theme.js';

export function Toasts() {
    const [items, setItems] = useState([]);
    useEffect(() => onToast(item => {
        setItems(list => [...list, item]);
        setTimeout(() => setItems(list => list.filter(i => i.id !== item.id)), item.type === 'error' ? 6000 : 3500);
    }), []);
    return (
        <div className="toasts" role="status" aria-live="polite">
            {items.map(i => {
                const I = i.type === 'success' ? CheckCircle2 : i.type === 'error' ? AlertCircle : Info;
                return <div key={i.id} className={`toast ${i.type}`}><I size={18} /><span>{i.message}</span></div>;
            })}
        </div>
    );
}

// Close on Escape while open.
export function useEscape(onClose, enabled = true) {
    useEffect(() => {
        if (!enabled) return;
        const fn = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', fn);
        return () => window.removeEventListener('keydown', fn);
    }, [onClose, enabled]);
}

// Panel header shared by drawers and pop-ups: an optional tag (e.g. the inward
// number) above the title, or the title beside the close button.
function PanelHead({ title, subtitle, tag, onClose, busy }) {
    return (
        <header className="ed-head">
            <div className="ed-head-top">
                {tag ? <span className="ed-no">{tag}</span> : <h2 className="ed-title inline">{title}</h2>}
                <button className="ed-close" onClick={onClose} disabled={busy} aria-label="Close"><X size={18} /></button>
            </div>
            {tag && <h2 className="ed-title">{title}</h2>}
            {subtitle && <p className="ed-from">{subtitle}</p>}
        </header>
    );
}

export function Drawer({ title, subtitle, tag, onClose, footer, wide, children, busy }) {
    useEscape(onClose, !busy);
    return (
        <>
            <div className="scrim" onClick={busy ? undefined : onClose} />
            <aside className={`drawer ed${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
                <PanelHead title={title} subtitle={subtitle} tag={tag} onClose={onClose} busy={busy} />
                <div className="ed-body">{children}</div>
                {footer && <footer className="ed-foot">{footer}</footer>}
            </aside>
        </>
    );
}

export function Modal({ title, subtitle, onClose, footer, wide, children, busy }) {
    useEscape(onClose, !busy);
    return (
        <>
            <div className="scrim" onClick={busy ? undefined : onClose} />
            <div className="modal-wrap" onClick={busy ? undefined : onClose}>
                <div className={`modal ed ed-modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} onClick={e => e.stopPropagation()}>
                    <PanelHead title={title} subtitle={subtitle} onClose={onClose} busy={busy} />
                    <div className="ed-body">{children}</div>
                    {footer && <footer className="ed-foot">{footer}</footer>}
                </div>
            </div>
        </>
    );
}

export const StatusPill = ({ status }) => (
    <span className={`pill ${statusClass(status)}`}><span className="dot" />{status || 'Pending'}</span>
);

// Every team on the entry, each with a dot for its own status.
export const TeamChips = ({ entry, highlight }) => (
    <>
        {(entry.teams || []).map(t => (
            <span key={t.team} className="team-chip" title={`${t.team}: ${t.status}`} style={t.team === highlight ? { borderColor: 'var(--accent)' } : undefined}>
                <span className={`dot ${statusClass(t.status)}`} />{t.team}
            </span>
        ))}
        {!entry.teams?.length && <span className="pill bad">Unassigned</span>}
    </>
);

export const Loading = () => <div className="loading"><Loader2 size={22} className="spin" /></div>;

export const Empty = ({ icon: Icon = Info, children }) => (
    <div className="empty"><Icon size={34} /><div>{children}</div></div>
);

export function SearchBox({ value, onChange, placeholder = 'Search…' }) {
    return (
        <label className="search">
            <Search size={15} />
            <input className="input" type="search" value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} />
        </label>
    );
}

export function DateFilter({ value, onChange, title = 'Show only entries from this date' }) {
    return (
        <span className={`date-filter${value ? ' active' : ''}`} title={title}>
            <input className="input" type="date" value={value} onChange={e => onChange(e.target.value)} aria-label="Filter by date" />
            {value && <button className="btn ghost sm icon" onClick={() => onChange('')} aria-label="Clear date"><X size={15} /></button>}
        </span>
    );
}

export function ThemeToggle({ className = 'btn ghost icon' }) {
    const [theme, toggle] = useTheme();
    return (
        <button className={className} onClick={toggle} title={theme === 'dark' ? 'Light mode' : 'Dark mode'} aria-label="Toggle theme">
            {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </button>
    );
}

// Tick one or more teams. groups: [{ group: 'UPAS' | null, teams: [{ code, name }] }]
export function TeamCheckboxes({ groups, value, onChange, invalid }) {
    const toggle = (code) => onChange(value.includes(code) ? value.filter(c => c !== code) : [...value, code]);
    return (
        <div className={`team-picker${invalid ? ' invalid' : ''}`}>
            {groups.map(g => (
                <div key={g.group || 'other'} className="team-group">
                    <span className="team-group-name">{g.group || 'Others'}</span>
                    {g.teams.map(t => (
                        <label key={t.code} className={`team-option${value.includes(t.code) ? ' checked' : ''}`}>
                            <input type="checkbox" checked={value.includes(t.code)} onChange={() => toggle(t.code)} />
                            {t.name}
                        </label>
                    ))}
                </div>
            ))}
        </div>
    );
}
