import { MarkdownView, Plugin, TFile, addIcon, debounce, parseYaml, removeIcon } from 'obsidian';
import type { Menu, WorkspaceLeaf } from 'obsidian';
import type { Board, Card } from './core/types';
import { yaml } from './core/format';
import { AGENTS_MD } from './core/aifiles';
import { dueEnd, dueTime, isoD, today0 } from './core/dates';
import { Store } from './store';
import { Actions } from './actions';
import type { Settings } from './settings';
import { DEFAULTS, SettingsTab } from './settings';
import { addCommands, fromNote, fromSelection } from './commands';
import { writeToday } from './dailynote';
import { makeWelcome } from './welcome';
import { DragControl } from './ui/drag';
import type { Popup } from './ui/kit';
import { BIBLE_ICON, BIBLE_SVG, say, toast } from './ui/kit';
import { BOARD_VIEW, BoardView } from './ui/board';
import { openInViews, openText } from './ui/files';
import { CARD_VIEW, CardView } from './ui/cardfile';
import { cardsInNotes } from './ui/embed';
import { linkTitles } from './ui/linktitles';
import { SIDE_VIEW, SideView } from './ui/side';
import type { Prefill } from './ui/editor';
import { BlockedAsk, CardEditor } from './ui/editor';
import type { QuickAddStart } from './ui/popups';
import { AllPopup, ArchivePopup, DailyPopup, InboxPopup, ParkPopup, ParkQuick, PeoplePopup, PersonPopup, QuickAddPopup, ReportPopup, WinsPopup } from './ui/popups';
import { ReviewPopup } from './ui/review';
import { BoardSettings, FolderPopup, NewBoardPopup, TagsPopup, TrashPopup } from './ui/manage';
import { FocusPopup } from './ui/focus';
import { GuidePopup, KeysPopup } from './ui/help';
import { cardMenu, columnMenu } from './ui/menus';
import { Navigator } from './ui/navigator';
import { ZOOM } from './ui/timeline';

/** The times on a card. `due` is not one of them: it is a plain date on most cards and a date and time on some. Obsidian sees
    which one by itself. Told that it is always a date and time, it would show midnight on every plain date. */
const TIME_PROPS = ['created', 'updated', 'doneAt', 'archivedAt'];
interface TypeManager {
	/** Its name until 1.10. */
	getAssignedType?: (name: string) => string | null;
	getAssignedWidget?: (name: string) => string | null;
	setType?: (name: string, type: string) => Promise<void>;
}
const LOOKS = ['neutral', 'blue', 'brown', 'purple'];

export default class WorkAssistantPlugin extends Plugin {
	settings: Settings = { ...DEFAULTS };
	store!: Store;
	act!: Actions;
	drag!: DragControl;
	/** Popups that are open now, oldest first. */
	popups = new Set<Popup>();
	/** Popups that are out of sight while you read a note, and the tab they belong to. */
	private waiting: { home: WorkspaceLeaf; popups: Popup[] } | null = null;
	private navigator: Navigator | null = null;
	/** The card under the mouse. */
	hovered = '';
	hoveredAt = 0;
	/** The card that gets the focus back after the next draw. */
	refocus = '';
	private redraws = new Set<() => void>();
	private day = '';

	override async onload(): Promise<void> {
		yaml.parse = parseYaml;
		await this.loadSettings();
		this.store = new Store(this.app, this.settings);
		this.act = new Actions(this);
		this.drag = new DragControl(this);
		this.store.onError = m => toast(m);
		this.store.onBlocked = id => {
			const t = this.store.cards.get(id);
			const b = t && this.store.boards.get(t.board);
			if (t && b && t.status === 'blocked' && !t.blockers.trim() && !this.popups.size) new BlockedAsk(this, b, t).open();
		};
		this.registerView(BOARD_VIEW, leaf => new BoardView(leaf, this));
		this.registerView(CARD_VIEW, leaf => new CardView(leaf, this));
		this.register(openInViews(p => this.viewFor(p)));
		this.register(cardsInNotes(this));
		linkTitles(this);
		this.registerView(SIDE_VIEW, leaf => new SideView(leaf, this));
		this.registerHoverLinkSource(this.manifest.id, { display: this.manifest.name, defaultMod: true });
		this.addRibbonIcon('square-kanban', 'Open Work Assistant', () => void this.openBoard());
		this.addSettingTab(new SettingsTab(this.app, this));
		addIcon(BIBLE_ICON, BIBLE_SVG);
		this.register(() => removeIcon(BIBLE_ICON));
		addCommands(this);
		this.timeTypes();
		this.registerEvent(
			this.app.workspace.on('active-leaf-change', leaf => {
				const v = leaf?.view;
				if ((v instanceof BoardView || v instanceof CardView) && v.board) this.setBoard(v.board.id);
			}),
		);
		this.registerEvent(this.app.workspace.on('editor-menu', (m, ed, ctx) => {
			if (this.board && ed.somethingSelected()) m.addItem(i => i.setTitle('Make a card from the selection').setIcon('square-kanban').onClick(() => fromSelection(this, ed, ctx.file)));
		}));
		this.registerEvent(this.app.workspace.on('file-menu', (m, f, _, leaf) => f instanceof TFile && this.fileMenu(m, f, leaf)));
		this.app.workspace.onLayoutReady(() => void this.begin());
	}
	/** Tells Obsidian that our times are date and time properties. From 1.16 plugins can say so, and it only holds while the
	    plugin is on. Before that it takes the same setting you would pick by hand, and only where you picked nothing. */
	private timeTypes(): void {
		const self = this as { registerPropertyType?: (name: string, type: string) => void };
		if (self.registerPropertyType) {
			for (const k of TIME_PROPS) this.registerPropertyType(k, 'datetime');
			return;
		}
		this.app.workspace.onLayoutReady(() => {
			const m = (this.app as { metadataTypeManager?: TypeManager }).metadataTypeManager;
			const picked = m?.getAssignedWidget ?? m?.getAssignedType;
			if (!m?.setType || !picked) return;
			void (async () => {
				for (const k of TIME_PROPS) if (!picked.call(m, k)) await m.setType?.(k, 'datetime');
			})().catch(() => {});
		});
	}
	/** The vault is ready: read the boards, and from now on listen for changes. */
	private async begin(): Promise<void> {
		const { vault } = this.app;
		this.registerEvent(vault.on('create', f => this.store.touch(f)));
		this.registerEvent(vault.on('modify', f => this.store.touch(f)));
		this.registerEvent(vault.on('delete', f => this.store.touch(f)));
		this.registerEvent(vault.on('rename', (f, old) => this.store.touch(f, old)));
		this.registerEvent(this.app.workspace.on('active-leaf-change', l => l && l === this.waiting?.home && this.back()));
		/* that tab was closed: show them right here, so nothing you typed is lost */
		this.registerEvent(this.app.workspace.on('layout-change', () => this.waiting && !this.isOpen(this.waiting.home) && this.back()));
		await this.store.scan();
		this.navigator = new Navigator(this.app, () => this.redraw());
		this.register(() => this.navigator?.stop());
		this.navigator.find();
		this.register(this.store.onChange(() => this.dailySoon()));
		if (this.settings.aiFiles) await this.setAiFiles(true).catch(e => toast(`Could not write the files for AI helpers: ${say(e)}`));
		let seen = Date.now();
		const tick = () => {
			this.navigator?.find();
			const d = isoD(today0());
			if (d === this.day) {
				/* a card with a time turns red when that time passes */
				const now = Date.now();
				const late = [...this.store.cards.values()].some(t => dueTime(t.due) && t.status !== 'done' && (dueEnd(t.due) ?? 0) > seen && (dueEnd(t.due) ?? 0) <= now);
				seen = now;
				if (late) this.redraw();
				return;
			}
			seen = Date.now();
			this.day = d;
			void this.store.rollTomorrow().catch(() => {});
			this.redraw();
			this.dailySoon();
		};
		tick();
		this.registerInterval(window.setInterval(tick, 60_000));
	}
	override onunload(): void {
		for (const l of this.app.workspace.getLeavesOfType(CARD_VIEW)) if (l.view instanceof CardView) void l.view.flush();
		this.drag.cancel();
		for (const p of [...this.popups].reverse()) p.finish();
		this.store.close();
		this.redraws.clear();
	}
	/** The view one of our files opens in. Nothing for any other file, which stays a note. */
	private viewFor(path: string): string {
		const k = this.store.whatIs(path)?.kind;
		return k === 'board' ? BOARD_VIEW : k === 'card' ? CARD_VIEW : '';
	}
	private fileMenu(m: Menu, f: TFile, leaf?: WorkspaceLeaf): void {
		const what = this.store.whatIs(f.path);
		const type = this.viewFor(f.path);
		if (type) {
			/* our own tab has it in its menu already */
			if (leaf?.view.getViewType() === type) return;
			if (leaf?.view instanceof MarkdownView) m.addItem(i => i.setTitle(`Open as a ${what?.kind}`).setIcon('square-kanban').onClick(() => void leaf.setViewState({ type, active: true, state: { file: f.path } })));
			else m.addItem(i => i.setTitle('Open as a note').setIcon('file-text').onClick(() => void this.openNote(f.path)));
			return;
		}
		if (this.board && f.extension === 'md' && !this.store.owns(f.path)) m.addItem(i => i.setTitle('Make a card from this note').setIcon('square-kanban').onClick(() => fromNote(this, f)));
	}

	/* ---------------- settings, and small things remembered on this device only */
	async loadSettings(): Promise<void> {
		const d = ((await this.loadData()) ?? {}) as Partial<Record<keyof Settings, unknown>>;
		const s = this.settings;
		if (typeof d.folder === 'string' && d.folder.trim()) s.folder = d.folder;
		for (const k of ['plainNames', 'aiFiles', 'daily'] as const) s[k] = d[k] === true;
		s.live = d.live !== false;
	}
	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
	override async onExternalSettingsChange(): Promise<void> {
		await this.loadSettings();
		await this.store.scan();
	}
	local(key: string): string {
		const v: unknown = this.app.loadLocalStorage(`work-assistant:${key}`);
		return typeof v === 'string' ? v : '';
	}
	setLocal(key: string, value: string): void {
		this.app.saveLocalStorage(`work-assistant:${key}`, value || null);
	}
	get zoom(): number {
		const n = Number(this.local('zoom'));
		return ZOOM.some(z => z[0] === n) ? n : 30;
	}
	set zoom(n: number) {
		this.setLocal('zoom', String(n));
	}
	/** Brings files from an older version, or from the Work Assistant app, up to date. */
	async updateOld(): Promise<void> {
		try {
			const { changed, failed, backup } = await this.store.updateOld();
			const what = changed ? `Cards updated${backup ? `. How they were is kept in ${backup}` : ''}.` : 'Nothing to update.';
			toast(failed ? `${what} ${failed} file${failed === 1 ? '' : 's'} could not be changed. Press Update again.` : what);
		} catch (e) {
			toast(`Not updated: ${say(e)}`);
		}
		this.redraw();
	}
	async setAiFiles(on: boolean): Promise<void> {
		this.settings.aiFiles = on;
		await this.saveSettings();
		if (!on) return;
		const p = this.store.path('AGENTS.md');
		/* a file you changed yourself stays the way you made it */
		if (!this.app.vault.getAbstractFileByPath(p)) await this.store.saveText(p, AGENTS_MD);
		await this.store.writeIndex(true);
	}
	dailySoon = debounce(
		() => {
			if (this.settings.daily && this.store.loaded) void writeToday(this).catch(e => toast(`The daily note was not changed: ${say(e)}`));
		},
		1500,
		true,
	);

	/* ---------------- the board you are on */
	get boardId(): string {
		return this.local('board');
	}
	get board(): Board | null {
		return this.store.boards.get(this.boardId) ?? this.store.boardList()[0] ?? null;
	}
	setBoard(bid: string): void {
		if (bid === this.boardId) return;
		this.setLocal('board', bid);
		this.hovered = '';
		this.redraw();
	}
	redraw(): void {
		this.redraws.forEach(fn => fn());
	}
	onRedraw(fn: () => void): () => void {
		this.redraws.add(fn);
		return () => this.redraws.delete(fn);
	}
	/** The board tab you see, if any. */
	boardView(): BoardView | null {
		const l = this.app.workspace.getLeavesOfType(BOARD_VIEW).map(x => x.view).filter((v): v is BoardView => v instanceof BoardView);
		return this.app.workspace.getActiveViewOfType(BoardView) ?? l.find(v => v.containerEl.isShown()) ?? null;
	}
	/** The card you point at, tabbed to, or have open as a note. */
	cardInView(): Card | null {
		const v = this.app.workspace.getActiveViewOfType(BoardView);
		const f = this.app.workspace.getActiveFile();
		const what = !v && f ? this.store.whatIs(f.path) : null;
		return this.store.cards.get(v?.under() || (what?.kind === 'card' ? what.id : '')) ?? null;
	}
	/** Puts a board's own color on an element, or takes it off. */
	look(el: HTMLElement, b: Board | null | undefined): void {
		const l = b && LOOKS.includes(b.look) ? b.look : '';
		if (l) el.dataset.look = l;
		else delete el.dataset.look;
	}
	async openBoard(bid?: string): Promise<void> {
		const { workspace } = this.app;
		if (bid) this.setBoard(bid);
		const have = this.boardView() ?? workspace.getLeavesOfType(BOARD_VIEW)[0];
		let leaf = have instanceof BoardView ? have.leaf : have;
		if (!leaf) {
			const now = workspace.getActiveViewOfType(BoardView);
			leaf = now?.leaf ?? workspace.getLeaf('tab');
			await leaf.setViewState({ type: BOARD_VIEW, active: true, state: { file: this.store.fileOf('board', this.board?.id ?? '')?.path, board: this.board?.id ?? this.boardId } });
		}
		await workspace.revealLeaf(leaf);
		if (bid && leaf.view instanceof BoardView) leaf.view.show(bid);
	}
	sideOpen(): boolean {
		return this.app.workspace.getLeavesOfType(SIDE_VIEW).some(l => l.view.containerEl.isShown());
	}
	async toggleSide(): Promise<void> {
		const { workspace } = this.app;
		if (this.sideOpen()) workspace.detachLeavesOfType(SIDE_VIEW);
		else await workspace.ensureSideLeaf(SIDE_VIEW, 'right', { active: false, reveal: true });
	}
	hoverPreview(el: HTMLElement, linktext: string, sourcePath = '', later = true): void {
		const show = (event: MouseEvent) => this.app.workspace.trigger('hover-link', { event, source: this.manifest.id, hoverParent: el, targetEl: el, linktext, sourcePath });
		el.addEventListener('mouseenter', event => {
			show(event);
			/* the key can also come after the mouse. not on a card: the mouse is always on one, so every shortcut would show it */
			if (!later) return;
			const key = (e: KeyboardEvent) => {
				if (!el.isConnected) off();
				else if ((e.key === 'Control' || e.key === 'Meta') && !e.repeat)
					show(new MouseEvent('mouseover', { ctrlKey: e.ctrlKey, metaKey: e.metaKey, clientX: event.clientX, clientY: event.clientY, view: el.win }));
			};
			const off = () => el.doc.removeEventListener('keydown', key, true);
			el.doc.addEventListener('keydown', key, true);
			el.addEventListener('mouseleave', off, { once: true });
		});
	}
	/** Opens a link in a new tab, next to the board. Open popups wait with what you typed, and come back with the tab they were on. */
	async visit(link: string, from: string): Promise<void> {
		const { workspace: ws } = this.app;
		const home = ws.getActiveViewOfType(BoardView)?.leaf ?? ws.getMostRecentLeaf();
		await ws.openLinkText(link, from, 'tab');
		const now = ws.getMostRecentLeaf();
		if (!this.popups.size || !home) return;
		/* Obsidian can be set to open new tabs behind the one you are on */
		if (now === home || !now) {
			toast('Opened in a new tab.');
			return;
		}
		const l = [...this.popups];
		this.waiting = { home, popups: l };
		[...l].reverse().forEach(p => p.aside(true));
		ws.setActiveLeaf(now, { focus: true });
		toast(l.some(p => p instanceof CardEditor) ? 'Your card is still open, on the tab you came from.' : 'What you had open waits on the tab you came from.', () => this.back(true), 'Back to it');
	}
	/** Shows the popups again that waited while you read a note. */
	back(go = false): void {
		const w = this.waiting;
		if (!w) return;
		this.waiting = null;
		w.popups.filter(p => this.popups.has(p)).forEach(p => p.aside(false));
		if (go && this.isOpen(w.home)) this.app.workspace.setActiveLeaf(w.home, { focus: true });
	}
	private isOpen(leaf: WorkspaceLeaf): boolean {
		let on = false;
		this.app.workspace.iterateAllLeaves(l => {
			if (l === leaf) on = true;
		});
		return on;
	}
	/** Something that leaves the popups behind, like opening a note. Not while text in one is not saved yet. */
	leave(fn: () => void): void {
		if ([...this.popups].some(p => p.unsaved)) {
			toast('Save your changes first, then open it.');
			return;
		}
		for (const p of [...this.popups].reverse()) p.finish();
		fn();
	}
	/** Opens a file as plain text, or with `text` off the way a click on it does. */
	async openNote(path: string, tab = false, text = true): Promise<void> {
		const f = this.app.vault.getFileByPath(path);
		if (!f) {
			toast('That file is gone.');
			return;
		}
		/* never on top of the board itself */
		const onBoard = !!this.app.workspace.getActiveViewOfType(BoardView);
		const leaf = this.app.workspace.getLeaf(tab || onBoard ? 'tab' : false);
		await (text ? openText(leaf, f) : leaf.openFile(f));
	}

	/* ---------------- popups */
	private on(fn: (b: Board) => Popup): void {
		const b = this.board;
		if (b) fn(b).open();
		else toast('Make a board first.');
	}
	openCard(id: string): void {
		const t = this.store.cards.get(id);
		const b = t && this.store.boards.get(t.board);
		if (!t || !b) {
			toast('That card is gone.');
			return;
		}
		/* already open further down, like A linked to B linked to A: go back to it */
		const l = [...this.popups];
		const at = l.findIndex(p => p instanceof CardEditor && p.id === id);
		if (at >= 0) {
			this.back(true);
			const above = l.slice(at + 1).reverse();
			if (above.some(p => p.unsaved)) toast('Save this card first, then go back to that one.');
			else above.forEach(p => p.finish());
			return;
		}
		new CardEditor(this, b, id).open();
	}
	newCard(pre: Prefill = {}): void {
		this.on(b => new CardEditor(this, b, null, pre));
	}
	quickAdd(start?: QuickAddStart): void {
		this.on(b => new QuickAddPopup(this, b, start));
	}
	cardMenu(id: string): Menu {
		return cardMenu(this, id);
	}
	columnMenu(id: string): Menu {
		return columnMenu(this, id);
	}
	openPerson(bid: string, id: string | null): void {
		const b = this.store.boards.get(bid);
		if (b) new PersonPopup(this, b, id).open();
	}
	openTags(tag = ''): void {
		this.on(b => new TagsPopup(this, b.id, tag));
	}
	openFocus(id: string): void {
		new FocusPopup(this, id).open();
	}
	openInbox(): void {
		this.on(b => new InboxPopup(this, 'Inbox', b.id));
	}
	openPark(quick = false): void {
		this.on(b => (quick ? new ParkQuick(this, b) : new ParkPopup(this, 'Parking lot', b.id)));
	}
	openPeople(): void {
		this.on(b => new PeoplePopup(this, 'People', b.id));
	}
	openAll(): void {
		this.on(b => new AllPopup(this, 'All cards', b.id));
	}
	openArchive(): void {
		this.on(b => new ArchivePopup(this, 'Archive', b.id));
	}
	openWins(): void {
		this.on(b => new WinsPopup(this, 'Wins', b.id));
	}
	openReport(): void {
		this.on(b => new ReportPopup(this, b));
	}
	openDaily(): void {
		this.on(b => new DailyPopup(this, b));
	}
	openReview(): void {
		this.on(b => new ReviewPopup(this, b.id));
	}
	openBoardSettings(): void {
		this.on(b => new BoardSettings(this, b));
	}
	openFolder(): void {
		new FolderPopup(this, this.board).open();
	}
	openTrash(): void {
		new TrashPopup(this, 'Deleted boards').open();
	}
	newBoard(): void {
		new NewBoardPopup(this).open();
	}
	openKeys(): void {
		new KeysPopup(this).open();
	}
	openGuide(): void {
		new GuidePopup(this).open();
	}
	async makeWelcome(): Promise<void> {
		try {
			await this.openBoard(await makeWelcome(this.store));
		} catch (e) {
			toast(`Not made: ${say(e)}`);
		}
	}
}

