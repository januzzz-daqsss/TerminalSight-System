import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, MapPin, Bell, Check, Mail, Menu } from 'lucide-react';
import { startsBurst } from '../../notifications/model';
import { OPEN_SHIFT, SLIDE_MOTION } from './sidebarPrefs';
import type { Notice } from '../../notifications/model';

export function Header({ title, clock, date, notices, markRead, markUnread, markAllRead, inspect, onMenu, menuOpen = false, railOpen = false }: {
    title: string; clock: string; date: string; notices: Notice[];
    /** Phones and touch devices: opens the navigation drawer. */ onMenu?: () => void; menuOpen?: boolean;
    /** Tablets and up: the sidebar rail is open over the page; the title moves right with it. */ railOpen?: boolean;
    markRead: (id: string) => void; markUnread: (id: string) => void; markAllRead: () => void; inspect: (notice: Notice) => void;
}) {
    const [open, setOpen] = useState(false);
    const panel = useRef<HTMLDivElement>(null);
    const bell = useRef<HTMLButtonElement>(null);
    const unread = notices.filter(item => !item.read).length;
    // One small bell wiggle per burst of new notices. Notices restored on page load do not wiggle.
    const newest = notices[0]?.id;
    const seenNewest = useRef(newest);
    const lastArrival = useRef<number | null>(null);
    const [wiggle, setWiggle] = useState(0);
    useEffect(() => {
        if (!newest || newest === seenNewest.current) return;
        seenNewest.current = newest;
        const now = Date.now();
        if (startsBurst(lastArrival.current, now)) setWiggle(count => count + 1);
        lastArrival.current = now;
    }, [newest]);
    useEffect(() => {
        if (!open) return;
        const outside = (event: MouseEvent) => { if (!panel.current?.contains(event.target as Node)) setOpen(false); };
        const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); bell.current?.focus(); } };
        document.addEventListener('mousedown', outside); document.addEventListener('keydown', key);
        return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', key); };
    }, [open]);
    // Phones show hours and minutes only ("09:15 PM"); tablets and up show seconds and the date.
    const shortClock = clock.replace(/^(\d{1,2}:\d{2}):\d{2}/, '$1');
    return <header className="relative z-50 flex h-16 shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-3 shadow-sm sm:gap-4 sm:px-6">
        {onMenu && <button type="button" onClick={onMenu} aria-label="Open menu" aria-controls="admin-drawer" aria-expanded={menuOpen} className="-ml-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 rail:hidden"><Menu size={22} /></button>}
        <div data-testid="header-title" className={`min-w-0 flex-1 transition-[margin] ${SLIDE_MOTION}`} style={{ marginLeft: railOpen ? OPEN_SHIFT : 0 }}><h1 className="truncate text-base font-bold leading-tight text-slate-800">{title}</h1><p className="flex items-center gap-1 truncate text-[11px] text-slate-400"><MapPin size={10} className="shrink-0" />Panabo City Bus Terminal</p></div>
        <span className="shrink-0 font-mono text-sm font-bold text-slate-800 md:hidden">{shortClock}</span>
        <div className="hidden flex-col items-end md:flex"><span className="font-mono text-sm font-bold text-slate-800">{clock}</span><span className="text-[11px] text-slate-400">{date}</span></div>
        <div ref={panel} className="relative">
            <button ref={bell} aria-label={`Notifications, ${unread} unread`} aria-expanded={open} aria-controls="notification-list" onClick={() => setOpen(!open)} className="relative flex h-11 w-11 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100">
                <span key={wiggle} className={`flex ${wiggle ? 'bell-wiggle' : ''}`}><Bell size={20} /></span>{unread > 0 && <span className="absolute -right-1 -top-1 flex min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">{unread}</span>}
            </button>
            {open && <section id="notification-list" aria-label="System notifications" className="absolute right-0 top-full mt-2 w-96 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
                <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-3"><h2 className="text-sm font-bold text-slate-800">Notifications{unread > 0 && <span className="ml-2 font-semibold text-slate-500">{unread} unread</span>}</h2>
                    <button onClick={markAllRead} disabled={unread === 0} className="flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-bold max-sm:min-h-11 text-emerald-700 hover:bg-emerald-100 disabled:cursor-default disabled:border-slate-200 disabled:bg-white disabled:text-slate-400"><Check size={14} />Mark all as read</button></div>
                <div className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
                    {!notices.length && <p className="p-6 text-center text-sm text-slate-500">No notifications yet.</p>}
                    {notices.map(notice => <div key={notice.id} className={`flex items-start gap-2 p-3 ${notice.read ? 'bg-white' : 'border-l-4 border-emerald-500 bg-emerald-50/50'}`}>
                        <AlertTriangle size={16} className={`mt-1 shrink-0 ${notice.priority === 'high' ? 'text-amber-600' : 'text-slate-400'}`} />
                        <button onClick={() => { inspect(notice); setOpen(false); }} className="flex-1 text-left">
                            <p className="text-xs font-bold text-slate-800">{notice.title}{!notice.read && <span className="ml-2 text-emerald-700">New</span>}</p>
                            <p className="mt-1 text-xs text-slate-600">{notice.message}</p>
                            <time className="mt-1 block text-[10px] text-slate-400">{new Date(notice.createdAt).toLocaleString()}</time>
                        </button>
                        {notice.read
                            ? <button aria-label={`Mark ${notice.title} as unread`} title="Mark as unread" onClick={() => markUnread(notice.id)} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 max-sm:-m-1 max-sm:p-[15px]"><Mail size={14} /></button>
                            : <button aria-label={`Mark ${notice.title} as read`} title="Mark as read" onClick={() => markRead(notice.id)} className="rounded p-1 text-emerald-700 hover:bg-emerald-100 max-sm:-m-1 max-sm:p-[15px]"><Check size={14} /></button>}
                    </div>)}
                </div>
            </section>}
        </div>
    </header>;
}
