/* How a card looks, on the board and on the today list. */
import { Keymap, setTooltip } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import type { Board, Card, Status } from '../core/types';
import { colName } from '../core/types';
import { AI_ROLES, createdDay, dueText, hasDone, holder, isLater, isLow, isMed, isOverdue, isStale, isTmr, progress, took } from '../core/cards';
import { ago, fmtDate, fmtDue, pd } from '../core/dates';
import { URL_RE } from '../core/weblinks';
import { peopleIn, withNamed } from '../core/links';
import { button, hint, icon, inBox, named, pill, toast } from './kit';
import { LinkPicker, linkChips, parts, plain, preview, renderLine } from './text';
import { tagLook, tagName, tagPill } from './tags';
import { ENERGY } from './editor';

/** What each card on screen was drawn from. */
const drawn = new WeakMap<HTMLElement, string>();
/** Changes when anything drawn on the card changes, so cards that stay the same are not drawn again. */
export const cardKey = (plugin: WorkAssistantPlugin, t: Card, b: Board, today: boolean, day: string): string =>
	[
		JSON.stringify(t), today, day, isStale(t), isOverdue(t), t.tags.map(g => JSON.stringify([b.tagStyle[g] ?? '', tagLook.from(g), tagName(g)])).join(), t.people.map(k => b.people.find(p => p.id === k)?.name ?? '').join(),
		/* names of cards and people linked in the text live elsewhere */
		plain(plugin, `${t.summary}\n${t.next}\n${t.blockers}\n${t.summary ? '' : t.goal}`, b),
	].join('|');

const tone = (t: Card): string => `${t.high ? 'is-high' : isMed(t) ? 'is-med' : isLow(t) ? 'is-low' : ''}${isLater(t) ? ' is-later' : isStale(t) ? ' is-stale' : ''}${t.status === 'done' ? ' is-done' : ''}`;
const bare = (s: string): string => s.replace(URL_RE, m => (m.startsWith('obsidian:') ? '' : m)).replace(/\s{2,}/g, ' ').trim();
const facts = (t: Card): string => {
	const c = createdDay(t);
	return [c ? `Created ${fmtDate(c)}` : '', t.updated ? `updated ${ago(t.updated)}` : '', t.due ? `due ${fmtDue(t.due)}` : ''].filter(Boolean).join(' · ');
};
function energyPill(el: HTMLElement, t: Card): void {
	const e = ENERGY.find(x => x[0] === t.energy);
	if (!e) return;
	const p = pill(el, '', 'is-energy', 'The energy it takes');
	icon(p, e[2]);
	p.createSpan({ text: e[0] === 'easy' ? 'Super easy' : `${e[1]} energy` });
}

/** `box` puts the checkbox of a today card in front of the title, for a card in a note. */
export function drawCard(plugin: WorkAssistantPlugin, t: Card, b: Board, today: boolean, box = false): HTMLElement {
	const el = createEl('li', { cls: `wa-card ${tone(t)}`, attr: { tabindex: '0', 'data-id': t.id } });
	named(el, `${t.title}, ${colName(t.status)}`, el);
	hint(el, facts(t), { delay: 900 });
	const top = el.createDiv({ cls: 'wa-pills' });
	if (t.high) pill(top, 'High', 'is-high');
	else if (isMed(t)) pill(top, 'Medium', 'is-med');
	else if (isLow(t)) pill(top, 'Low', 'is-low');
	const pr = progress(t);
	if (pr) pill(top, `${pr.done}/${pr.all}`, `is-boxes${pr.done === pr.all ? ' is-all' : ''}`, `Checklist: ${pr.done} of ${pr.all} done`);
	if (hasDone(t)) pill(top, `Done ${fmtDate(new Date(t.doneAt ?? 0))}${took(t) ? ` · ${took(t)}` : ''}`);
	else if (pd(t.due)) pill(top, dueText(t).replace(/^./, c => c.toUpperCase()), `is-due${isOverdue(t) ? ' is-over' : ''}`);
	const h = t.status === 'done' ? '' : holder(t);
	if (h === 'you') pill(top, 'Needs you', 'is-you', 'The next move is yours');
	else if (h) pill(top, AI_ROLES.includes(h) ? `With the ${h}` : `With ${h}`, '', 'Who has this card now');
	if (today) pill(top, 'Today', 'is-today');
	else if (isTmr(t)) pill(top, 'Tomorrow', 'is-tmr', 'Moves to today tomorrow morning');
	if (isLater(t)) pill(top, 'Later', 'is-later', 'Not now. You marked it later');
	else if (isStale(t)) pill(top, 'Stale', 'is-stale', t.staleMark ? 'You marked this stale' : 'Not changed in 7 days or more');
	energyPill(top, t);
	if (!top.childElementCount) top.remove();
	const head = box ? el.createDiv({ cls: 'wa-today-head' }) : el;
	if (box) tick(plugin, head, t);
	head.createDiv({ cls: 'wa-card-title', text: bare(t.title) || t.title });
	if (bare(t.summary)) renderLine(plugin, el.createEl('p', { cls: 'wa-sum' }), bare(t.summary), b, t.path);
	else {
		const p = preview(plugin, t, b);
		if (p) el.createEl('p', { cls: 'wa-sum is-preview', text: p });
	}
	if (t.status !== 'done') nextLine(plugin, el, t, b);
	if (t.blockers) {
		const p = el.createEl('p', { cls: 'wa-blocked', text: 'Blocked: ' });
		renderLine(plugin, p, t.blockers, b, t.path);
	}
	const chips = el.createDiv({ cls: 'wa-pills' });
	linkChips(plugin, chips, t);
	if (!chips.childElementCount) chips.remove();
	if (t.tags.length || t.people.length) {
		const m = el.createDiv({ cls: 'wa-pills' });
		for (const g of t.tags) tagPill(m, g, b, () => plugin.openTags(g));
		for (const k of t.people.slice(0, 3)) {
			const p = b.people.find(x => x.id === k);
			const x = pill(m, '', `is-person${p ? ' is-click' : ''}`, p?.role ? `${p.name}: ${p.role}` : (p?.name ?? k));
			icon(x, 'user');
			x.createSpan({ text: (p?.name ?? k).split(/\s+/)[0] ?? k });
			if (p)
				x.addEventListener('click', e => {
					e.stopPropagation();
					if (!plugin.drag.quiet) plugin.openPerson(b.id, p.id);
				});
		}
		if (t.people.length > 3) pill(m, `+${t.people.length - 3}`, 'is-person');
	}
	wire(plugin, el, t.id, b.id, 'board');
	plugin.hoverPreview(el, t.path, '', false);
	return el;
}
/** Opening, menus and keys, the same for a card and a today item. */
function wire(plugin: WorkAssistantPlugin, el: HTMLElement, id: string, bid: string, from: 'board' | 'today'): void {
	plugin.drag.source(el, id, bid, from);
	const open = (e: MouseEvent | KeyboardEvent) => {
		const t = plugin.store.cards.get(id);
		if (t && Keymap.isModEvent(e)) void plugin.openNote(t.path, true, false);
		else plugin.openCard(id);
	};
	el.addEventListener('click', e => {
		if (plugin.drag.quiet || inBox(e.target) || (e.target as HTMLElement).closest('button, label')) return;
		open(e);
	});
	/* the middle button opens a new tab, like on a file or a link */
	el.addEventListener('mousedown', e => e.button === 1 && e.preventDefault());
	el.addEventListener('auxclick', e => {
		const t = plugin.store.cards.get(id);
		if (e.button !== 1 || !t || e.defaultPrevented || inBox(e.target) || (e.target as HTMLElement).closest('a, .wa-chip')) return;
		e.preventDefault();
		void plugin.openNote(t.path, true, false);
	});
	el.addEventListener('contextmenu', e => {
		if (inBox(e.target)) return;
		e.preventDefault();
		if (!plugin.drag.active) plugin.cardMenu(id).showAtMouseEvent(e);
	});
	el.addEventListener('pointerenter', e => {
		if (e.pointerType !== 'mouse') return;
		plugin.hovered = id;
		plugin.hoveredAt = Date.now();
	});
	el.addEventListener('pointerleave', () => plugin.hovered === id && (plugin.hovered = ''));
	el.addEventListener('keydown', e => {
		if (e.target !== el) return;
		if (e.key === 'Enter' || e.key === ' ') open(e);
		else if (from === 'board' && e.altKey && e.key.startsWith('Arrow')) {
			plugin.refocus = id;
			void plugin.act.nudge(id, e.key.slice(5).toLowerCase() as 'up');
		} else return;
		e.preventDefault();
		e.stopPropagation();
	});
}
/** The next step: read it on the card, click it to change it. */
function nextLine(plugin: WorkAssistantPlugin, el: HTMLElement, t: Card, b: Board): void {
	const p = el.createDiv({ cls: `wa-next${t.next ? '' : ' is-none'}` });
	icon(p, 'arrow-right');
	const s = p.createSpan({ cls: 'wa-next-text' });
	if (t.next) renderLine(plugin, s, bare(t.next) || t.next, b, t.path);
	else {
		s.setText('Add a next step');
		setTooltip(p, 'Add a next step');
	}
	p.addEventListener('click', e => {
		if (plugin.drag.quiet || inBox(e.target)) return;
		e.stopPropagation();
		editNext(plugin, p, t.id);
	});
}
export function editNext(plugin: WorkAssistantPlugin, p: HTMLElement, id: string): void {
	const t = plugin.store.cards.get(id);
	const b = t && plugin.store.boards.get(t.board);
	const card = p.closest<HTMLElement>('.wa-card');
	if (!t || !b || !card || card.dataset.editing) return;
	/* the board leaves a card alone while you type in it */
	card.dataset.editing = '1';
	p.empty();
	p.addClass('is-editing');
	icon(p, 'arrow-right');
	const i = p.createEl('input', { type: 'text', value: t.next, placeholder: "First tiny step, like 'open the file'", attr: { maxlength: '200' } });
	named(i, `Next step for ${t.title}`);
	const pick = new LinkPicker(plugin, () => b, id);
	pick.attach(i);
	let over = false;
	const end = (ok: boolean) => {
		if (over) return;
		over = true;
		pick.hide();
		delete card.dataset.editing;
		drawn.delete(card);
		const v = i.value.trim();
		const now = plugin.store.cards.get(id);
		if (!ok || !now || v === now.next) {
			plugin.redraw();
			return;
		}
		const was = now.next;
		const people = withNamed(b, now.people, peopleIn(parts(plugin, was, b)), peopleIn(parts(plugin, v, b)));
		void plugin.store
			.setCard(id, { next: v, ...(people.length === now.people.length ? {} : { people }) })
			.then(() => toast(v ? 'Next step saved' : 'Next step cleared', () => plugin.store.setCard(id, { next: was, people: now.people })))
			.catch(() => {});
	};
	i.addEventListener('keydown', e => {
		e.stopPropagation();
		if (e.isComposing) return;
		if (e.key === 'Enter') end(true);
		else if (e.key === 'Escape') end(false);
		else return;
		e.preventDefault();
	});
	i.addEventListener('blur', () => window.setTimeout(() => i.doc.activeElement !== i && end(true), 150));
	i.focus();
	i.select();
}

/** Where a card was before you ticked it off, so taking the tick away puts it back there. */
const before = new Map<string, Status>();
/** The box in front of a today card: done with one click, like a task in a note. */
function tick(plugin: WorkAssistantPlugin, parent: HTMLElement, t: Card): void {
	const l = parent.createEl('label', { cls: 'wa-tick' });
	const c = named(l.createEl('input', { type: 'checkbox', cls: 'task-list-item-checkbox' }), `Done: ${t.title}`);
	c.checked = t.status === 'done';
	setTooltip(l, c.checked ? 'Not done after all' : 'Mark as done');
	c.addEventListener('change', () => {
		if (c.checked) before.set(t.id, t.status);
		/* could not be saved? then the box says how it really is */
		void plugin.act.move(t.id, c.checked ? 'done' : (before.get(t.id) ?? 'progress')).then(() => (c.checked = plugin.store.cards.get(t.id)?.status === 'done'));
	});
}
/** One line on the today list. The card stays in its column, this only points to it. */
export function drawToday(plugin: WorkAssistantPlugin, t: Card, b: Board): HTMLElement {
	const el = createEl('li', { cls: `wa-card wa-today-item ${tone(t)}`, attr: { tabindex: '0', 'data-id': t.id } });
	named(el, `${t.title}, ${colName(t.status)}`, el);
	const head = el.createDiv({ cls: 'wa-today-head' });
	tick(plugin, head, t);
	head.createDiv({ cls: 'wa-card-title', text: bare(t.title) || t.title });
	const acts = head.createDiv({ cls: 'wa-today-acts' });
	if (t.status !== 'done') {
		button(acts, { icon: 'target', kind: 'icon', label: 'Focus on this', onClick: () => plugin.openFocus(t.id) });
		button(acts, { icon: 'redo', kind: 'icon', label: 'Move to tomorrow', onClick: () => void plugin.act.tomorrow(t.id, true) });
	}
	button(acts, { icon: 'x', kind: 'icon', label: 'Take off today', onClick: () => void plugin.act.today(t.id, false, true) });
	const m = el.createDiv({ cls: 'wa-pills' });
	const st = m.createEl('button', { cls: `wa-pill is-click is-st-${t.status}`, attr: { type: 'button' } });
	st.createSpan({ text: colName(t.status) });
	icon(st, 'chevron-down');
	setTooltip(st, 'Change the column');
	st.addEventListener('click', e => {
		e.stopPropagation();
		plugin.columnMenu(t.id).showAtMouseEvent(e);
	});
	if (pd(t.due)) pill(m, dueText(t).replace(/^./, c => c.toUpperCase()), `is-due${isOverdue(t) ? ' is-over' : ''}`);
	energyPill(m, t);
	if (t.next && t.status !== 'done') nextLine(plugin, el, t, b);
	wire(plugin, el, t.id, b.id, 'today');
	plugin.hoverPreview(el, t.path, '', false);
	el.addEventListener('keydown', e => {
		if (e.target !== el) return;
		if (e.key === 'Delete' || e.key === 'Backspace') void plugin.act.today(t.id, false, true);
		else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
			const now = plugin.store.boards.get(b.id);
			if (!now) return;
			const l = plugin.store.todayIds(now);
			const i = l.indexOf(t.id);
			const j = i + (e.key === 'ArrowUp' ? -1 : 1);
			const other = l[j];
			if (!other) return;
			l[j] = t.id;
			l[i] = other;
			void plugin.store.setToday(b.id, l).catch(() => {});
		} else return;
		e.preventDefault();
		e.stopPropagation();
	});
	return el;
}

/** Puts a list of cards on screen, and only draws the ones that changed. Focus and scrolling stay where they were. */
export function syncList(list: HTMLElement, items: { id: string; key: string; draw: () => HTMLElement }[], empty: string): void {
	const have = new Map(Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-id]')).map(x => [x.dataset.id ?? '', x]));
	list.querySelector(':scope > .wa-empty')?.remove();
	let at: Element | null = list.firstElementChild;
	for (const x of items) {
		let el = have.get(x.id);
		have.delete(x.id);
		if (el && (drawn.get(el) === x.key || el.dataset.editing)) {
			if (el === at) at = at.nextElementSibling;
			else list.insertBefore(el, at);
			continue;
		}
		const fresh = x.draw();
		drawn.set(fresh, x.key);
		const a = el?.doc.activeElement;
		const focus = el && a === el;
		const box = !!a && !!el?.contains(a) && a.hasClass('task-list-item-checkbox');
		if (el) {
			if (el === at) at = at.nextElementSibling;
			el.remove();
		}
		el = fresh;
		list.insertBefore(el, at);
		if (focus) el.focus({ preventScroll: true });
		else if (box) el.querySelector<HTMLElement>('.task-list-item-checkbox')?.focus({ preventScroll: true });
	}
	have.forEach(x => x.remove());
	if (!items.length) list.createEl('li', { cls: 'wa-empty', text: empty });
}
