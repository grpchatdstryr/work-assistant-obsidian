/* Dragging cards, today items and timeline dots. Ported from Work Assistant's board.js: a mouse drags after a small
   move, a finger after a short hold. Drop on a column moves the card, on today adds it there, on a timeline day sets
   its due date. Uses pointer events, so it works the same with a mouse, a pen and a finger, in any window. */
import type WorkAssistantPlugin from '../main';
import type { Status } from '../core/types';
import { WD, addD, fmtDate, isoD } from '../core/dates';
import { tap, toast } from './kit';

type Source = 'board' | 'today' | 'dot';
interface Drag {
	id: string;
	bid: string;
	from: Source;
	el: HTMLElement;
	win: Window;
	doc: Document;
	x0: number;
	y0: number;
	x: number;
	y: number;
	dx: number;
	dy: number;
	touch: boolean;
	pid: number;
	on: boolean;
	timer: number;
	menuTimer: number;
	hold: [number, number];
	ghost?: HTMLElement;
	line: HTMLElement;
	mark: HTMLElement;
	zone: HTMLElement | null;
	kind: '' | 'col' | 'today' | 'time';
	before: string;
	after: string;
	day: string;
	off: boolean;
	raf: number;
	stop: () => void;
}
/** What the timeline shows now, so a place on it can be read as a day. */
export interface TimeRange {
	start: Date;
	days: number;
}

export class DragControl {
	private d: Drag | null = null;
	/** Clicks right after a drop belong to the drag, not to the card. */
	private quietUntil = 0;
	range: TimeRange = { start: new Date(), days: 30 };
	/** Something on screen wanted to redraw while a card was in the air. */
	private waiting = new Set<() => void>();

	constructor(private plugin: WorkAssistantPlugin) {}
	get active(): boolean {
		return !!this.d?.on;
	}
	/** A button or a finger is down on a card. Nothing is drawn again until it is up, so the card stays under it. */
	get busy(): boolean {
		return !!this.d;
	}
	get quiet(): boolean {
		return Date.now() < this.quietUntil;
	}
	whenDone(fn: () => void): void {
		this.waiting.add(fn);
	}
	cancel(): void {
		if (this.d) this.end(false);
	}
	/** Makes an element something you can drag. */
	source(el: HTMLElement, id: string, bid: string, from: Source): void {
		el.addEventListener('pointerdown', e => {
			if (this.d || e.button > 0 || !e.isPrimary) return;
			if (from !== 'dot' && (e.target as HTMLElement).closest('button, a, input, select, textarea, label')) return;
			this.arm(e, el, id, bid, from);
		});
	}
	private arm(e: PointerEvent, el: HTMLElement, id: string, bid: string, from: Source): void {
		const win = el.win;
		const doc = el.doc;
		const move = (x: PointerEvent) => this.move(x);
		const up = (x: PointerEvent) => x.pointerId === this.d?.pid && this.end(true);
		const cancel = (x: PointerEvent) => x.pointerId === this.d?.pid && this.end(false);
		const noScroll = (x: TouchEvent) => this.d?.on && x.cancelable && x.preventDefault();
		const key = (x: KeyboardEvent) => {
			if (x.key !== 'Escape' || !this.d?.on) return;
			x.preventDefault();
			x.stopPropagation();
			this.end(false);
		};
		const noMenu = (x: Event) => this.d && x.preventDefault();
		win.addEventListener('pointermove', move, { passive: false });
		win.addEventListener('pointerup', up);
		win.addEventListener('pointercancel', cancel);
		doc.addEventListener('touchmove', noScroll, { passive: false });
		win.addEventListener('keydown', key, true);
		if (e.pointerType !== 'mouse') doc.addEventListener('contextmenu', noMenu, true);
		const stop = () => {
			win.removeEventListener('pointermove', move);
			win.removeEventListener('pointerup', up);
			win.removeEventListener('pointercancel', cancel);
			doc.removeEventListener('touchmove', noScroll);
			win.removeEventListener('keydown', key, true);
			doc.removeEventListener('contextmenu', noMenu, true);
		};
		const touch = e.pointerType !== 'mouse';
		this.d = {
			id, bid, from, el, win, doc, touch, stop, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, dx: 0, dy: 0, pid: e.pointerId, on: false,
			timer: 0, menuTimer: 0, hold: [0, 0], line: createEl('li', { cls: 'wa-dropline' }), mark: createDiv({ cls: 'wa-daymark' }), zone: null, kind: '', before: '', after: '', day: '', off: false, raf: 0,
		};
		this.d.mark.createSpan();
		if (touch) this.d.timer = win.setTimeout(() => this.start(), 240);
	}
	private move(e: PointerEvent): void {
		const d = this.d;
		if (!d || e.pointerId !== d.pid) return;
		d.x = e.clientX;
		d.y = e.clientY;
		if (!d.on) {
			const far = Math.hypot(d.x - d.x0, d.y - d.y0);
			if (d.touch) {
				if (far > 12) this.end(false);
			} else if (far > 5) this.start();
			return;
		}
		if (d.menuTimer && Math.hypot(d.x - d.hold[0], d.y - d.hold[1]) >= 9) {
			d.win.clearTimeout(d.menuTimer);
			d.menuTimer = 0;
		}
		e.preventDefault();
	}
	private start(): void {
		const d = this.d;
		if (!d || d.on) return;
		const t = this.plugin.store.cards.get(d.id);
		if (!t || !d.el.isConnected) {
			this.end(false);
			return;
		}
		const r = d.el.getBoundingClientRect();
		d.on = true;
		const g = d.doc.body.createDiv({ cls: 'wa wa-ghost', attr: { 'aria-hidden': 'true' } });
		this.plugin.look(g, this.plugin.store.boards.get(d.bid));
		if (d.from === 'dot') {
			g.addClass('is-pill');
			g.setText(t.title);
			d.dx = -14;
			d.dy = 34;
		} else {
			const c = d.el.cloneNode(true) as HTMLElement;
			c.removeAttribute('tabindex');
			g.append(c);
			g.setCssProps({ '--wa-w': `${r.width}px` });
			d.dx = d.x0 - r.left;
			d.dy = -14;
		}
		d.ghost = g;
		d.el.addClass('is-dragged');
		d.doc.body.addClass('wa-dragging');
		d.win.getSelection()?.removeAllRanges();
		if (d.touch) {
			tap();
			if (d.from !== 'dot') {
				d.hold = [d.x, d.y];
				/* a finger that holds still gets the card's menu instead */
				d.menuTimer = d.win.setTimeout(() => {
					if (this.d !== d || !d.menuTimer) return;
					const { id, x, y, doc } = d;
					this.end(false);
					this.plugin.cardMenu(id).showAtPosition({ x, y }, doc);
				}, 450);
			}
		}
		this.over();
		const tick = () => {
			if (this.d !== d) return;
			this.scroll(d);
			this.over();
			d.raf = d.win.requestAnimationFrame(tick);
		};
		d.raf = d.win.requestAnimationFrame(tick);
	}
	private scroll(d: Drag): void {
		const near = (el: HTMLElement | null) => {
			if (!el) return;
			const r = el.getBoundingClientRect();
			if (d.x < r.left || d.x > r.right || d.y < r.top - 20 || d.y > r.bottom + 20) return;
			if (d.y < r.top + 44) el.scrollTop -= 12;
			else if (d.y > r.bottom - 44) el.scrollTop += 12;
			if (d.x < r.left + 50) el.scrollLeft -= 14;
			else if (d.x > r.right - 50) el.scrollLeft += 14;
		};
		const at = d.doc.elementFromPoint(d.x, d.y);
		near(at?.closest<HTMLElement>('.wa-list') ?? null);
		near(at?.closest<HTMLElement>('.wa-board') ?? null);
		near(at?.closest<HTMLElement>('.wa-scroll') ?? null);
	}
	private over(): void {
		const d = this.d;
		const g = d?.ghost;
		if (!d || !g) return;
		g.setCssProps({ '--wa-x': `${d.x - d.dx}px`, '--wa-y': `${d.y - d.dy}px` });
		let z = d.doc.elementFromPoint(d.x, d.y)?.closest<HTMLElement>('.wa-col, [data-wa-today], [data-wa-time]') ?? null;
		if (z && z.dataset.board !== d.bid) z = null;
		let kind: Drag['kind'] = !z ? '' : z.dataset.waToday !== undefined ? 'today' : z.dataset.waTime !== undefined ? 'time' : 'col';
		if (kind === 'col' && d.from !== 'board') {
			z = null;
			kind = '';
		}
		if (d.from === 'dot') {
			/* a dot pulled off the strip loses its date */
			const s = d.el.closest('[data-wa-time]')?.getBoundingClientRect();
			d.off = !z && !!s && (d.y < s.top - 24 || d.y > s.bottom + 24);
			g.toggleClass('is-off', d.off);
			const name = this.plugin.store.cards.get(d.id)?.title ?? '';
			const want = d.off ? 'Drop to clear the date' : name;
			if (g.textContent !== want) g.setText(want);
		}
		if (d.zone !== z) {
			d.zone?.removeClass('is-over');
			z?.addClass('is-over');
			d.zone = z;
		}
		d.kind = kind;
		if (kind !== 'time') d.mark.remove();
		if (!z || kind === 'time') d.line.remove();
		if (!z) return;
		if (kind === 'time') {
			const r = z.getBoundingClientRect();
			const { start, days } = this.range;
			const i = Math.max(0, Math.min(days - 1, Math.floor(((d.x - r.left) / r.width) * days)));
			const day = addD(start, i);
			d.day = isoD(day);
			d.mark.setCssProps({ '--wa-l': `${(i / days) * 100}%`, '--wa-w': `${100 / days}%` });
			const label = `${WD[day.getDay()] ?? ''} ${fmtDate(day)}`;
			if (d.mark.firstElementChild && d.mark.textContent !== label) d.mark.firstElementChild.setText(label);
			if (d.mark.parentNode !== z) z.append(d.mark);
			return;
		}
		const list = z.querySelector('.wa-list') ?? z;
		const items = Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-id]')).filter(x => x.dataset.id !== d.id);
		let i = items.findIndex(x => {
			const r = x.getBoundingClientRect();
			return d.y < r.top + r.height / 2;
		});
		if (i < 0) i = items.length;
		d.before = items[i]?.dataset.id ?? '';
		d.after = items[i - 1]?.dataset.id ?? '';
		const ref = items[i] ?? list.querySelector(':scope > .wa-empty');
		if (d.line.parentNode !== list || d.line.nextElementSibling !== ref) list.insertBefore(d.line, ref);
	}
	private end(ok: boolean): void {
		const d = this.d;
		if (!d) return;
		this.d = null;
		d.stop();
		d.win.clearTimeout(d.timer);
		d.win.clearTimeout(d.menuTimer);
		d.win.cancelAnimationFrame(d.raf);
		d.ghost?.remove();
		d.line.remove();
		d.mark.remove();
		d.zone?.removeClass('is-over');
		d.el.removeClass('is-dragged');
		d.doc.body.removeClass('wa-dragging');
		if (d.on) {
			this.quietUntil = Date.now() + 350;
			if (ok) this.drop(d);
		}
		const w = [...this.waiting];
		this.waiting.clear();
		w.forEach(fn => fn());
	}
	/** Where in a list the card landed, counted without the card itself. */
	private index(d: Drag, ids: string[]): number {
		const at = ids.indexOf(d.before);
		if (d.before && at >= 0) return at;
		const a = ids.indexOf(d.after);
		return d.after && a >= 0 ? a + 1 : ids.length;
	}
	private drop(d: Drag): void {
		const { store, act } = this.plugin;
		const t = store.cards.get(d.id);
		const b = store.boards.get(d.bid);
		if (!t || !b) return;
		if (d.from === 'dot' && d.off && !d.kind) {
			void act.due(t.id, null);
			return;
		}
		if (d.kind === 'time' && d.day) {
			const [y = 0, m = 1, day = 1] = d.day.split('-').map(Number);
			void act.due(t.id, new Date(y, m - 1, day));
		} else if (d.kind === 'today') {
			const was = store.todayIds(b);
			const l = was.filter(x => x !== t.id);
			l.splice(this.index(d, l), 0, t.id);
			if (l.join() === was.join()) return;
			void store.setToday(b.id, l).catch(() => {});
			if (!was.includes(t.id)) toast(['Added to today', t.title], () => store.setToday(b.id, was));
		} else if (d.kind === 'col' && d.from === 'board') {
			const st = d.zone?.dataset.col as Status | undefined;
			if (!st) return;
			const col = store.column(b.id, st).filter(x => x.id !== t.id);
			const i = this.index(d, col.map(x => x.id));
			const now = store.column(b.id, t.status).map(x => x.id);
			if (st === t.status && now.indexOf(t.id) === i) return;
			void store.place(t.id, st, i).catch(() => {});
		}
		if (d.touch) tap();
	}
}
