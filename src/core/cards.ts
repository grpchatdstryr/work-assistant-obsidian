/* Small questions about cards. No files, no screen. Ported from core.js, board.js and panels.js. */
import type { Board, Card, CardData, Filters } from './types';
import { colIndex, colName } from './types';
import { DAY, addD, ddiff, dueEnd, fmtDue, isoD, pd, today0 } from './dates';

export const isMed = (t: CardData): boolean => !t.high && t.med;
export const isLow = (t: CardData): boolean => !t.high && !t.med && t.low;
export const prio = (t: CardData): 'high' | 'medium' | 'low' | 'normal' => (t.high ? 'high' : isMed(t) ? 'medium' : isLow(t) ? 'low' : 'normal');
export const PRW = { high: 3, medium: 2, normal: 1, low: 0 };
export const isLater = (t: CardData): boolean => t.later && t.status !== 'done';
export const isTmr = (t: CardData): boolean => pd(t.tmr) !== null && t.tmr > isoD(today0());
export const tmrDay = (): string => isoD(addD(today0(), 1));
export const isOverdue = (t: CardData): boolean => {
	const end = dueEnd(t.due);
	return end !== null && t.status !== 'done' && Date.now() >= end;
};
/** Old and quiet for a week, or marked by hand. */
export const isStale = (t: CardData): boolean =>
	t.status !== 'done' && t.status !== 'blocked' && !t.later && (t.staleMark || (typeof t.updated === 'number' && Date.now() - t.updated > 7 * DAY));
/** In the archive: by hand, or done for more than 7 days. */
export const isArchived = (t: CardData): boolean =>
	t.archived === true || (t.archived !== false && t.status === 'done' && typeof t.doneAt === 'number' && Date.now() - t.doneAt > 7 * DAY);
export const hasDone = (t: CardData): boolean => t.status === 'done' && typeof t.doneAt === 'number';
export const createdDay = (t: CardData): Date | null => (typeof t.created === 'number' ? new Date(t.created) : pd(t.created));
export const took = (t: CardData): string => {
	const a = createdDay(t);
	if (!a || !hasDone(t)) return '';
	const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
	const n = Math.max(0, ddiff(day(new Date(t.doneAt ?? 0)), day(a)));
	return n === 0 ? 'same day' : n === 1 ? 'took 1 day' : `took ${n} days`;
};

const BOX = /^(\s*(?:[-*+]|\d+[.)]) \[)(.)(\].*)$/;
const isFence = (l: string): boolean => /^\s*(```|~~~)/.test(l);
/** Checklist lines, code blocks left out: their line numbers and whether they are ticked. */
export function boxes(src: string): { line: number; on: boolean }[] {
	const out: { line: number; on: boolean }[] = [];
	let code = false;
	src.split('\n').forEach((l, i) => {
		if (isFence(l)) code = !code;
		const m = code ? null : BOX.exec(l);
		if (m) out.push({ line: i, on: m[2] !== ' ' });
	});
	return out;
}
/** Tick or untick the nth checkbox. */
export function toggleBox(src: string, n: number): string {
	const b = boxes(src)[n];
	if (!b) return src;
	const lines = src.split('\n');
	lines[b.line] = (lines[b.line] ?? '').replace(BOX, `$1${b.on ? ' ' : 'x'}$3`);
	return lines.join('\n');
}
export const progress = (t: CardData): { done: number; all: number } | null => {
	const b = [...boxes(t.goal), ...boxes(t.done)];
	return b.length ? { all: b.length, done: b.filter(x => x.on).length } : null;
};

/** Who has the card: the "**owner:** worker" line in its handoff. */
export const AI_ROLES = ['collector', 'assigner', 'worker', 'checker', 'coordinator'];
export const holder = (t: CardData): string => {
	const m = /^\s*[-*]?\s*\**owner:?\**:?\s*(.+)$/im.exec(t.handoff);
	return m?.[1] ? m[1].replace(/[*`_]/g, '').replace(/\(.*$/, '').trim().toLowerCase().slice(0, 40) : '';
};
export const needsYou = (t: CardData): boolean => t.status !== 'done' && !isLater(t) && holder(t) === 'you';
export interface TrailLine {
	day: string;
	at: string;
	text: string;
}
export const trailOf = (t: CardData): TrailLine[] =>
	t.trail.split('\n').flatMap(l => {
		const m = /^\s*[-*]\s+(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}))?\s*,?\s*(.*)$/.exec(l);
		return m ? [{ day: m[1] ?? '', at: m[2] ?? '', text: m[3] ?? '' }] : [];
	});

/** The number that puts a card between its new neighbors. */
export function rankAt(list: Card[], i: number): number {
	const a = list[i - 1];
	const b = list[i];
	if (!a && !b) return 1000;
	if (!a) return (b?.rank ?? 0) - 1000;
	if (!b) return a.rank + 1000;
	return (a.rank + b.rank) / 2;
}
/** Most urgent first: overdue, due soon, high priority, on today, in progress. */
export function urgency(t: Card, onToday: boolean): number {
	const d = pd(t.due);
	let s = 0;
	if (d) {
		const n = ddiff(d, today0());
		s += n < 0 || isOverdue(t) ? 100 : n === 0 ? 60 : n <= 2 ? 40 : n <= 7 ? 20 : 0;
	}
	s += t.high ? 50 : isMed(t) ? 25 : isLow(t) ? -10 : 0;
	if (onToday) s += 15;
	if (t.status === 'progress') s += 10;
	if (t.status === 'blocked') s -= 20;
	if (t.status === 'backlog') s -= 5;
	return isLater(t) ? s - 1000 : s;
}
export const byUrgency =
	(today: Set<string>) =>
	(a: Card, c: Card): number =>
		urgency(c, today.has(c.id)) - urgency(a, today.has(a.id)) ||
		(dueEnd(a.due) ?? 9e15) - (dueEnd(c.due) ?? 9e15) ||
		colIndex(a.status) - colIndex(c.status) ||
		a.rank - c.rank;

/* ---------------- search and filters */
export const FILTER_NAMES = { t: 'tag', p: 'priority', e: 'energy', d: 'due' } as const;
export const FILTER_VALUES: Record<'e' | 'p' | 'd', [string, string][]> = {
	e: [['high', 'High energy'], ['med', 'Medium energy'], ['low', 'Low energy'], ['easy', 'Super easy']],
	p: [['high', 'High priority'], ['medium', 'Medium priority'], ['low', 'Low priority']],
	d: [['today', 'Due today'], ['tomorrow', 'Due tomorrow'], ['overdue', 'Overdue'], ['week', 'Due this week']],
};
export const filterLabel = (k: 't' | 'p' | 'e' | 'd', v: string): string => (k === 't' ? '#' + v : (FILTER_VALUES[k].find(x => x[0] === v)?.[1] ?? v));
const dueIs = (t: CardData, k: string): boolean => {
	if (k === 'overdue') return isOverdue(t);
	const d = pd(t.due);
	if (!d) return false;
	const n = ddiff(d, today0());
	return k === 'today' ? n === 0 : k === 'tomorrow' ? n === 1 : n >= 0 && n <= (7 - today0().getDay()) % 7;
};
export function matches(t: Card, f: Filters, b: Board): boolean {
	const q = f.q.trim().toLowerCase();
	if ((f.e && t.energy !== f.e) || (f.p && prio(t) !== f.p) || (f.d && !dueIs(t, f.d)) || (f.t && !t.tags.includes(f.t))) return false;
	if (!q) return true;
	const names = t.people.map(k => personName(b, k));
	return [t.title, t.summary, t.next, t.blockers, t.goal, t.handoff, ...t.tags, ...names].join(' ').toLowerCase().includes(q);
}

/* ---------------- people */
export const findPerson = (b: Board, k: string) => b.people.find(p => p.id === k) ?? b.people.find(p => p.name.toLowerCase() === k.toLowerCase());
export const personName = (b: Board, k: string): string => findPerson(b, k)?.name ?? k;

/** A card as plain text, to paste in a chat, an email or an AI. */
export function cardAsText(t: CardData, b: Board, plain: (s: string) => string): string {
	const pr = t.high ? ' · HIGH PRIORITY' : isMed(t) ? ' · medium priority' : '';
	const L = [`card: ${t.title}`];
	if (t.why) L.push(`why: ${plain(t.why)}`);
	L.push(`board: ${b.name} · status: ${colName(t.status).toLowerCase()}${pr}${t.due ? ` · due: ${t.due}` : ''}`, '');
	const parts: [string, string][] = [
		['goal / context', t.goal], ['handoff', t.handoff], ['done when', t.done], ['next action', t.next], ['blockers', t.blockers || 'none'], ['review details', t.review],
	];
	for (const [k, v] of parts) if (v) L.push(`${k}:`, plain(v), '');
	if (t.tags.length) L.push(`tags: ${t.tags.join(', ')}`);
	if (t.people.length)
		L.push(
			`people: ${t.people
				.map(k => {
					const p = findPerson(b, k);
					return p ? p.name + (p.role ? ` (${p.role})` : '') : k;
				})
				.join(', ')}`,
		);
	L.push('', 'please reply with what you did, what is left, and anything blocking.');
	return L.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
export const dueText = (t: CardData): string => (pd(t.due) ? `${isOverdue(t) ? 'overdue' : 'due'} ${fmtDue(t.due)}` : '');
