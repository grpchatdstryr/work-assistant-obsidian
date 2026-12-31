/* Things you do to a card, each with an undo. Menus, keys, commands and drag all come through here. */
import type WorkAssistantPlugin from './main';
import type { Board, Card, CardData, Energy, Status } from './core/types';
import { colName } from './core/types';
import { isArchived, isLater, isMed, isStale, isTmr, tmrDay } from './core/cards';
import { dueTime, fmtDue, isoD } from './core/dates';
import { say, toast } from './ui/kit';

export class Actions {
	constructor(private plugin: WorkAssistantPlugin) {}
	private get store() {
		return this.plugin.store;
	}
	private card(id: string): Card | null {
		return this.store.cards.get(id) ?? null;
	}
	private board(t: Card): Board | null {
		return this.store.boards.get(t.board) ?? null;
	}
	/** Changes some fields and offers to put the old ones back. */
	private async change(t: Card, patch: Partial<CardData>, text: string): Promise<void> {
		const was = Object.fromEntries(Object.keys(patch).map(k => [k, t[k as keyof CardData]])) as Partial<CardData>;
		try {
			await this.store.setCard(t.id, patch);
			toast(text, () => this.store.setCard(t.id, was));
		} catch {
			/* the store already said what went wrong */
		}
	}
	async move(id: string, st: Status, index = 0, quiet = false): Promise<void> {
		const t = this.card(id);
		if (!t || t.status === st) return;
		const was: Partial<CardData> = { status: t.status, rank: t.rank, doneAt: t.doneAt, blockers: t.blockers, blockedWas: t.blockedWas, trail: t.trail };
		try {
			await this.store.place(id, st, index);
			if (!quiet) toast(`${st === 'done' ? 'Done' : `Moved to ${colName(st)}`}: ${t.title}`, () => this.store.setCard(id, was, { ask: false }));
		} catch {
			/* said already */
		}
	}
	async today(id: string, on?: boolean, quiet = false): Promise<void> {
		const t = this.card(id);
		const b = t && this.board(t);
		if (!t || !b) return;
		const l = this.store.todayIds(b);
		const want = on ?? !l.includes(id);
		if (want === l.includes(id)) return;
		await this.store.setToday(b.id, want ? [...l, id] : l.filter(x => x !== id)).catch(() => {});
		if (!quiet) toast(`${want ? 'On' : 'Off'} today: ${t.title}`, () => this.store.setToday(b.id, l));
	}
	private async offToday(t: Card): Promise<string[] | null> {
		const b = this.board(t);
		if (!b || !b.today.includes(t.id)) return null;
		const was = [...b.today];
		await this.store.setBoard(b.id, { today: was.filter(x => x !== t.id) }).catch(() => {});
		return was;
	}
	async tomorrow(id: string, on?: boolean): Promise<void> {
		const t = this.card(id);
		if (!t) return;
		const want = on ?? !isTmr(t);
		const list = want ? await this.offToday(t) : null;
		await this.store.setCard(id, want ? { tmr: tmrDay(), later: false } : { tmr: '' }).catch(() => {});
		toast(`${want ? 'Tomorrow' : 'Not tomorrow'}: ${t.title}`, async () => {
			await this.store.setCard(id, { tmr: t.tmr, later: t.later });
			if (list) await this.store.setBoard(t.board, { today: list });
		});
	}
	async later(id: string): Promise<void> {
		const t = this.card(id);
		if (!t) return;
		const want = !isLater(t);
		const list = want ? await this.offToday(t) : null;
		await this.store.setCard(id, want ? { later: true, tmr: '', staleMark: false } : { later: false }).catch(() => {});
		toast(`${want ? 'Later' : 'Not later any more'}: ${t.title}`, async () => {
			await this.store.setCard(id, { later: t.later, tmr: t.tmr, staleMark: t.staleMark });
			if (list) await this.store.setBoard(t.board, { today: list });
		});
	}
	async stale(id: string): Promise<void> {
		const t = this.card(id);
		if (t) await this.change(t, isStale(t) ? { staleMark: false } : { staleMark: true, later: false }, `${isStale(t) ? 'Not stale' : 'Marked stale'}: ${t.title}`);
	}
	async priority(id: string, p: 'high' | 'medium' | 'low' | 'normal'): Promise<void> {
		const t = this.card(id);
		if (t) await this.change(t, { high: p === 'high', med: p === 'medium', low: p === 'low' }, `${p === 'normal' ? 'No priority' : p.charAt(0).toUpperCase() + p.slice(1)}: ${t.title}`);
	}
	async togglePriority(id: string, p: 'high' | 'medium'): Promise<void> {
		const t = this.card(id);
		if (t) await this.priority(id, (p === 'high' ? t.high : isMed(t)) ? 'normal' : p);
	}
	async energy(id: string, e: Energy): Promise<void> {
		const t = this.card(id);
		if (t) await this.change(t, { energy: e }, `${e ? `Energy ${{ high: 'high', med: 'medium', low: 'low', easy: 'super easy' }[e]}` : 'Energy cleared'}: ${t.title}`);
	}
	/** A new day, or none. The card keeps its time, unless you give another one ('' takes it off). */
	async due(id: string, d: Date | null, time?: string): Promise<void> {
		const t = this.card(id);
		if (!t) return;
		const at = time ?? dueTime(t.due);
		const v = d ? isoD(d) + (at ? `T${at}` : '') : '';
		if (t.due !== v) await this.change(t, { due: v }, `${d ? `Due ${fmtDue(v)}` : 'Date cleared'}: ${t.title}`);
	}
	async archive(id: string): Promise<void> {
		const t = this.card(id);
		if (t && !isArchived(t)) await this.change(t, { archived: true, archivedAt: Date.now() }, `Archived: ${t.title}`);
	}
	async restore(id: string): Promise<void> {
		const t = this.card(id);
		if (t) await this.change(t, { archived: false, archivedAt: undefined }, `Back on the board: ${t.title}`);
	}
	async archiveMany(cards: Card[], what: string): Promise<void> {
		if (!cards.length) return;
		const at = Date.now();
		await Promise.allSettled(cards.map(t => this.store.setCard(t.id, { archived: true, archivedAt: at })));
		toast(`Archived ${cards.length} ${what}`, () => Promise.all(cards.map(t => this.store.setCard(t.id, { archived: t.archived ?? false, archivedAt: t.archivedAt }))));
	}
	async emptyDone(bid: string): Promise<void> {
		const l = this.store.column(bid, 'done');
		if (l.length) await this.archiveMany(l, `done card${l.length === 1 ? '' : 's'}`);
		else toast('Done is already empty.');
	}
	async remove(id: string): Promise<void> {
		const t = this.card(id);
		if (!t) return;
		try {
			const undo = await this.store.removeCard(id);
			toast(`Deleted: ${t.title}`, undo);
		} catch (e) {
			toast(`Not deleted: ${say(e)}`);
		}
	}
	/** Arrow keys on a card: one place over. */
	async nudge(id: string, dir: 'up' | 'down' | 'left' | 'right'): Promise<void> {
		const t = this.card(id);
		if (!t) return;
		if (dir === 'up' || dir === 'down') {
			const col = this.store.column(t.board, t.status);
			const i = col.findIndex(x => x.id === id);
			const to = i + (dir === 'up' ? -1 : 1);
			if (to >= 0 && to < col.length) await this.store.place(id, t.status, to).catch(() => {});
			return;
		}
		const order: Status[] = ['backlog', 'ready', 'progress', 'blocked', 'review', 'done'];
		const st = order[order.indexOf(t.status) + (dir === 'left' ? -1 : 1)];
		if (st) await this.store.place(id, st, this.store.column(t.board, st).length).catch(() => {});
	}
}
