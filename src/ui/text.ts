/* Showing a card's text: short lines with links on a card, full markdown in the editor, and the pick list you get
   when you type [[ or @. */
import { Component, MarkdownRenderer, Platform } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import type { Board, Card, Person } from '../core/types';
import { colName } from '../core/types';
import type { Part } from '../core/links';
import { LINK_KEYS, linkName, linkParts, partName } from '../core/links';
import { URL_RE, isBare, obsidianNote, trimUrl, webLink } from '../core/weblinks';
import { boxes, isArchived } from '../core/cards';
import type { Change } from '../core/typing';
import { CHIP, around, enter, indent, linkOver, wrap } from '../core/typing';
import { BIBLE_ICON, hint, icon } from './kit';
import { room } from './phone';

export const parts = (plugin: WorkAssistantPlugin, s: string, b: Board): Part[] =>
	linkParts(
		s,
		b,
		ref => plugin.store.find(ref, b.id),
		id => {
			const t = plugin.store.cards.get(id);
			return t && t.board === b.id ? t : null;
		},
	);
/** Text with links as plain words. */
export const plain = (plugin: WorkAssistantPlugin, s: string, b: Board): string => parts(plugin, s, b).map(partName).join('');
/** The link to a card, the way it is written in a file. The shortest one that can't mean another note. */
export const cardLink = (plugin: WorkAssistantPlugin, t: Card): string => {
	const f = plugin.app.vault.getFileByPath(t.path);
	const to = f ? plugin.app.metadataCache.fileToLinktext(f, '', true) : (t.path.split('/').pop() ?? '').replace(/\.md$/, '');
	return `[[${to}|${linkName(t.title)}]]`;
};

const stop = (e: Event) => e.stopPropagation();
function chip(parent: HTMLElement, cls: string, ic: string, text: string, tip: string, go: (e: MouseEvent) => void): HTMLElement {
	const a = parent.createEl('a', { cls: `wa-chip ${cls}`, attr: { role: 'link', tabindex: '0' } });
	if (ic) icon(a, ic);
	a.createSpan({ text });
	hint(a, tip);
	a.addEventListener('click', e => {
		e.preventDefault();
		e.stopPropagation();
		go(e);
	});
	a.addEventListener('keydown', e => {
		if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return;
		e.preventDefault();
		e.stopPropagation();
		a.click();
	});
	a.addEventListener('pointerdown', stop);
	return a;
}
export function cardChip(plugin: WorkAssistantPlugin, parent: HTMLElement, t: Card): HTMLElement {
	const done = t.status === 'done';
	const a = chip(parent, done ? 'is-done' : '', done ? 'check' : 'square-kanban', t.title, `Open this card. It is in ${colName(t.status)}`, () => plugin.openCard(t.id));
	plugin.hoverPreview(a, t.path);
	return a;
}
export const personChip = (plugin: WorkAssistantPlugin, parent: HTMLElement, b: Board, p: Person): HTMLElement =>
	chip(parent, 'is-person', 'user', p.name, p.role ? `${p.name}: ${p.role}` : `Open ${p.name}`, () => plugin.openPerson(b.id, p.id));
export function noteChip(plugin: WorkAssistantPlugin, parent: HTMLElement, link: string, name: string, from: string): HTMLElement {
	const there = !!plugin.app.metadataCache.getFirstLinkpathDest(link.split('#')[0] ?? link, from);
	const a = chip(parent, there ? 'is-note' : 'is-note is-new', 'file-text', name, there ? `Open the note ${link}` : `${link} is not a note yet. A click makes it`, () => void plugin.visit(link, from));
	plugin.hoverPreview(a, link, from);
	return a;
}
function webChip(plugin: WorkAssistantPlugin, parent: HTMLElement, raw: string): HTMLElement | null {
	const w = webLink(raw);
	if (!w) return null;
	/* a link to a note in this vault is a link like any other. Another vault goes through Obsidian's own address */
	const n = w.kind === 'obsidian' ? obsidianNote(w.href) : null;
	const { app } = plugin;
	if (n && (!n.vault || n.vault === app.vault.getName())) {
		const f = app.metadataCache.getFirstLinkpathDest(n.file.split('#')[0] ?? '', '');
		if (f) {
			const t = plugin.store.whatIs(f.path);
			const card = t?.kind === 'card' ? plugin.store.cards.get(t.id) : null;
			return card ? cardChip(plugin, parent, card) : noteChip(plugin, parent, n.file, w.name, '');
		}
	}
	const a = parent.createEl('a', { cls: `wa-chip is-web${w.kind ? ` wa-app-${w.kind}` : ''}`, href: w.href, attr: { rel: 'noopener noreferrer', target: '_blank' } });
	if (w.badge) a.createSpan({ cls: 'wa-badge', text: w.badge });
	else icon(a, w.kind === 'bible' ? BIBLE_ICON : w.kind === 'obsidian' ? 'gem' : 'link');
	a.createSpan({ text: w.name });
	hint(a, w.href);
	a.addEventListener('click', stop);
	a.addEventListener('pointerdown', stop);
	return a;
}
/** Opens a link inside the vault: cards and people open here, everything else as a note. */
export function openLink(plugin: WorkAssistantPlugin, link: string, from: string): void {
	const f = plugin.app.metadataCache.getFirstLinkpathDest(link.split('#')[0] ?? '', from);
	const what = f ? plugin.store.whatIs(f.path) : null;
	if (what?.kind === 'card') plugin.openCard(what.id);
	else if (what?.kind === 'person') plugin.openPerson(what.board, what.id);
	else void plugin.visit(link, from);
}
/** Text with its addresses as chips. */
function chipText(plugin: WorkAssistantPlugin, el: HTMLElement, s: string): void {
	let last = 0;
	for (const m of s.matchAll(new RegExp(URL_RE.source, 'gi'))) {
		const u = trimUrl(m[0]);
		el.appendText(s.slice(last, m.index));
		if (!webChip(plugin, el, u)) el.appendText(u);
		last = m.index + u.length;
	}
	el.appendText(s.slice(last));
}
/** Long addresses in drawn markdown become chips too. Code, links with a name of their own and embeds stay as they are. */
function chipLinks(plugin: WorkAssistantPlugin, el: HTMLElement): void {
	const skip = 'code, pre, .internal-embed, .math';
	el.querySelectorAll<HTMLElement>('a.external-link').forEach(a => {
		const href = a.getAttribute('href') ?? '';
		if (a.closest(skip) || a.childElementCount || !isBare(a.textContent ?? '', href)) return;
		const c = webChip(plugin, el, href);
		if (c) a.replaceWith(c);
	});
	const walk = el.doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
	const texts: Node[] = [];
	while (walk.nextNode()) texts.push(walk.currentNode);
	for (const n of texts) {
		const s = n.nodeValue ?? '';
		if (!/(https?|obsidian):\/\//i.test(s) || n.parentElement?.closest(`a, ${skip}`)) continue;
		const box = createSpan();
		chipText(plugin, box, s);
		n.parentNode?.replaceChild(box, n);
	}
}
/** One line of card text, with every link as a small chip. */
export function renderLine(plugin: WorkAssistantPlugin, el: HTMLElement, s: string, b: Board, from: string): void {
	for (const p of parts(plugin, s, b)) {
		if ('card' in p) cardChip(plugin, el, p.card);
		else if ('person' in p) personChip(plugin, el, b, p.person);
		else if ('note' in p) noteChip(plugin, el, p.note, p.name, from);
		else if ('gone' in p) el.createSpan({ cls: 'wa-gone', text: p.gone, attr: { 'aria-label': 'This card is not on this board any more' } });
		else chipText(plugin, el, p.text);
	}
}
/** Office, bible and Obsidian links from inside a card's notes, as chips on the card. */
export function linkChips(plugin: WorkAssistantPlugin, el: HTMLElement, t: Card): void {
	const seen = new Set<string>();
	for (const k of ['goal', 'done', 'review'] as const)
		for (const m of t[k].matchAll(new RegExp(URL_RE.source, 'gi'))) {
			const w = webLink(trimUrl(m[0]));
			if (w?.kind && seen.size < 4 && !seen.has(w.href)) {
				seen.add(w.href);
				webChip(plugin, el, w.href);
			}
		}
}
/** What to show on a card with no summary: the first lines of its notes, without the markdown marks. */
export const preview = (plugin: WorkAssistantPlugin, t: Card, b: Board): string =>
	plain(plugin, t.goal, b)
		.replace(URL_RE, '')
		.split(/\n+/)
		.map(l => l.replace(/^\s*(#{1,6}\s+|[-*+]\s+\[.\]\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/, '').replace(/\*\*|__|`|~~|==/g, '').trim())
		.filter(l => l && !/^(---+|```.*|%%.*)$/.test(l))
		.slice(0, 4)
		.join(' · ')
		.slice(0, 240);

/** Full markdown, drawn by Obsidian. Card links and people open here, other links open as notes. */
export async function renderMarkdown(
	plugin: WorkAssistantPlugin,
	el: HTMLElement,
	md: string,
	b: Board,
	from: string,
	owner: Component,
	onBox?: (n: number) => void,
): Promise<void> {
	const ready = parts(plugin, md, b)
		.map(p => ('text' in p || 'note' in p ? ('text' in p ? p.text : p.raw) : 'card' in p ? cardLink(plugin, p.card) : 'person' in p ? `[[${p.person.path.replace(/\.md$/, '')}|${linkName(p.person.name)}]]` : p.gone))
		.join('');
	const box = createDiv();
	await MarkdownRenderer.render(plugin.app, ready, box, from, owner);
	el.empty();
	el.append(...Array.from(box.childNodes));
	el.querySelectorAll<HTMLElement>('a.internal-link').forEach(a => {
		const href = a.dataset.href ?? a.getAttribute('href') ?? '';
		a.addEventListener('click', e => {
			e.preventDefault();
			e.stopPropagation();
			openLink(plugin, href, from);
		});
		a.toggleClass('is-unresolved', !plugin.app.metadataCache.getFirstLinkpathDest(href.split('#')[0] ?? '', from) && !href.startsWith('#'));
		plugin.hoverPreview(a, href, from);
	});
	chipLinks(plugin, el);
	el.querySelectorAll<HTMLInputElement>('input.task-list-item-checkbox').forEach((c, n) => {
		c.disabled = !onBox;
		c.addEventListener('click', e => {
			e.preventDefault();
			e.stopPropagation();
			onBox?.(n);
		});
	});
}
/** Are the drawn checkboxes the same ones we count? If not, ticking by number could hit the wrong line. */
export const boxesMatch = (el: HTMLElement, md: string): boolean => el.querySelectorAll('input.task-list-item-checkbox').length === boxes(md).length;

/** Cards on the board, and notes in the vault, that link to this card. */
export function backlinks(plugin: WorkAssistantPlugin, t: Card, b: Board): { cards: { card: Card; waits: boolean }[]; notes: string[] } {
	const hits = (x: Card, k: (typeof LINK_KEYS)[number]) => parts(plugin, x[k], b).some(p => 'card' in p && p.card.id === t.id);
	const cards = plugin.store
		.all(b.id)
		.filter(x => x.id !== t.id && LINK_KEYS.some(k => hits(x, k)))
		.map(card => ({ card, waits: card.status !== 'done' && hits(card, 'blockers') }));
	const notes = Object.entries(plugin.app.metadataCache.resolvedLinks)
		.filter(([p, to]) => to[t.path] && !plugin.store.owns(p))
		.map(([p]) => p);
	return { cards, notes };
}

/* ---------------- the pick list */
interface Pick {
	icon: string;
	text: string;
	note: string;
	put: string;
}
/** What the pick list needs from the thing you type in. A plain box and the live one both have it. */
export interface TypeBox {
	el: HTMLElement;
	text: () => { v: string; a: number; z: number };
	/** Where on screen a letter stands: its left edge, and the bottom of its line. */
	spot: (pos: number) => { x: number; y: number };
	put: (text: string, a: number, z: number) => void;
}
const plainBox = (box: HTMLInputElement | HTMLTextAreaElement): TypeBox => ({
	el: box,
	text: () => ({ v: box.value, a: box.selectionStart ?? 0, z: box.selectionEnd ?? 0 }),
	spot: pos => {
		const r = box.getBoundingClientRect();
		return { x: r.left, y: r.top + Math.min(caretTop(box, pos), r.height) };
	},
	put: (text, a, z) => insert(box, text, a, z),
});
/** Type [[ in a box and pick a card or a note, or @ and pick a person. In "blocked on", plain words find cards too. */
export class LinkPicker {
	private el: HTMLElement | null = null;
	private box: TypeBox | null = null;
	private items: Pick[] = [];
	private on = 0;
	private from = 0;
	private to = 0;

	constructor(
		private plugin: WorkAssistantPlugin,
		private board: () => Board | null,
		private self = '',
	) {}
	attach(box: HTMLInputElement | HTMLTextAreaElement, words = false): void {
		const me = plainBox(box);
		box.addEventListener('input', () => this.update(me, words));
		box.addEventListener('click', () => this.update(me, words));
		box.addEventListener('blur', () => this.left(me));
		box.addEventListener('keydown', e => {
			const k = e as KeyboardEvent;
			if (this.key(me, k)) {
				k.preventDefault();
				k.stopPropagation();
				return;
			}
			if (this.box === me && this.items.length) return;
			if (box.tagName === 'TEXTAREA' && (k.ctrlKey || k.metaKey) && !k.altKey && !k.shiftKey && (k.key === 'b' || k.key === 'i')) {
				k.preventDefault();
				k.stopPropagation();
				apply(box, wrap(box.value, box.selectionStart ?? 0, box.selectionEnd ?? 0, k.key === 'b' ? '**' : '*'));
				return;
			}
			if (box.tagName !== 'TEXTAREA' || k.isComposing || k.ctrlKey || k.metaKey || k.altKey) return;
			const [v, a, z] = [box.value, box.selectionStart ?? 0, box.selectionEnd ?? 0];
			const c =
				k.key === 'Enter' && !k.shiftKey && a === z ? enter(v, a)
				: k.key === 'Tab' ? indent(v, a, z, k.shiftKey)
				: around(v, a, z, k.key);
			if (!c) return;
			k.preventDefault();
			k.stopPropagation();
			apply(box, c);
		});
		if (box.tagName === 'TEXTAREA')
			box.addEventListener('paste', e => {
				const c = linkOver(box.value, box.selectionStart ?? 0, box.selectionEnd ?? 0, (e as ClipboardEvent).clipboardData?.getData('text/plain') ?? '');
				if (!c) return;
				e.preventDefault();
				apply(box, c);
			});
	}
	/** You left the box. A click on the list leaves it too, so that one gets its chance first. */
	left(box: TypeBox): void {
		window.setTimeout(() => this.box === box && this.hide(), 120);
	}
	/** Arrows, Enter and Tab while the list is open. True when the key was for the list. */
	key(box: TypeBox, k: KeyboardEvent): boolean {
		if (this.box !== box || !this.items.length || k.isComposing) return false;
		if (k.key === 'ArrowDown' || k.key === 'ArrowUp') {
			this.on = (this.on + (k.key === 'ArrowDown' ? 1 : -1) + this.items.length) % this.items.length;
			this.draw();
		} else if ((k.key === 'Enter' || k.key === 'Tab') && !k.ctrlKey && !k.metaKey && !k.shiftKey && this.on >= 0) this.pick(this.on);
		else return false;
		return true;
	}
	/** True when a list was open and is now closed. */
	hide(): boolean {
		const was = !!this.el;
		this.el?.remove();
		this.el = null;
		this.box = null;
		this.items = [];
		return was;
	}
	update(box: TypeBox, words = false): void {
		const b = this.board();
		const { v, a: pos, z: end } = box.text();
		if (!b || pos !== end) {
			this.hide();
			return;
		}
		const pre = v.slice(0, pos);
		let m = /\[\[([^[\]|\n]{0,80})$/.exec(pre);
		let items: Pick[] = [];
		let from = pos;
		let to = pos;
		let first = 0;
		if (m) {
			items = this.findLinks(m[1] ?? '', b, true);
			from = pos - m[0].length;
			if (v.slice(pos, pos + 2) === ']]') to = pos + 2;
		} else {
			m = /(^|[^\w.@/-])@([\w-]*)$/.exec(pre);
			if (m) {
				const q = (m[2] ?? '').toLowerCase();
				items = b.people
					.filter(p => !q || p.id.toLowerCase().startsWith(q) || p.name.toLowerCase().split(/\s+/).some(w => w.startsWith(q)))
					.slice(0, 7)
					.map(p => ({ icon: 'user', text: p.name, note: p.role, put: `@${p.id} ` }));
				from = pos - q.length - 1;
			} else if (words && /\S$/.test(pre)) {
				const ws = [...pre.matchAll(/\S+/g)];
				for (let n = Math.min(5, ws.length); n >= 1 && !items.length; n--) {
					const at = ws[ws.length - n]?.index ?? 0;
					const q = pre.slice(at);
					if (q.length < 3 || /[[\]|]/.test(q)) continue;
					items = this.findLinks(q, b, false);
					from = at;
				}
				first = -1;
			}
		}
		if (!items.length) {
			this.hide();
			return;
		}
		if (this.box !== box) this.hide();
		Object.assign(this, { box, items, from, to, on: first });
		this.draw();
	}
	private findLinks(query: string, b: Board, notes: boolean): Pick[] {
		const q = query.trim().toLowerCase();
		const score = (name: string, id = ''): number => {
			const n = name.toLowerCase();
			if (!q) return 1;
			if (id && id === q) return 100;
			if (n.startsWith(q)) return 80;
			if (` ${n}`.includes(` ${q}`)) return 70;
			const ws = n.split(/[^\p{L}\p{N}]+/u);
			if (q.split(/\s+/).every(x => ws.some(w => w.startsWith(x)))) return 60;
			return notes && n.includes(q) ? 40 : 0;
		};
		const store = this.plugin.store;
		const cards = store
			.all(b.id)
			.filter(t => t.id !== this.self)
			.map(t => ({ t, s: score(t.title, t.id) - (isArchived(t) ? 20 : t.status === 'done' ? 10 : 0) }))
			.filter(x => x.s > 0)
			.sort((x, y) => y.s - x.s || (y.t.updated ?? 0) - (x.t.updated ?? 0))
			.slice(0, notes ? 5 : 7)
			.map(({ t }) => ({ icon: t.status === 'done' ? 'check' : 'square-kanban', text: t.title, note: isArchived(t) ? 'Archive' : colName(t.status), put: cardLink(this.plugin, t) }));
		if (!notes) return cards;
		const app = this.plugin.app;
		const found = app.vault
			.getMarkdownFiles()
			.filter(f => !store.owns(f.path))
			.map(f => ({ f, s: score(f.basename) }))
			.filter(x => x.s > 0)
			.sort((x, y) => y.s - x.s || y.f.stat.mtime - x.f.stat.mtime)
			.slice(0, 6)
			.map(({ f }) => ({ icon: 'file-text', text: f.basename, note: f.parent && !f.parent.isRoot() ? f.parent.path : 'Note', put: `[[${app.metadataCache.fileToLinktext(f, '')}]]` }));
		return [...cards, ...found];
	}
	private draw(): void {
		const box = this.box;
		if (!box) return;
		const { win } = box.el;
		this.el ??= box.el.doc.body.createDiv({ cls: 'wa wa-pick suggestion-container', attr: { role: 'listbox' } });
		const el = this.el;
		el.empty();
		const list = el.createDiv({ cls: 'suggestion' });
		this.items.forEach((x, n) => {
			const d = list.createDiv({ cls: `suggestion-item wa-pick-item${n === this.on ? ' is-selected' : ''}`, attr: { role: 'option', 'aria-selected': String(n === this.on) } });
			icon(d, x.icon);
			d.createSpan({ cls: 'wa-pick-text', text: x.text });
			d.createSpan({ cls: 'wa-pick-note', text: x.note });
			d.addEventListener('mousedown', e => e.preventDefault());
			d.addEventListener('click', () => this.pick(n));
			if (n === this.on) d.scrollIntoView({ block: 'nearest' });
		});
		const { x: at, y } = box.spot(this.from);
		const w = Math.min(380, win.innerWidth - 16);
		const left = Math.max(8, Math.min(at, win.innerWidth - w - 8));
		if (Platform.isPhone) {
			/* the keyboard takes half the screen: use the bigger free side, and scroll the rest of the list */
			const see = room(win, win.innerHeight);
			const under = see.end - y - 12;
			const over = y - see.top - 76;
			el.setCssProps({ '--wa-w': `${w}px`, '--wa-max': `${Math.max(96, under, over)}px` });
			el.setCssProps({ '--wa-x': `${left}px`, '--wa-y': `${under >= over ? y + 4 : Math.max(8, y - el.offsetHeight - 26)}px` });
			return;
		}
		const below = y + el.offsetHeight + 8 < win.innerHeight;
		el.setCssProps({ '--wa-x': `${left}px`, '--wa-y': `${below ? y + 4 : Math.max(8, y - el.offsetHeight - 26)}px`, '--wa-w': `${w}px` });
	}
	private pick(n: number): void {
		const x = this.items[n];
		const box = this.box;
		if (!x || !box) return;
		const [a, z] = [this.from, this.to];
		this.hide();
		box.put(x.put, a, z);
	}
}
/** Puts text in a box the way typing does, so undo still works. */
export function insert(box: HTMLInputElement | HTMLTextAreaElement, text: string, a: number, z: number): void {
	box.focus({ preventScroll: true });
	box.setSelectionRange(a, z);
	/* the old command is the only one that keeps the box's own undo */
	if (box.doc.execCommand(text ? 'insertText' : 'delete', false, text)) return;
	box.setRangeText(text, a, z, 'end');
	box.dispatchEvent(new Event('input', { bubbles: true }));
}
const apply = (box: HTMLInputElement | HTMLTextAreaElement, c: Change): void => {
	insert(box, c.text, c.from, c.to);
	box.setSelectionRange(c.a, c.z);
};
/** The drawn letters before the place you clicked, and how high on screen that line is. Null when there is no text there. */
export function lettersBefore(el: HTMLElement, e: MouseEvent): { text: string; y: number } | null {
	const d = el.doc as Document & {
		caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
		caretRangeFromPoint?: (x: number, y: number) => Range | null;
	};
	const p = d.caretPositionFromPoint?.(e.clientX, e.clientY);
	const q = p ? null : d.caretRangeFromPoint?.(e.clientX, e.clientY);
	const node = p?.offsetNode ?? q?.startContainer;
	if (!node || !el.contains(node)) return null;
	const r = d.createRange();
	r.selectNodeContents(el);
	r.setEnd(node, p?.offset ?? q?.startOffset ?? 0);
	const f = r.cloneContents();
	f.querySelectorAll('.wa-chip').forEach(c => c.replaceWith(CHIP));
	r.collapse(false);
	const line = r.getBoundingClientRect();
	return { text: f.textContent ?? '', y: line.height ? (line.top + line.bottom) / 2 : e.clientY };
}
/** How far down inside a box a letter is, so the list opens at the cursor. */
export function caretTop(box: HTMLInputElement | HTMLTextAreaElement, pos: number): number {
	if (box.tagName !== 'TEXTAREA') return box.offsetHeight;
	const cs = box.win.getComputedStyle(box);
	const m = box.doc.body.createDiv({ cls: 'wa-mirror' });
	m.setCssProps({ '--wa-w': `${box.clientWidth}px`, '--wa-font': cs.font, '--wa-lh': cs.lineHeight, '--wa-pad': cs.padding });
	m.setText(box.value.slice(0, pos));
	const s = m.createSpan({ text: '\u200b' });
	const y = s.offsetTop + s.offsetHeight - box.scrollTop;
	m.remove();
	return Math.max(0, y);
}
