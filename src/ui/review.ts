/* The weekly review: sweep the week in five minutes. Ported from Work Assistant's views.js. */
import type WorkAssistantPlugin from '../main';
import type { Board, Card } from '../core/types';
import { colIndex, colName } from '../core/types';
import { PRW, isMed, isOverdue, isStale, prio } from '../core/cards';
import { DAY, addD, ago, fmtD, fmtDate, pd, today0, weekStart } from '../core/dates';
import { Popup, button, icon, toast } from './kit';
import { parkedToCard, tossParked } from './popups';
import { plain } from './text';

const CAP = 12;
export class ReviewPopup extends Popup {
	private picked = new Set<string>();
	private off: (() => void) | null = null;
	constructor(
		plugin: WorkAssistantPlugin,
		private bid: string,
	) {
		super(plugin, 'Weekly review', 'wide');
	}
	override onOpen(): void {
		super.onOpen();
		this.off = this.plugin.store.onChange(() => this.draw());
		this.draw();
	}
	override onClose(): void {
		this.off?.();
		super.onClose();
	}
	private draw(): void {
		const { store, act } = this.plugin;
		const b = store.boards.get(this.bid);
		if (!b) {
			this.finish();
			return;
		}
		const el = this.contentEl;
		const at = el.scrollTop;
		el.empty();
		const ts = store.live(b.id);
		const ws = weekStart(today0()).getTime();
		const won = (t: Card) => t.status === 'done' && (t.doneAt ?? 0) >= ws;
		const wins = ts.filter(won);
		const old = ts.filter(t => t.status === 'done' && !won(t));
		const late = ts.filter(isOverdue);
		const stale = ts.filter(t => isStale(t) && !isOverdue(t));
		const busy = ts.filter(t => (t.status === 'blocked' || t.status === 'progress') && !isOverdue(t) && !isStale(t));
		const wip = ts.filter(t => t.status === 'progress').length;
		const today = store.todayIds(b);
		const pick = ts
			.filter(t => t.status !== 'done' && !today.includes(t.id))
			.sort((x, y) => PRW[prio(y)] - PRW[prio(x)] || (pd(x.due)?.getTime() ?? 9e15) - (pd(y.due)?.getTime() ?? 9e15) || colIndex(y.status) - colIndex(x.status))
			.slice(0, CAP);

		el.createEl('p', { cls: 'wa-dim', text: `Sweep the week in five minutes, start Monday clean. Last review: ${b.lastReview ? `${fmtDate(new Date(b.lastReview))} (${ago(b.lastReview)})` : 'never'}` });
		const sum = el.createDiv({ cls: 'wa-stats is-wide' });
		for (const [n, l] of [[wins.length, 'won'], [old.length, 'to archive'], [late.length, 'overdue'], [stale.length, 'stale'], [wip, 'in progress']] as const) {
			const d = sum.createDiv({ cls: l === 'in progress' && wip > 3 ? 'is-warn' : '' });
			d.createEl('b', { text: String(n) });
			d.appendText(l);
		}
		let no = 0;
		const part = (title: string, n: number, hint: string, fill: (s: HTMLElement) => void, more?: (h: HTMLElement) => void) => {
			const s = el.createEl('section', { cls: `wa-part${n ? '' : ' is-none'}` });
			const h = s.createDiv({ cls: 'wa-part-head' });
			h.createSpan({ cls: 'wa-no', text: String(++no) });
			h.createEl('h3', { text: title });
			h.createSpan({ cls: 'wa-count', text: String(n) });
			if (n && more) more(h);
			if (hint && n) s.createEl('p', { cls: 'wa-dim', text: hint });
			if (n) fill(s);
			else s.createEl('p', { cls: 'wa-dim', text: 'Nothing here. Good.' });
		};
		const rows = (s: HTMLElement, l: Card[], meta: (t: Card) => string, acts: (t: Card, a: HTMLElement) => void) => {
			for (const t of l.slice(0, CAP)) {
				const r = s.createDiv({ cls: 'wa-review-row' });
				const x = r.createDiv({ cls: 'wa-rows-text' });
				const n = x.createDiv();
				if (t.high) n.createEl('i', { cls: 'wa-point is-high' });
				else if (isMed(t)) n.createEl('i', { cls: 'wa-point is-med' });
				button(n, { text: t.title, kind: 'link', onClick: () => this.plugin.openCard(t.id) });
				x.createEl('small', { text: meta(t) });
				acts(t, r.createDiv({ cls: 'wa-row' }));
			}
			if (l.length > CAP) s.createEl('p', { cls: 'wa-dim', text: `And ${l.length - CAP} more. They show up here as you finish these.` });
		};
		const go = (a: HTMLElement, text: string, fn: () => unknown) => button(a, { text, onClick: () => void fn() });
		const set = (t: Card, p: Partial<Card>) => store.setCard(t.id, p).catch(() => {});

		part(
			'Wins this week',
			wins.length,
			'Nice work. Archive them now, or they tidy away on their own after 7 days.',
			s => {
				const w = s.createDiv({ cls: 'wa-pills' });
				for (const t of wins.slice(0, 40)) {
					const p = w.createSpan({ cls: 'wa-pill is-win' });
					icon(p, 'check');
					p.createSpan({ text: t.title });
				}
			},
			h => {
				go(h, 'All wins', () => this.plugin.openWins());
				go(h, 'Archive all', () => act.archiveMany(wins, 'wins'));
			},
		);
		part('Done, not archived yet', old.length, '', s => rows(s, old, t => (t.doneAt ? `done ${ago(t.doneAt)}` : 'done'), (t, a) => go(a, 'Archive', () => act.archive(t.id))), h =>
			go(h, 'Archive all', () => act.archiveMany(old, 'done cards')),
		);
		part('Overdue', late.length, '', s =>
			rows(s, late, t => `was due ${fmtD(t.due)}`, (t, a) => {
				go(a, '+1 day', () => act.due(t.id, addD(today0(), 1)));
				go(a, 'Next Mon', () => act.due(t.id, addD(today0(), (8 - today0().getDay()) % 7 || 7)));
				const i = a.createEl('input', { type: 'date', attr: { 'aria-label': `A new date for ${t.title}` } });
				i.addEventListener('change', () => pd(i.value) && void act.due(t.id, pd(i.value)));
				go(a, 'Clear date', () => act.due(t.id, null));
				go(a, 'Archive', () => act.archive(t.id));
			}),
		);
		part('Stale', stale.length, 'Keep clears the stale mark. Backlog parks it for later.', s =>
			rows(s, stale, t => `${t.staleMark ? 'marked stale' : `no change in ${Math.floor((Date.now() - (t.updated ?? 0)) / DAY)} days`} · ${colName(t.status)}`, (t, a) => {
				go(a, 'Keep', () => set(t, { staleMark: false }));
				if (t.status !== 'backlog') go(a, 'To backlog', () => act.move(t.id, 'backlog'));
				go(a, 'Archive', () => act.archive(t.id));
			}),
		);
		part('Blocked and in progress', busy.length, wip > 3 ? `${wip} cards in progress. More than 3 is too many at once. Move some back to Ready.` : '', s =>
			rows(s, busy, t => colName(t.status) + (t.blockers ? ` · ${plain(this.plugin, t.blockers, b)}` : ''), (t, a) => {
				go(a, 'Still on it', () => set(t, {}).then(() => toast(`Still on it: ${t.title}`)));
				go(a, 'Back to ready', () => act.move(t.id, 'ready'));
			}),
		);
		part('Parking lot', b.park.length, 'Ideas you parked. Make the good ones into cards, toss the rest.', s => {
			for (const x of b.park.slice(0, CAP)) {
				const r = s.createDiv({ cls: 'wa-review-row' });
				const t = r.createDiv({ cls: 'wa-rows-text' });
				t.createDiv({ text: x.text });
				t.createEl('small', { text: x.at ? `parked ${ago(x.at)}` : '' });
				const a = r.createDiv({ cls: 'wa-row' });
				go(a, 'Make card', () => parkedToCard(this.plugin, b, x));
				go(a, 'Toss', () => tossParked(this.plugin, b, x));
			}
		});
		part("Next week: pick up to 3 for Monday's today list", pick.length, `${this.picked.size}/3 picked${today.length ? ` · ${today.length} already on today` : ''}`, s => {
			const g = s.createDiv({ cls: 'wa-pick-grid' });
			for (const t of pick) {
				const l = g.createEl('label', { cls: 'wa-check is-box' });
				const c = l.createEl('input', { type: 'checkbox' });
				c.checked = this.picked.has(t.id);
				l.createSpan({ text: t.title });
				l.createEl('small', { text: colName(t.status) + (pd(t.due) ? ` · due ${fmtD(t.due)}` : '') });
				c.addEventListener('change', () => {
					if (!c.checked) this.picked.delete(t.id);
					else if (this.picked.size >= 3) toast('3 is enough for one day.');
					else this.picked.add(t.id);
					this.draw();
				});
			}
		});
		const left = old.length + late.length + stale.length + b.park.length;
		const f = this.bar();
		f.left.createSpan({ cls: 'wa-dim', text: left ? `${left} still need a look. You can finish anyway.` : 'All swept.' });
		this.cancel(f.right, 'Finish later');
		this.main(f.right, 'Finish review', () => this.end(b));
		el.scrollTop = at;
	}
	private async end(b: Board): Promise<void> {
		const { store } = this.plugin;
		const ids = [...this.picked].filter(id => store.cards.has(id));
		this.finish();
		try {
			if (ids.length) await store.setToday(b.id, [...store.todayIds(store.boards.get(b.id) ?? b), ...ids]);
			await store.setBoard(b.id, { lastReview: Date.now() });
			toast(ids.length ? `Review done. ${ids.length} on today for Monday.` : 'Review done. Clean start.');
		} catch {
			/* said already */
		}
	}
}
