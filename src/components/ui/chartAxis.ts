// Shared axis settings for the Analytics charts: readable 12 px labels in a short format.

/** "6:00 AM" -> "6 AM", "12:00 PM" -> "12 PM"; other text (and "6:30 AM") is left as it is. */
export function shortHourLabel(value: unknown): string {
    const text = String(value ?? '');
    return text.replace(/^(\d{1,2}):00\s*([AP]M)$/i, '$1 $2');
}

export const AXIS_TICK = { fontSize: 12, fill: '#64748b' } as const;
/** Printed charts are about 300 px wide (two per A4 row); they keep the 10 px labels they had before. */
export const PRINT_AXIS_TICK = { fontSize: 10, fill: '#64748b' } as const;

/** Charts never get narrower than this; narrower cards scroll sideways instead (see ScrollX). */
export const CHART_MIN_WIDTH = 'min-w-[640px] print:min-w-0';
