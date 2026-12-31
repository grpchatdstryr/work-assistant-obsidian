/* Dates, ported from Work Assistant's core.js. A due date is a plain "yyyy-mm-dd" string, or "yyyy-mm-ddThh:mm" when it has a
   time: what a clock on the wall says, no time zone. All other times are milliseconds. */
export const MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
export const WD = 'Sun Mon Tue Wed Thu Fri Sat'.split(' ');
export const DAY = 864e5;

export const today0 = (): Date => {
	const n = new Date();
	return new Date(n.getFullYear(), n.getMonth(), n.getDate());
};
export const addD = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** "2026-12-24" to a date, or null when it isn't a real day. A time behind it is left out: this is always the start of the day. */
export const pd = (s: unknown): Date | null => {
	const m = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2})?$/.exec(typeof s === 'string' ? s : '');
	if (!m) return null;
	const [y, mo, da] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
	const d = new Date(y, mo, da);
	return d.getMonth() === mo && d.getDate() === da ? d : null;
};
export const ddiff = (a: Date, b: Date): number => Math.round((a.getTime() - b.getTime()) / DAY);
export const p2 = (n: number): string => String(n).padStart(2, '0');
export const isoD = (d: Date): string => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const fmtDate = (d: Date): string => `${MON[d.getMonth()] ?? ''} ${d.getDate()}`;
export const fmtD = (s: string): string => {
	const d = pd(s);
	return d ? fmtDate(d) : '';
};
export const fmtTime = (ms: number): string => {
	const d = new Date(ms);
	const h = d.getHours();
	return `${h % 12 || 12}:${p2(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
};
/** The time in a due date, "15:00", or nothing. */
export const dueTime = (s: string): string => /T(\d{2}:\d{2})$/.exec(s)?.[1] ?? '';
/** The moment after which it is late: its time, or the end of the day when it has none. */
export const dueEnd = (s: string): number | null => {
	const d = pd(s);
	if (!d) return null;
	const [h = 0, m = 0] = dueTime(s).split(':').map(Number);
	return (dueTime(s) ? new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m) : addD(d, 1)).getTime();
};
/** "3 PM", "3:30 PM" */
export const fmtDueTime = (s: string): string => {
	const [h = 0, m = 0] = dueTime(s).split(':').map(Number);
	return dueTime(s) ? `${h % 12 || 12}${m ? `:${p2(m)}` : ''} ${h < 12 ? 'AM' : 'PM'}` : '';
};
/** "Dec 24", or "Dec 24, 3 PM" */
export const fmtDue = (s: string): string => [fmtD(s), fmtDueTime(s)].filter(Boolean).join(', ');
/** A due date the way we keep it, from anything a file may hold. A time zone becomes this device's own time. */
export function readDue(v: unknown): string {
	let s = typeof v === 'string' ? v.trim() : '';
	if (v instanceof Date && !Number.isNaN(v.getTime())) s = v.toISOString().slice(0, 16).replace(/T00:00$/, '');
	const m = /^(\d{4}-\d{2}-\d{2})(?:[T ]+(\d{1,2}):(\d{2})(?::\d{2}(?:[.,]\d+)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$)?/i.exec(s);
	const day = m?.[1] ?? '';
	if (!m || !pd(day)) return '';
	if (m[2] === undefined || Number(m[2]) > 23 || Number(m[3]) > 59) return day;
	const time = `${m[2].padStart(2, '0')}:${m[3] ?? '00'}`;
	if (!m[4]) return `${day}T${time}`;
	/* midnight in UTC is how some tools write a day without a time */
	if (time === '00:00' && /^(Z|[+-]00:?(00)?)$/i.test(m[4])) return day;
	const ms = isoToMs(`${day}T${time}${m[4]}`);
	return ms === null ? day : (msToIso(ms) ?? day).slice(0, 16);
}
export const fmtFull = (ms: number): string => {
	const d = new Date(ms);
	return `${fmtDate(d)}, ${d.getFullYear()} ${fmtTime(ms)}`;
};
export const fmtLong = (s: string): string => {
	const d = pd(s);
	if (!d) return '';
	const n = ddiff(d, today0());
	const rel = n === 0 ? ' · today' : n === 1 ? ' · tomorrow' : n > 1 && n < 14 ? ` · in ${n} days` : '';
	return `${WD[d.getDay()] ?? ''} ${fmtDue(s)}${rel}`;
};
export const ago = (ms: number): string => {
	if (!Number.isFinite(ms)) return '';
	const m = Math.round((Date.now() - ms) / 6e4);
	if (m < 1) return 'just now';
	if (m < 60) return `${m}m ago`;
	return m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};
/** Monday of the week a day is in. */
export const weekStart = (d: Date): Date => {
	const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
	return addD(x, -((x.getDay() + 6) % 7));
};
export const nowStamp = (): string => {
	const d = new Date();
	return `${isoD(d)} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
export const newId = (p: string): string => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** Milliseconds to "2026-12-21T09:05:00", this device's own time. Obsidian's date and time properties have no time zone. */
export function msToIso(v: number): string | null {
	const d = new Date(Math.floor(v / 1000) * 1000);
	return Number.isNaN(d.getTime()) ? null : `${isoD(d)}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}
export function isoToMs(s: unknown): number | null {
	if (typeof s !== 'string') return null;
	const m =
		/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2})(?::?(\d{2}))?(?::?(\d{2})(?:[.,](\d{1,6}))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i.exec(
			s.trim(),
		);
	if (!m) return null;
	const n = (i: number) => Number(m[i] ?? 0);
	const [y, mo, da, h, mi, se] = [n(1), n(2), n(3), n(4), n(5), n(6)];
	const frac = m[7] ? Number((m[7] + '000000').slice(0, 6)) / 1000 : 0;
	if (mo < 1 || mo > 12 || da < 1 || h > 23 || mi > 59 || se > 59) return null;
	if (new Date(Date.UTC(y, mo - 1, da)).getUTCDate() !== da) return null;
	let t: number;
	if (m[8]) {
		const z = m[8].toUpperCase();
		const off = z === 'Z' ? 0 : (z.startsWith('-') ? -1 : 1) * (Number(z.slice(1, 3)) * 60 + Number(z.replace(':', '').slice(3, 5) || 0));
		t = Date.UTC(y, mo - 1, da, h, mi, se) + frac - off * 60000;
	} else t = new Date(y, mo - 1, da, h, mi, se).getTime() + frac;
	return Math.round(t);
}
