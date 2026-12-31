// Restores a local administrator session after a page reload. The token itself stays in
// sessionStorage (per tab, expires on the server after 8 hours); the backend decides if it is valid.

export const TOKEN_KEY = 'terminalsight-export-token';
export const TAB_KEY = 'terminalsight-active-tab';

export type SessionCheck = 'valid' | 'invalid' | 'offline';

/** 'valid' keeps the admin signed in; 'invalid' means sign in again; 'offline' keeps the token for a later retry. */
export async function verifySession(token: string, fetchImpl: typeof fetch = fetch, timeoutMs = 5000): Promise<SessionCheck> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetchImpl('/api/session', {
            headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', credentials: 'omit', signal: controller.signal,
        });
        if (response.ok) return 'valid';
        return response.status === 401 ? 'invalid' : 'offline';
    } catch {
        return 'offline';
    } finally {
        clearTimeout(timer);
    }
}

export function readStored(key: string): string | null {
    try { return sessionStorage.getItem(key); } catch { return null; }
}

/** The saved page if it is still a known page, otherwise the dashboard. */
export function savedTab(value: string | null, known: readonly string[]): string {
    return value && known.includes(value) ? value : 'dashboard';
}
