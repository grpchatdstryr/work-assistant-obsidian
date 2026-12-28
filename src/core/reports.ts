/* The "what I did" report, the daily summary, wins and the weekly review's dates. Ported from Work Assistant's
   report.js, agents.js and views.js. All of it is made from the cards, no AI needed. */
import type { Board, Card } from './types';
import { colIndex, colName } from './types';
import { DAY, addD, fmtDate, fmtD, isoD, pd, today0, weekStart } from './dates';
import { holder, isArchived, isLater, needsYou, trailOf } from './cards';

export type Plain = (s: string, b: Board) => string;
const one = (s: string): string => s.replace(/\s+/g, ' ').trim();
const longDay = (s: string): string => {
	const d = pd(s);
	return d ? `${fmtDate(d)}, ${d.getFullYear()}` : s;
};

export type Range = 'this' | 'last' | 'month';
export function reportRange(k: Range): [string, string] {
	const t = today0();
	if (k === 'last') {
		const s = addD(weekStart(t), -7);
		return [isoD(s), isoD(addD(s, 6))];
	}
	return [isoD(k === 'month' ? new Date(t.getFullYear(), t.getMonth(), 1) : weekStart(t)), isoD(t)];
}
export function reportText(boards: Board[], cardsOf: (id: string) => Card[], from: string, to: string, plain: Plain): string {
	const a = pd(from);
	const z = pd(to);
	if (!a || !z) return '';
	const lo = a.getTime();
	const hi = addD(z, 1).getTime();
	const inside = (v: unknown): boolean => typeof v === 'number' && v >= lo && v < hi;
	const groups = boards
		.map(b => {
			const ts = cardsOf(b.id);
			const fin = ts.filter(t => t.status === 'done' && inside(t.doneAt)).sort((x, y) => (x.doneAt ?? 0) - (y.doneAt ?? 0));
			const work = ts
				.filter(t => t.status !== 'done' && (inside(t.updated) || inside(t.created)))
				.sort((x, y) => colIndex(y.status) - colIndex(x.status) || (y.updated ?? 0) - (x.updated ?? 0));
			return { b, fin, work };
		})
		.filter(g => g.fin.length || g.work.length);
	const nf = groups.reduce((n, g) => n + g.fin.length, 0);
	const nw = groups.reduce((n, g) => n + g.work.length, 0);
	const L = [
		`# What I did: ${longDay(from)} to ${longDay(to)}`,
		'',
		groups.length ? `${nf} finished, ${nw} worked on${groups.length > 1 ? `, across ${groups.length} boards` : ''}.` : 'Nothing finished or worked on in these dates.',
	];
	for (const { b, fin, work } of groups) {
		const p = (s: string) => one(plain(s, b));
		L.push('', `## ${one(b.name)}`);
		if (fin.length) {
			L.push('', `### Finished (${fin.length})`);
			for (const t of fin) L.push(`- ${p(t.title)} (${fmtDate(new Date(t.doneAt ?? 0))})${p(t.why) ? `. Why: ${p(t.why)}` : p(t.summary) ? `: ${p(t.summary)}` : ''}`);
		}
		if (work.length) {
			L.push('', `### Worked on (${work.length})`);
			for (const t of work) {
				const why = p(t.why) ? ` (why: ${p(t.why)})` : '';
				const more = t.status === 'blocked' ? (p(t.blockers) ? ` (${p(t.blockers)})` : '') : p(t.next) ? `. Next: ${p(t.next)}` : '';
				L.push(`- ${p(t.title)}: ${colName(t.status).toLowerCase()}${why}${more}`);
			}
		}
	}
	return L.join('\n') + '\n';
}

export function dailyText(b: Board, all: Card[], day: string, plain: Plain): string {
	const d = pd(day);
	if (!d) return '';
	const lo = d.getTime();
	const hi = addD(d, 1).getTime();
	const inside = (v: unknown): boolean => typeof v === 'number' && v >= lo && v < hi;
	const p = (s: string) => one(plain(s, b));
	const fresh = all.filter(t => inside(t.created));
	const done = all.filter(t => t.status === 'done' && inside(t.doneAt));
	const need = all.filter(t => !isArchived(t) && (needsYou(t) || (t.status === 'review' && !holder(t) && !isLater(t))));
	const unsure = /^\s*not sure\b/i;
	const ask = b.inbox.filter(x => unsure.test(x.text));
	const loose = b.inbox.length - ask.length;
	const moved = all
		.filter(t => !fresh.includes(t) && !done.includes(t))
		.map(t => ({ t, l: trailOf(t).filter(x => x.day === day) }))
		.filter(x => x.l.length);
	const L = [`# ${one(b.name)}: ${longDay(day)}`];
	const part = (h: string, l: string[]) => l.length && L.push('', `## ${h}`, ...l.map(x => `- ${x}`));
	const line = (t: Card, s: string) => `**${p(t.title)}**${p(s) ? `: ${p(s)}` : ''}`;
	part('Needs you', [...need.map(t => line(t, t.next)), ...ask.map(x => p(x.text)), ...(loose ? [`${loose} note${loose === 1 ? '' : 's'} in the inbox to sort`] : [])]);
	part('Came in', fresh.map(t => line(t, t.summary)));
	part('Changed', moved.map(({ t, l }) => `**${p(t.title)}**: ${l.map(x => p(x.text)).join('. Then ')}`));
	part('Done', done.map(t => line(t, t.why)));
	if (L.length === 1) L.push('', 'Nothing to show for this day.');
	return L.join('\n') + '\n';
}

/** The last Friday noon. The weekly review is due from then until Monday night. */
export function reviewAnchor(): Date {
	const t = today0();
	const fri = addD(t, -((t.getDay() + 2) % 7));
	const a = new Date(fri.getFullYear(), fri.getMonth(), fri.getDate(), 12);
	return a > new Date() ? new Date(a.getTime() - 7 * DAY) : a;
}
export const reviewDue = (b: Board): boolean => {
	const a = reviewAnchor().getTime();
	/* a board that is newer than that has no week to look back on yet */
	return Date.now() - a < 3.5 * DAY && b.lastReview < a && b.created < a;
};
export const dueLabel = fmtD;
