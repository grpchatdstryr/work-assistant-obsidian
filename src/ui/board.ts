/* The board: a tab like any other in Obsidian, and it belongs to the board's own file, board.md. Header, timeline, six columns. */
import { Component, FileView, Menu, Platform, Scope, setTooltip } from 'obsidian';
import type { TFile, ViewStateResult, WorkspaceLeaf } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import type { Board, Card } from '../core/types';
import { COLS, colName, hasFilters, noFilters } from '../core/types';
import { isOverdue, matches } from '../core/cards';
import { isoD, newId, today0 } from '../core/dates';
import { reviewDue } from '../core/reports';
import { button, copyId, icon, inBox, named } from './kit';
import { edges, ownSwipe } from './phone';
import { openText } from './boardfile';
import { cardKey, drawCard, drawToday, syncList } from './cardview';
import { drawTimeline } from './timeline';
import { SearchBox } from './search';
import { renderMarkdown } from './text';

export const BOARD_VIEW = 'work-assistant-board';

export class BoardView extends FileView {
	/** The board this tab was last on. It counts when the file doesn't say: a tab from before boards had their file, or a file that is gone. */
	private bid = '';
	/** A board to go to as soon as its file is there. */
	private want = '';
	private readonly filters = noFilters();
	private parts: Record<'name' | 'inbox' | 'park' | 'scroll' | 'top' | 'time' | 'cols' | 'today', HTMLElement> | null = null;
	private lists = new Map<string, { list: HTMLElement; count: HTMLElement; col: HTMLElement; clear?: HTMLElement }>();
	private search: SearchBox | null = null;
	private frame = 0;
	private topKey = '';
	private drawn = '';
	private focused = '';
	private focusedAt = 0;
	private timeKey = '';
	private desc = new Component();
	private width = 0;

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: WorkAssistantPlugin,
	) {
		super(leaf);
		/* before you made a board there is no file yet */
		this.allowNoFile = true;
		this.scope = new Scope(this.app.scope);
	}
	getViewType(): string {
		return BOARD_VIEW;
	}
	getDisplayText(): string {
		return this.board?.name ?? 'Work Assistant';
	}
	override getIcon(): string {
		return 'square-kanban';
	}
	/** The menu Obsidian has for every tab: the three dots, or a right click on the tab. */
	override onPaneMenu(menu: Menu, source: string): void {
		super.onPaneMenu(menu, source);
		if (!this.board) return;
		const f = this.file;
		if (f) menu.addItem(i => i.setTitle('Open as a note').setIcon('file-text').setSection('pane').onClick(() => this.plugin.leave(() => void openText(this.leaf, f))));
		const p = this.plugin;
		const only = this.local('only') === '1';
		menu.addItem(i => i.setTitle('Timeline').setIcon('calendar-range').setChecked(this.local('time') !== '0').setSection('pane').onClick(() => this.toggleTimeline()));
		menu.addItem(i => i.setTitle('Side panel: today, people').setIcon('panel-right').setChecked(p.sideOpen()).setSection('pane').onClick(() => void p.toggleSide()));
		menu.addItem(i => i.setTitle('Today only').setIcon('sun').setChecked(only).setSection('pane').onClick(() => this.toggleTodayOnly()));
		menu.addItem(i => i.setTitle('Board settings').setIcon('settings').setSection('pane').onClick(() => p.openBoardSettings()));
	}
	override getState(): Record<string, unknown> {
		return { ...super.getState(), board: this.board?.id ?? this.bid };
	}
	override async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const s = { ...(state as { board?: unknown; file?: unknown } | null) };
		if (typeof s.board === 'string' && s.board) this.bid = s.board;
		if (!s.file) s.file = this.plugin.store.fileOf('board', this.bid)?.path;
		if (s.file) await super.setState(s, result);
		this.redraw();
	}
	override async onLoadFile(file: TFile): Promise<void> {
		await super.onLoadFile(file);
		this.want = '';
		this.redraw();
	}
	override async onRename(file: TFile): Promise<void> {
		await super.onRename(file);
		this.contentEl.dataset.title = '';
		this.redraw();
	}
	/** Puts this tab on a board's file without a step in its history. */
	private async adopt(path: string): Promise<void> {
		if (this.file?.path !== path) await super.setState({ file: path }, { history: false });
	}
	get board(): Board | null {
		const s = this.plugin.store;
		const own = this.file && s.whatIs(this.file.path);
		return (own?.kind === 'board' ? s.boards.get(own.id) : null) ?? s.boards.get(this.bid) ?? s.boards.get(this.plugin.boardId) ?? s.boardList()[0] ?? null;
	}
	show(bid: string): void {
		this.plugin.setBoard(bid);
		const path = this.plugin.store.fileOf('board', bid)?.path;
		if (!path) {
			this.want = bid;
			this.redraw();
			return;
		}
		this.want = '';
		if (this.file?.path === path) return;
		/* through the tab, so going back brings you to the board you were on. A tab that is still busy opening says no: then without */
		void this.leaf
			.setViewState({ type: BOARD_VIEW, active: true, state: { file: path, board: bid } })
			.catch(() => {})
			.then(() => (this.parts && !this.want ? this.adopt(path) : undefined));
	}

	override async onOpen(): Promise<void> {
		await super.onOpen();
		this.contentEl.empty();
		this.contentEl.addClass('wa', 'wa-root');
		/* a sideways swipe scrolls the board and doesn't open a side panel. On a phone only the board itself: the bar above it opens them, like in a note */
		if (!Platform.isPhone) ownSwipe(this.contentEl);
		this.addChild(this.desc);
		this.register(this.plugin.store.onChange(() => this.redraw()));
		this.register(this.plugin.onRedraw(() => this.redraw()));
		this.registerEvent(this.app.workspace.on('css-change', () => this.redraw()));
		this.keys();
		this.build();
		this.redraw();
	}
	override async onClose(): Promise<void> {
		this.contentEl.win.cancelAnimationFrame(this.frame);
		this.lists.clear();
		this.parts = null;
		await super.onClose();
		this.contentEl.empty();
	}
	override onResize(): void {
		const w = this.contentEl.clientWidth;
		if (Math.abs(w - this.width) < 40) return;
		this.width = w;
		this.redraw();
	}
	redraw(): void {
		if (!this.parts) return;
		const w = this.contentEl.win;
		w.cancelAnimationFrame(this.frame);
		this.frame = w.requestAnimationFrame(() => {
			if (this.plugin.drag.busy) this.plugin.drag.whenDone(() => this.redraw());
			else this.draw();
		});
	}
	private local(k: string): string {
		return this.plugin.local(`${k}:${this.board?.id ?? ''}`);
	}
	private setLocal(k: string, v: string): void {
		this.plugin.setLocal(`${k}:${this.board?.id ?? ''}`, v);
		this.redraw();
	}
	private get hidden(): Set<string> {
		return new Set(this.local('hide').split(',').filter(Boolean));
	}
	toggleColumn(col: string): void {
		const h = this.hidden;
		if (h.has(col)) h.delete(col);
		else h.add(col);
		this.setLocal('hide', [...h].join(','));
	}
	toggleTimeline(): void {
		this.setLocal('time', this.local('time') === '0' ? '1' : '0');
	}
	toggleTodayOnly(): void {
		this.setLocal('only', this.local('only') === '1' ? '' : '1');
	}
	toggleFilter(k: 'e' | 'p', v: string): void {
		this.filters[k] = this.filters[k] === v ? '' : v;
		this.redraw();
	}
	focusSearch(): void {
		this.search?.input.focus();
	}

	/* ---------------- keys, only while this tab is the active one */
	private keys(): void {
		const sc = this.scope;
		if (!sc) return;
		const p = this.plugin;
		const on = (mods: ('Mod' | 'Shift')[], key: string, fn: () => void) =>
			sc.register(mods, key, e => {
				if (e.isComposing || (!mods.includes('Mod') && inBox(e.target)) || p.drag.active) return;
				fn();
				return false;
			});
		const act = (fn: (id: string) => void) => () => {
			const id = this.under();
			if (id) fn(id);
		};
		on([], 'n', () => p.quickAdd());
		on([], 'b', () => p.openInbox());
		on([], 'p', () => p.openPark(true));
		on([], 't', () => this.toggleTimeline());
		on(['Mod'], 'f', () => this.focusSearch());
		/* these two sit on different keys around the world, so any shift is fine */
		for (const [key, fn] of [['/', () => this.focusSearch()], ['?', () => p.openKeys()]] as const)
			sc.register(null, key, e => {
				if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey || inBox(e.target) || p.drag.active) return;
				fn();
				return false;
			});
		on([], 'd', act(id => void p.act.move(id, 'done')));
		on([], 'a', act(id => void p.act.archive(id)));
		on(['Shift'], 'd', act(id => void p.act.remove(id)));
		on([], 'c', act(id => void copyId(id)));
		on([], 'e', act(id => p.openCard(id)));
	}
	/** The card a key acts on: the one under the mouse or the one you tabbed to, whichever you did last. */
	under(): string {
		const p = this.plugin;
		const a = this.contentEl.doc.activeElement?.closest<HTMLElement>('.wa-card[data-id]');
		const tabbed = a?.matches(':focus-visible') ? (a.dataset.id ?? '') : '';
		return p.hovered && (!tabbed || p.hoveredAt >= this.focusedAt) ? p.hovered : tabbed;
	}

	/* ---------------- drawing */
	private build(): void {
		const el = this.contentEl;
		const p = this.plugin;
		this.registerDomEvent(el, 'focusin', e => {
			/* a card that is drawn again gets its focus back. that is not you tabbing to it */
			const id = (e.target as HTMLElement).closest<HTMLElement>('.wa-card[data-id]')?.dataset.id ?? '';
			if (id !== this.focused) this.focusedAt = Date.now();
			this.focused = id;
		});
		const bar = el.createDiv({ cls: 'wa-bar' });
		const name = button(bar, { cls: 'wa-board-name', kind: 'icon', onClick: e => this.boardMenu(e) });
		setTooltip(name, 'Boards and board settings');
		this.search = new SearchBox(bar, {
			filters: this.filters,
			tags: () => [...p.store.tagCounts(this.board?.id ?? '').keys()].sort(),
			saved: () => this.board?.saved ?? [],
			save: n => {
				const b = this.board;
				if (b) void p.store.setBoard(b.id, { saved: [...b.saved, { id: newId('s'), name: n, f: { ...this.filters } }].slice(-12) }).catch(() => {});
			},
			forget: id => {
				const b = this.board;
				if (b) void p.store.setBoard(b.id, { saved: b.saved.filter(s => s.id !== id) }).catch(() => {});
			},
			changed: () => this.redraw(),
		});
		const tools = bar.createDiv({ cls: 'wa-tools' });
		const park = button(tools, { icon: 'lightbulb', kind: 'icon', label: 'Parked ideas', onClick: () => p.openPark() });
		const inbox = button(tools, { icon: 'inbox', kind: 'icon', label: 'Inbox (B)', onClick: () => p.openInbox() });
		button(tools, { icon: 'sliders-horizontal', kind: 'icon', label: 'What shows on screen', onClick: e => this.viewMenu(e) });
		const add = button(bar, { icon: 'plus', text: 'New card', kind: 'main', cls: 'wa-new', onClick: () => p.quickAdd() });
		setTooltip(add, 'Quick add (N)');
		const scroll = el.createDiv({ cls: 'wa-scroll' });
		const top = scroll.createDiv({ cls: 'wa-top' });
		const time = scroll.createDiv({ cls: 'wa-time wa-panel' });
		const today = scroll.createDiv({ cls: 'wa-panel wa-only' });
		const cols = scroll.createDiv({ cls: 'wa-board' });
		if (Platform.isPhone) {
			for (const x of [time, today, cols]) ownSwipe(x);
			this.register(edges(scroll));
		}
		this.parts = { name, inbox, park, scroll, top, time, cols, today };
		for (const [k, n] of COLS) {
			const col = cols.createDiv({ cls: `wa-col is-${k}`, attr: { 'data-col': k } });
			const h = col.createDiv({ cls: 'wa-col-head' });
			h.createEl('h3', { text: n });
			const clear =
				k === 'done'
					? button(h, { text: 'Empty', cls: 'wa-empty-done', label: 'Move every done card to the archive', onClick: () => this.board && void p.act.emptyDone(this.board.id) })
					: undefined;
			button(h, { icon: 'eye-off', kind: 'icon', cls: 'wa-hide-col', label: `Hide ${n}`, onClick: () => this.toggleColumn(k) });
			const count = h.createSpan({ cls: 'wa-count' });
			const list = named(col.createEl('ol', { cls: 'wa-list' }), n);
			this.lists.set(k, { list, count, col, clear });
			const add1 = button(col, { icon: 'plus', text: 'Add a card', cls: 'wa-col-add', onClick: () => p.quickAdd({ status: k }) });
			named(add1, `Add a card to ${n}`);
		}
	}
	private draw(): void {
		const x = this.parts;
		if (!x) return;
		const { store } = this.plugin;
		if (this.want && store.fileOf('board', this.want)) this.show(this.want);
		const b = this.board;
		if (b && b.id !== this.drawn) {
			/* another board: its own filters, and the rest of the plugin comes along when this is the tab you are on */
			if (this.drawn) Object.assign(this.filters, noFilters());
			this.drawn = this.bid = b.id;
			this.app.workspace.requestSaveLayout();
			if (this.app.workspace.getActiveViewOfType(BoardView) === this) this.plugin.setBoard(b.id);
		}
		const own = b && store.loaded ? store.fileOf('board', b.id) : null;
		if (own && own !== this.file) void this.adopt(own.path);
		this.plugin.look(this.contentEl, b);
		/* the tab's own title follows the board's name */
		const title = this.getDisplayText();
		if (this.contentEl.dataset.title !== title) {
			this.contentEl.dataset.title = title;
			(this.leaf as WorkspaceLeaf & { updateHeader?: () => void }).updateHeader?.();
		}
		x.name.empty();
		x.name.createSpan({ text: b?.name ?? 'No board yet' });
		icon(x.name, 'chevron-down');
		this.contentEl.toggleClass('is-empty', !b);
		if (!b) {
			this.topKey = '';
			this.hero(x.top);
			return;
		}
		if (this.search && this.filters.t && !store.tagCounts(b.id).has(this.filters.t)) this.filters.t = '';
		this.search?.draw();
		badge(x.inbox, b.inbox.length);
		badge(x.park, b.park.length);
		x.park.toggle(b.park.length > 0);
		const filtered = hasFilters(this.filters);
		const only = this.local('only') === '1' && !filtered;
		const hide = filtered ? new Set<string>() : this.hidden;
		this.contentEl.toggleClass('is-today-only', only);
		this.drawTop(x.top, b, only, hide);
		const show = (t: Card) => matches(t, this.filters, b);
		const day = isoD(today0());
		const today = store.todayIds(b);
		const on = new Set(today);
		x.today.toggle(only);
		x.cols.toggle(!only);
		const time = this.local('time') !== '0';
		x.time.toggle(time);
		if (only) this.drawOnly(x.today, b, today, day);
		if (time) {
			const key = [
				day, this.plugin.zoom, this.contentEl.clientWidth, JSON.stringify(this.filters), b.id, today.join(),
				store.live(b.id).filter(t => t.due).map(t => `${t.id}${t.due}${isOverdue(t) ? 1 : 0}${t.title}${t.status}${t.high ? 1 : t.med ? 2 : 0}${t.later ? 1 : 0}${show(t) ? 1 : 0}`).join(),
			].join('|');
			if (key !== this.timeKey || !x.time.childElementCount) {
				this.timeKey = key;
				drawTimeline(this.plugin, x.time, b, show, n => {
					this.plugin.zoom = n;
					this.redraw();
				});
			}
		}
		if (only) return;
		for (const [k] of COLS) {
			const l = this.lists.get(k);
			if (!l) continue;
			l.col.toggle(!hide.has(k));
			l.col.dataset.board = b.id;
			const cards = store.column(b.id, k);
			const vis = cards.filter(show);
			l.count.setText(filtered && vis.length !== cards.length ? `${vis.length}/${cards.length}` : String(cards.length));
			l.clear?.toggle(cards.length > 0);
			l.col.toggleClass('has-cards', cards.length > 0);
			syncList(
				l.list,
				vis.map(t => ({ id: t.id, key: cardKey(this.plugin, t, b, on.has(t.id), day), draw: () => drawCard(this.plugin, t, b, on.has(t.id)) })),
				cards.length ? 'No matches' : 'Nothing here',
			);
		}
		const re = this.plugin.refocus;
		if (re) {
			const el = x.cols.querySelector<HTMLElement>(`[data-id="${CSS.escape(re)}"]`);
			this.plugin.refocus = '';
			el?.focus({ preventScroll: true });
			el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
		}
	}
	private drawOnly(el: HTMLElement, b: Board, today: string[], day: string): void {
		let list = el.querySelector<HTMLElement>('.wa-list');
		if (!list) {
			const h = el.createDiv({ cls: 'wa-side-head' });
			h.createEl('h3', { text: 'Today' });
			button(h, { text: 'Show the board', onClick: () => this.toggleTodayOnly() });
			list = el.createEl('ol', { cls: 'wa-list' });
		}
		el.dataset.waToday = '';
		el.dataset.board = b.id;
		syncList(
			list,
			today.flatMap(id => {
				const t = this.plugin.store.cards.get(id);
				return t ? [{ id, key: cardKey(this.plugin, t, b, true, day), draw: () => drawToday(this.plugin, t, b) }] : [];
			}),
			'Nothing on today yet. Show the board to pick some.',
		);
	}
	private drawTop(el: HTMLElement, b: Board, only: boolean, hide: Set<string>): void {
		const p = this.plugin;
		const warn = p.store.warnings;
		const due = !b.demo && reviewDue(b) && p.local('noreview') !== reviewKey();
		const open = this.local('desc') !== '0';
		const nested = p.store.boardList().some(x => x.tagRoot);
		const old = p.store.old > 0 && (nested || p.local('noold') !== '1');
		const key = JSON.stringify([b.id, b.desc, open, due, old, nested, warn, only, [...hide], [...hide].map(h => p.store.column(b.id, h as Card['status']).length)]);
		if (key === this.topKey) return;
		this.topKey = key;
		el.empty();
		if (warn.length) {
			const n = el.createDiv({ cls: 'wa-notice is-warn', attr: { role: 'status' } });
			icon(n, 'triangle-alert');
			n.createSpan({ text: `Heads up: ${warn[0] ?? ''}${warn.length > 1 ? ` (and ${warn.length - 1} more)` : ''}` });
		}
		if (old) {
			const n = el.createDiv({ cls: 'wa-notice', attr: { role: 'status' } });
			icon(n, 'calendar-clock');
			n.createSpan({ text: `Some cards are saved the old way. Updating makes their times date and time properties${nested ? ', and tags plain again, like "home"' : ''}.` });
			button(n, { text: 'Update', onClick: () => void p.updateOld() });
			if (!nested)
				button(n, {
					icon: 'x',
					kind: 'icon',
					label: 'Leave them as they are',
					onClick: () => {
						p.setLocal('noold', '1');
						this.redraw();
					},
				});
		}
		if (due) {
			const n = el.createDiv({ cls: 'wa-notice', attr: { role: 'status' } });
			icon(n, 'history');
			n.createSpan({ text: 'Weekly review time' }).createSpan({ cls: 'wa-long wa-dim', text: 'Five minutes to sweep the week and start Monday clean.' });
			button(n, { text: 'Start', label: 'Start the weekly review', onClick: () => p.openReview() });
			button(n, {
				icon: 'x',
				kind: 'icon',
				label: 'Hide until next week',
				onClick: () => {
					p.setLocal('noreview', reviewKey());
					this.redraw();
				},
			});
		}
		if (b.desc) {
			const d = el.createEl('details', { cls: 'wa-about' });
			d.open = open;
			const s = d.createEl('summary');
			icon(s, 'chevron-right', 'wa-turn');
			s.createSpan({ text: 'About this board' });
			button(s, {
				text: 'Edit',
				kind: 'link',
				onClick: e => {
					e.preventDefault();
					p.openBoardSettings();
				},
			});
			d.addEventListener('toggle', () => p.setLocal(`desc:${b.id}`, d.open ? '1' : '0'));
			this.removeChild(this.desc);
			this.desc = this.addChild(new Component());
			void renderMarkdown(p, d.createDiv({ cls: 'wa-about-text markdown-rendered' }), b.desc, b, `${b.folder}/board.md`, this.desc).catch(() => {});
		}
		if (hide.size && !only) {
			const h = el.createDiv({ cls: 'wa-hidden' });
			h.createSpan({ text: 'Hidden:' });
			for (const [k, n] of COLS) if (hide.has(k)) button(h, { text: `${n} (${p.store.column(b.id, k).length})`, label: `Show ${n}`, onClick: () => this.toggleColumn(k) });
		}
	}
	private hero(el: HTMLElement): void {
		el.empty();
		const h = el.createDiv({ cls: 'wa-hero' });
		if (!this.plugin.store.loaded) {
			h.createEl('p', { text: 'Loading boards…' });
			return;
		}
		icon(h, 'square-kanban');
		h.createEl('h2', { text: 'A calm board for your work' });
		h.createEl('p', { text: 'Every card is a normal note in your vault. Make a board, or look around in the welcome board first.' });
		const r = h.createDiv({ cls: 'wa-row' });
		button(r, { text: 'Make a board', kind: 'main', onClick: () => this.plugin.newBoard() });
		button(r, { text: 'Try the welcome board', onClick: () => void this.plugin.makeWelcome() });
		h.createEl('p', { cls: 'wa-dim', text: `Boards live in the "${this.plugin.store.root}" folder. You can change that in the plugin's settings.` });
	}

	/* ---------------- menus */
	private boardMenu(e: MouseEvent): void {
		const p = this.plugin;
		const b = this.board;
		const m = new Menu();
		for (const x of p.store.boardList()) m.addItem(i => i.setTitle(x.name).setIcon('square-kanban').setChecked(x.id === b?.id).setSection('boards').onClick(() => this.show(x.id)));
		m.addItem(i => i.setTitle('New board').setIcon('plus').setSection('new').onClick(() => p.newBoard()));
		const gone = p.store.trashCount();
		if (gone) m.addItem(i => i.setTitle(`Deleted boards (${gone})`).setIcon('trash-2').setSection('new').onClick(() => p.openTrash()));
		if (b) {
			m.addItem(i => i.setTitle('Daily summary').setIcon('sunrise').setSection('look').onClick(() => p.openDaily()));
			m.addItem(i => i.setTitle(`Weekly review${reviewDue(b) && !b.demo ? ' (due)' : ''}`).setIcon('history').setSection('look').onClick(() => p.openReview()));
			m.addItem(i => i.setTitle('What I did').setIcon('file-check').setSection('look').onClick(() => p.openReport()));
			m.addItem(i => i.setTitle('Wins').setIcon('trophy').setSection('look').onClick(() => p.openWins()));
			m.addItem(i => i.setTitle('All cards, most urgent first').setIcon('list-ordered').setSection('look').onClick(() => p.openAll()));
			m.addItem(i => i.setTitle('Archive').setIcon('archive').setSection('look').onClick(() => p.openArchive()));
			m.addItem(i => i.setTitle('People').setIcon('users').setSection('board').onClick(() => p.openPeople()));
			m.addItem(i => i.setTitle('Tags: colors and icons').setIcon('tags').setSection('board').onClick(() => p.openTags()));
			m.addItem(i => i.setTitle('Board settings').setIcon('settings').setSection('board').onClick(() => p.openBoardSettings()));
		}
		m.showAtMouseEvent(e);
	}
	private viewMenu(e: MouseEvent): void {
		const p = this.plugin;
		const m = new Menu();
		const only = this.local('only') === '1';
		m.addItem(i => i.setTitle('Timeline').setIcon('calendar-range').setChecked(this.local('time') !== '0').setSection('show').onClick(() => this.toggleTimeline()));
		m.addItem(i => i.setTitle('Side panel: today, people').setIcon('panel-right').setChecked(p.sideOpen()).setSection('show').onClick(() => void p.toggleSide()));
		m.addItem(i => i.setTitle('Today only').setIcon('sun').setChecked(only).setSection('show').onClick(() => this.toggleTodayOnly()));
		const h = this.hidden;
		for (const [k] of COLS) m.addItem(i => i.setTitle(colName(k)).setChecked(!h.has(k)).setSection('cols').onClick(() => this.toggleColumn(k)));
		m.addItem(i => i.setTitle('Keyboard shortcuts').setIcon('keyboard').setSection('help').onClick(() => p.openKeys()));
		m.addItem(i => i.setTitle('How AI helpers work with it').setIcon('bot').setSection('help').onClick(() => p.openGuide()));
		m.showAtMouseEvent(e);
	}
}
function badge(el: HTMLElement, n: number): void {
	let b = el.querySelector<HTMLElement>('.wa-badge-n');
	if (!n) {
		b?.remove();
		return;
	}
	b ??= el.createSpan({ cls: 'wa-badge-n' });
	b.setText(n > 99 ? '99+' : String(n));
}
const reviewKey = (): string => {
	const d = today0();
	d.setDate(d.getDate() - ((d.getDay() + 2) % 7));
	return isoD(d);
};
