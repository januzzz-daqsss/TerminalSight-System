import { cloneElement, useEffect, useState, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { ResponsiveContainer } from 'recharts';

/** Chart width used for printing: one of two columns on an A4 portrait page. */
export const PRINT_CHART_WIDTH = 300;

/** True while the browser prepares or shows the print preview. */
export function usePrinting(): boolean {
    const [printing, setPrinting] = useState(false);
    useEffect(() => {
        // flushSync: the chart must be redrawn before the browser lays out the printed page.
        const before = () => flushSync(() => setPrinting(true));
        const after = () => setPrinting(false);
        window.addEventListener('beforeprint', before);
        window.addEventListener('afterprint', after);
        return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after); };
    }, []);
    return printing;
}

/**
 * On screen the chart fills its box (ResponsiveContainer). Charts do not re-measure for print,
 * so while printing the chart is drawn at a fixed print width instead of its on-screen width.
 */
export function PrintableChart({ printing, height, children }: { printing: boolean; height: number; children: ReactElement<{ width?: number; height?: number }> }) {
    if (printing) return cloneElement(children, { width: PRINT_CHART_WIDTH, height });
    return <ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer>;
}
