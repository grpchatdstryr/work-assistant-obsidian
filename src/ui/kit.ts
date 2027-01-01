/* The small pieces every screen is made of: icons, buttons, toasts with undo, and one popup that all popups use. */
import { Modal, Notice, Platform, SearchComponent, setIcon, setTooltip } from 'obsidian';
import type { TooltipOptions } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import { followKeyboard, keepClear } from './phone';

export function icon(parent: HTMLElement, name: string, cls = ''): HTMLElement {
	const s = parent.createSpan({ cls: `wa-ic ${cls}`.trim(), attr: { 'aria-hidden': 'true' } });
	setIcon(s, name);
	return s;
}
let names = 0;
/** A name for screen readers only. Obsidian shows a tooltip over everything with an aria-label, also over a box you type in,
    so the name is a hidden word next to it instead. */
export function named<T extends HTMLElement>(el: T, text: string, host: HTMLElement | null = el.parentElement): T {
	const id = `wa-n${++names}`;
	(host ?? el).createSpan({ cls: 'wa-name', text, attr: { id } });
	el.setAttribute('aria-labelledby', id);
	return el;
}
export interface ButtonOptions {
	text?: string;
	icon?: string;
	/** Read out loud and shown as a tooltip. Needed when there is no text. */
	label?: string;
	cls?: string;
	kind?: 'main' | 'danger' | 'icon' | 'link' | 'plain';
	disabled?: boolean;
	onClick?: (e: MouseEvent) => void;
}
export function button(parent: HTMLElement, o: ButtonOptions): HTMLButtonElement {
	const kind = { main: 'mod-cta', danger: 'mod-warning', icon: 'clickable-icon', link: 'wa-link', plain: '' }[o.kind ?? 'plain'];
	const b = parent.createEl('button', { cls: `${kind} ${o.cls ?? ''}`.trim(), attr: { type: 'button' } });
	if (o.icon) icon(b, o.icon);
	if (o.text) b.createSpan({ text: o.text });
	if (o.label) {
		b.setAttribute('aria-label', o.label);
		setTooltip(b, o.label);
	}
	if (o.disabled) b.disabled = true;
	if (o.onClick) b.addEventListener('click', o.onClick);
	return b;
}
export const pill = (parent: HTMLElement, text: string, cls = '', tip = ''): HTMLElement => {
	const p = parent.createSpan({ cls: `wa-pill ${cls}`.trim(), text });
	if (tip) setTooltip(p, tip);
	return p;
};
/** A row of choices where one is on. */
export function segment<T extends string | number>(parent: HTMLElement, label: string, opts: [T, string][], on: T, pick: (v: T) => void): HTMLElement {
	const g = named(parent.createDiv({ cls: 'wa-seg', attr: { role: 'group' } }), label);
	for (const [v, l] of opts) {
		const b = g.createEl('button', { text: l, attr: { type: 'button', 'aria-pressed': String(v === on) } });
		b.addEventListener('click', () => pick(v));
	}
	return g;
}
function show(text: string, ms: number): Notice {
	const n = new Notice(text, ms);
	if (Platform.isMobile) keepClear(n.containerEl);
	return n;
}
/** Obsidian's own notice. Give it two texts, what happened and the card it happened to, and they get a line each. */
export function toast(text: string | [what: string, about: string], undo?: () => unknown, label = 'Undo'): void {
	if (!undo && typeof text === 'string') {
		show(text, 3000);
		return;
	}
	const [what, about] = typeof text === 'string' ? [text, ''] : text;
	const n = show('', undo ? 7000 : 3000);
	n.messageEl.addClass('wa-toast');
	const w = n.messageEl.createDiv({ cls: 'wa-toast-text' });
	w.createDiv({ text: what });
	if (about) w.createDiv({ cls: 'wa-toast-about', text: about });
	if (!undo) return;
	const b = n.messageEl.createEl('button', { text: label, cls: 'wa-undo', attr: { type: 'button' } });
	b.addEventListener('click', e => {
		e.stopPropagation();
		n.hide();
		Promise.resolve(undo()).catch(err => toast(`Could not undo: ${say(err)}`));
	});
}
export const say = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export async function copy(text: string, done: string): Promise<void> {
	try {
		await navigator.clipboard.writeText(text);
		toast(done);
	} catch {
		toast('Copying was blocked. Select the text and copy it by hand.');
	}
}
/** A card's bare id. Pasted in another card it becomes a link to this one. */
export const copyId = (id: string): Promise<void> => copy(id, `Card id copied: ${id}`);
/** Lucide's book with a small cross on it. Obsidian has no icon like that, so the plugin brings it. */
export const BIBLE_ICON = 'wa-bible';
export const BIBLE_SVG =
	'<g transform="scale(4.1667)" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/><path d="M12 5.5v8"/><path d="M9.5 8h5"/></g>';
/** A tooltip with words that come from a card. They can be a very long link, so it is cut, and it wraps inside its box. */
export const hint = (el: HTMLElement, text: string, o: TooltipOptions = {}): void => setTooltip(el, text.length > 240 ? `${text.slice(0, 239)}…` : text, { ...o, classes: ['wa-tip'] });
export const inBox = (t: EventTarget | null): boolean => !!(t as HTMLElement | null)?.closest?.('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]');
export const MOD = Platform.isMacOS || Platform.isIosApp ? '⌘' : 'Ctrl';
export const tap = (): void => {
	if (Platform.isAndroidApp) navigator.vibrate?.(10);
};

/** One look and one behavior for every popup: title on top, buttons along the bottom with the main one last,
    Ctrl/Cmd + Enter presses it, and closing asks first when something isn't saved. */
export abstract class Popup extends Modal {
	/** True while something typed here isn't saved. */
	protected dirty: () => boolean = () => false;
	/** Something small is open inside the popup (a pick list). Esc closes that first. */
	protected inner: (() => boolean) | null = null;
	private sure = false;
	private ask: HTMLElement | null = null;
	private unfollow: (() => void) | null = null;
	protected foot: HTMLElement | null = null;
	protected mainButton: HTMLButtonElement | null = null;

	constructor(
		protected plugin: WorkAssistantPlugin,
		title: string,
		size: 'small' | 'normal' | 'wide' = 'normal',
	) {
		super(plugin.app);
		this.modalEl.addClass('wa', 'wa-popup', `wa-${size}`);
		this.titleEl.setText(title);
		this.contentEl.addClass('wa-popup-body');
		this.scope.register(['Mod'], 'Enter', e => {
			if (e.isComposing || !this.mainButton || this.mainButton.disabled) return;
			this.mainButton.click();
			return false;
		});
	}
	override onOpen(): void {
		this.plugin.popups.add(this);
		this.plugin.look(this.modalEl, this.plugin.board);
		if (!Platform.isPhone) return;
		/* the little bar that says you can swipe this down */
		this.modalEl.createDiv({ cls: 'wa-grab', attr: { 'aria-hidden': 'true' } });
		this.unfollow = followKeyboard(this.modalEl);
	}
	override onClose(): void {
		this.plugin.popups.delete(this);
		this.unfollow?.();
		this.unfollow = null;
		this.contentEl.empty();
	}
	/** Esc, the X and a click outside all come through here. */
	override close(): void {
		if (this.inner?.()) return;
		if (this.ask) {
			this.keep();
			return;
		}
		if (!this.sure && this.dirty()) {
			this.askDiscard();
			return;
		}
		super.close();
	}
	/** Is something typed here not saved yet? */
	get unsaved(): boolean {
		return !this.sure && this.dirty();
	}
	/** Out of sight while you read a note in another tab, with everything you typed still in it. */
	aside(on: boolean): void {
		this.containerEl.toggle(!on);
		const { keymap } = this.app;
		if (on) keymap.popScope(this.scope);
		else keymap.pushScope(this.scope);
	}
	/** Close without asking. */
	finish(): void {
		this.sure = true;
		this.inner = null;
		this.ask = null;
		super.close();
	}
	protected clear(): void {
		this.contentEl.empty();
		this.foot?.remove();
		this.foot = null;
		this.mainButton = null;
	}
	/** The bottom row: extra things left, cancel and then the main button right. */
	protected bar(): { left: HTMLElement; right: HTMLElement } {
		this.foot?.remove();
		this.foot = this.modalEl.createDiv({ cls: 'wa-foot' });
		return { left: this.foot.createDiv({ cls: 'wa-foot-left' }), right: this.foot.createDiv({ cls: 'wa-foot-right' }) };
	}
	protected main(parent: HTMLElement, text: string, onClick: () => unknown): HTMLButtonElement {
		const b = button(parent, { text, kind: 'main', onClick: () => void onClick() });
		setTooltip(b, `${text} (${MOD} + Enter)`);
		this.mainButton = b;
		return b;
	}
	protected cancel(parent: HTMLElement, text = 'Cancel'): HTMLButtonElement {
		return button(parent, { text, onClick: () => this.close() });
	}
	private askDiscard(): void {
		const f = this.foot ?? this.bar().left.parentElement;
		if (!f) return;
		f.addClass('is-asking');
		const w = f.createDiv({ cls: 'wa-ask', attr: { role: 'alertdialog', 'aria-labelledby': 'wa-discard' } });
		w.createEl('b', { text: 'Discard changes?', attr: { id: 'wa-discard' } });
		const keep = button(w, { text: 'Keep editing', onClick: () => this.keep() });
		button(w, { text: 'Discard', kind: 'danger', onClick: () => this.finish() });
		this.ask = w;
		keep.focus();
	}
	private keep(): void {
		this.ask?.remove();
		this.ask = null;
		this.foot?.removeClass('is-asking');
	}
	/** A label with a small hint, and the box under it. */
	protected field(parent: HTMLElement, label: string, hint = '', cls = ''): HTMLElement {
		const w = parent.createDiv({ cls: `wa-field ${cls}`.trim() });
		const l = w.createEl('label', { cls: 'wa-label', text: label });
		if (hint) l.createEl('small', { text: hint });
		const id = `wa-f${++ids}`;
		l.htmlFor = id;
		w.dataset.for = id;
		return w;
	}
	protected input(parent: HTMLElement, o: { value?: string; placeholder?: string; max?: number; type?: string }): HTMLInputElement {
		const i = parent.createEl('input', { type: o.type ?? 'text', value: o.value ?? '', placeholder: o.placeholder ?? '', attr: { autocomplete: 'off', spellcheck: 'true' } });
		if (o.max) i.maxLength = o.max;
		if (parent.dataset.for) i.id = parent.dataset.for;
		return i;
	}
	protected area(parent: HTMLElement, o: { value?: string; placeholder?: string; rows?: number }): HTMLTextAreaElement {
		const t = parent.createEl('textarea', { text: o.value ?? '', placeholder: o.placeholder ?? '', attr: { rows: String(o.rows ?? 3), spellcheck: 'true' } });
		t.value = o.value ?? '';
		/* createEl only does this for one-line boxes, so on a phone the hint never showed */
		if (Platform.isPhone) t.placeholder = o.placeholder ?? '';
		if (parent.dataset.for) t.id = parent.dataset.for;
		t.addEventListener('input', () => grow(t));
		return t;
	}
	/** Obsidian's own search box, with its icon and its clear button. */
	protected search(parent: HTMLElement, hint: string, value: string, go: (v: string) => void): HTMLInputElement {
		return new SearchComponent(parent).setPlaceholder(hint).setValue(value).onChange(go).inputEl;
	}
	/** Puts the cursor in a box, on a computer. Phones wait for a tap, so the keyboard doesn't jump up. */
	protected focus(el: HTMLElement): void {
		if (!Platform.isMobile) window.setTimeout(() => el.focus(), 0);
	}
}
let ids = 0;
/** A box for a date or a time. `name` is for screen readers, when there is no label. An iPhone shows an empty one as a blank pill, so on a phone it says what it is for. Call sync after setting it yourself. */
export function dateBox(parent: HTMLElement, value = '', name = '', type: 'date' | 'time' = 'date'): { input: HTMLInputElement; sync: () => void } {
	const w = parent.createSpan({ cls: 'wa-date-box' });
	const input = w.createEl('input', { type, value });
	if (name) named(input, name);
	const h = w.createSpan({ cls: 'wa-date-hint', text: `Pick a ${type}`, attr: { 'aria-hidden': 'true' } });
	icon(h, type === 'date' ? 'calendar' : 'clock');
	const sync = () => w.toggleClass('is-empty', !input.value);
	input.addEventListener('input', sync);
	input.addEventListener('change', sync);
	sync();
	return { input, sync };
}
/** Text boxes grow with their text, up to about 60% of the window. */
export function grow(t: HTMLTextAreaElement): void {
	if (!t.isConnected) return;
	const page = t.closest('.wa-popup-body');
	const at = page?.scrollTop ?? 0;
	const own = t.scrollTop;
	t.setCssProps({ '--wa-h': 'auto' });
	t.setCssProps({ '--wa-h': `${Math.min(t.scrollHeight + 2, Math.max(160, t.win.innerHeight * 0.6))}px` });
	/* measuring makes the box small for a moment, which can move the page under it */
	t.scrollTop = own;
	if (page) page.scrollTop = at;
}

/** Asks one question before something bigger happens. */
export class Confirm extends Popup {
	constructor(plugin: WorkAssistantPlugin, title: string, text: string, go: string, onYes: () => unknown) {
		super(plugin, title, 'small');
		this.contentEl.createEl('p', { text });
		const { right } = this.bar();
		this.focus(this.cancel(right));
		button(right, {
			text: go,
			kind: 'danger',
			onClick: () => {
				this.finish();
				void onYes();
			},
		});
	}
}
