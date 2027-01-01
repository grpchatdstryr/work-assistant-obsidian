/* Tags: their look on a card, and the box where you add tags or people in the card editor. */
import { setTooltip } from 'obsidian';
import type { Board } from '../core/types';
import { icon } from './kit';

export const TAG_COLORS = ['red', 'orange', 'amber', 'yellow', 'lime', 'green', 'mint', 'teal', 'sky', 'blue', 'indigo', 'purple', 'plum', 'pink', 'brown', 'gray'];
/** A tag's look from Notebook Navigator. navigator.ts fills this in when that plugin is there. */
export interface NavLook {
	color: string;
	back: string;
	icon: string;
	/** The tag its color comes from, when that is one it is in. */
	via?: string;
}
export const tagLook: { from: (tag: string) => NavLook | null; parents: () => boolean } = { from: () => null, parents: () => false };
const both = (l: NavLook, color: string, icon: string): string => [l.color || l.back ? color : '', l.icon ? icon : ''].filter(Boolean).join(' and ');
/** Says which part of a tag's look another plugin sets, and when your own pick shows. Notebook Navigator is the only one we read. */
export const lookNote = (l: NavLook): string => {
	const two = !!(l.color || l.back) && !!l.icon;
	return `Notebook Navigator sets this tag's ${both(l, `color${l.via ? ` (from "${l.via}")` : ''}`, 'icon')}. Your own ${both(l, 'color', 'icon')} from here ${two ? 'show once you remove those' : 'shows once you remove that'} there.`;
};
/** What a card shows of a tag inside a tag: only its own name, "router" for "network/router", the way Notebook Navigator
    shows it in its list of files. Its setting to show the parents too is followed here as well. */
export const tagName = (tag: string): string => (tagLook.parents() ? tag : tag.split('/').filter(Boolean).pop() ?? tag);
/** The same where you pick one, with the whole name when the short one fits two tags, or when what you typed is in the rest of it. */
export const shortTag = (tag: string, all: Iterable<string>, q = ''): string => {
	const n = tagName(tag);
	return !n.includes(q.trim().toLowerCase()) || [...all].some(g => g !== tag && tagName(g) === n) ? tag : n;
};
/** With a click it is on a card. Without, it is where you pick or edit tags, and there the whole name counts. */
export function tagPill(parent: HTMLElement, tag: string, b: Board, onClick?: () => void, name = onClick ? tagName(tag) : tag): HTMLElement {
	const st = Object.hasOwn(b.tagStyle, tag) ? b.tagStyle[tag] : undefined;
	const color = st?.c && TAG_COLORS.includes(st.c) ? ` wa-c-${st.c}` : '';
	const nav = tagLook.from(tag);
	/* color and icon each on their own: what Notebook Navigator sets wins, and yours fills in the rest */
	const theirs = !!nav && !!(nav.color || nav.back);
	const p = parent.createSpan({ cls: `wa-pill wa-tag${theirs ? `${nav.color ? ' has-c' : ''}${nav.back ? ' has-b' : ''}` : color}` });
	if (theirs) p.setCssProps({ '--wa-nc': nav.color || 'inherit', '--wa-nb': nav.back || 'transparent' });
	if (nav?.icon) {
		const own = nav.icon.replace(/^emoji[-:]/, '');
		const i = icon(p, own);
		/* an icon from a pack we don't have stays empty. an emoji is its own picture */
		if (!i.childElementCount) {
			if (/\p{Extended_Pictographic}/u.test(own)) i.setText(own);
			else i.remove();
		}
	} else if (st?.i) icon(p, st.i);
	p.createSpan({ text: name });
	if (onClick) {
		p.addClass('is-click');
		setTooltip(p, [name === tag ? '' : tag, st?.d, nav ? `Its ${both(nav, 'color', 'icon')} ${theirs && nav.icon ? 'come' : 'comes'} from Notebook Navigator` : st?.d ? 'Click to change its look' : 'Click to change its color and icon'].filter(Boolean).join('. '));
		p.addEventListener('click', e => {
			e.stopPropagation();
			onClick();
		});
	} else if (name !== tag) setTooltip(p, tag);
	return p;
}
/** Tags on a board that fit what is typed, most used first. */
export const suggestTags = (counts: Map<string, number>, q: string, skip: string[]): string[] => {
	const k = q.trim().toLowerCase();
	return [...counts.keys()]
		.filter(g => !skip.includes(g) && (!k || g.includes(k)))
		.sort((a, c) => (k ? Number(c.startsWith(k)) - Number(a.startsWith(k)) : 0) || (counts.get(c) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(c))
		.slice(0, 8);
};

export interface ChipFieldOptions {
	values: string[];
	placeholder: string;
	name: string;
	clean: (v: string) => string;
	suggest: (q: string, have: string[]) => string[];
	/** The line that offers to make a new one, or '' when it exists. */
	fresh: (q: string) => string;
	draw?: (el: HTMLElement, v: string) => void;
	/** What a suggestion is called, when that is not what it adds. */
	label?: (v: string, q: string) => string;
	open?: (v: string) => void;
	onChange?: () => void;
	id?: string;
}
/** Pills you can take off, a box to add one, and suggestions while you type. Ported from Work Assistant's chipField. */
export class ChipField {
	private vals: string[];
	private box: HTMLElement;
	private input: HTMLInputElement;
	private list: HTMLElement;
	private opts: { v: string; label: string }[] = [];
	private on = -1;

	constructor(
		parent: HTMLElement,
		private o: ChipFieldOptions,
	) {
		this.vals = [...o.values];
		this.box = parent.createDiv({ cls: 'wa-chips' });
		this.input = this.box.createEl('input', { type: 'text', placeholder: o.placeholder, attr: { autocomplete: 'off', maxlength: '80' } });
		if (o.id) this.input.id = o.id;
		this.list = parent.createDiv({ cls: 'wa-options' });
		this.box.addEventListener('click', e => e.target === this.box && this.input.focus());
		this.input.addEventListener('focus', () => this.suggest());
		this.input.addEventListener('input', () => {
			if (this.input.value.includes(',')) {
				const p = this.input.value.split(',');
				this.input.value = p.pop() ?? '';
				p.forEach(v => this.add(v));
			}
			this.suggest();
		});
		this.input.addEventListener('blur', () =>
			window.setTimeout(() => {
				if (!this.input.isConnected || this.input.doc.activeElement === this.input) return;
				this.commit();
				this.list.empty();
			}, 150),
		);
		this.input.addEventListener('keydown', e => this.key(e));
		this.draw();
	}
	/** What is picked, and what is still typed in the box. */
	all(half = true): string[] {
		if (!half) return [...this.vals];
		const typed = this.o.clean(this.best());
		return typed && !this.has(typed) ? [...this.vals, typed] : [...this.vals];
	}
	add(v: string): void {
		const x = this.o.clean(v);
		if (!x || this.has(x)) return;
		this.vals.push(x);
		this.draw();
		this.o.onChange?.();
	}
	private has(v: string): boolean {
		return this.vals.some(x => x.toLowerCase() === v.toLowerCase());
	}
	private remove(v: string): void {
		this.vals = this.vals.filter(x => x !== v);
		this.draw();
		this.o.onChange?.();
	}
	private draw(): void {
		this.box.querySelectorAll('.wa-chipv').forEach(x => x.remove());
		for (const v of this.vals) {
			const c = createSpan({ cls: `wa-chipv is-${this.o.name}` });
			const n = c.createEl('button', { cls: 'wa-chipv-name', attr: { type: 'button' } });
			if (this.o.draw) this.o.draw(n, v);
			else n.setText(v);
			n.addEventListener('click', () => (this.o.open ? this.o.open(v) : this.input.focus()));
			const x = c.createEl('button', { cls: 'wa-chipv-x', attr: { type: 'button', 'aria-label': `Remove ${v}` } });
			icon(x, 'x');
			x.addEventListener('click', () => {
				this.remove(v);
				this.input.focus();
			});
			this.box.insertBefore(c, this.input);
		}
	}
	private find(): void {
		const q = this.input.value.trim();
		const l = this.o.suggest(q, this.vals);
		this.opts = l.map(v => ({ v, label: this.o.label?.(v, q) ?? v }));
		const n = q ? this.o.fresh(q) : '';
		if (n) this.opts.push({ v: q, label: n });
		if (!q) {
			this.on = -1;
			return;
		}
		const k = q.toLowerCase();
		let i = l.findIndex(v => v.toLowerCase() === k);
		if (i < 0) i = l.findIndex(v => v.toLowerCase().startsWith(k));
		if (i < 0) i = l.findIndex(v => v.toLowerCase().split(/[\s\-_/]+/).some(w => w.startsWith(k)));
		this.on = i >= 0 ? i : n ? this.opts.length - 1 : -1;
	}
	private suggest(): void {
		this.find();
		this.paint();
	}
	private paint(): void {
		this.list.empty();
		this.opts.forEach((x, i) => {
			const b = this.list.createEl('button', { cls: `wa-option${i === this.on ? ' is-on' : ''}`, text: x.label, attr: { type: 'button', tabindex: '-1' } });
			if (x.label.length < x.v.length) setTooltip(b, x.v);
			b.addEventListener('mousedown', e => e.preventDefault());
			b.addEventListener('click', () => {
				this.input.value = '';
				this.add(x.v);
				this.input.focus();
				this.suggest();
			});
		});
	}
	private best(): string {
		const q = this.input.value.trim();
		if (!q) return '';
		this.find();
		return this.opts[this.on]?.v ?? q;
	}
	private commit(): void {
		const v = this.best();
		this.input.value = '';
		if (v) this.add(v);
	}
	private key(e: KeyboardEvent): void {
		if (e.isComposing || e.ctrlKey || e.metaKey) return;
		const q = this.input.value.trim();
		if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && this.opts.length) {
			this.on = e.key === 'ArrowDown' ? (this.on + 1) % this.opts.length : this.on <= 0 ? this.opts.length - 1 : this.on - 1;
			this.paint();
		} else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && (q || (e.key === 'Enter' && this.on >= 0))) {
			const v = this.opts[this.on]?.v ?? q;
			this.input.value = '';
			this.add(v);
			this.suggest();
		} else if (e.key === 'Backspace' && !this.input.value && this.vals.length) {
			this.remove(this.vals[this.vals.length - 1] ?? '');
			this.suggest();
			return;
		} else return;
		e.preventDefault();
		e.stopPropagation();
	}
}
