/** An HTTP error from our API, with a readable message (the server's own `error` text when it sent one). */
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const OFFLINE = "Can't reach the Career Agent server. Is Docker running? (docker compose up -d)";

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers: { Accept: 'application/json', ...init?.headers } });
  } catch {
    throw new ApiError(0, OFFLINE);
  }
  if (!res.ok) {
    const err = await res.json().catch(() => null) as { error?: string } | null;
    const msg = err?.error === 'invalid request' ? 'Invalid request.' : err?.error;
    throw new ApiError(res.status, msg ? msg.charAt(0).toUpperCase() + msg.slice(1)
      : res.status === 502 || res.status === 503 || res.status === 504 ? OFFLINE : `${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export const getJson = <T,>(url: string) => request<T>(url);

export function sendJson<T>(method: 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown): Promise<T> {
  return request<T>(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

/** React Query retry rule: never retry "not found" / bad requests; retry other failures once. */
export const retryUnlessClientError = (count: number, error: Error) =>
  !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 1;

/** "Sun 6 – Thu 10 Dec 2026": the Israeli work week that starts on the given Sunday. */
export function workWeek(sunday: string): string {
  const start = new Date(sunday + 'T00:00:00Z');
  const end = new Date(start.getTime() + 4 * 86400_000);
  const f = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(d);
  const sameMonth = start.getUTCMonth() === end.getUTCMonth();
  return `${f(start, { weekday: 'short', day: 'numeric', ...(sameMonth ? {} : { month: 'short' }) })} – ${f(end, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}`;
}

const TZ = 'Asia/Jerusalem';

/** "12 min ago", "3 h ago", "2 days ago" (and "in 5 min" for the future). */
export function relativeTime(iso: string | null, now = Date.now()): string {
  if (!iso) return '—';
  const diff = (new Date(iso).getTime() - now) / 1000;
  const abs = Math.abs(diff);
  const [n, unit] = abs < 60 ? [Math.round(abs), 's'] : abs < 3600 ? [Math.round(abs / 60), 'min']
    : abs < 86400 ? [Math.round(abs / 3600), 'h'] : [Math.round(abs / 86400), abs < 172800 ? 'day' : 'days'];
  return diff < 0 ? `${n} ${unit} ago` : `in ${n} ${unit}`;
}

/** "Sat 5 Dec, 11:41" in Israel time. */
export function localTime(iso: string | null): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    .format(new Date(iso));
}

/** "Sun 6 Dec 2026" for a plain date (YYYY-MM-DD). */
export function localDate(d: string | null): string {
  if (!d) return '—';
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    .format(new Date(d + 'T00:00:00Z'));
}
