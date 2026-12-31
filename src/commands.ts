/* Every action as a command, so it is in the palette and can get its own keys. No default keys: those are yours to pick.
   A card command works on the card under the mouse, the one you tabbed to, or the card note you have open. With none of
   those it asks which card. */
import { FuzzySuggestModal, SuggestModal } from 'obsidian';
import type { Editor, TFile } from 'obsidian';
import type WorkAssistantPlugin from './main';
import type { Board, Card, Energy } from './core/types';
import { COLS, colName } from './core/types';
import { parseDue } from './core/quickadd';
import { WD, addD, dueTime, fmtDate, fmtDueTime, pd, today0 } from './core/dates';
import { byUrgency, cardAsText, isLater } from './core/cards';
import { copy, copyId, icon, toast } from './ui/kit';
import { cardLink, plain } from './ui/text';
import { editNext } from './ui/cardview';
import { ZOOM } from './ui/timeline';
import { writeToday } from './dailynote';

class PickCard extends FuzzySuggestModal<Card> {
	constructor(
		private plugin: WorkAssistantPlugin,
		what: string,
		private cards: Card[],
		private go: (t: Card) => void,
	) {
		super(plugin.app);
		this.setPlaceholder(`${what}: which card?`);
		this.emptyStateText = 'No card fits.';
		this.modalEl.addClass('wa');
	}
	getItems(): Card[] {
		return this.cards;
	}
	getItemText(t: Card): string {
		return t.title;
	}
	override renderSuggestion(m: Parameters<FuzzySuggestModal<Card>['renderSuggestion']>[0], el: HTMLElement): void {
		el.addClass('wa-pick-item');
		const box = el.createSpan({ cls: 'wa-pick-text' });
		super.renderSuggestion(m, box);
		el.createSpan({ cls: 'wa-pick-note', text: `${colName(m.item.status)}${isLater(m.item) ? ', later' : ''}` });
	}
	onChooseItem(t: Card): void {
		this.go(t);
	}
}
interface Choice {
	text: string;
	note?: string;
	icon?: string;
	run: () => void;
}
class Pick extends SuggestModal<Choice> {
	constructor(
		plugin: WorkAssistantPlugin,
		hint: string,
		private find: (q: string) => Choice[],
	) {
		super(plugin.app);
		this.setPlaceholder(hint);
		this.modalEl.addClass('wa');
	}
	getSuggestions(q: string): Choice[] {
		return this.find(q.trim().toLowerCase());
	}
	renderSuggestion(x: Choice, el: HTMLElement): void {
		el.addClass('wa-pick-item');
		if (x.icon) icon(el, x.icon);
		el.createSpan({ cls: 'wa-pick-text', text: x.text });
		if (x.note) el.createSpan({ cls: 'wa-pick-note', text: x.note });
	}
	onChooseSuggestion(x: Choice): void {
		x.run();
	}
}
const pick = (plugin: WorkAssistantPlugin, hint: string, l: Choice[]) => new Pick(plugin, hint, q => l.filter(x => x.text.toLowerCase().includes(q))).open();

function askDue(plugin: WorkAssistantPlugin, t: Card): void {
	const say = (d: Date) => `${WD[d.getDay()] ?? ''} ${fmtDate(d)}`;
	new Pick(plugin, `Due date for "${t.title}": fri, dec 24 3pm, in 3d`, q => {
		const at = (text: string, d: Date, time?: string): Choice => ({ text, note: say(d), icon: 'calendar', run: () => void plugin.act.due(t.id, d, time) });
		if (!q)
			return [
				at('Today', today0()), at('Tomorrow', addD(today0(), 1)), at('Next Monday', addD(today0(), (8 - today0().getDay()) % 7 || 7)), at('In a week', addD(today0(), 7)),
				...(dueTime(t.due) ? [{ text: 'Clear the time', note: 'the date stays', icon: 'clock', run: () => void plugin.act.due(t.id, pd(t.due), '') }] : []),
				...(t.due ? [{ text: 'Clear the date', icon: 'x', run: () => void plugin.act.due(t.id, null) }] : []),
			];
		const v = parseDue(q, new Date(), false, t.due);
		const d = pd(v);
		return d ? [at([say(d), fmtDueTime(v)].filter(Boolean).join(', '), d, dueTime(v) || undefined)] : [];
	}).open();
}

export function addCommands(plugin: WorkAssistantPlugin): void {
	const { act } = plugin;
	const has = () => !!plugin.board;
	/** A command that needs a board to be there. */
	const cmd = (id: string, name: string, icon: string, run: () => unknown, when: () => boolean = has) =>
		plugin.addCommand({
			id, name, icon,
			checkCallback: checking => {
				if (!when()) return false;
				if (!checking) void run();
				return true;
			},
		});
	/** A command about one card. */
	const card = (id: string, name: string, icon: string, run: (t: Card) => unknown, fits: (t: Card, b: Board) => boolean = () => true) =>
		cmd(id, name, icon, () => {
			const b = plugin.board;
			if (!b) return;
			const now = plugin.cardInView();
			if (now) {
				const own = plugin.store.boards.get(now.board);
				if (own && !fits(now, own)) toast(`That doesn't fit this card: ${now.title}`);
				else void run(now);
				return;
			}
			const on = new Set(plugin.store.todayIds(b));
			const l = plugin.store.live(b.id).filter(t => fits(t, b)).sort(byUrgency(on));
			new PickCard(plugin, name, l, t => void run(t)).open();
		});
	const open = (t: Card) => t.status !== 'done';
	const onToday = (t: Card, b: Board) => plugin.store.todayIds(b).includes(t.id);

	/* the board */
	cmd('open-board', 'Open the board', 'square-kanban', () => plugin.openBoard(), () => true);
	cmd('toggle-side-panel', 'Show or hide the side panel', 'panel-right', () => plugin.toggleSide(), () => true);
	cmd('switch-board', 'Switch board', 'layout-grid', () =>
		pick(plugin, 'Which board?', plugin.store.boardList().map(b => ({ text: b.name, icon: 'square-kanban', note: b.id === plugin.board?.id ? 'Open now' : '', run: () => void plugin.openBoard(b.id) }))),
	);
	cmd('new-board', 'New board', 'plus', () => plugin.newBoard(), () => true);
	cmd('board-settings', 'Board settings', 'settings', () => plugin.openBoardSettings());
	cmd('your-folder', 'Your folder: where the files are', 'folder', () => plugin.openFolder(), () => true);
	cmd('deleted-boards', 'Deleted boards', 'trash-2', () => plugin.openTrash(), () => plugin.store.trashCount() > 0);
	cmd('welcome-board', 'Make the welcome board', 'sparkles', () => plugin.makeWelcome(), () => plugin.store.loaded);

	cmd('update-old-cards', 'Update cards from an older version', 'calendar-clock', () => plugin.updateOld(), () => plugin.store.old > 0);

	/* new things */
	cmd('quick-add', 'Quick add a card', 'plus', () => plugin.quickAdd());
	cmd('new-card', 'New card with all fields', 'file-plus', () => plugin.newCard());
	cmd('inbox', 'Inbox: write down a thought', 'inbox', () => plugin.openInbox());
	cmd('park-idea', 'Park an idea', 'lightbulb', () => plugin.openPark(true));
	cmd('parking-lot', 'Open the parking lot', 'lightbulb', () => plugin.openPark());
	cmd('add-person', 'Add a person', 'user-plus', () => plugin.board && plugin.openPerson(plugin.board.id, null));
	plugin.addCommand({
		id: 'card-from-selection',
		name: 'Make a card from the selection',
		icon: 'text-select',
		editorCheckCallback: (checking, ed, ctx) => {
			if (!has() || !ed.somethingSelected()) return false;
			if (!checking) fromSelection(plugin, ed, ctx.file);
			return true;
		},
	});
	cmd('card-from-note', 'Make a card from this note', 'file-input', () => {
		const f = plugin.app.workspace.getActiveFile();
		if (f) fromNote(plugin, f);
	}, () => {
		const f = plugin.app.workspace.getActiveFile();
		return has() && f?.extension === 'md' && !plugin.store.owns(f.path);
	});

	/* one card */
	card('open-card', 'Open a card', 'square-kanban', t => plugin.openCard(t.id));
	card('open-card-note', 'Open a card as a note', 'file-text', t => plugin.openNote(t.path, true));
	card('move-card', 'Move a card to a column', 'arrow-right', t =>
		pick(plugin, `Move "${t.title}" to`, COLS.filter(c => c[0] !== t.status).map(([k, n]) => ({ text: n, icon: k === 'done' ? 'check' : 'arrow-right', run: () => void act.move(t.id, k) }))),
	);
	for (const [k, n] of COLS) card(`move-to-${k}`, `Move a card to ${n}`, k === 'done' ? 'check' : 'arrow-right', t => act.move(t.id, k), t => t.status !== k);
	card('add-to-today', 'Add a card to today', 'sun', t => act.today(t.id, true), (t, b) => !onToday(t, b));
	card('take-off-today', 'Take a card off today', 'sun-dim', t => act.today(t.id, false), onToday);
	card('toggle-tomorrow', 'Tomorrow on or off', 'sunrise', t => act.tomorrow(t.id), open);
	card('toggle-later', 'Later on or off', 'circle-pause', t => act.later(t.id), open);
	card('toggle-stale', 'Stale on or off', 'snowflake', t => act.stale(t.id), open);
	card('set-due', 'Set a due date', 'calendar', t => askDue(plugin, t));
	card('clear-due', 'Clear a due date', 'calendar-x', t => act.due(t.id, null), t => !!t.due);
	card('toggle-high', 'High priority on or off', 'flame', t => act.togglePriority(t.id, 'high'));
	card('toggle-medium', 'Medium priority on or off', 'triangle-alert', t => act.togglePriority(t.id, 'medium'));
	card('set-priority', 'Set priority', 'flag', t =>
		pick(plugin, `Priority of "${t.title}"`, ([['high', 'High'], ['medium', 'Medium'], ['low', 'Low'], ['normal', 'None']] as const).map(([k, n]) => ({ text: n, run: () => void act.priority(t.id, k) }))),
	);
	card('set-energy', 'Set energy', 'zap', t =>
		pick(plugin, `Energy for "${t.title}"`, ([['high', 'High'], ['med', 'Medium'], ['low', 'Low'], ['easy', 'Super easy'], ['', 'Not set']] as [Energy, string][]).map(([k, n]) => ({ text: n, run: () => void act.energy(t.id, k) }))),
	);
	card('edit-next-step', 'Edit the next step', 'chevron-right', t => {
		const el = plugin.boardView()?.contentEl.querySelector<HTMLElement>(`.wa-card[data-id="${CSS.escape(t.id)}"] .wa-next`);
		if (el?.isShown()) editNext(plugin, el, t.id);
		else plugin.openCard(t.id);
	}, open);
	card('focus', 'Focus on a card', 'target', t => plugin.openFocus(t.id), open);
	card('copy-card-id', "Copy a card's id", 'hash', t => copyId(t.id));
	card('copy-card-link', 'Copy a link to a card', 'link', t => copy(cardLink(plugin, t), 'Link copied. Paste it in any note.'));
	card('copy-card-text', 'Copy a card as text', 'copy', t => {
		const b = plugin.store.boards.get(t.board);
		if (b) void copy(cardAsText(t, b, s => plain(plugin, s, b)), 'Copied. Paste it in a chat, an email or an AI.');
	});
	card('archive-card', 'Archive a card', 'archive', t => act.archive(t.id));
	card('delete-card', 'Delete a card', 'trash-2', t => act.remove(t.id));
	cmd('empty-done', 'Archive everything in Done', 'archive', () => plugin.board && act.emptyDone(plugin.board.id));

	/* looking back and around */
	cmd('all-cards', 'All cards, most urgent first', 'list-ordered', () => plugin.openAll());
	cmd('weekly-review', 'Weekly review', 'history', () => plugin.openReview());
	cmd('daily-summary', 'Daily summary', 'sunrise', () => plugin.openDaily());
	cmd('what-i-did', 'What I did report', 'file-check', () => plugin.openReport());
	cmd('wins', 'Wins', 'trophy', () => plugin.openWins());
	cmd('archive', 'Open the archive', 'archive', () => plugin.openArchive());
	cmd('people', 'People', 'users', () => plugin.openPeople());
	cmd('tags', 'Tag colors and icons', 'tags', () => plugin.openTags());
	cmd('keys', 'Keyboard shortcuts', 'keyboard', () => plugin.openKeys(), () => true);
	cmd('ai-guide', 'How AI helpers work with your board', 'bot', () => plugin.openGuide(), () => true);
	cmd('today-in-daily-note', "Put today's cards in the daily note", 'calendar-check', async () => {
		try {
			const r = await writeToday(plugin, true);
			toast(r === 'none' ? "There is no daily note for today yet. Make it first, then try again." : r === 'same' ? 'The daily note is up to date.' : "Today's cards are in the daily note.");
		} catch (e) {
			toast(`Not written: ${e instanceof Error ? e.message : String(e)}`);
		}
	});

	/* only while a board is on screen */
	const seen = () => has() && !!plugin.boardView();
	cmd('search', 'Search or filter cards', 'search', () => plugin.boardView()?.focusSearch(), seen);
	cmd('toggle-timeline', 'Show or hide the timeline', 'calendar-range', () => plugin.boardView()?.toggleTimeline(), seen);
	cmd('today-only', 'Today only on or off', 'sun', () => plugin.boardView()?.toggleTodayOnly(), seen);
	cmd('low-energy', 'Low energy cards only, on or off', 'battery-low', () => plugin.boardView()?.toggleFilter('e', 'low'), seen);
	cmd('high-only', 'High priority cards only, on or off', 'flame', () => plugin.boardView()?.toggleFilter('p', 'high'), seen);
	cmd('timeline-zoom', 'Timeline: how far to look', 'zoom-in', () =>
		pick(plugin, 'How far should the timeline look?', ZOOM.map(([n, l]) => ({ text: l, note: plugin.zoom === n ? 'Now' : '', run: () => {
			plugin.zoom = n;
			plugin.redraw();
		} }))), seen);
}

/* ---------------- cards made from notes */
export function fromSelection(plugin: WorkAssistantPlugin, ed: Editor, f: TFile | null): void {
	const text = ed.getSelection().trim();
	if (!text) return;
	const lines = text.split('\n');
	const title = (lines[0] ?? '').replace(/^\s*(#{1,6}\s+|[-*+]\s+\[.\]\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/, '').trim().slice(0, 160);
	const from = f ? `From [[${plugin.app.metadataCache.fileToLinktext(f, '', true)}]]` : '';
	const rest = lines.length > 1 || text.length > 160 ? text : '';
	plugin.newCard({ card: { title, goal: [rest, from].filter(Boolean).join('\n\n') } });
}
export function fromNote(plugin: WorkAssistantPlugin, f: TFile): void {
	plugin.newCard({ card: { title: f.basename.slice(0, 160), goal: `From [[${plugin.app.metadataCache.fileToLinktext(f, '', true)}]]` } });
}
