/* A card in a note: ![[card]] shows the card itself, and so does the little window when you point at a link to it. Both ask the
   same place in Obsidian for what to show, so this is one door for the two. It draws with the same code as the board. */
import { Component } from 'obsidian';
import type { TFile } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import { isoD, today0 } from '../core/dates';
import { cardKey, drawCard, syncList } from './cardview';

interface Place {
	containerEl: HTMLElement;
}
/** What Obsidian wants back: something that can be loaded, with a loadFile(). */
type Embedded = Component & { loadFile(): unknown };
type Maker = (at: Place, file: TFile, subpath?: string) => Embedded;

class CardInNote extends Component {
	private list: HTMLElement;

	constructor(
		private plugin: WorkAssistantPlugin,
		private el: HTMLElement,
		private file: TFile,
	) {
		super();
		el.addClass('wa', 'wa-in-note');
		this.list = el.createEl('ol', { cls: 'wa-list' });
		/* the note around it would take the click for itself and show the link's text */
		for (const k of ['mousedown', 'click', 'contextmenu', 'beforeinput', 'input', 'paste', 'copy', 'cut']) this.list.addEventListener(k, e => e.stopPropagation());
	}
	override onload(): void {
		live.add(this);
		this.register(() => live.delete(this));
		this.register(this.plugin.store.onChange(() => this.loadFile()));
		this.register(this.plugin.onRedraw(() => this.loadFile()));
	}
	/** The plugin is switched off or updated: this card can't do anything any more. */
	off(): void {
		this.list.remove();
		this.el.setText('Open this note again to see the card.');
	}
	loadFile(): void {
		const { plugin } = this;
		const t = plugin.store.cards.get(plugin.store.whatIs(this.file.path)?.id ?? '');
		const b = t && plugin.store.boards.get(t.board);
		plugin.look(this.el, b);
		const today = !!t && !!b && plugin.store.todayIds(b).includes(t.id);
		syncList(
			this.list,
			t && b ? [{ id: t.id, key: cardKey(plugin, t, b, today, isoD(today0())), draw: () => drawCard(plugin, t, b, today, true) }] : [],
			plugin.store.loaded ? 'This card is gone' : 'Loading…',
		);
	}
}
/** The cards that are in notes now. */
const live = new Set<CardInNote>();
/** Gives back the way to stop. */
export function cardsInNotes(plugin: WorkAssistantPlugin): () => void {
	const makers = (plugin.app as { embedRegistry?: { embedByExtension?: Record<string, Maker | undefined> } }).embedRegistry?.embedByExtension;
	const was = makers?.md;
	/* an Obsidian without this place: then cards show as the notes they are */
	if (!makers || !was) return () => {};
	const { store } = plugin;
	let on = true;
	const isCard = (f: TFile) => (store.loaded ? store.whatIs(f.path)?.kind === 'card' : f.parent?.name === 'cards' && store.owns(f.path));
	const now: Maker = (at, file, subpath) => {
		/* Ctrl or Cmd on a card itself keeps showing its note: you are looking at the card already */
		const self = () => !!at.containerEl.closest('.hover-popover') && store.whatIs(file.path)?.id === plugin.hovered;
		return on && file && !subpath && isCard(file) && !self() ? new CardInNote(plugin, at.containerEl, file) : was.call(makers, at, file, subpath);
	};
	makers.md = now;
	return () => {
		on = false;
		live.forEach(c => c.off());
		if (makers.md === now) makers.md = was;
	};
}
