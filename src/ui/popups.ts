/* The popups around the board: quick add, inbox, parked ideas, people, all cards, archive, wins, report, daily summary. */
import { Component } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import type { Board, Card, Parked, Status } from '../core/types';
import { colName } from '../core/types';
import { parseQuickAdd } from '../core/quickadd';
import type { QuickAdd as Parsed, TokKind } from '../core/quickadd';
import { byUrgency, findPerson, isArchived, isMed, isOverdue, dueText, personName, tmrDay, took } from '../core/cards';
import { WD, addD, ago, fmtDate, fmtDueTime, fmtLong, isoD, newId, pd, today0, weekStart } from '../core/dates';
import type { Range } from '../core/reports';
import { dailyText, reportRange, reportText } from '../core/reports';
import { slug } from '../core/format';
import { Popup, button, copy, icon, pill, say, segment, toast } from './kit';
import { plain, renderLine, renderMarkdown } from './text';
import { suggestTags } from './tags';

/* ---------------- quick add */
export interface QuickAddStart {
	status?: Status;
	text?: string;
	goal?: string;
}
const TOK: Record<TokKind, string> = {
	due: 'due', time: 'time', col: 'column', high: 'priority', med: 'priority', low: 'priority', today: 'list', tmr: 'list', energy: 'energy', ppl: 'person', tag: 'tag',
};
export class QuickAddPopup extends Popup {
	private keepText = new Set<string>();
	private line!: HTMLInputElement;
	private pv!: HTMLElement;
	private opts!: HTMLElement;
	private go!: HTMLButtonElement;
	private again!: HTMLInputElement;
	private hits: string[] = [];
	private at = 0;
	private busy = false;

	constructor(
		plugin: WorkAssistantPlugin,
		private board: Board,
		private start: QuickAddStart = {},
	) {
		super(plugin, 'Quick add');
		this.modalEl.addClass('wa-quick');
	}
	override onOpen(): void {
		super.onOpen();
		const el = this.contentEl;
		const w = el.createDiv({ cls: 'wa-quick-line' });
		icon(w, 'plus');
		this.line = this.input(w, { value: this.start.text, placeholder: 'Fix vpn fri, bug, high', max: 300 });
		this.line.setAttribute('aria-label', 'Quick add a card');
		this.pv = el.createDiv({ cls: 'wa-quick-pills', attr: { 'aria-live': 'polite' } });
		this.opts = el.createDiv({ cls: 'wa-options' });
		if (this.start.goal) el.createEl('p', { cls: 'wa-dim', text: 'The note it came from is linked in the card.' });
		const h = el.createEl('details', { cls: 'wa-tricks' });
		h.open = this.plugin.local('tricks') === '1';
		h.addEventListener('toggle', () => this.plugin.setLocal('tricks', h.open ? '1' : ''));
		const s = h.createEl('summary');
		s.appendText('Try ');
		for (const x of ['fri', '#tag', '@person', 'high', '+today', '@ready']) s.createEl('code', { text: x });
		s.createSpan({ cls: 'wa-link', text: 'All tricks' });
		const ul = h.createEl('ul');
		for (const [k, v] of [
			['Date', 'fri · tmr · dec 24 · in 3d · next week'],
			['Time', 'fri 3pm · dec 24 at 15:00 · noon'],
			['Tag', '#tag, or a tag you already have after a comma'],
			['Person', '@name'],
			['Priority', 'high or ! · medium · low'],
			['Column', '@ready · @doing · @blocked'],
			['Energy', '~high · ~med · ~low · ~easy'],
			['List', '+today · +tomorrow'],
			['Keep words as they are', '"in quotes"'],
		]) {
			const li = ul.createEl('li');
			li.createEl('b', { text: `${k ?? ''}: ` });
			li.appendText(v ?? '');
		}
		const { left, right } = this.bar();
		button(left, { text: 'More fields', kind: 'link', onClick: () => this.more() });
		const l = left.createEl('label', { cls: 'wa-check' });
		this.again = l.createEl('input', { type: 'checkbox' });
		this.again.checked = this.plugin.local('again') === '1';
		this.again.addEventListener('change', () => this.plugin.setLocal('again', this.again.checked ? '1' : ''));
		l.appendText('Add another');
		this.cancel(right);
		this.go = this.main(right, 'Add card', () => this.add());
		this.dirty = () => this.line.value.trim() !== (this.start.text ?? '').trim();
		this.line.addEventListener('input', () => {
			this.at = 0;
			this.draw();
		});
		this.line.addEventListener('keydown', e => {
			if (e.isComposing || e.ctrlKey || e.metaKey) return;
			if (e.key === 'Enter') void this.add();
			else if (this.hits.length && e.key === 'Tab' && !e.shiftKey) this.pick(this.hits[this.at] ?? '');
			else if (this.hits.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
				this.at = (this.at + (e.key === 'ArrowDown' ? 1 : -1) + this.hits.length) % this.hits.length;
				this.draw();
			} else return;
			e.preventDefault();
		});
		this.draw();
		window.setTimeout(() => this.line.focus(), 0);
	}
	private get now(): Board {
		return this.plugin.store.boards.get(this.board.id) ?? this.board;
	}
	private parse(): Parsed {
		const r = parseQuickAdd(this.line.value, { tags: [...this.plugin.store.tagCounts(this.board.id).keys()], people: this.now.people, keep: this.keepText });
		if (this.start.status && !r.toks.some(t => t.k === 'col')) r.status = this.start.status;
		return r;
	}
	private draw(): void {
		const r = this.parse();
		this.pv.empty();
		const t = this.pv.createSpan({ cls: `wa-tok${r.title ? '' : ' is-none'}` });
		t.createEl('small', { text: 'title' });
		t.createSpan({ text: r.title || 'Type a title' });
		const seen = new Set<string>();
		const same = (k: { k: TokKind; v: string }) => k.k + (k.k === 'tag' || k.k === 'ppl' ? k.v : '');
		for (const x of r.toks) {
			if (seen.has(same(x))) continue;
			seen.add(same(x));
			const c = this.pv.createSpan({ cls: `wa-tok is-${x.k}` });
			c.createEl('small', { text: TOK[x.k] });
			const text =
				x.k === 'due' ? fmtLong(x.v)
				: x.k === 'time' ? (r.toks.some(y => y.k === 'due') ? fmtDueTime(`T${x.v}`) : fmtLong(r.due))
				: x.k === 'tag' ? `#${x.v}`
				: x.k === 'ppl' ? personName(this.now, x.v)
				: x.k === 'col' ? colName(x.v as Status)
				: x.k === 'energy' ? ({ high: 'High', med: 'Medium', low: 'Low', easy: 'Super easy' }[x.v] ?? x.v)
				: { high: 'High', med: 'Medium', low: 'Low', today: 'Today', tmr: 'Tomorrow' }[x.k];
			c.createSpan({ text });
			if (x.k === 'tag' && r.newTags.includes(x.v)) c.createEl('i', { text: 'new' });
			button(c, {
				icon: 'x',
				cls: 'wa-chipv-x',
				label: `Keep "${x.raw}" as text`,
				onClick: () => {
					r.toks.filter(y => same(y) === same(x)).forEach(y => this.keepText.add(y.id));
					this.draw();
					this.line.focus();
				},
			});
		}
		if (!r.toks.some(x => x.k === 'col')) {
			const c = this.pv.createSpan({ cls: 'wa-tok is-default' });
			c.createEl('small', { text: 'column' });
			c.createSpan({ text: colName(r.status) });
		}
		this.go.disabled = !r.title;
		const m = /(^|[\s,])([#@])([^\s,#@]*)$/.exec(this.line.value);
		const q = (m?.[3] ?? '').toLowerCase();
		this.hits = !m
			? []
			: m[2] === '#'
				? suggestTags(this.plugin.store.tagCounts(this.board.id), q, r.tags).filter(g => g !== q).map(g => `#${g}`)
				: this.now.people.filter(p => !r.people.includes(p.id) && (p.id.includes(q) || p.name.toLowerCase().includes(q))).slice(0, 8).map(p => `@${p.id}`);
		this.opts.empty();
		this.hits.forEach((h, i) => {
			const b = this.opts.createEl('button', { cls: `wa-option${i === this.at ? ' is-on' : ''}`, attr: { type: 'button', tabindex: '-1' } });
			b.setText(h.startsWith('@') ? `@${personName(this.now, h.slice(1))}` : h);
			b.addEventListener('mousedown', e => e.preventDefault());
			b.addEventListener('click', () => this.pick(h));
		});
	}
	private pick(v: string): void {
		this.line.value = this.line.value.replace(/[#@][^\s,#@]*$/, () => `${v} `);
		this.at = 0;
		this.draw();
		this.line.focus();
	}
	private fields(r: Parsed) {
		return { title: r.title.slice(0, 160), due: r.due, tags: r.tags, people: r.people, high: r.high, med: r.med, low: r.low, status: r.status, energy: r.energy, tmr: r.tmr ? tmrDay() : '', goal: this.start.goal ?? '' };
	}
	private more(): void {
		const r = this.parse();
		this.finish();
		this.plugin.newCard({ card: this.fields(r), today: r.today });
	}
	private async add(): Promise<void> {
		const r = this.parse();
		if (!r.title || this.busy) return;
		this.busy = true;
		const { store } = this.plugin;
		try {
			const id = await store.addCard(this.board.id, this.fields(r));
			if (r.today) await store.setToday(this.board.id, [...store.todayIds(this.now), id]);
			toast(`Added: ${r.title}`, async () => {
				await store.removeCard(id);
			});
			if (this.again.checked) {
				this.line.value = '';
				this.start = { status: this.start.status };
				this.keepText.clear();
				this.draw();
				this.line.focus();
			} else this.finish();
		} catch (e) {
			toast(`Not added: ${say(e)}`);
		} finally {
			this.busy = false;
		}
	}
}

/* ---------------- lists of things */
/** A popup that shows a list and draws it again when the files change. */
abstract class ListPopup extends Popup {
	private off: (() => void) | null = null;
	protected scroll = 0;
	constructor(
		plugin: WorkAssistantPlugin,
		title: string,
		protected bid: string,
		size: 'small' | 'normal' | 'wide' = 'normal',
	) {
		super(plugin, title, size);
	}
	protected get board(): Board | null {
		return this.plugin.store.boards.get(this.bid) ?? null;
	}
	override onOpen(): void {
		super.onOpen();
		this.off = this.plugin.store.onChange(() => this.refresh());
		this.first();
		this.refresh();
	}
	override onClose(): void {
		this.off?.();
		super.onClose();
	}
	/** Things that stay while the list below them is drawn again, like a search box. */
	protected first(): void {}
	protected abstract list(b: Board): void;
	protected refresh(): void {
		const b = this.board;
		if (!b) {
			this.finish();
			return;
		}
		this.list(b);
	}
	protected none(el: HTMLElement, text: string): void {
		el.createEl('p', { cls: 'wa-empty', text });
	}
	protected title(text: string, n?: number): void {
		this.titleEl.setText(text);
		if (n !== undefined) this.titleEl.createSpan({ cls: 'wa-count', text: String(n) });
	}
}

export class InboxPopup extends ListPopup {
	private line!: HTMLInputElement;
	private box!: HTMLElement;
	protected override first(): void {
		const el = this.contentEl;
		const f = el.createDiv({ cls: 'wa-row wa-say' });
		this.line = this.input(f, { placeholder: 'Type a thought, press Enter', max: 2000 });
		this.line.setAttribute('aria-label', 'New thought');
		this.main(f, 'Save', () => this.add());
		this.line.addEventListener('keydown', e => {
			if (e.key !== 'Enter' || e.isComposing || e.ctrlKey || e.metaKey) return;
			e.preventDefault();
			void this.add();
		});
		el.createEl('p', { cls: 'wa-dim', text: `The inbox for ${this.board?.name ?? 'this board'}. Get it out of your head now, sort it later.` });
		this.box = el.createDiv();
		this.dirty = () => !!this.line.value.trim();
		window.setTimeout(() => this.line.focus(), 0);
	}
	private async add(): Promise<void> {
		const v = this.line.value.trim();
		if (!v) return;
		try {
			await this.plugin.store.addNote(this.bid, v);
			this.finish();
			toast('Saved to the inbox');
		} catch (e) {
			toast(`Not saved: ${say(e)}`);
		}
	}
	protected list(b: Board): void {
		this.title('Inbox', b.inbox.length);
		this.box.empty();
		if (!b.inbox.length) {
			this.none(this.box, 'Nothing here. Thoughts you dump land here.');
			return;
		}
		const ul = this.box.createEl('ul', { cls: 'wa-rows' });
		for (const n of b.inbox) {
			const li = ul.createEl('li');
			const t = li.createDiv({ cls: 'wa-rows-text' });
			renderLine(this.plugin, t.createDiv(), n.text, b, n.path);
			t.createEl('small', { text: ago(n.at) });
			button(li, {
				text: 'Make card',
				onClick: () => {
					if (this.dirty()) {
						toast('Save the thought you are typing first.');
						return;
					}
					this.finish();
					const lines = n.text.split('\n');
					const long = n.text.length > 160 || lines.length > 1;
					this.plugin.newCard({ card: { title: (lines[0] ?? '').slice(0, 160), ...(long ? { goal: n.text } : {}) }, inbox: n.id });
				},
			});
			button(li, {
				icon: 'x',
				kind: 'icon',
				label: 'Delete this note',
				onClick: () =>
					void this.plugin.store
						.removeNote(b.id, n.id)
						.then(undo => toast('Note deleted', undo))
						.catch(e => toast(`Not deleted: ${say(e)}`)),
			});
		}
	}
}

/** One line to park a shiny idea without leaving what you do. */
export class ParkQuick extends Popup {
	constructor(plugin: WorkAssistantPlugin, board: Board) {
		super(plugin, 'Park an idea', 'small');
		const i = this.input(this.contentEl, { placeholder: 'The shiny idea, in a few words', max: 300 });
		i.setAttribute('aria-label', 'The idea');
		this.contentEl.createEl('p', { cls: 'wa-dim', text: 'It waits in the parking lot. Sort it at the weekly review.' });
		const go = () => {
			const v = i.value.trim();
			this.finish();
			const b = plugin.store.boards.get(board.id);
			if (!v || !b) return;
			const p: Parked = { id: newId('k'), text: v, at: Date.now() };
			void plugin.store
				.setBoard(b.id, { park: [...b.park, p].slice(-500) })
				.then(() => toast('Parked', () => plugin.store.setBoard(b.id, { park: (plugin.store.boards.get(b.id)?.park ?? []).filter(x => x.id !== p.id) })))
				.catch(() => {});
		};
		const { right } = this.bar();
		this.cancel(right);
		this.main(right, 'Park it', go);
		i.addEventListener('keydown', e => {
			if (e.key !== 'Enter' || e.isComposing || e.ctrlKey || e.metaKey) return;
			e.preventDefault();
			go();
		});
		window.setTimeout(() => i.focus(), 0);
	}
}
export async function parkedToCard(plugin: WorkAssistantPlugin, b: Board, x: Parked): Promise<void> {
	try {
		await plugin.store.addCard(b.id, { title: x.text.slice(0, 160), goal: x.text.length > 160 ? x.text : '' });
		await plugin.store.setBoard(b.id, { park: b.park.filter(y => y.id !== x.id) });
		toast(`Made a card: ${x.text.slice(0, 60)}`);
	} catch (e) {
		toast(`Not made: ${say(e)}`);
	}
}
export function tossParked(plugin: WorkAssistantPlugin, b: Board, x: Parked): void {
	void plugin.store
		.setBoard(b.id, { park: b.park.filter(y => y.id !== x.id) })
		.then(() => toast('Tossed', () => plugin.store.setBoard(b.id, { park: [...(plugin.store.boards.get(b.id)?.park ?? []), x] })))
		.catch(() => {});
}
export class ParkPopup extends ListPopup {
	protected list(b: Board): void {
		const el = this.contentEl;
		this.title('Parking lot', b.park.length);
		el.empty();
		el.createEl('p', { cls: 'wa-dim', text: 'Shiny ideas you parked with P, so your focus stayed put. Make the good ones into cards, toss the rest.' });
		if (!b.park.length) {
			this.none(el, 'Nothing parked. Press P on the board to park an idea.');
			return;
		}
		const ul = el.createEl('ul', { cls: 'wa-rows' });
		for (const x of [...b.park].reverse()) {
			const li = ul.createEl('li');
			const t = li.createDiv({ cls: 'wa-rows-text' });
			t.createDiv({ text: x.text });
			t.createEl('small', { text: x.at ? ago(x.at) : '' });
			button(li, { text: 'Make card', onClick: () => void parkedToCard(this.plugin, b, x) });
			button(li, { icon: 'x', kind: 'icon', label: 'Toss it', onClick: () => tossParked(this.plugin, b, x) });
		}
	}
}

/* ---------------- people */
export class PeoplePopup extends ListPopup {
	protected list(b: Board): void {
		const el = this.contentEl;
		this.title('People', b.people.length);
		el.empty();
		el.createEl('p', { cls: 'wa-dim', text: `Who you work with on ${b.name}. Type @ in a card to name someone.` });
		if (b.people.length) {
			const ul = el.createEl('ul', { cls: 'wa-rows' });
			for (const p of b.people) {
				const li = ul.createEl('li');
				icon(li, 'user');
				const t = li.createDiv({ cls: 'wa-rows-text' });
				t.createDiv({ text: p.name });
				if (p.role) t.createEl('small', { text: p.role });
				button(li, { text: 'Open', onClick: () => this.plugin.openPerson(b.id, p.id) });
			}
		} else this.none(el, 'Nobody on this board yet.');
		const { right } = this.bar();
		this.main(right, 'Add a person', () => this.plugin.openPerson(b.id, null));
	}
}
export class PersonPopup extends Popup {
	constructor(
		plugin: WorkAssistantPlugin,
		private board: Board,
		private id: string | null,
	) {
		super(plugin, id ? 'Person' : 'New person');
	}
	override onOpen(): void {
		super.onOpen();
		const { store } = this.plugin;
		const el = this.contentEl;
		const p = this.id ? this.board.people.find(x => x.id === this.id) : null;
		const name = this.input(this.field(el, 'Name'), { value: p?.name, max: 80 });
		const role = this.input(this.field(el, 'Who they are', 'one line, shows next to their name'), { value: p?.role, max: 160, placeholder: 'Like: network lead, approves firewall changes' });
		const notes = this.area(this.field(el, 'Notes'), { value: p?.notes, rows: 4, placeholder: 'How they like to work, what they care about' });
		const read = () => ({ name: name.value.trim(), role: role.value.trim(), notes: notes.value.trim() });
		const was = JSON.stringify(read());
		this.dirty = () => JSON.stringify(read()) !== was;
		const linked = p ? store.live(this.board.id).filter(t => t.people.some(k => findPerson(this.board, k)?.id === p.id)) : [];
		if (linked.length) {
			const w = el.createDiv({ cls: 'wa-field' });
			w.createDiv({ cls: 'wa-label', text: 'Cards' }).createSpan({ cls: 'wa-count', text: String(linked.length) });
			const ul = w.createEl('ul', { cls: 'wa-rows' });
			for (const t of linked) cardRow(this.plugin, ul, t);
		}
		const err = el.createEl('p', { cls: 'wa-error', attr: { role: 'alert' } });
		const { left, right } = this.bar();
		if (p) {
			button(left, { icon: 'file-text', kind: 'icon', label: 'Open as a note', onClick: () => this.plugin.leave(() => void this.plugin.openNote(p.path)) });
			button(left, {
				icon: 'trash-2',
				kind: 'icon',
				label: 'Delete',
				onClick: () => {
					this.finish();
					void this.remove(p.id, p.name);
				},
			});
		}
		this.cancel(right);
		this.main(right, p ? 'Save' : 'Add', async () => {
			const v = read();
			if (!v.name) {
				err.setText('Add a name first.');
				return;
			}
			const b = store.boards.get(this.board.id) ?? this.board;
			if (b.people.some(x => x.id !== this.id && x.name.toLowerCase() === v.name.toLowerCase())) {
				err.setText(`${v.name} is already on this board.`);
				return;
			}
			try {
				if (p) await store.setPerson(b.id, p.id, v);
				else await store.addPerson(b.id, v);
				this.finish();
			} catch (e) {
				err.setText(`Not saved: ${say(e)}`);
			}
		});
		if (!p) this.focus(name);
	}
	private async remove(id: string, name: string): Promise<void> {
		const { store } = this.plugin;
		const bid = this.board.id;
		const linked = store.all(bid).filter(t => t.people.includes(id));
		try {
			const undo = await store.removePerson(bid, id);
			await Promise.all(linked.map(t => store.setCard(t.id, { people: t.people.filter(k => k !== id) }, { stamp: false })));
			toast(`Removed ${name}`, async () => {
				await undo();
				await Promise.all(linked.map(t => store.setCard(t.id, { people: [...new Set([...(store.cards.get(t.id)?.people ?? []), id])] }, { stamp: false })));
			});
		} catch (e) {
			toast(`Not removed: ${say(e)}`);
		}
	}
}
/** A card as one row you can click. */
export function cardRow(plugin: WorkAssistantPlugin, ul: HTMLElement, t: Card, note = ''): HTMLElement {
	const li = ul.createEl('li');
	const b = li.createEl('button', { cls: 'wa-rowbtn', attr: { type: 'button' } });
	const x = b.createDiv({ cls: 'wa-rows-text' });
	x.createDiv({ text: t.title });
	const m = x.createDiv({ cls: 'wa-pills' });
	if (t.high) pill(m, 'High', 'is-high');
	else if (isMed(t)) pill(m, 'Medium', 'is-med');
	pill(m, colName(t.status), `is-st-${t.status}`);
	if (pd(t.due) && t.status !== 'done') pill(m, dueText(t).replace(/^./, c => c.toUpperCase()), `is-due${isOverdue(t) ? ' is-over' : ''}`);
	if (note) pill(m, note);
	b.addEventListener('click', () => plugin.openCard(t.id));
	return li;
}

/* ---------------- all cards, archive, wins */
export class AllPopup extends ListPopup {
	private q = '';
	private f: 'all' | 'overdue' | 'week' | 'high' = 'all';
	private box!: HTMLElement;
	private seg!: HTMLElement;
	protected override first(): void {
		const el = this.contentEl;
		el.createEl('p', { cls: 'wa-dim', text: 'Most urgent first: overdue, due soon, high priority, on today, in progress.' });
		const i = this.input(el, { placeholder: 'Search all cards', type: 'search' });
		i.addEventListener('input', () => {
			this.q = i.value.trim().toLowerCase();
			this.refresh();
		});
		this.seg = el.createDiv();
		this.box = el.createDiv();
		this.focus(i);
	}
	protected list(b: Board): void {
		this.seg.empty();
		segment(this.seg, 'Show', [['all', 'All'], ['overdue', 'Overdue'], ['week', 'Due this week'], ['high', 'High and medium']], this.f, v => {
			this.f = v;
			this.refresh();
		});
		const on = new Set(this.plugin.store.todayIds(b));
		const week = addD(today0(), 7);
		const l = this.plugin.store
			.live(b.id)
			.filter(t => t.status !== 'done')
			.filter(t => (this.f === 'overdue' ? isOverdue(t) : this.f === 'week' ? (pd(t.due) ?? week) < week : this.f === 'high' ? t.high || isMed(t) : true))
			.filter(t => !this.q || [t.title, t.summary, t.next, t.goal, ...t.tags].join(' ').toLowerCase().includes(this.q))
			.sort(byUrgency(on));
		this.title('All cards', l.length);
		this.box.empty();
		if (!l.length) {
			this.none(this.box, this.q || this.f !== 'all' ? 'Nothing matches.' : 'No open cards. Nice.');
			return;
		}
		const ul = this.box.createEl('ul', { cls: 'wa-rows' });
		for (const t of l.slice(0, 300)) {
			const li = cardRow(this.plugin, ul, t);
			const x = button(li, { text: on.has(t.id) ? 'On today' : 'Today', icon: on.has(t.id) ? 'check' : 'plus', cls: on.has(t.id) ? 'is-on' : '', onClick: () => void this.plugin.act.today(t.id, undefined, true) });
			x.setAttribute('aria-pressed', String(on.has(t.id)));
		}
	}
}
export class ArchivePopup extends ListPopup {
	private q = '';
	private box!: HTMLElement;
	protected override first(): void {
		const el = this.contentEl;
		el.createEl('p', { cls: 'wa-dim', text: 'Nothing here is deleted. Done cards move here after 7 days, or when you archive them.' });
		const i = this.input(el, { placeholder: 'Search the archive', type: 'search' });
		i.addEventListener('input', () => {
			this.q = i.value.trim().toLowerCase();
			this.refresh();
		});
		this.box = el.createDiv();
		this.focus(i);
	}
	protected list(b: Board): void {
		const all = this.plugin.store.all(b.id).filter(isArchived);
		this.title('Archive', all.length);
		this.box.empty();
		const at = (t: Card) => t.archivedAt ?? t.doneAt ?? 0;
		const l = all.filter(t => !this.q || [t.title, t.summary, t.goal, ...t.tags].join(' ').toLowerCase().includes(this.q)).sort((x, y) => at(y) - at(x));
		if (!l.length) {
			this.none(this.box, all.length ? 'No archived cards match.' : 'The archive is empty.');
			return;
		}
		let month = '';
		let ul: HTMLElement | null = null;
		for (const t of l.slice(0, 500)) {
			const d = new Date(at(t));
			const m = at(t) ? d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : 'No date';
			if (m !== month || !ul) {
				month = m;
				this.box.createEl('h4', { cls: 'wa-group', text: m });
				ul = this.box.createEl('ul', { cls: 'wa-rows' });
			}
			const li = cardRow(this.plugin, ul, t, [at(t) ? fmtDate(d) : '', took(t)].filter(Boolean).join(' · '));
			button(li, { text: 'Restore', onClick: () => void this.plugin.act.restore(t.id) });
		}
	}
}
export class WinsPopup extends ListPopup {
	private w: 'this' | 'last' | 'earlier' = 'this';
	protected list(b: Board): void {
		const el = this.contentEl;
		el.empty();
		segment(el, 'Which week', [['this', 'This week'], ['last', 'Last week'], ['earlier', 'Earlier']], this.w, v => {
			this.w = v;
			this.refresh();
		});
		const ws = weekStart(new Date());
		const from = this.w === 'last' ? addD(ws, -7) : ws;
		const done = this.plugin.store.all(b.id).filter(t => t.status === 'done');
		const inWeek = (t: Card, s: Date) => typeof t.doneAt === 'number' && t.doneAt >= s.getTime() && t.doneAt < addD(s, 7).getTime();
		const l = done
			.filter(t => (this.w === 'earlier' ? !inWeek(t, ws) && !inWeek(t, addD(ws, -7)) : inWeek(t, from)))
			.sort((x, y) => (y.doneAt ?? 0) - (x.doneAt ?? 0));
		const n = l.length;
		const cheer = n >= 10 ? 'On fire.' : n >= 5 ? 'Big week.' : 'Nice work.';
		const line =
			this.w === 'earlier' ? (n ? 'finished before last week.' : 'Nothing older.')
			: n ? `done ${this.w === 'this' ? 'this' : 'last'} week. ${cheer}`
			: this.w === 'this' ? 'Nothing done yet this week. One small card gets it going.'
			: 'Nothing finished last week.';
		const big = el.createDiv({ cls: 'wa-big' });
		big.createEl('b', { text: String(n) });
		big.createSpan({ text: line });
		if (this.w === 'earlier') {
			const ul = el.createEl('ul', { cls: 'wa-rows' });
			l.slice(0, 300).forEach(t => cardRow(this.plugin, ul, t, t.doneAt ? fmtDate(new Date(t.doneAt)) : ''));
		} else {
			const days = Array.from({ length: 7 }, (_, i) => addD(from, i));
			const on = (d: Date) => l.filter(t => isoD(new Date(t.doneAt ?? 0)) === isoD(d));
			const max = Math.max(1, ...days.map(d => on(d).length));
			const ch = el.createDiv({ cls: 'wa-bars', attr: { 'aria-hidden': 'true' } });
			for (const d of days) {
				const c = on(d).length;
				const x = ch.createDiv({ cls: isoD(d) === isoD(today0()) ? 'is-now' : '' });
				x.createSpan({ text: c ? String(c) : '' });
				x.createEl('i').setCssProps({ '--wa-h': `${Math.round((c / max) * 64)}px` });
				x.createEl('em', { text: WD[d.getDay()] ?? '' });
			}
			for (const d of [...days].reverse()) {
				if (!on(d).length) continue;
				el.createEl('h4', { cls: 'wa-group', text: `${WD[d.getDay()] ?? ''} ${fmtDate(d)}` });
				const ul = el.createEl('ul', { cls: 'wa-rows' });
				on(d).forEach(t => cardRow(this.plugin, ul, t));
			}
		}
		const { right } = this.bar();
		button(right, {
			text: 'What I did report',
			onClick: () => {
				this.finish();
				this.plugin.openReport();
			},
		});
	}
}

/* ---------------- the two texts */
abstract class TextPopup extends Popup {
	private comp: Component | null = null;
	protected top!: HTMLElement;
	protected out!: HTMLElement;
	protected text = '';
	override onOpen(): void {
		super.onOpen();
		this.top = this.contentEl.createDiv({ cls: 'wa-row' });
		this.out = this.contentEl.createDiv({ cls: 'wa-report markdown-rendered' });
	}
	override onClose(): void {
		this.comp?.unload();
		super.onClose();
	}
	protected show(b: Board): void {
		this.comp?.unload();
		this.comp = new Component();
		this.comp.load();
		void renderMarkdown(this.plugin, this.out, this.text, b, '', this.comp).catch(() => this.out.setText(this.text));
	}
	protected plain = (s: string, b: Board): string => plain(this.plugin, s, b);
	protected date(parent: HTMLElement, label: string, value: string, set: (v: string) => void): void {
		const l = parent.createEl('label', { cls: 'wa-date', text: label });
		const i = l.createEl('input', { type: 'date', value });
		i.addEventListener('change', () => pd(i.value) && set(i.value));
	}
}
export class ReportPopup extends TextPopup {
	private range = reportRange('this');
	private all = false;
	constructor(
		plugin: WorkAssistantPlugin,
		private board: Board,
	) {
		super(plugin, 'What I did', 'normal');
	}
	override onOpen(): void {
		super.onOpen();
		this.contentEl.createEl('p', { cls: 'wa-dim', text: 'Finished: moved to Done in these dates. Worked on: changed or added in these dates, not done yet.' });
		const { right } = this.bar();
		button(right, { text: 'Save as a note', onClick: () => void this.save() });
		this.main(right, 'Copy text', () => copy(this.text, 'Report copied. Paste it anywhere.'));
		this.draw();
	}
	private draw(): void {
		this.top.empty();
		const [a, z] = this.range;
		const quick: [Range, string][] = [['this', 'This week'], ['last', 'Last week'], ['month', 'This month']];
		const on = quick.find(([k]) => reportRange(k).join() === this.range.join())?.[0] ?? ('' as Range);
		segment(this.top, 'Quick dates', quick, on, k => {
			this.range = reportRange(k);
			this.draw();
		});
		this.date(this.top, 'From', a, v => this.set(v, this.range[1]));
		this.date(this.top, 'To', z, v => this.set(this.range[0], v));
		if (this.plugin.store.boards.size > 1)
			segment(this.top, 'Boards', [['one', this.board.name], ['all', 'All boards']], this.all ? 'all' : 'one', v => {
				this.all = v === 'all';
				this.draw();
			});
		const { store } = this.plugin;
		this.text = reportText(this.all ? store.boardList() : [store.boards.get(this.board.id) ?? this.board], id => store.all(id), a, z, this.plain);
		this.show(this.board);
	}
	private set(a: string, z: string): void {
		this.range = a <= z ? [a, z] : [z, a];
		this.draw();
	}
	private async save(): Promise<void> {
		const { store } = this.plugin;
		const name = `what-i-did-${this.all ? '' : `${slug(this.board.name)}-`}${this.range[0]}-to-${this.range[1]}.md`;
		const dir = this.all ? store.path('reports') : `${this.board.folder}/reports`;
		try {
			const f = await store.saveText(`${dir}/${name}`, this.text);
			toast(`Saved: ${f.path}`);
		} catch (e) {
			toast(`Not saved: ${say(e)}`);
		}
	}
}
export class DailyPopup extends TextPopup {
	private day = isoD(today0());
	constructor(
		plugin: WorkAssistantPlugin,
		private board: Board,
	) {
		super(plugin, 'Daily summary', 'normal');
	}
	override onOpen(): void {
		super.onOpen();
		this.contentEl.createEl('p', { cls: 'wa-dim', text: 'Made from your cards. "Needs you" is how it stands now, the rest is that day.' });
		this.main(this.bar().right, 'Copy text', () => copy(this.text, 'Summary copied'));
		this.draw();
	}
	private draw(): void {
		this.top.empty();
		const t = isoD(today0());
		const y = isoD(addD(today0(), -1));
		const set = (v: string) => {
			this.day = v;
			this.draw();
		};
		segment(this.top, 'Which day', [[t, 'Today'], [y, 'Yesterday']], this.day, set);
		this.date(this.top, 'Day', this.day, set);
		const { store } = this.plugin;
		this.text = dailyText(store.boards.get(this.board.id) ?? this.board, store.all(this.board.id), this.day, this.plain);
		this.show(this.board);
	}
}
