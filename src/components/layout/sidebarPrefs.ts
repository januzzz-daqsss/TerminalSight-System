// Admin sidebar preferences: collapsed rail and "Expand on hover" (peek).
// Pure helpers: the caller passes the storage, or null in the hosted demo (memory only).

export const SIDEBAR_KEY = 'terminalsight-sidebar';
/** Below this window width the sidebar starts collapsed until the user chooses. */
export const NARROW_WIDTH = 1024;
/** Up to this window width (phones) the sidebar is a slide-in drawer instead of a rail. Matches Tailwind's md breakpoint. */
export const DRAWER_QUERY = '(max-width: 767px)';
export const RAIL_WIDTH = 68;
export const FULL_WIDTH = 256;
/** Hover delay before peeking, and delay before closing after the pointer leaves (ms). */
export const PEEK_OPEN_MS = 180;
export const PEEK_CLOSE_MS = 300;

export interface SidebarPrefs {
    collapsed: boolean;
    hoverPeek: boolean;
}

type ReadStore = Pick<Storage, 'getItem'>;
type WriteStore = Pick<Storage, 'setItem'>;

export function defaultSidebarPrefs(viewportWidth: number): SidebarPrefs {
    return { collapsed: viewportWidth < NARROW_WIDTH, hoverPeek: false };
}

/** Saved JSON → preferences; anything missing or invalid falls back to the defaults. */
export function parseSidebarPrefs(raw: string | null, viewportWidth: number): SidebarPrefs {
    const fallback = defaultSidebarPrefs(viewportWidth);
    if (!raw) return fallback;
    try {
        const value = JSON.parse(raw);
        return {
            collapsed: typeof value?.collapsed === 'boolean' ? value.collapsed : fallback.collapsed,
            hoverPeek: typeof value?.hoverPeek === 'boolean' ? value.hoverPeek : fallback.hoverPeek,
        };
    } catch {
        return fallback;
    }
}

export function readSidebarPrefs(storage: ReadStore | null, viewportWidth: number): SidebarPrefs {
    if (!storage) return defaultSidebarPrefs(viewportWidth);
    try {
        return parseSidebarPrefs(storage.getItem(SIDEBAR_KEY), viewportWidth);
    } catch {
        return defaultSidebarPrefs(viewportWidth);
    }
}

/** Best effort: a full or blocked storage keeps the choice for this page only. */
export function writeSidebarPrefs(storage: WriteStore | null, prefs: SidebarPrefs): void {
    if (!storage) return;
    try {
        storage.setItem(SIDEBAR_KEY, JSON.stringify({ collapsed: prefs.collapsed, hoverPeek: prefs.hoverPeek }));
    } catch { /* optional */ }
}
