/* A card's own file in a tab: the card editor, the same one as the popup on the board. It saves by itself, like a note. */
import { FileView } from 'obsidian';
import type { Menu, TFile, WorkspaceLeaf } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import type { Card } from '../core/types';
import { CardEditor } from './editor';
import { openText, retitle } from './files';
import { button } from './kit';

export const CARD_VIEW = 'work-assistant-card';

export class CardView extends FileView {
	private editor: CardEditor | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: WorkAssistantPlugin,
	) {
		super(leaf);
	}
	getViewType(): string {
		return CARD_VIEW;
	}
	/** The card's title, not the long name of its file. */
	getDisplayText(): string {
		return this.card?.title || super.getDisplayText();
	}
	override getIcon(): string {
		return 'square-check';
	}
	get board(): { id: string } | null {
		const id = this.card?.board;
		return id ? { id } : null;
	}
	private get card(): Card | null {
		const what = this.file && this.plugin.store.whatIs(this.file.path);
		return what?.kind === 'card' ? (this.plugin.store.cards.get(what.id) ?? null) : null;
	}
	override async onOpen(): Promise<void> {
		await super.onOpen();
		this.contentEl.addClass('wa', 'wa-card-tab');
		this.register(this.plugin.store.onChange(() => void this.draw()));
		this.registerInterval(window.setInterval(() => void this.editor?.check(), 1000));
		/* closing Obsidian, or going to another app on a phone, right after typing */
		this.registerEvent(this.app.workspace.on('quit', t => t.addPromise(this.flush())));
		this.registerDomEvent(this.contentEl.doc, 'visibilitychange', () => this.contentEl.doc.hidden && void this.flush());
	}
	override async onLoadFile(file: TFile): Promise<void> {
		await super.onLoadFile(file);
		await this.draw();
	}
	override async onUnloadFile(file: TFile): Promise<void> {
		await this.shut();
		await super.onUnloadFile(file);
	}
	override async onRename(file: TFile): Promise<void> {
		await super.onRename(file);
		retitle(this, true);
	}
	override onPaneMenu(menu: Menu, source: string): void {
		super.onPaneMenu(menu, source);
		if (this.card) this.editor?.menu(menu, this.card);
	}
	async flush(): Promise<void> {
		await this.editor?.flush();
	}
	private async shut(): Promise<void> {
		const e = this.editor;
		const f = this.file;
		this.editor = null;
		await e?.unmount(!f || this.app.vault.getFileByPath(f.path) !== f);
	}
	private async draw(): Promise<void> {
		retitle(this);
		/* a card that can't be read for a moment (half synced, say) keeps its editor while there is text in it that isn't saved */
		if (this.editor && (this.editor.id === this.card?.id || this.editor.unsaved)) return;
		await this.shut();
		/* while the last card was saved, another draw may have been first */
		if (this.editor) return;
		this.contentEl.empty();
		const f = this.file;
		const t = this.card;
		const b = t && this.plugin.store.boards.get(t.board);
		if (t && b) {
			this.editor = new CardEditor(this.plugin, b, t.id, {}, true);
			this.editor.mount(this.contentEl);
			if (this.app.workspace.getActiveViewOfType(CardView) === this) this.plugin.setBoard(b.id);
		} else if (f && this.plugin.store.loaded) {
			/* its top lines are broken, or it moved out of the cards folder */
			this.contentEl.createEl('p', { cls: 'wa-dim', text: "This file can't be read as a card right now." });
			button(this.contentEl, { text: 'Open as a note', onClick: () => void openText(this.leaf, f) });
		}
	}
}
