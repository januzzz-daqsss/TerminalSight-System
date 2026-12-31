// Admin sidebar sizes and timing. Mouse devices from 768 px show the collapsed rail, which opens over
// the content on hover or keyboard focus; phones and touch devices use a slide-in drawer. Nothing is saved.

/** The sidebar is a slide-in drawer (opened from the header's menu button) on phone-width windows and on
 *  any device without hover or with a coarse pointer (touch tablets), whatever its width. The header's
 *  `rail:` CSS variant in index.css is the exact opposite of this query; keep the two in step. */
export const DRAWER_QUERY = '(max-width: 767px), (hover: none), (pointer: coarse)';
export const RAIL_WIDTH = 68;
export const FULL_WIDTH = 256;
/** How far the open sidebar reaches past the rail; the header title moves by the same amount. */
export const OPEN_SHIFT = FULL_WIDTH - RAIL_WIDTH;
/** Hover delay before opening, and delay before closing after the pointer leaves (ms). */
export const PEEK_OPEN_MS = 180;
export const PEEK_CLOSE_MS = 300;
/** Shared by the sidebar and the header title so both move together; instant with reduced motion. */
export const SLIDE_MOTION = 'duration-200 ease-out motion-reduce:transition-none';

/** Key of the old saved "collapsed / expand on hover" choice. It is no longer read. */
export const OLD_SIDEBAR_KEY = 'terminalsight-sidebar';

/** Best effort: removes the old saved choice. Missing, blocked or absent storage is ignored. */
export function forgetOldSidebarPrefs(storage: Pick<Storage, 'removeItem'> | null): void {
    if (!storage) return;
    try { storage.removeItem(OLD_SIDEBAR_KEY); } catch { /* optional */ }
}
