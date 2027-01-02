import { ChevronLeft, ChevronRight } from 'lucide-react';

export const PAGE_SIZE = 50;
const fmt = (n) => n.toLocaleString('en-IN');

// Sticky footer with "Showing 1 to 50 of 635" and Previous / Next, as in the register.
export default function ListFoot({ total, page, setPage, noun = 'entries' }) {
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const first = total ? (page - 1) * PAGE_SIZE + 1 : 0;
    const last = Math.min(page * PAGE_SIZE, total);
    return (
        <footer className="reg-foot">
            <span>{total ? `Showing ${fmt(first)} to ${fmt(last)} of ${fmt(total)}` : `No ${noun}`}</span>
            <div className="reg-pager">
                <button className="ad-btn sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft size={14} /> Previous</button>
                <button className="ad-btn sm" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next <ChevronRight size={14} /></button>
            </div>
        </footer>
    );
}
