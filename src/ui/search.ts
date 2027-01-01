/* The search box on the board. Plain words search the cards. Pick a filter and it becomes a pill. Ported from
   Work Assistant's smart search. */
import { Platform } from 'obsidian';
import type { Filters, SavedSearch } from '../core/types';
import { hasFilters, noFilters } from '../core/types';
import { FILTER_NAMES, FILTER_VALUES, filterLabel } from '../core/cards';
import { button, icon } from './kit';
import { ownSwipe } from './phone';

type Key = 't' | 'p' | 'e' | 'd';
type Item = { kind: 'filter'; k: Key; v: string; label: string; group: string } | { kind: 'saved'; s: SavedSearch; label: string; group: string } | { kind: 'save'; label: string; group: string };
export interface SearchHost {
	filters: Filters;
	tags: () => string[];
	saved: () => SavedSearch[];
	save: (name: string) => void;
	forget: (id: string) => void;
	changed: () => void;
}
const KEYS: Key[] = ['t', 'p', 'e', 'd'];

export class SearchBox {
	readonly el: HTMLElement;
	readonly input: HTMLInputElement;
	private pills: HTMLElement;
	private list: HTMLElement;
	private clear: HTMLElement;
	private items: Item[] = [];
	private on = -1;

	constructor(
		parent: HTMLElement,
		private host: SearchHost,
	) {
		this.el = parent.createDiv({ cls: 'wa-search' });
		icon(this.el, 'search');
		this.pills = this.el.createDiv({ cls: 'wa-search-pills' });
		this.input = this.el.createEl('input', { type: 'text', placeholder: 'Search or filter', attr: { autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'false' } });
		this.clear = button(this.el, { icon: 'x', kind: 'icon', label: 'Clear search and filters', onClick: () => this.reset() });
		this.list = this.el.createDiv({ cls: 'wa-search-list', attr: { role: 'listbox' } });
		this.list.hide();
		this.el.addEventListener('click', e => e.target === this.el && this.input.focus());
		/* these move sideways themselves: a long row of filters, and the cursor while you type */
		if (Platform.isPhone) {
			ownSwipe(this.pills);
			this.input.addEventListener('focus', () => ownSwipe(this.input));
			this.input.addEventListener('blur', () => ownSwipe(this.input, false));
		}
		this.input.addEventListener('focus', () => this.open());
		this.input.addEventListener('input', () => {
			this.f.q = this.input.value;
			this.host.changed();
			this.open();
		});
		this.input.addEventListener('blur', () => window.setTimeout(() => this.input.doc.activeElement !== this.input && this.shut(), 150));
		this.input.addEventListener('keydown', e => this.key(e));
		this.list.addEventListener('mousedown', e => e.preventDefault());
	}
	private get f(): Filters {
		return this.host.filters;
	}
	draw(): void {
		if (this.input.value !== this.f.q) this.input.value = this.f.q;
		this.clear.toggle(hasFilters(this.f));
		this.pills.empty();
		for (const k of KEYS) {
			if (!this.f[k]) continue;
			const p = this.pills.createSpan({ cls: 'wa-pill is-filter', text: filterLabel(k, this.f[k]) });
			button(p, {
				icon: 'x',
				cls: 'wa-chipv-x',
				label: `Remove the ${FILTER_NAMES[k]} filter`,
				onClick: () => {
					this.f[k] = '';
					this.host.changed();
					this.input.focus();
				},
			});
		}
	}
	reset(): void {
		Object.assign(this.f, noFilters());
		this.input.value = '';
		this.host.changed();
		this.input.focus();
	}
	private word(): { word: string; from: number; to: number } {
		const to = this.input.selectionStart ?? this.input.value.length;
		const word = /(\S*)$/.exec(this.input.value.slice(0, to))?.[1] ?? '';
		return { word, from: to - word.length, to };
	}
	private find(raw: string): Item[] {
		const w = raw.toLowerCase();
		const item = (k: Key, v: string, group: string = FILTER_NAMES[k]): Item => ({ kind: 'filter', k, v, label: filterLabel(k, v), group });
		if (!w) {
			const l: Item[] = this.host.saved().map(s => ({ kind: 'saved', s, label: s.name, group: 'Saved' }));
			const first: [Key, string][] = [['d', 'today'], ['p', 'high'], ['e', 'low'], ['e', 'easy'], ['d', 'overdue']];
			first.forEach(([k, v]) => l.push(item(k, v, 'Try')));
			if (hasFilters(this.f)) l.push({ kind: 'save', label: 'Save this search', group: 'Saved' });
			return l;
		}
		const m = /^(tag|energy|priority|due):(.*)$/.exec(w);
		const all = [...this.host.tags().map(t => item('t', t)), ...(['p', 'e', 'd'] as const).flatMap(k => FILTER_VALUES[k].map(([v]) => item(k, v)))];
		return all
			.filter(x => {
				if (x.kind !== 'filter') return false;
				const l = x.label.toLowerCase().replace('#', '');
				const name = FILTER_NAMES[x.k];
				return m ? name === m[1] && l.includes(m[2] ?? '') : name.startsWith(w) || l.startsWith(w.replace('#', '')) || (w.length > 2 && l.includes(w));
			})
			.slice(0, 12);
	}
	private open(): void {
		const { word } = this.word();
		this.items = this.find(word);
		this.on = word && this.items.length ? 0 : -1;
		this.paint();
	}
	private paint(): void {
		this.list.empty();
		this.list.toggle(this.items.length > 0);
		this.input.setAttribute('aria-expanded', String(this.items.length > 0));
		let group = '';
		this.items.forEach((x, n) => {
			if (x.group !== group && !['tag', 'priority', 'energy', 'due'].includes(x.group)) this.list.createDiv({ cls: 'wa-search-group', text: x.group });
			group = x.group;
			const d = this.list.createDiv({ cls: `suggestion-item${n === this.on ? ' is-selected' : ''}`, attr: { role: 'option', 'aria-selected': String(n === this.on) } });
			d.createSpan({ text: x.label });
			if (x.kind === 'filter') d.createEl('small', { text: FILTER_NAMES[x.k] });
			if (x.kind === 'saved')
				button(d, {
					icon: 'x',
					kind: 'icon',
					label: `Delete the saved search ${x.label}`,
					onClick: e => {
						e.stopPropagation();
						this.host.forget(x.s.id);
						this.shut();
					},
				});
			d.addEventListener('click', () => this.pick(n));
			if (n === this.on) d.scrollIntoView({ block: 'nearest' });
		});
	}
	private shut(): void {
		this.items = [];
		this.on = -1;
		this.list.hide();
		this.input.setAttribute('aria-expanded', 'false');
	}
	private pick(n: number): void {
		const x = this.items[n];
		if (!x) return;
		if (x.kind === 'filter') {
			const { from, to } = this.word();
			const v = this.input.value;
			this.input.value = (v.slice(0, from) + v.slice(to)).replace(/\s{2,}/g, ' ').trimStart();
			this.f[x.k] = x.v;
			this.f.q = this.input.value;
			this.host.changed();
			this.open();
			return;
		}
		if (x.kind === 'saved') Object.assign(this.f, noFilters(), Object.fromEntries(Object.entries(x.s.f).filter(([k, v]) => k in this.f && typeof v === 'string')));
		else {
			const name = [...KEYS.filter(k => this.f[k]).map(k => filterLabel(k, this.f[k])), this.f.q.trim() ? `"${this.f.q.trim()}"` : ''].filter(Boolean).join(' · ');
			this.host.save(name.slice(0, 60));
		}
		this.host.changed();
		this.shut();
	}
	private key(e: KeyboardEvent): void {
		if (e.isComposing) return;
		const n = this.items.length;
		if (e.key === 'ArrowDown' && n) {
			this.on = (this.on + 1) % n;
			this.paint();
		} else if (e.key === 'ArrowUp' && n) {
			this.on = this.on <= 0 ? n - 1 : this.on - 1;
			this.paint();
		} else if (e.key === 'Enter') {
			if (n && this.on >= 0) this.pick(this.on);
			else this.shut();
		} else if (e.key === 'Backspace' && !this.input.value && KEYS.some(k => this.f[k])) {
			const last = KEYS.filter(k => this.f[k]).pop();
			if (last) this.f[last] = '';
			this.host.changed();
			this.open();
		} else if (e.key === 'Escape') {
			if (n && hasFilters(this.f)) this.shut();
			else {
				if (hasFilters(this.f)) this.reset();
				this.shut();
				this.input.blur();
			}
		} else return;
		e.preventDefault();
		e.stopPropagation();
	}
}
