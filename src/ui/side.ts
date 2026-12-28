/* The side panel: today, the people on the board, and the board in numbers. It lives in Obsidian's own sidebar. */
import { ItemView } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import type { Board } from '../core/types';
import { COLS } from '../core/types';
import { findPerson, isArchived, isOverdue } from '../core/cards';
import { isoD, today0 } from '../core/dates';
import { button, icon } from './kit';
import { cardKey, drawToday, syncList } from './cardview';

export const SIDE_VIEW = 'work-assistant-side';

export class SideView extends ItemView {
	private frame = 0;
	private el: { board: HTMLElement; today: HTMLElement; list: HTMLElement; count: HTMLElement; clear: HTMLElement; people: HTMLElement; numbers: HTMLElement } | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: WorkAssistantPlugin,
	) {
		super(leaf);
		this.navigation = false;
	}
	getViewType(): string {
		return SIDE_VIEW;
	}
	getDisplayText(): string {
		return 'Today and people';
	}
	override getIcon(): string {
		return 'list-checks';
	}
	override async onOpen(): Promise<void> {
		const c = this.contentEl;
		c.empty();
		c.addClass('wa', 'wa-side');
		const board = c.createDiv({ cls: 'wa-side-board' });
		const today = c.createDiv({ cls: 'wa-side-part', attr: { 'data-wa-today': '' } });
		const h = today.createDiv({ cls: 'wa-side-head' });
		h.createEl('h3', { text: 'Today', cls: 'is-today' });
		const count = h.createSpan({ cls: 'wa-count' });
		const clear = button(h, {
			text: 'Clear done',
			kind: 'link',
			onClick: () => {
				const b = this.plugin.board;
				const { store } = this.plugin;
				if (b) void store.setToday(b.id, store.todayIds(b).filter(id => store.cards.get(id)?.status !== 'done')).catch(() => {});
			},
		});
		button(h, { text: 'All cards', kind: 'link', label: 'Every open card, most urgent first', onClick: () => this.plugin.openAll() });
		const list = today.createEl('ol', { cls: 'wa-list' });
		const people = c.createDiv({ cls: 'wa-side-part' });
		const numbers = c.createDiv({ cls: 'wa-side-part' });
		this.el = { board, today, list, count, clear, people, numbers };
		this.register(this.plugin.store.onChange(() => this.redraw()));
		this.register(this.plugin.onRedraw(() => this.redraw()));
		this.redraw();
	}
	override async onClose(): Promise<void> {
		this.contentEl.win.cancelAnimationFrame(this.frame);
		this.el = null;
		this.contentEl.empty();
	}
	redraw(): void {
		const w = this.contentEl.win;
		w.cancelAnimationFrame(this.frame);
		this.frame = w.requestAnimationFrame(() => {
			if (this.plugin.drag.active) this.plugin.drag.whenDone(() => this.redraw());
			else this.draw();
		});
	}
	private draw(): void {
		const x = this.el;
		if (!x) return;
		const b = this.plugin.board;
		this.plugin.look(this.contentEl, b);
		x.board.empty();
		for (const e of [x.today, x.people, x.numbers]) e.toggle(!!b);
		if (!b) {
			x.board.createEl('p', { cls: 'wa-dim', text: 'No board yet.' });
			button(x.board, { text: 'Open Work Assistant', onClick: () => void this.plugin.openBoard() });
			return;
		}
		const n = button(x.board, { icon: 'square-kanban', text: b.name, kind: 'icon', label: 'Open the board', onClick: () => void this.plugin.openBoard() });
		n.addClass('wa-side-name');
		const { store } = this.plugin;
		const ids = store.todayIds(b);
		const day = isoD(today0());
		x.today.dataset.board = b.id;
		x.count.setText(String(ids.length));
		x.clear.toggle(ids.some(id => store.cards.get(id)?.status === 'done'));
		syncList(
			x.list,
			ids.flatMap(id => {
				const t = store.cards.get(id);
				return t ? [{ id, key: cardKey(this.plugin, t, b, true, day), draw: () => drawToday(this.plugin, t, b) }] : [];
			}),
			'Drag cards here to plan your day',
		);
		this.drawPeople(x.people, b);
		this.drawNumbers(x.numbers, b);
	}
	private drawPeople(el: HTMLElement, b: Board): void {
		el.empty();
		const h = el.createDiv({ cls: 'wa-side-head' });
		h.createEl('h3', { text: 'People' });
		button(h, { icon: 'plus', kind: 'icon', label: 'Add a person', onClick: () => this.plugin.openPerson(b.id, null) });
		if (!b.people.length) {
			el.createEl('p', { cls: 'wa-dim', text: 'Add who you work with on this board, and link them to cards.' });
			return;
		}
		const all = this.plugin.store.all(b.id).filter(t => t.status !== 'done' && !isArchived(t));
		const ul = el.createEl('ul', { cls: 'wa-people' });
		for (const p of b.people) {
			const n = all.filter(t => t.people.some(k => findPerson(b, k)?.id === p.id)).length;
			const r = ul.createEl('li').createEl('button', { cls: 'wa-person clickable-icon', attr: { type: 'button' } });
			icon(r, 'user');
			const s = r.createSpan({ cls: 'wa-person-text' });
			s.createEl('b', { text: p.name });
			if (p.role) s.createEl('small', { text: p.role });
			if (n) r.createSpan({ cls: 'wa-count', text: String(n), attr: { 'aria-label': `${n} open card${n > 1 ? 's' : ''}` } });
			r.addEventListener('click', () => this.plugin.openPerson(b.id, p.id));
		}
	}
	private drawNumbers(el: HTMLElement, b: Board): void {
		el.empty();
		const ts = this.plugin.store.live(b.id);
		const open = ts.filter(t => t.status !== 'done');
		el.createDiv({ cls: 'wa-side-head' }).createEl('h3', { text: 'At a glance' });
		const s = el.createDiv({ cls: 'wa-stats' });
		const stat = (n: number, l: string) => {
			const x = s.createDiv();
			x.createEl('b', { text: String(n) });
			x.appendText(l);
		};
		stat(ts.length, 'cards');
		stat(open.filter(t => t.high).length, 'high');
		stat(open.filter(t => t.status === 'blocked' || t.blockers).length, 'blocked');
		stat(ts.filter(isOverdue).length, 'overdue');
		const counts = COLS.map(([k, n]) => [n, ts.filter(t => t.status === k).length] as const);
		const max = Math.max(1, ...counts.map(c => c[1]));
		for (const [n, c] of counts) {
			const r = el.createDiv({ cls: 'wa-meter' });
			r.createSpan({ text: n });
			r.createSpan({ cls: 'wa-meter-bar' }).createEl('i').setCssProps({ '--wa-w': `${Math.round((c / max) * 100)}%` });
			r.createSpan({ text: String(c) });
		}
	}
}
