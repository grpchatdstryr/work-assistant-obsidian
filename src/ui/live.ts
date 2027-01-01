/* The big text box in a card. It is one editor that never changes places with anything: what you read is what you type in,
   and the markdown marks show only where the cursor is, like live preview in a note. Built on the editor Obsidian itself
   is built on, which it shares with plugins. What a piece of text looks like is decided in core/live.ts. */
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { EditorState, Prec, RangeSet, StateEffect, StateField } from '@codemirror/state';
import type { Extension, Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, keymap } from '@codemirror/view';
import type { DecorationSet, KeyBinding } from '@codemirror/view';
import { Component } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import type { Board } from '../core/types';
import { toggleBox } from '../core/cards';
import { read, visible } from '../core/live';
import type { Bit, Known } from '../core/live';
import { around, enter, indent, linkOver, wrap } from '../core/typing';
import type { Change } from '../core/typing';
import { webLink } from '../core/weblinks';
import { named } from './kit';
import type { LinkPicker, TypeBox } from './text';
import { openLink, parts, renderLine, renderMarkdown } from './text';

export interface LiveOptions {
	plugin: WorkAssistantPlugin;
	board: () => Board;
	/** The file links are read from. */
	from: () => string;
	/** Lives as long as the popup. Everything drawn here goes with it. */
	owner: Component;
	picker: LinkPicker;
	value: string;
	hint: string;
	/** The id of the word above the box, its name for screen readers. */
	label: string;
	onChange: (v: string) => void;
	/** A checkbox was ticked. The new text is in already. */
	onTick: () => void;
}
type Draw = (w: Bit, el: HTMLElement, view: EditorView) => void;

/** One drawn piece: a bullet, a box to tick, a link, a table. */
class Piece extends WidgetType {
	constructor(
		readonly bit: Bit,
		private tag: 'span' | 'div',
		private cls: string,
		private draw: Draw,
		private gone: (el: HTMLElement) => void,
	) {
		super();
	}
	/** The same piece in another place is the same piece, so it is not drawn again on every letter. */
	private get same(): string {
		const b = this.bit;
		return [b.k, this.cls, b.k === 'item' ? `${b.what}${b.on ? 1 : 0}` : b.k === 'chip' || b.k === 'draw' ? b.raw : b.k === 'link' ? `${b.name}|${b.href}` : ''].join('|');
	}
	override eq(x: Piece): boolean {
		return x.same === this.same;
	}
	override toDOM(view: EditorView): HTMLElement {
		const el = view.dom.doc.createElement(this.tag);
		el.className = this.cls;
		this.draw(this.bit, el, view);
		return el;
	}
	override destroy(el: HTMLElement): void {
		this.gone(el);
	}
	/** Links and boxes do their own thing. A click anywhere else puts the cursor there, and shows the text behind it. */
	override ignoreEvent(e: Event): boolean {
		return this.bit.k === 'chip' || this.bit.k === 'link' || !!(e.target as HTMLElement | null)?.closest?.('a, input, button, .internal-embed, .wa-chip');
	}
}
interface Seen {
	bits: Bit[];
	deco: DecorationSet;
	/** The start of a list item is one step for the cursor, and one Backspace. */
	whole: RangeSet<Decoration>;
	focus: boolean;
	/** The mouse is down. Nothing may move under it. */
	held: boolean;
}
const focusing = StateEffect.define<boolean>();
const holding = StateEffect.define<boolean>();

/** What is drawn for these pieces. The cursor only counts while you are in the box. */
export function paint(bits: Bit[], state: EditorState, focus: boolean, piece: (b: Bit, tag: 'span' | 'div', cls: string) => WidgetType): Pick<Seen, 'deco' | 'whole'> {
	const sel = state.selection.ranges;
	const touched = (a: number, z: number): boolean => focus && sel.some(r => r.from <= z && r.to >= a);
	const out: Range<Decoration>[] = [];
	const whole: Range<Decoration>[] = [];
	for (const b of visible(bits, touched)) {
		if (b.k === 'line') out.push(Decoration.line({ class: b.cls, attributes: b.depth === undefined ? {} : { style: `--wa-d:${b.depth}` } }).range(b.at));
		else if (b.k === 'mark') {
			if (b.to > b.from) out.push(Decoration.mark({ class: b.cls }).range(b.from, b.to));
		} else if (b.k === 'hide') {
			if (b.to > b.from) out.push(Decoration.replace({}).range(b.from, b.to));
		} else if (b.k === 'item') {
			if (b.from > b.at) out.push(Decoration.replace({}).range(b.at, b.from));
			if (b.what === 'number' || touched(b.at, b.to - 1)) out.push(Decoration.mark({ class: 'is-lead' }).range(b.from, b.to));
			else {
				out.push(Decoration.replace({ widget: piece(b, 'span', `is-lead is-${b.what}`) }).range(b.from, b.to));
				whole.push(Decoration.mark({}).range(b.at, b.to));
			}
		} else if (b.k === 'draw') out.push(Decoration.replace({ widget: piece(b, b.block ? 'div' : 'span', 'is-drawn markdown-rendered'), block: b.block }).range(b.from, b.to));
		else out.push(Decoration.replace({ widget: piece(b, 'span', 'is-link') }).range(b.from, b.to));
	}
	return { deco: Decoration.set(out, true), whole: RangeSet.of(whole, true) };
}

export class LiveBox {
	readonly view: EditorView;
	constructor(
		parent: HTMLElement,
		private o: LiveOptions,
	) {
		const { owner, picker } = o;
		const box: TypeBox = {
			el: parent,
			text: () => {
				const { from, to } = this.view.state.selection.main;
				return { v: this.view.state.doc.toString(), a: from, z: to };
			},
			spot: pos => {
				const c = this.view.coordsAtPos(pos);
				const r = this.view.dom.getBoundingClientRect();
				return c ? { x: c.left, y: c.bottom } : { x: r.left, y: r.bottom };
			},
			put: (text, a, z) => {
				this.view.dispatch({ changes: { from: a, to: z, insert: text }, selection: { anchor: a + text.length }, userEvent: 'input.complete', scrollIntoView: true });
				this.view.focus();
			},
		};
		const change = (v: EditorView, c: Change | null): boolean => {
			if (!c) return false;
			v.dispatch({ changes: { from: c.from, to: c.to, insert: c.text }, selection: { anchor: c.a, head: c.z }, userEvent: 'input', scrollIntoView: true });
			return true;
		};
		const key = (k: string, fn: (s: string, a: number, z: number) => Change | null): KeyBinding => ({
			key: k,
			run: v => {
				const { from, to } = v.state.selection.main;
				return change(v, fn(v.state.doc.toString(), from, to));
			},
		});
		const ext: Extension[] = [
			this.looks(),
			history(),
			EditorView.lineWrapping,
			EditorView.contentAttributes.of({ ...(o.label ? { 'aria-labelledby': o.label } : {}), 'aria-placeholder': o.hint, 'aria-multiline': 'true', spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences' }),
			/* the pick list gets the keys first */
			Prec.highest(EditorView.domEventHandlers({ keydown: e => picker.key(box, e) })),
			Prec.high(
				keymap.of([
					key('Enter', (s, a, z) => (a === z ? enter(s, a) : null)),
					key('Tab', (s, a, z) => indent(s, a, z, false)),
					key('Shift-Tab', (s, a, z) => indent(s, a, z, true)),
					key('Mod-b', (s, a, z) => wrap(s, a, z, '**')),
					key('Mod-i', (s, a, z) => wrap(s, a, z, '*')),
				]),
			),
			/* Mod + Enter saves the card */
			keymap.of([...defaultKeymap.filter(k => k.key !== 'Mod-Enter'), ...historyKeymap]),
			EditorView.inputHandler.of((v, from, to, text) => from !== to && change(v, around(v.state.doc.toString(), from, to, text))),
			EditorView.domEventHandlers({
				paste: (e, v) => {
					const { from, to } = v.state.selection.main;
					return change(v, linkOver(v.state.doc.toString(), from, to, e.clipboardData?.getData('text/plain') ?? ''));
				},
				blur: () => picker.left(box),
				mousedown: (e, v) => {
					if (e.button !== 0) return;
					v.dispatch({ effects: holding.of(true) });
					v.dom.win.addEventListener('mouseup', () => v.dom.isConnected && v.dispatch({ effects: holding.of(false) }), { once: true });
				},
			}),
			EditorView.updateListener.of(u => {
				if (u.docChanged) {
					o.onChange(u.state.doc.toString());
					empty();
				}
				/* after the editor is done with this change: the list asks where the cursor is on screen */
				if (u.docChanged || u.transactions.some(t => t.isUserEvent('select.pointer'))) window.setTimeout(() => this.view.dom.isConnected && this.view.hasFocus && picker.update(box), 0);
			}),
		];
		this.view = new EditorView({ parent, state: EditorState.create({ doc: o.value, extensions: ext }) });
		/* the hint lies behind the text, not in it: in it, the cursor gets as tall as all its lines */
		const hint = parent.createDiv({ cls: 'wa-live-hint', text: o.hint, attr: { 'aria-hidden': 'true' } });
		const empty = () => hint.toggle(!this.view.state.doc.length);
		empty();
		/* a long hint makes the box taller than its text. a click there counts too */
		parent.addEventListener('click', e => !this.view.contentDOM.contains(e.target as Node) && !this.view.hasFocus && this.view.focus());
		owner.register(() => this.view.destroy());
	}
	focus(): void {
		this.view.focus();
	}

	/* ---------------- what it looks like */
	private looks(): Extension {
		const { plugin } = this.o;
		const know: Known = {
			named: line => {
				let n = 0;
				return parts(plugin, line, this.o.board()).flatMap(p => {
					const from = n;
					n += 'text' in p ? p.text.length : p.raw.length;
					return 'text' in p ? [] : [[from, n] as [number, number]];
				});
			},
			web: u => !!webLink(u),
		};
		const piece = this.pieces();
		const look = (bits: Bit[], s: EditorState, focus: boolean, held: boolean): Seen => ({ bits, focus, held, ...paint(bits, s, focus, piece) });
		const fresh = (s: EditorState, focus: boolean, held: boolean): Seen => {
			try {
				return look(read(s.doc.toString(), know), s, focus, held);
			} catch (e) {
				/* then you see the plain text, and can go on typing */
				console.error('Work Assistant: could not draw this text', e);
				return { bits: [], deco: Decoration.none, whole: Decoration.none, focus, held };
			}
		};
		const field = StateField.define<Seen>({
			create: s => fresh(s, false, false),
			update: (was, tr) => {
				let { focus, held } = was;
				for (const e of tr.effects) {
					if (e.is(focusing)) focus = e.value;
					if (e.is(holding)) held = e.value;
				}
				if (tr.docChanged) return fresh(tr.state, focus, held);
				if (held) return { ...was, focus, held };
				if (!tr.selection && focus === was.focus && held === was.held) return was;
				return look(was.bits, tr.state, focus, held);
			},
			provide: f => [EditorView.decorations.from(f, v => v.deco), EditorView.atomicRanges.of(v => v.state.field(f).whole)],
		});
		return [field, EditorView.focusChangeEffect.of((_, on) => focusing.of(on))];
	}
	private pieces(): (b: Bit, tag: 'span' | 'div', cls: string) => WidgetType {
		const { plugin, owner } = this.o;
		const mine = new WeakMap<HTMLElement, Component>();
		const draw: Draw = (b, el, view) => {
			if (b.k === 'item' && b.what === 'box') {
				const c = named(el.createEl('input', { type: 'checkbox', cls: 'task-list-item-checkbox', attr: { tabindex: '-1' } }), 'Done');
				c.checked = b.on;
				c.addEventListener('mousedown', e => e.preventDefault());
				c.addEventListener('click', e => {
					e.preventDefault();
					const line = view.state.doc.lineAt(view.posAtDOM(el));
					const at = line.from + line.text.indexOf('[') + 1;
					view.dispatch({ changes: { from: at, to: at + 1, insert: b.on ? ' ' : 'x' }, userEvent: 'input' });
					this.o.onTick();
				});
			} else if (b.k === 'chip') renderLine(plugin, el, b.raw, this.o.board(), this.o.from());
			else if (b.k === 'link') {
				const out = /^[a-z][a-z\d+.-]*:/i.test(b.href);
				const a = el.createEl('a', { cls: out ? 'external-link' : 'internal-link', text: b.name, href: b.href, attr: out ? { rel: 'noopener noreferrer', target: '_blank' } : {} });
				if (out) return;
				const to = decode(b.href).replace(/\.md(?=#|$)/, '');
				a.addEventListener('click', e => {
					e.preventDefault();
					openLink(plugin, to, this.o.from());
				});
				plugin.hoverPreview(a, to, this.o.from());
			} else if (b.k === 'draw') {
				const c = owner.addChild(new Component());
				mine.set(el, c);
				void renderMarkdown(plugin, el, b.raw, this.o.board(), this.o.from(), c, n => {
					const from = view.posAtDOM(el);
					view.dispatch({ changes: { from, to: from + b.raw.length, insert: toggleBox(b.raw, n) }, userEvent: 'input' });
					this.o.onTick();
				})
					.catch(() => el.setText(b.raw))
					.then(() => view.requestMeasure());
			}
		};
		const gone = (el: HTMLElement) => {
			const c = mine.get(el);
			if (c) owner.removeChild(c);
		};
		return (b, tag, cls) => new Piece(b, tag, cls, draw, gone);
	}
}
function decode(s: string): string {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
}
