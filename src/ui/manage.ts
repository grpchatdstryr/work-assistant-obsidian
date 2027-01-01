/* Boards and tags: make a board, change it, delete it, get it back, and give tags a color, an icon and a note. */
import { FileSystemAdapter, setTooltip } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import type { Board, TagStyle } from '../core/types';
import { ICON_WORDS } from '../core/iconwords';
import { fmtD } from '../core/dates';
import { Confirm, Popup, button, copy, icon, named, say, toast } from './kit';
import { TAG_COLORS, lookNote, tagLook, tagPill } from './tags';

export const LOOKS: [string, string][] = [
	['', 'Your theme'],
	['neutral', 'Neutral'],
	['blue', 'Blue'],
	['brown', 'Brown'],
	['purple', 'Purple'],
];

export class NewBoardPopup extends Popup {
	constructor(plugin: WorkAssistantPlugin) {
		super(plugin, 'New board', 'small');
		const name = this.input(this.field(this.contentEl, 'Name'), { placeholder: 'Like: school, house or work', max: 80 });
		const err = this.contentEl.createEl('p', { cls: 'wa-error', attr: { role: 'alert' } });
		this.dirty = () => !!name.value.trim();
		const { right } = this.bar();
		this.cancel(right);
		const go = this.main(right, 'Make board', async () => {
			const v = name.value.trim();
			if (!v) {
				err.setText('Give it a name first.');
				return;
			}
			go.disabled = true;
			try {
				const id = await plugin.store.addBoard({ name: v });
				this.finish();
				await plugin.openBoard(id);
			} catch (e) {
				err.setText(`Not made: ${say(e)}`);
				go.disabled = false;
			}
		});
		name.addEventListener('keydown', e => {
			if (e.key !== 'Enter' || e.isComposing || e.ctrlKey || e.metaKey) return;
			e.preventDefault();
			go.click();
		});
		window.setTimeout(() => name.focus(), 0);
	}
}

export class BoardSettings extends Popup {
	constructor(plugin: WorkAssistantPlugin, b: Board) {
		super(plugin, 'Board settings');
		const el = this.contentEl;
		const { store } = plugin;
		const name = this.input(this.field(el, 'Name'), { value: b.name, max: 80 });
		const desc = this.area(this.field(el, 'About this board', 'shows on top of the board'), { value: b.desc, rows: 4, placeholder: 'What is this board for? Links and lists work.' });
		let look = b.look;
		const lw = this.field(el, 'Color', 'the four colors show in dark mode');
		const row = named(lw.createDiv({ cls: 'wa-flags', attr: { role: 'radiogroup' } }), 'Color');
		const draw = () => {
			row.empty();
			for (const [k, n] of LOOKS) {
				const x = row.createEl('button', { cls: `wa-flag wa-look${k ? ` is-look-${k}` : ''}`, attr: { type: 'button', role: 'radio', 'aria-checked': String(k === look), 'aria-pressed': String(k === look) } });
				x.createSpan({ cls: 'wa-swatch' });
				x.createSpan({ text: n });
				x.addEventListener('click', () => {
					look = k;
					plugin.look(this.modalEl, { ...b, look });
					draw();
				});
			}
		};
		plugin.look(this.modalEl, b);
		draw();
		const fw = this.field(el, 'Your folder', 'all boards are saved here');
		button(fw, { text: fullPath(plugin, store.root), icon: 'folder', cls: 'wa-folder', onClick: () => plugin.openFolder() }).id = fw.dataset.for ?? '';
		const err = el.createEl('p', { cls: 'wa-error', attr: { role: 'alert' } });
		el.createEl('p', { cls: 'wa-path', text: `${b.folder}/board.md` });
		this.dirty = () => name.value.trim() !== b.name || desc.value.trim() !== b.desc.trim() || look !== b.look;
		const { left, right } = this.bar();
		button(left, { icon: 'tags', kind: 'icon', label: 'Tags: colors and icons', onClick: () => plugin.openTags() });
		button(left, { icon: 'file-text', kind: 'icon', label: 'Open as a note', onClick: () => plugin.leave(() => void plugin.openNote(`${b.folder}/board.md`)) });
		button(left, {
			icon: 'trash-2',
			kind: 'icon',
			label: 'Delete this board',
			onClick: () => {
				const n = store.all(b.id).length;
				new Confirm(plugin, `Delete ${b.name}?`, `The board and its ${n} card${n === 1 ? '' : 's'} move to a trash folder. You can get them back from "Deleted boards" in the board menu.`, 'Delete board', async () => {
					this.finish();
					await deleteBoard(plugin, b);
				}).open();
			},
		});
		this.cancel(right);
		this.main(right, 'Save', async () => {
			const v = name.value.trim();
			if (!v) {
				err.setText('Give it a name first.');
				return;
			}
			try {
				await store.setBoard(b.id, { ...(v === b.name ? {} : { name: v }), ...(desc.value.trim() === b.desc.trim() ? {} : { desc: desc.value.trim() }), ...(look === b.look ? {} : { look }) });
				this.finish();
			} catch (e) {
				err.setText(`Not saved: ${say(e)}`);
			}
		});
	}
}
/** Where something in the vault is on this computer. On a phone other apps can't use such a path, so it is the place in the vault. */
function fullPath(plugin: WorkAssistantPlugin, path: string): string {
	const a = plugin.app.vault.adapter;
	return a instanceof FileSystemAdapter ? a.getFullPath(path) : path;
}
/** Where the files are: all of it, and this board's part. */
export class FolderPopup extends Popup {
	constructor(plugin: WorkAssistantPlugin, b: Board | null) {
		super(plugin, 'Your folder');
		const el = this.contentEl;
		el.createEl('p', { cls: 'wa-dim', text: 'Every board, card and note is a plain file in here. Point your AI at it, or back it up.' });
		const ul = el.createEl('ul', { cls: 'wa-rows' });
		for (const [name, path] of [['All boards', plugin.store.root], ...(b ? [[`This board: ${b.name}`, b.folder]] : [])] as [string, string][]) {
			const li = ul.createEl('li');
			const t = li.createDiv({ cls: 'wa-rows-text' });
			const full = fullPath(plugin, path);
			t.createDiv({ text: name });
			t.createEl('small', { text: full });
			button(li, { text: 'Copy', label: `Copy the path: ${name}`, onClick: () => void copy(full, 'Path copied') });
		}
		el.createEl('p', { cls: 'wa-dim', text: "Want another folder? Change it in this plugin's settings. That moves, copies and deletes nothing: your boards stay where they are, and the board shows what is in the new folder. To bring your boards along, move the folder first." });
		const { right } = this.bar();
		this.cancel(right, 'Close');
	}
}
export async function deleteBoard(plugin: WorkAssistantPlugin, b: Board): Promise<void> {
	const { store } = plugin;
	try {
		const path = await store.removeBoard(b.id);
		plugin.setBoard(store.boardList()[0]?.id ?? '');
		toast(['Board deleted', b.name], async () => {
			const id = await store.restoreBoard(path);
			if (id) await plugin.openBoard(id);
		});
	} catch (e) {
		toast(`Not deleted: ${say(e)}`);
	}
}
export class TrashPopup extends Popup {
	override onOpen(): void {
		super.onOpen();
		void this.draw();
	}
	private async draw(): Promise<void> {
		const l = await this.plugin.store.trashed();
		const el = this.contentEl;
		el.empty();
		el.createEl('p', { cls: 'wa-dim', text: `They wait in ${this.plugin.store.path('trash')}. Nothing in there is ever deleted for you.` });
		if (!l.length) {
			el.createEl('p', { cls: 'wa-empty', text: 'No deleted boards.' });
			return;
		}
		const ul = el.createEl('ul', { cls: 'wa-rows' });
		for (const x of l) {
			const li = ul.createEl('li');
			icon(li, 'square-kanban');
			const t = li.createDiv({ cls: 'wa-rows-text' });
			t.createDiv({ text: x.name });
			t.createEl('small', { text: `Deleted ${fmtD(x.day)} · ${x.cards} card${x.cards === 1 ? '' : 's'}` });
			button(li, {
				text: 'Bring back',
				onClick: () => {
					void this.plugin.store
						.restoreBoard(x.path)
						.then(async id => {
							this.finish();
							if (id) await this.plugin.openBoard(id);
							toast(['Board is back', x.name]);
						})
						.catch(e => toast(`Not restored: ${say(e)}`));
				},
			});
		}
	}
}

export class TagsPopup extends Popup {
	private picking = '';
	private q = '';
	private off: (() => void)[] = [];
	private looks = '';
	constructor(
		plugin: WorkAssistantPlugin,
		private bid: string,
		private only = '',
	) {
		super(plugin, 'Tags');
		this.picking = only;
	}
	override onOpen(): void {
		super.onOpen();
		this.off = [
			this.plugin.store.onChange(() => this.draw()),
			/* you changed a tag in Notebook Navigator */
			this.plugin.onRedraw(() => this.looks !== this.seen() && this.draw()),
		];
		this.draw();
	}
	override onClose(): void {
		this.off.forEach(f => f());
		super.onClose();
	}
	private seen(): string {
		return JSON.stringify([...this.plugin.store.tagCounts(this.bid).keys()].map(g => tagLook.from(g)));
	}
	private set(g: string, p: TagStyle): void {
		const b = this.plugin.store.boards.get(this.bid);
		if (!b) return;
		const s: TagStyle = { ...(Object.hasOwn(b.tagStyle, g) ? b.tagStyle[g] : {}), ...p };
		for (const k of ['c', 'i', 'd'] as const) if (!s[k]) delete s[k];
		const all = { ...b.tagStyle };
		if (Object.keys(s).length) all[g] = s;
		else delete all[g];
		void this.plugin.store.setBoard(b.id, { tagStyle: all }).catch(() => {});
	}
	private draw(): void {
		const b = this.plugin.store.boards.get(this.bid);
		if (!b) {
			this.finish();
			return;
		}
		const el = this.contentEl;
		/* a note you are typing stays until you leave the box */
		const typing = el.doc.activeElement;
		if (typing?.instanceOf(HTMLInputElement) && el.contains(typing) && typing.dataset.note !== undefined) return;
		const at = el.scrollTop;
		this.looks = this.seen();
		const all = [...this.plugin.store.tagCounts(b.id).keys()].sort();
		const tags = this.only && all.includes(this.only) ? [this.only] : all;
		this.titleEl.setText(this.only ? `Tag: ${this.only}` : 'Tags');
		el.empty();
		el.createEl('p', { cls: 'wa-dim', text: `Pick a color and an icon${this.only ? '' : ' for each tag'}, and add a short note. Tip: click any tag on a card to get here.` });
		if (this.only && all.length > 1)
			button(el, {
				text: 'Show all tags',
				kind: 'link',
				onClick: () => {
					this.only = '';
					this.picking = '';
					this.draw();
				},
			});
		if (!tags.length) el.createEl('p', { cls: 'wa-empty', text: 'No tags yet. Add tags in a card, then style them here.' });
		for (const g of tags) this.row(el.createDiv({ cls: 'wa-tagrow' }), g, b);
		el.scrollTop = at;
	}
	private row(w: HTMLElement, g: string, b: Board): void {
		const st: TagStyle = (Object.hasOwn(b.tagStyle, g) ? b.tagStyle[g] : undefined) ?? {};
		const h = w.createDiv({ cls: 'wa-row' });
		tagPill(h, g, b);
		const nav = tagLook.from(g);
		const full = !!this.only || this.picking === g;
		if (nav && !full) setTooltip(h.createEl('small', { cls: 'wa-from', text: 'From Notebook Navigator' }), lookNote(nav));
		h.createSpan({ cls: 'wa-gap' });
		const pick = button(h, {
			icon: st.i || 'smile-plus',
			text: st.i ? 'Change icon' : 'Add icon',
			onClick: () => {
				this.picking = this.picking === g ? '' : g;
				this.q = '';
				this.draw();
			},
		});
		pick.setAttribute('aria-expanded', String(this.picking === g));
		const d = this.input(w, { value: st.d, placeholder: `What ${g} means, like: servers, networking`, max: 120 });
		d.dataset.note = '';
		named(d, `Note for ${g}`);
		d.addEventListener('change', () => this.set(g, { d: d.value.trim() }));
		if (nav && full) {
			const n = w.createDiv({ cls: 'wa-from' });
			icon(n, 'info');
			n.createSpan({ text: lookNote(nav) });
		}
		const sw = named(w.createDiv({ cls: 'wa-swatches', attr: { role: 'group' } }), `Color for ${g}`);
		for (const c of ['', ...TAG_COLORS]) {
			const x = sw.createEl('button', { cls: `wa-swatch${c ? ` wa-c-${c}` : ' is-none'}`, attr: { type: 'button', 'aria-label': c || 'No color', 'aria-pressed': String((st.c ?? '') === c) } });
			x.addEventListener('click', () => this.set(g, { c }));
		}
		if (this.picking !== g) return;
		const p = w.createDiv({ cls: 'wa-icons' });
		const names = Object.keys(ICON_WORDS);
		const s = this.search(p, `Search ${names.length} icons, like money or music`, this.q, v => {
			this.q = v;
			fill();
		});
		const grid = p.createDiv({ cls: 'wa-icon-grid' });
		const fill = () => {
			grid.empty();
			const q = this.q.trim().toLowerCase();
			const none = button(grid, { text: 'None', onClick: () => this.choose(g, '') });
			none.setAttribute('aria-pressed', String(!st.i));
			const hits = names
				.filter(n => !q || n.includes(q) || q.split(/\s+/).every(x => `${n} ${ICON_WORDS[n] ?? ''}`.split(/[ -]/).some(k => k.startsWith(x))))
				.sort((x, y) => (q ? Number(y.includes(q)) - Number(x.includes(q)) : 0));
			for (const n of hits) {
				const x = button(grid, { icon: n, kind: 'icon', label: n.replace(/-/g, ' '), onClick: () => this.choose(g, n) });
				x.setAttribute('aria-pressed', String(st.i === n));
			}
			if (!hits.length) grid.createEl('p', { cls: 'wa-dim', text: 'No icon for that. Try another word.' });
		};
		fill();
		this.focus(s);
	}
	private choose(g: string, i: string): void {
		this.picking = '';
		this.set(g, { i });
		this.draw();
	}
}
