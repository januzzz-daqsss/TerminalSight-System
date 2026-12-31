import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Sideways scrolling for wide tables and charts on narrow screens.
 * - A soft fade on the right shows that more content is hidden.
 * - While scrolled, `data-scrolled` is set, so a sticky first column can show a faint edge
 *   (cells use `group-data-[scrolled]/scroll:` classes).
 * - Printing shows everything: no scrolling and no fade.
 */
export function ScrollX({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
    const box = useRef<HTMLDivElement>(null);
    const [edges, setEdges] = useState({ left: false, right: false });
    useEffect(() => {
        const element = box.current;
        if (!element) return;
        const update = () => {
            const left = element.scrollLeft > 1;
            const right = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
            setEdges(previous => (previous.left === left && previous.right === right ? previous : { left, right }));
        };
        update();
        element.addEventListener('scroll', update, { passive: true });
        const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
        resize?.observe(element);
        if (element.firstElementChild) resize?.observe(element.firstElementChild);
        return () => { element.removeEventListener('scroll', update); resize?.disconnect(); };
    }, []);
    const scrollable = edges.left || edges.right;
    return <div className="relative">
        {/* Keyboard users can focus a scrollable box and move it with the arrow keys. */}
        <div ref={box} role="region" aria-label={label} tabIndex={scrollable ? 0 : undefined} data-scrolled={edges.left || undefined}
            className={`group/scroll overflow-x-auto focus-visible:outline-2 focus-visible:outline-emerald-600 print:overflow-visible ${className}`}>
            {children}
        </div>
        <div aria-hidden="true" data-fade="right"
            className={`pointer-events-none absolute inset-y-0 right-0 w-10 bg-linear-to-l from-white to-transparent transition-opacity duration-150 motion-reduce:transition-none print:hidden ${edges.right ? 'opacity-100' : 'opacity-0'}`} />
    </div>;
}

/** First table column that stays visible while the rest scrolls; pass the row's background colour. */
export const STICKY_FIRST = 'sticky left-0 z-[1] group-data-[scrolled]/scroll:shadow-[6px_0_6px_-6px_rgba(15,23,42,0.3)] print:static print:shadow-none';
