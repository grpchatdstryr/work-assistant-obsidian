/* The card editor. Same fields, order and pills as Work Assistant. Only what you changed is saved, so something
   an AI or another device wrote on the card meanwhile stays. */
import { Component, Menu, setIcon, setTooltip } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import type { Board, Card, CardData, Energy, Status } from '../core/types';
import { COLS } from '../core/types';
import { emptyCard } from '../core/format';
import { cardAsText, createdDay, findPerson, hasDone, isArchived, isLow, isMed, isTmr, tmrDay, toggleBox, took, trailOf } from '../core/cards';
import { dueTime, fmtD, fmtFull, pd } from '../core/dates';
import { sourceAt } from '../core/typing';
import { LINK_KEYS, peopleIn, withNamed } from '../core/links';
import { Popup, button, copy, copyId, dateBox, grow, icon, named, say, toast } from './kit';
import { LinkPicker, backlinks, boxesMatch, cardChip, noteChip, caretTop, lettersBefore, parts, plain, renderLine, renderMarkdown } from './text';
import { LiveBox } from './live';
import { ChipField, shortTag, suggestTags, tagPill } from './tags';

export const ENERGY: [Energy, string, string][] = [
	['high', 'High', 'zap'],
	['med', 'Medium', 'battery-medium'],
	['low', 'Low', 'battery-low'],
	['easy', 'Super easy', 'feather'],
];
export interface Prefill {
	card?: Partial<CardData>;
	today?: boolean;
	/** The inbox note this card is made from. It goes when the card is saved. */
	inbox?: string;
}
type Flag = 'high' | 'med' | 'low' | 'today' | 'tmr' | 'later' | 'stale';
const FLAGS: [Flag, string, string, string][] = [
	['high', 'High', 'flame', 'High: a red edge on the card'],
	['med', 'Medium', 'triangle-alert', 'Medium: an orange edge on the card'],
	['low', 'Low', 'arrow-down', 'Low: a little quieter on the board'],
	['today', 'Today', 'sun', 'Show it on the today list'],
	['tmr', 'Tomorrow', 'sunrise', 'It moves to the today list tomorrow morning'],
	['later', 'Later', 'circle-pause', 'Not now. The card fades and never counts as stale'],
	['stale', 'Stale', 'snowflake', 'This one got old. Look at it again'],
];
const CLEARS: Partial<Record<Flag, Flag[]>> = {
	high: ['med', 'low'],
	med: ['high', 'low'],
	low: ['high', 'med'],
	today: ['tmr', 'later'],
	tmr: ['today', 'later'],
	later: ['today', 'tmr', 'stale'],
	stale: ['later'],
};
type BigKey = 'goal' | 'handoff' | 'done' | 'review';
type LineKey = 'summary' | 'why' | 'next' | 'blockers';

export class CardEditor extends Popup {
	private comp = new Component();
	private flags = new Set<Flag>();
	private vals!: Record<BigKey | LineKey | 'title' | 'due', string>;
	private status!: Status;
	private energy!: string;
	private tags!: ChipField;
	private people!: ChipField;
	private picker: LinkPicker;
	private start = '';
	private start0: Partial<CardData> = {};
	private today0!: boolean;
	private err!: HTMLElement;
	private saving = false;
	/** In a tab: the card's fields as they were last drawn or saved, to see that something else changed it. */
	private shown = '';
	private last = '';
	private failed = '';
	private leaving = false;

	constructor(
		plugin: WorkAssistantPlugin,
		private board: Board,
		readonly id: string | null,
		private pre: Prefill = {},
		/** In a tab it saves by itself, like a note. No Save and no Cancel. */
		private tab = false,
	) {
		super(plugin, tab ? '' : id ? 'Edit card' : 'New card');
		this.fill();
		this.picker = new LinkPicker(plugin, () => this.board, id ?? '');
		this.inner = () => this.picker.hide();
		this.modalEl.addClass('wa-editor');
		plugin.look(this.modalEl, board);
	}
	/** Takes everything over from the card. */
	private fill(): void {
		const { plugin, board, id, pre } = this;
		const t: CardData = { ...emptyCard(), ...(id ? plugin.store.cards.get(id) : {}), ...(id ? {} : pre.card) };
		this.vals = {
			title: t.title, due: t.due, goal: t.goal, handoff: t.handoff, done: t.done, review: t.review, summary: t.summary, why: t.why, next: t.next, blockers: t.blockers,
		};
		this.status = t.status;
		this.energy = t.energy;
		this.today0 = id ? plugin.store.todayIds(board).includes(id) : !!pre.today;
		const on: [Flag, boolean][] = [
			['high', t.high], ['med', isMed(t)], ['low', isLow(t)], ['today', this.today0], ['tmr', isTmr(t)], ['later', t.later], ['stale', t.staleMark],
		];
		this.flags = new Set(on.filter(x => x[1]).map(x => x[0]));
	}
	private get card(): Card | null {
		return this.id ? (this.plugin.store.cards.get(this.id) ?? null) : null;
	}
	private get from(): string {
		return this.card?.path ?? this.board.folder + '/board.md';
	}

	override onOpen(): void {
		super.onOpen();
		this.begin();
		/* a card made from something else has things in it that are not saved yet */
		if (!this.id && (this.pre.card || this.pre.today)) this.start = '';
	}
	private begin(): void {
		this.comp.load();
		this.build();
		this.start0 = this.read();
		this.start = JSON.stringify(this.start0);
		this.dirty = () => JSON.stringify(this.read()) !== this.start || this.flags.has('today') !== this.today0;
	}

	/* ---------------- the same editor in a tab */
	mount(parent: HTMLElement): void {
		/* not a popup here: without Obsidian's own frame around it */
		this.modalEl.removeClass('modal');
		this.modalEl.addClass('wa-in-tab');
		parent.append(this.modalEl);
		this.modalEl.addEventListener('keydown', e => e.key === 'Escape' && this.picker.hide());
		this.begin();
		this.shown = this.stamp(this.card);
	}
	/** Called every second. Saves once you stop typing, and shows what changed somewhere else once you are out of the box. */
	async check(): Promise<void> {
		if (this.saving) return;
		if (!this.card) {
			if (this.dirty()) this.err.setText("This file can't be read as a card right now. What you type is saved once it can.");
			return;
		}
		const now = JSON.stringify([this.read(), [...this.flags]]);
		const still = now === this.last;
		this.last = now;
		if (this.dirty()) {
			if (still && now !== this.failed && !(await this.write())) this.failed = now;
			return;
		}
		const at = this.modalEl.doc.activeElement;
		const typing = this.modalEl.contains(at) && !!at?.matches('textarea, [contenteditable="true"], input:not([type="checkbox"])');
		if (!typing && this.shown !== this.stamp(this.card)) this.again();
	}
	/** Saves right now, also what you are in the middle of. */
	async flush(): Promise<void> {
		const t = this.card;
		this.leaving = true;
		if (this.dirty() && !(t && this.gone(t)) && !(await this.write())) {
			const text = cardAsText({ ...emptyCard(), ...t, ...this.read() }, this.board, s => plain(this.plugin, s, this.board));
			toast(['Not saved', this.vals.title], () => copy(text, 'Text copied'), 'Copy the text');
		}
		this.leaving = false;
	}
	private gone(t: Card): boolean {
		return !this.plugin.app.vault.getFileByPath(t.path);
	}
	/** You leave the tab. `deleted` when its file is gone: then there is nothing left to save. */
	async unmount(deleted = false): Promise<void> {
		if (!deleted) await this.flush();
		this.picker.hide();
		this.comp.unload();
		this.modalEl.remove();
	}
	private again(): void {
		const y = this.contentEl.scrollTop;
		this.picker.hide();
		this.comp.unload();
		this.comp = new Component();
		this.titleEl.empty();
		this.clear();
		this.board = this.plugin.store.boards.get(this.card?.board ?? '') ?? this.board;
		this.plugin.look(this.modalEl, this.board);
		this.fill();
		this.begin();
		this.shown = this.stamp(this.card);
		this.contentEl.scrollTop = y;
	}
	/** Everything of a card that this editor shows. */
	private stamp(t: Card | null, today?: boolean): string {
		if (!t) return '';
		const b = this.plugin.store.boards.get(t.board);
		return JSON.stringify([t.board, today ?? (b && this.plugin.store.todayIds(b).includes(t.id)), ...Object.keys(this.start0).map(k => t[k as keyof CardData])]);
	}
	/** Archive and the like close the popup. A tab stays. */
	override finish(): void {
		if (!this.tab) super.finish();
	}
	override onClose(): void {
		this.picker.hide();
		this.comp.unload();
		super.onClose();
	}

	/* ---------------- drawing */
	private build(): void {
		const el = this.contentEl;
		const t = this.card;
		if (t) {
			const idb = button(this.titleEl, { text: t.id, icon: 'copy', kind: 'plain', cls: 'wa-id', label: "Copy this card's id, to point an AI at it", onClick: () => void copyId(t.id) });
			idb.tabIndex = -1;
		}
		const tw = this.field(el, 'Title', '', 'wa-title');
		const title = this.input(tw, { value: this.vals.title, max: 160, placeholder: 'What needs doing' });
		title.addEventListener('input', () => (this.vals.title = title.value));
		/* a card always has a title */
		if (this.tab) title.addEventListener('blur', () => !title.value.trim() && (title.value = this.vals.title = this.start0.title ?? ''));
		if (!this.id || !this.vals.title) this.focus(title);

		const fl = named(el.createDiv({ cls: 'wa-flags', attr: { role: 'group' } }), 'Priority and when');
		const drawFlags = () => {
			fl.empty();
			FLAGS.forEach(([k, name, ic, tip]) => {
				if (k === 'today') fl.createSpan({ cls: 'wa-gap' });
				const on = this.flags.has(k);
				const b = fl.createEl('button', { cls: `wa-flag is-${k}`, attr: { type: 'button', 'aria-pressed': String(on), 'data-flag': k } });
				icon(b, ic);
				b.createSpan({ text: name });
				setTooltip(b, tip);
				b.addEventListener('click', () => {
					if (on) this.flags.delete(k);
					else {
						this.flags.add(k);
						CLEARS[k]?.forEach(x => this.flags.delete(x));
					}
					drawFlags();
					fl.querySelector<HTMLElement>(`[data-flag="${k}"]`)?.focus();
				});
			});
			const tone = (['later', 'stale', 'high', 'med', 'low'] as Flag[]).find(k => this.flags.has(k)) ?? '';
			this.modalEl.dataset.tone = tone;
		};
		drawFlags();

		const sw = this.field(el, 'Status');
		const row = named(sw.createDiv({ cls: 'wa-flags', attr: { role: 'radiogroup' } }), 'Status');
		let blockedBox: HTMLElement | null = null;
		const drawStatus = () => {
			row.empty();
			COLS.forEach(([k, name]) => {
				const b = row.createEl('button', { cls: `wa-flag is-st-${k}`, text: name, attr: { type: 'button', role: 'radio', 'aria-checked': String(k === this.status), 'aria-pressed': String(k === this.status) } });
				b.addEventListener('click', () => {
					this.status = k;
					drawStatus();
					if (k === 'blocked') blockedBox?.show();
					row.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
				});
			});
		};
		drawStatus();

		const two = el.createDiv({ cls: 'wa-two' });
		const dw = this.field(two, 'Due');
		const dr = dw.createDiv({ cls: 'wa-due-row' });
		const { input: due, sync: syncDue } = dateBox(dr, this.vals.due.slice(0, 10));
		due.id = dw.dataset.for ?? '';
		const clear = button(dr, { icon: 'x', kind: 'icon', label: 'Clear the date' });
		/* the time is extra: a quiet button under the date, and a box only once you want one */
		const add = button(dw, { text: 'Add a time', icon: 'clock', kind: 'link', cls: 'wa-add-time' });
		const tr = dw.createDiv({ cls: 'wa-due-row' });
		const { input: time, sync: syncTime } = dateBox(tr, dueTime(this.vals.due), 'Time it is due', 'time');
		const noTime = button(tr, { icon: 'x', kind: 'icon', label: 'Clear the time, keep the date' });
		let timed = !!time.value;
		const setDue = () => {
			const day = pd(due.value) ? due.value : '';
			const at = timed && /^\d{2}:\d{2}/.test(time.value) ? `T${time.value.slice(0, 5)}` : '';
			this.vals.due = day && day + at;
			clear.toggle(!!day);
			add.toggle(!!day && !timed);
			tr.toggle(!!day && timed);
		};
		const dropTime = () => {
			timed = false;
			time.value = '';
			syncTime();
		};
		due.addEventListener('input', setDue);
		time.addEventListener('input', setDue);
		clear.addEventListener('click', () => {
			due.value = '';
			syncDue();
			dropTime();
			setDue();
		});
		add.addEventListener('click', () => {
			timed = true;
			setDue();
			time.focus();
		});
		noTime.addEventListener('click', () => {
			dropTime();
			setDue();
			add.focus();
		});
		setDue();
		this.energyRow(this.field(two, 'Energy', 'what it takes'));
		this.line(this.field(el, 'Summary', 'shows on the card'), 'summary', 'One line: what and why', 160);
		this.big(this.field(el, 'Goal and context'), 'goal', 'Notes, links, what you know so far. Type [[ to link a card or a note, @ to name a person', 3);
		if (this.vals.handoff) this.big(this.field(el, 'Handoff', 'who has it, the latest ask, what is decided'), 'handoff', '- **owner:** worker', 3);
		this.line(this.field(el, 'Next step', 'one tiny first action'), 'next', 'Like: open the file', 200);
		blockedBox = this.field(el, 'Blocked on', 'shows on the card');
		this.line(blockedBox, 'blockers', "Waiting on @mike, or start typing a card's name", 200, true);
		blockedBox.toggle(this.status === 'blocked' || !!this.vals.blockers);
		this.chipFields(el.createDiv({ cls: 'wa-two' }));
		if (t) this.linkedFrom(el, t);
		this.extra(el, t);
		this.err = el.createEl('p', { cls: 'wa-error', attr: { role: 'alert' } });

		if (this.tab) return;
		const { left, right } = this.bar();
		if (t) {
			const more = button(left, { icon: 'more-horizontal', kind: 'icon', label: 'More: open as a note, copy, archive, delete' });
			more.addEventListener('click', e => this.more(e, t));
		}
		this.cancel(right);
		this.main(right, t ? 'Save' : 'Add card', () => this.save());
	}
	private energyRow(w: HTMLElement): void {
		const row = named(w.createDiv({ cls: 'wa-flags', attr: { role: 'radiogroup' } }), 'Energy it takes');
		const draw = () => {
			row.empty();
			ENERGY.forEach(([k, name, ic]) => {
				const on = this.energy === k;
				const b = row.createEl('button', { cls: 'wa-flag is-energy', attr: { type: 'button', role: 'radio', 'aria-checked': String(on), 'aria-pressed': String(on), 'data-e': k } });
				icon(b, ic);
				b.createSpan({ text: name });
				b.addEventListener('click', () => {
					this.energy = on ? '' : k;
					draw();
					row.querySelector<HTMLElement>(`[data-e="${k}"]`)?.focus();
				});
			});
		};
		draw();
	}
	/** A one-line box. Links in it show as links until you click in. */
	private line(w: HTMLElement, key: LineKey, placeholder: string, max: number, words = false): void {
		const i = this.input(w, { value: this.vals[key], placeholder, max });
		const v = named(w.createDiv({ cls: 'wa-view is-line', attr: { tabindex: '0', role: 'button' } }), 'Text with links. Click to edit');
		const show = () => {
			const b = this.board;
			const linked = this.vals[key] && (parts(this.plugin, this.vals[key], b).some(p => !('text' in p)) || /(https?|obsidian):\/\//i.test(this.vals[key]));
			if (linked) {
				v.empty();
				renderLine(this.plugin, v, this.vals[key], b, this.from);
			}
			const drawn = !!linked && i.doc.activeElement !== i;
			this.steady(w, () => {
				v.toggle(drawn);
				i.toggle(!drawn);
			});
		};
		const edit = () => {
			v.hide();
			i.show();
			i.focus();
			i.setSelectionRange(i.value.length, i.value.length);
		};
		i.addEventListener('input', () => (this.vals[key] = i.value));
		i.addEventListener('blur', () => window.setTimeout(() => i.isConnected && show(), 130));
		v.addEventListener('click', edit);
		v.addEventListener('keydown', e => {
			if ((e.key === 'Enter' || e.key === ' ') && e.target === v && !e.ctrlKey && !e.metaKey) {
				e.preventDefault();
				edit();
			}
		});
		this.picker.attach(i, words);
		show();
	}
	/** A big text box that draws its markdown while you type. */
	private big(w: HTMLElement, key: BigKey, placeholder: string, rows: number): void {
		if (!this.plugin.settings.live) {
			this.swap(w, key, placeholder, rows);
			return;
		}
		const d = w.createDiv({ cls: 'wa-live' });
		d.setCssProps({ '--wa-rows': String(rows) });
		try {
			const label = w.querySelector<HTMLLabelElement>('.wa-label');
			if (label) label.id = `${w.dataset.for ?? ''}-name`;
			const box = new LiveBox(d, {
				plugin: this.plugin,
				board: () => this.board,
				from: () => this.from,
				owner: this.comp,
				picker: this.picker,
				value: this.vals[key],
				hint: placeholder,
				label: label?.id ?? '',
				onChange: v => (this.vals[key] = v),
				onTick: () => this.saveTick(key),
			});
			label?.addEventListener('click', () => box.focus());
		} catch (e) {
			/* a version of Obsidian it doesn't work with? then the box from before it */
			console.error('Work Assistant: the live text box did not start', e);
			d.remove();
			this.swap(w, key, placeholder, rows);
		}
	}
	/** The box without live preview. It shows formatted until you click in, and its checkboxes work right there. */
	private swap(w: HTMLElement, key: BigKey, placeholder: string, rows: number): void {
		const a = this.area(w, { value: this.vals[key], placeholder, rows });
		const v = named(w.createDiv({ cls: 'wa-view markdown-rendered', attr: { tabindex: '0', role: 'button' } }), 'Formatted text. Click to edit');
		let turn = 0;
		const draw = () =>
			renderMarkdown(this.plugin, v, this.vals[key], this.board, this.from, this.comp, n => {
				if (!boxesMatch(v, this.vals[key])) {
					toast('Click the text and change the box there.');
					return;
				}
				this.vals[key] = toggleBox(this.vals[key], n);
				a.value = this.vals[key];
				void draw();
				this.saveTick(key);
			}).catch(() => v.setText(this.vals[key]));
		/* the drawn text is ready before it takes the place of the box, and is never lower than it: nothing around it moves */
		const show = async () => {
			const my = ++turn;
			if (!this.vals[key].trim()) return;
			await draw();
			if (my !== turn || !a.isConnected || a.doc.activeElement === a) return;
			const down = a.scrollTop / Math.max(1, a.scrollHeight - a.clientHeight);
			if (a.isShown()) v.setCssProps({ '--wa-min': `${a.offsetHeight}px` });
			this.steady(w, () => {
				a.hide();
				v.show();
			});
			v.scrollTop = down * (v.scrollHeight - v.clientHeight);
		};
		const edit = (e?: MouseEvent) => {
			turn++;
			const before = e ? lettersBefore(v, e) : null;
			const pos = before ? sourceAt(a.value, before.text) : a.value.length;
			a.setCssProps({ '--wa-min': `${v.offsetHeight}px` });
			v.hide();
			a.show();
			grow(a);
			a.focus({ preventScroll: true });
			a.setSelectionRange(pos, pos);
			if (!before) {
				a.scrollIntoView({ block: 'nearest' });
				return;
			}
			/* the line you clicked stays where it was */
			a.scrollTop = 0;
			const off = a.getBoundingClientRect().top + caretTop(a, pos) - 10 - before.y;
			a.scrollTop = off;
			const rest = off - a.scrollTop;
			if (Math.abs(rest) > 8) this.contentEl.scrollTop += rest;
		};
		a.addEventListener('input', () => (this.vals[key] = a.value));
		a.addEventListener('blur', () => window.setTimeout(() => a.isConnected && a.doc.activeElement !== a && void show(), 130));
		v.addEventListener('click', e => {
			if ((e.target as HTMLElement).closest('a, input, button, .internal-embed')) return;
			if (v.win.getSelection()?.toString()) return;
			edit(e);
		});
		v.addEventListener('keydown', e => {
			if ((e.key === 'Enter' || e.key === ' ') && e.target === v && !e.ctrlKey && !e.metaKey) {
				e.preventDefault();
				edit();
			}
		});
		this.picker.attach(a);
		const full = !!this.vals[key].trim();
		a.toggle(!full);
		v.toggle(full);
		void show();
	}
	/** Changes one box without moving the rest: what you just clicked, or else what is under the box, stays where it is on screen. */
	private steady(w: HTMLElement, change: () => void): void {
		const page = this.contentEl;
		const on = page.doc.activeElement;
		const mark = on && page.contains(on) && !w.contains(on) ? on : w.nextElementSibling;
		const was = mark?.getBoundingClientRect().top ?? 0;
		change();
		if (mark) page.scrollTop += mark.getBoundingClientRect().top - was;
	}
	private chipFields(w: HTMLElement): void {
		const store = this.plugin.store;
		const now = () => store.boards.get(this.board.id) ?? this.board;
		const src: CardData = { ...emptyCard(), ...(this.card ?? {}), ...(this.id ? {} : this.pre.card) };
		const tw = this.field(w, 'Tags');
		this.tags = new ChipField(tw, {
			id: tw.dataset.for,
			values: src.tags,
			placeholder: 'Add a tag',
			name: 'tag',
			clean: v => v.trim().replace(/^#/, '').toLowerCase(),
			suggest: (q, have) => suggestTags(store.tagCounts(this.board.id), q.replace(/^#/, ''), have),
			fresh: q => (store.tagCounts(this.board.id).has(q.replace(/^#/, '').toLowerCase()) ? '' : `New tag: ${q.replace(/^#/, '').toLowerCase()}`),
			label: (v, q) => shortTag(v, store.tagCounts(this.board.id).keys(), q.replace(/^#/, '')),
			draw: (el, v) => void tagPill(el, v, now(), undefined, shortTag(v, [...store.tagCounts(this.board.id).keys(), ...(this.tags?.all() ?? src.tags)])),
		});
		const pw = this.field(w, 'People');
		this.people = new ChipField(pw, {
			id: pw.dataset.for,
			values: src.people.map(k => findPerson(now(), k)?.name ?? k),
			placeholder: 'Add a person',
			name: 'person',
			clean: v => v.trim().replace(/^@/, '').slice(0, 80),
			suggest: (q, have) =>
				now()
					.people.map(p => p.name)
					.filter(n => !have.some(h => h.toLowerCase() === n.toLowerCase()) && n.toLowerCase().includes(q.replace(/^@/, '').toLowerCase()))
					.slice(0, 8),
			fresh: q => (findPerson(now(), q.replace(/^@/, '')) ? '' : `New person: ${q.replace(/^@/, '')}`),
			draw: (el, v) => {
				icon(el, 'user');
				el.createSpan({ text: v });
				setTooltip(el, findPerson(now(), v) ? `Open ${v}` : 'New person, added when you save');
			},
			open: v => {
				const p = findPerson(now(), v);
				if (p) this.plugin.openPerson(this.board.id, p.id);
			},
		});
	}
	private linkedFrom(el: HTMLElement, t: Card): void {
		const { cards, notes } = backlinks(this.plugin, t, this.board);
		if (!cards.length && !notes.length) return;
		const w = el.createDiv({ cls: 'wa-field' });
		w.createDiv({ cls: 'wa-label', text: 'Linked from' });
		const row = w.createDiv({ cls: 'wa-linked' });
		for (const x of cards) {
			cardChip(this.plugin, row, x.card);
			if (x.waits) row.createEl('small', { text: 'waits on this' });
		}
		for (const p of notes.slice(0, 12)) noteChip(this.plugin, row, p.replace(/\.md$/, ''), (p.split('/').pop() ?? p).replace(/\.md$/, ''), '');
	}
	private extra(el: HTMLElement, t: Card | null): void {
		const x = el.createEl('details', { cls: 'wa-extra' });
		x.open = this.plugin.local('extra') === '1';
		const s = x.createEl('summary');
		setIcon(s.createSpan({ cls: 'wa-ic wa-turn' }), 'chevron-right');
		s.createSpan({ text: 'Extra' });
		const filled = [this.vals.why && 'why', this.vals.done && 'done when', this.vals.review && 'review', t?.trail && 'trail'].filter(Boolean);
		if (filled.length) s.createSpan({ cls: 'wa-dim', text: filled.join(' · ') });
		x.addEventListener('toggle', () => {
			this.plugin.setLocal('extra', x.open ? '1' : '');
			x.querySelectorAll('textarea').forEach(grow);
		});
		const b = x.createDiv({ cls: 'wa-extra-body' });
		this.line(this.field(b, 'Why it matters', 'shows in your report'), 'why', 'The result you want', 200);
		if (!this.vals.handoff) this.big(this.field(b, 'Handoff', 'who has it, the latest ask, what is decided'), 'handoff', '- **owner:** worker', 2);
		this.big(this.field(b, 'Done when', 'what finished looks like'), 'done', 'Finished means…', 2);
		this.big(this.field(b, 'Review', 'results, links, what was checked'), 'review', 'What came out of it', 2);
		if (!t) return;
		const trail = trailOf(t).reverse();
		if (trail.length) {
			const d = b.createEl('details', { cls: 'wa-trail' });
			const ds = d.createEl('summary');
			setIcon(ds.createSpan({ cls: 'wa-ic wa-turn' }), 'chevron-right');
			ds.createSpan({ text: 'Why it changed' });
			ds.createSpan({ cls: 'wa-count', text: String(trail.length) });
			const ol = d.createEl('ol');
			for (const l of trail) {
				const li = ol.createEl('li');
				li.createEl('time', { text: `${fmtD(l.day)}${l.at ? ' ' + l.at : ''}` });
				renderLine(this.plugin, li.createSpan(), l.text, this.board, t.path);
			}
		}
		const made = createdDay(t);
		const facts = [
			`Created ${typeof t.created === 'number' ? fmtFull(t.created) : made ? `${fmtD(String(t.created))}, ${made.getFullYear()}` : 'not known'}`,
			`Updated ${t.updated ? fmtFull(t.updated) : 'not known'}`,
			hasDone(t) ? `Done ${fmtFull(t.doneAt ?? 0)}${took(t) ? ` (${took(t)})` : ''}` : '',
		];
		const p = b.createDiv({ cls: 'wa-facts' });
		facts.filter(Boolean).forEach(f => p.createSpan({ text: f }));
		p.createSpan({ cls: 'wa-path', text: t.path });
	}

	/* ---------------- actions */
	private more(e: MouseEvent, t: Card): void {
		const m = new Menu();
		this.menu(m, t);
		m.addSeparator();
		m.addItem(i =>
			i
				.setTitle('Delete')
				.setIcon('trash-2')
				.setWarning(true)
				.onClick(() => {
					this.finish();
					void this.plugin.act.remove(t.id);
				}),
		);
		m.showAtMouseEvent(e);
	}
	/** Also in the menu of a card's own tab. */
	menu(m: Menu, t: Card): void {
		m.addItem(i => i.setTitle('Open as a note').setIcon('file-text').onClick(() => void this.asNote(t)));
		m.addItem(i => i.setTitle('Copy as text').setIcon('copy').onClick(() => void copy(cardAsText({ ...t, ...this.read() }, this.board, s => plain(this.plugin, s, this.board)), 'Copied. Paste it in a chat, an email or an AI.')));
		m.addItem(i =>
			i
				.setTitle(isArchived(t) ? 'Back to the board' : 'Archive')
				.setIcon('archive')
				.onClick(() => {
					this.finish();
					void (isArchived(t) ? this.plugin.act.restore(t.id) : this.plugin.act.archive(t.id));
				}),
		);
	}
	private async asNote(t: Card): Promise<void> {
		/* a new title renames the file, so that comes first */
		if (this.tab) await this.flush();
		this.plugin.leave(() => void this.plugin.openNote(this.card?.path ?? t.path));
	}
	private read(): Partial<CardData> {
		const f = this.flags;
		const t = this.card;
		const title = this.vals.title.replace(/\s+/g, ' ').trim();
		/* the file is named after the title, so a tab waits until you are done with it */
		const busy = this.tab && !!this.start && !this.leaving;
		const on = (box: string) => busy && !!this.contentEl.querySelector(`${box} input:focus`);
		const half = this.tab && !!this.start && (!title || on('.wa-title'));
		return {
			title: half ? (this.start0.title ?? '') : title,
			status: this.status,
			high: f.has('high'),
			med: f.has('med'),
			low: f.has('low'),
			tags: [...new Set(this.tags.all(!busy))],
			people: this.people.all(!busy),
			/* a date box gives nothing, or the year 2, while you are typing in it */
			due: on('.wa-due-row') && !/^[1-9]/.test(this.vals.due) ? (this.start0.due ?? '') : this.vals.due,
			summary: this.vals.summary.trim(),
			why: this.vals.why.trim(),
			goal: this.vals.goal.trim(),
			handoff: this.vals.handoff.trim(),
			done: this.vals.done.trim(),
			review: this.vals.review.trim(),
			next: this.vals.next.trim(),
			blockers: this.vals.blockers.trim(),
			energy: this.energy,
			tmr: f.has('tmr') ? (t && isTmr(t) ? t.tmr : tmrDay()) : '',
			later: f.has('later'),
			staleMark: f.has('stale'),
		};
	}
	/** Ticking a box saves right away, without touching anything else that isn't saved. */
	private saveTick(key: BigKey): void {
		if (!this.id || this.tab) return;
		const v = this.vals[key].trim();
		this.start0 = { ...this.start0, [key]: v };
		this.start = JSON.stringify(this.start0);
		void this.plugin.store.setCard(this.id, { [key]: v }).catch(() => {});
	}
	private async save(): Promise<void> {
		if (this.saving) return;
		if (this.id && !this.dirty()) {
			this.finish();
			return;
		}
		if (!this.read().title) {
			this.err.setText('Add a title first.');
			this.contentEl.querySelector<HTMLElement>('.wa-title input')?.focus();
			return;
		}
		if (await this.write()) this.finish();
	}
	/** Saves what you changed, and nothing else. False when that didn't work. */
	private async write(): Promise<boolean> {
		const v = this.read();
		const before = this.card;
		const { store } = this.plugin;
		const bid = this.board.id;
		this.saving = true;
		if (this.mainButton) this.mainButton.disabled = true;
		try {
			if (this.id && !before) throw new Error("its file is gone or can't be read right now");
			const names = (x: Partial<CardData>) => peopleIn(parts(this.plugin, LINK_KEYS.map(k => x[k] ?? '').join('\n'), this.board));
			const was = this.start0;
			const c: Partial<CardData> = this.id ? Object.fromEntries(Object.entries(v).filter(([k, x]) => JSON.stringify(x) !== JSON.stringify(was[k as keyof CardData]))) : v;
			const named = names(v).filter(i => !names(was).includes(i) || !this.id);
			if (!this.id || c.people || named.length) c.people = await this.peopleIds(withNamed(store.boards.get(bid) ?? this.board, v.people ?? [], [], named));
			const want = this.flags.has('today');
			/* what this save changes is on screen already. If something else changed too, it still has to be drawn */
			if (before && this.shown === this.stamp(before)) this.shown = this.stamp({ ...before, ...c, people: named.length ? before.people : (c.people ?? before.people) }, want);
			let id = this.id;
			if (id) {
				if (c.status) await store.place(id, c.status, store.column(bid, c.status).length, { ask: false });
				delete c.status;
				if (Object.keys(c).length) await store.setCard(id, c);
			} else {
				id = await store.addCard(bid, c);
				if (this.pre.inbox) await store.removeNote(bid, this.pre.inbox);
			}
			const b = store.boards.get(bid);
			if (b) {
				const l = store.todayIds(b);
				if (want !== l.includes(id)) await store.setToday(bid, want ? [...l, id] : l.filter(x => x !== id));
			}
			if (!this.id) toast(['Card added', v.title ?? '']);
			this.start0 = v;
			this.start = JSON.stringify(v);
			this.today0 = want;
			this.err.setText('');
			return true;
		} catch (e) {
			this.err.setText(`Not saved: ${say(e)}. Your text is still here. Try again, or copy it.`);
			return false;
		} finally {
			this.saving = false;
			if (this.mainButton) this.mainButton.disabled = false;
		}
	}
	/** Names typed here, as the ids of that board's people. A name nobody has yet becomes a new person. */
	private async peopleIds(names: string[]): Promise<string[]> {
		const out: string[] = [];
		for (const n of names) {
			const b = this.plugin.store.boards.get(this.board.id) ?? this.board;
			const id = findPerson(b, n)?.id ?? (await this.plugin.store.addPerson(this.board.id, { name: n })).id;
			if (!out.includes(id)) out.push(id);
		}
		return out;
	}
}

/** "Blocked on what?", asked once when a card moves to Blocked with no reason on it. */
export class BlockedAsk extends Popup {
	constructor(plugin: WorkAssistantPlugin, board: Board, card: Card) {
		super(plugin, 'Blocked on what?', 'small');
		const el = this.contentEl;
		el.createEl('p', { cls: 'wa-dim', text: card.title });
		const i = this.input(el, { placeholder: "Like: waiting on @mike, or a card's name", max: 200 });
		named(i, `What ${card.title} is blocked on`);
		el.createEl('p', { cls: 'wa-dim', text: 'Shows on the card. Leave it empty to skip.' });
		const pick = new LinkPicker(plugin, () => board, card.id);
		pick.attach(i, true);
		this.inner = () => pick.hide();
		this.dirty = () => !!i.value.trim();
		const save = () => {
			const v = i.value.trim();
			this.finish();
			if (!v) return;
			const people = withNamed(board, card.people, [], peopleIn(parts(plugin, v, board)));
			void plugin.store.setCard(card.id, { blockers: v, ...(people.length === card.people.length ? {} : { people }) }).catch(() => {});
		};
		const { right } = this.bar();
		button(right, { text: 'Skip', onClick: () => this.finish() });
		this.main(right, 'Save', save);
		i.addEventListener('keydown', e => {
			if (e.key === 'Enter' && !e.isComposing && !e.ctrlKey && !e.metaKey) {
				e.preventDefault();
				save();
			}
		});
		this.focus(i);
	}
}
