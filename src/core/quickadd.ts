/* Quick add: one line in, one card out. Ported from Work Assistant's quickadd.js, same rules, same tests (tests/quickadd.mjs). */
import type { Status } from './types';
import { addD, dueEnd, dueTime, isoD, p2, pd } from './dates';

const WDA: Record<string, number> = {
	sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3,
	thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
/* days that may end a title without "next" or "this" in front. "sun", "sat" and "wed" are words too */
const WDT = new Set(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'mon', 'tue', 'tues', 'thu', 'thur', 'thurs', 'fri']);
const MOA: Record<string, number> = {
	jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6,
	aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};
const QCOL: Record<string, Status> = {
	backlog: 'backlog', ready: 'ready', todo: 'ready', progress: 'progress', inprogress: 'progress', doing: 'progress',
	wip: 'progress', blocked: 'blocked', review: 'review', done: 'done',
};
const QMED = new Set(['medium', 'med', 'p2']);
const QLOW = new Set(['low', 'p3', 'lowpri']);
const QPRI = new Set(['high', '!', '!!', '!!!', 'urgent', 'p1', 'asap']);
const QPRIT = new Set(['!', '!!', '!!!', 'urgent', 'p1', 'asap']);
const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);

const mkD = (y: number, m: number, d: number): Date | null => {
	const x = new Date(y, m, d);
	return x.getFullYear() === y && x.getMonth() === m && x.getDate() === d ? x : null;
};
/** A phrase that must be a date as a whole. strict is for the end of a title, where "sun" or "3d" mean something else. */
export function parseDate(phrase: string, now = new Date(), strict = false): Date | null {
	const s = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
	const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	const roll = (mo: number, d: number, y?: string): Date | null => {
		if (y) return mkD(Number(y) < 100 ? Number(y) + 2000 : Number(y), mo, d);
		const x = mkD(t0.getFullYear(), mo, d);
		return !x || x < t0 ? mkD(t0.getFullYear() + 1, mo, d) : x;
	};
	if (s === 'today' || (!strict && s === 'tod')) return t0;
	if (s === 'tomorrow' || s === 'tmr' || s === 'tmrw') return addD(t0, 1);
	if (s === 'next week') return addD(t0, (8 - t0.getDay()) % 7 || 7);
	if (s === 'next month') return new Date(t0.getFullYear(), t0.getMonth() + 1, 1);
	let m = /^(next |this )?([a-z]+)$/.exec(s);
	const wd = m?.[2] ? own(WDA, m[2]) : undefined;
	if (m?.[2] && wd !== undefined) {
		if (strict && !m[1] && !WDT.has(m[2])) return null;
		return addD(t0, ((wd - t0.getDay() + 7) % 7) + (m[1] === 'next ' ? 7 : 0));
	}
	m = /^in (\d{1,3}|a|an|one) ?(d|days?|w|wks?|weeks?)$/.exec(s);
	if (m) {
		const n = /\d/.test(m[1] ?? '') ? Number(m[1]) : 1;
		return addD(t0, m[2]?.startsWith('w') ? n * 7 : n);
	}
	m = strict ? null : /^(\d{1,3})(d|w)$/.exec(s);
	if (m) return addD(t0, m[2] === 'w' ? Number(m[1]) * 7 : Number(m[1]));
	m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
	if (m) return mkD(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
	m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(s);
	if (m) return Number(m[1]) >= 1 && Number(m[1]) <= 12 ? roll(Number(m[1]) - 1, Number(m[2]), m[3]) : null;
	m = /^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(s);
	let mo = m?.[1] ? own(MOA, m[1]) : undefined;
	if (m && mo !== undefined) return roll(mo, Number(m[2]), m[3]);
	m = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)(?: (\d{4}))?$/.exec(s);
	mo = m?.[2] ? own(MOA, m[2]) : undefined;
	return m && mo !== undefined ? roll(mo, Number(m[1]), m[3]) : null;
}

/** A time as a whole: 3pm, 3:30 pm, 15:00, noon. "at" in front is fine. Gives "15:00". */
export function parseTime(phrase: string): string {
	const m = /^(?:at )?(?:(noon)|(\d{1,2})(?::(\d{2}))? ?(am|pm)|(\d{1,2}):(\d{2}))$/.exec(phrase.trim().toLowerCase());
	if (!m) return '';
	if (m[1]) return '12:00';
	let h = Number(m[2] ?? m[5]);
	const mi = Number(m[3] ?? m[6] ?? 0);
	if (m[4]) {
		if (h < 1 || h > 12) return '';
		h = (h % 12) + (m[4] === 'pm' ? 12 : 0);
	}
	return h > 23 || mi > 59 ? '' : `${p2(h)}:${p2(mi)}`;
}
/** A day, a day with a time ("fri 3pm", "3pm fri"), or, when not strict, a time alone: on the day the card has, else the next time
    it is that late. With a time next to it a word like "sat" is a day for sure, so strict only counts without one. */
export function parseDue(phrase: string, now = new Date(), strict = false, was = ''): string {
	const s = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
	const d = parseDate(s, now, strict);
	const keep = dueTime(was);
	if (d) return isoD(d) + (keep && `T${keep}`);
	const w = s.split(' ');
	for (let n = 1; n <= Math.min(3, w.length - 1); n++)
		for (const [a, b] of [[w.slice(-n), w.slice(0, -n)], [w.slice(0, n), w.slice(n)]] as const) {
			const at = parseTime(a.join(' '));
			const day = at ? parseDate(b.join(' '), now, false) : null;
			if (day) return `${isoD(day)}T${at}`;
		}
	const at = strict ? '' : parseTime(s);
	if (!at) return '';
	if (pd(was)) return `${was.slice(0, 10)}T${at}`;
	const v = `${isoD(now)}T${at}`;
	return (dueEnd(v) ?? 0) < now.getTime() ? `${isoD(addD(now, 1))}T${at}` : v;
}

export type TokKind = 'due' | 'time' | 'col' | 'high' | 'med' | 'low' | 'today' | 'tmr' | 'energy' | 'ppl' | 'tag';
type Tok = [TokKind, string, string];
export interface QuickAdd {
	title: string;
	due: string;
	tags: string[];
	people: string[];
	high: boolean;
	med: boolean;
	low: boolean;
	status: Status;
	today: boolean;
	tmr: boolean;
	energy: string;
	toks: { k: TokKind; raw: string; v: string; id: string }[];
	newTags: string[];
}
export interface QuickAddOptions {
	now?: Date;
	tags?: string[];
	people?: { id: string; name: string }[];
	/** Pieces the person wants to keep as plain text, by token id. */
	keep?: Set<string>;
}
interface State {
	due: string;
	time: string;
	status: boolean;
	energy: boolean;
	pri: string;
}

export function parseQuickAdd(raw: string, o: QuickAddOptions = {}): QuickAdd {
	const now = o.now ?? new Date();
	const known = new Set((o.tags ?? []).map(x => x.toLowerCase()));
	const ppl = new Map((o.people ?? []).map(p => [p.id.toLowerCase(), p]));
	const keep = o.keep ?? new Set<string>();
	const r: QuickAdd = {
		title: '', due: '', tags: [], people: [], high: false, med: false, low: false, status: 'backlog', today: false, tmr: false, energy: '', toks: [], newTags: [],
	};
	let hasCol = false;
	let time = '';
	const quotes: string[] = [];
	const s = raw.replace(/"([^"]*)"?/g, (_, x: string) => `\uE000${quotes.push(x) - 1}\uE001`);
	const unq = (x: string) => x.replace(/\uE000(\d+)\uE001/g, (_, i: string) => quotes[Number(i)] ?? '');
	const kid = (k: string, t: string) => `${k}:${t.toLowerCase()}`;
	const st = (): State => ({ due: r.due, time, status: hasCol, energy: !!r.energy, pri: r.high ? 'high' : r.med ? 'med' : r.low ? 'low' : '' });
	/* ok() says whether a token can be taken now, take() records it */
	const ok = ([k, t, v]: Tok, x: State): boolean => {
		if (keep.has(kid(k, t))) return false;
		if (k === 'due') return !x.due && !(x.time && v.includes('T'));
		if (k === 'time') return !x.time && !x.due.includes('T');
		if (k === 'col') return !x.status;
		if (k === 'energy') return !x.energy;
		if (k === 'high' || k === 'low' || k === 'med') return !x.pri || x.pri === k;
		return true;
	};
	const take = ([k, t, v]: Tok): void => {
		r.toks.push({ k, raw: t, v, id: kid(k, t) });
		if (k === 'due') r.due = v;
		else if (k === 'time') time = v;
		else if (k === 'col') {
			r.status = v as Status;
			hasCol = true;
		} else if (k === 'high' || k === 'med' || k === 'low' || k === 'today' || k === 'tmr') r[k] = true;
		else if (k === 'energy') r.energy = v;
		else if (k === 'ppl') {
			if (!r.people.includes(v)) r.people.push(v);
		} else if (!r.tags.includes(v)) r.tags.push(v);
	};
	const sigil = (w: string): Tok | null => {
		let m = /^#([a-z][\w\-/.]*)$/i.exec(w);
		if (m?.[1]) return ['tag', w, m[1].toLowerCase().replace(/[.]+$/, '')];
		m = /^@([a-z0-9][\w-]*)$/i.exec(w);
		if (m?.[1]) {
			const col = own(QCOL, m[1].toLowerCase());
			if (col) return ['col', w, col];
			const p = ppl.get(m[1].toLowerCase());
			return p ? ['ppl', w, p.id] : null;
		}
		if (/^\+today$/i.test(w)) return ['today', w, '1'];
		if (/^\+(tomorrow|tmr|tmrw)$/i.test(w)) return ['tmr', w, '1'];
		if (/^!{1,3}$/.test(w)) return ['high', w, '1'];
		m = /^~(low|lo|med|medium|mid|high|hi|easy|ez)$/i.exec(w);
		if (m?.[1]) {
			const e = m[1].charAt(0).toLowerCase();
			return ['energy', w, e === 'l' ? 'low' : e === 'h' ? 'high' : e === 'e' ? 'easy' : 'med'];
		}
		return null;
	};
	/* the longest date at the end of some words. "in 3 days at 3 pm" is as long as it gets */
	const tailDate = (ws: string[], strict: boolean) => {
		for (let n = Math.min(6, ws.length); n >= 1; n--) {
			const ph = ws.slice(-n).join(' ');
			const d = parseDue(ph, now, strict);
			if (d) return { n, ph, d };
		}
		return null;
	};
	const stripTail = (words: string[]): string[] => {
		const ws = [...words];
		for (let guard = 0; ws.length && guard < 4; guard++) {
			const last = (ws[ws.length - 1] ?? '').toLowerCase();
			const prev = (ws[ws.length - 2] ?? '').toLowerCase();
			const pop = (k: TokKind, n: number): boolean => {
				const t: Tok = [k, ws.slice(-n).join(' '), '1'];
				if (!ok(t, st()) || ws.length <= n) return false;
				take(t);
				ws.splice(-n);
				return true;
			};
			if (last === 'p2' && ws.length > 1) {
				if (pop('med', 1)) continue;
				break;
			}
			if (ws.length > 2 && last === 'priority' && (prev === 'medium' || prev === 'med')) {
				if (pop('med', 2)) continue;
				break;
			}
			if (last === 'p3' && ws.length > 1) {
				if (pop('low', 1)) continue;
				break;
			}
			if (QPRIT.has(last) || (ws.length > 1 && last === 'priority' && prev === 'high')) {
				if (pop('high', last === 'priority' ? 2 : 1)) continue;
				break;
			}
			const td = tailDate(ws, true);
			if (!td) break;
			const t: Tok = ['due', td.ph, td.d];
			let n = td.n;
			if (ws.length > n && /^(by|due)$/i.test(ws[ws.length - n - 1] ?? '')) n++;
			if (!ok(t, st()) || ws.length <= n) break;
			take(t);
			ws.splice(-n);
		}
		return ws;
	};
	/* a later piece, after a comma: every word must mean something, else it is text */
	const plan = (ws: string[]): Tok[] | null => {
		const out: Tok[] = [];
		const sim = st();
		const add = (t: Tok): boolean => {
			if (!ok(t, sim)) return false;
			out.push(t);
			if (t[0] === 'due') sim.due = t[2];
			if (t[0] === 'time') sim.time = t[2];
			if (t[0] === 'col') sim.status = true;
			if (t[0] === 'high' || t[0] === 'low' || t[0] === 'med') sim.pri = t[0];
			if (t[0] === 'energy') sim.energy = true;
			return true;
		};
		const whole = ws.join(' ');
		const wl = whole.toLowerCase();
		const one = (t: Tok) => (add(t) ? out : null);
		if (known.has(wl) && ws.length > 1) return one(['tag', whole, wl]);
		if (wl === 'high priority') return one(['high', whole, '1']);
		if (wl === 'low priority') return one(['low', whole, '1']);
		if (wl === 'medium priority' || wl === 'med priority') return one(['med', whole, '1']);
		for (let i = 0; i < ws.length; ) {
			let hit = 0;
			for (let n = Math.min(6, ws.length - i); n >= 1 && !hit; n--) {
				const ph = ws.slice(i, i + n).join(' ');
				const at = parseTime(ph);
				const d = at ? '' : parseDue(ph, now, false);
				if (at ? add(['time', ph, at]) : d && add(['due', ph, d])) hit = n;
			}
			if (hit) {
				i += hit;
				continue;
			}
			const w = ws[i] ?? '';
			const l = w.toLowerCase();
			const col = own(QCOL, l);
			if (
				(QPRI.has(l) && add(['high', w, '1'])) ||
				(QLOW.has(l) && add(['low', w, '1'])) ||
				(QMED.has(l) && add(['med', w, '1'])) ||
				(known.has(l) && add(['tag', w, l])) ||
				(col && l !== 'todo' && add(['col', w, col]))
			) {
				i++;
				continue;
			}
			return null;
		}
		return out;
	};
	const parts: string[] = [];
	s.split(',').forEach((seg, si) => {
		const all = seg.trim().split(/\s+/).filter(Boolean);
		/* a person at the end is only linked. in the middle of a sentence the name stays: "ask @mike-jones about it" */
		const ws = all.flatMap((w, i) => {
			const t = sigil(w);
			if (!t || !ok(t, st())) return [w];
			take(t);
			return t[0] === 'ppl' && all.slice(i + 1).some(x => !sigil(x)) ? [ppl.get(t[2].toLowerCase())?.name || t[2]] : [];
		});
		if (si === 0) {
			const [n0, due, high] = [r.toks.length, r.due, r.high];
			const out = stripTail(ws);
			if (!out.length && ws.length) {
				r.toks.splice(n0);
				r.due = due;
				r.high = high;
				parts.push(ws.join(' '));
			} else parts.push(out.join(' '));
			return;
		}
		if (!ws.length) return;
		const p = plan(ws);
		if (p) {
			p.forEach(take);
			return;
		}
		const out = stripTail(ws);
		if (out.length) parts.push(out.join(' '));
	});
	/* "fri, 3pm": the two make one due date. a time alone is the next time it is that late */
	if (time) r.due = r.due ? `${r.due}T${time}` : parseDue(time, now, false);
	r.title = unq(parts.filter((p, i) => i === 0 || p).join(', '))
		.replace(/\s+/g, ' ')
		.replace(/^[\s,;:-]+|[\s,;:-]+$/g, '');
	r.med = r.med && !r.high;
	r.low = r.low && !r.high && !r.med;
	r.today = r.today && !r.tmr;
	r.newTags = r.tags.filter(t => !known.has(t));
	return r;
}
