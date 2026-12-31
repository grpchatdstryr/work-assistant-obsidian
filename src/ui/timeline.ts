/* The timeline: every due date on one strip, from a week to a year. Ported from Work Assistant's board.js. */
import { Menu, setTooltip } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import type { Board, Card } from '../core/types';
import { PRW, isLater, isMed, isOverdue, prio } from '../core/cards';
import { MON, WD, addD, ddiff, fmtDate, fmtDue, pd, today0 } from '../core/dates';
import { hint, segment } from './kit';

export const ZOOM: [number, string, string][] = [
	[7, '1 week', '1w'],
	[14, '2 weeks', '2w'],
	[30, '1 month', '1m'],
	[91, '3 months', '3m'],
	[365, '1 year', '1y'],
];
export function drawTimeline(plugin: WorkAssistantPlugin, el: HTMLElement, b: Board, show: (t: Card) => boolean, setZoom: (n: number) => void): void {
	const n = plugin.zoom;
	const before = Math.round(n * 0.25);
	const start = addD(today0(), -before);
	const end = addD(start, n - 1);
	plugin.drag.range = { start, days: n };
	const all = plugin.store.live(b.id).filter(t => pd(t.due));
	const vis = all.filter(show);
	const late = all.filter(isOverdue).length;
	const today = new Set(plugin.store.todayIds(b));
	const x = (i: number) => `${(((i + 0.5) / n) * 100).toFixed(3)}%`;
	el.empty();
	const h = el.createDiv({ cls: 'wa-time-head' });
	h.createEl('h3', { text: 'Timeline' });
	const s = h.createSpan({ cls: 'wa-dim', text: all.length ? `${all.length} with a due date` : 'No due dates yet' });
	if (late) s.createEl('b', { cls: 'wa-late', text: ` · ${late} overdue` });
	const seg = segment(h, 'How far to look', ZOOM.map(z => [z[0], z[1]]), n, setZoom);
	Array.from(seg.children).forEach((c, i) => {
		c.empty();
		c.createSpan({ cls: 'wa-long', text: ZOOM[i]?.[1] ?? '' });
		c.createSpan({ cls: 'wa-short', text: ZOOM[i]?.[2] ?? '' });
	});

	const strip = el.createDiv({ cls: 'wa-strip', attr: { 'data-wa-time': '', 'data-board': b.id } });
	const edges = strip.createDiv({ cls: 'wa-edges' });
	const area = strip.createDiv({ cls: 'wa-dots' });
	const axis = strip.createDiv({ cls: 'wa-axis' });
	for (let i = 0; i < n; i++) {
		const d = addD(start, i);
		const first = d.getDate() === 1;
		const mon = d.getDay() === 1;
		if (n === 365 && !first && !mon) continue;
		axis.createEl('i', { cls: first ? 'is-month' : mon ? 'is-week' : '' }).setCssProps({ '--wa-l': x(i) });
		const m = MON[d.getMonth()] ?? '';
		let label = '';
		if (n === 7) label = `${WD[d.getDay()] ?? ''} ${d.getDate()}`;
		else if (n === 14) label = first ? `${m} 1` : String(d.getDate());
		else if (n === 30) label = mon ? fmtDate(d) : '';
		else if (first) label = d.getMonth() === 0 ? String(d.getFullYear()) : m;
		if (label) axis.createSpan({ cls: first ? 'is-month' : '', text: label }).setCssProps({ '--wa-l': x(i) });
	}
	let lo = 0;
	let hi = 0;
	const inside: [number, Card][] = [];
	for (const t of vis) {
		const i = ddiff(pd(t.due) ?? start, start);
		if (i < 0) lo++;
		else if (i >= n) hi++;
		else inside.push([i, t]);
	}
	inside.sort((a, c) => a[0] - c[0] || PRW[prio(c[1])] - PRW[prio(a[1])]);
	const gap = (26 / Math.max(200, (el.clientWidth || 600) - 40)) * 100;
	const lanes: number[] = [];
	const dots: [number, HTMLElement][] = [];
	for (const [i, t] of inside) {
		const p = ((i + 0.5) / n) * 100;
		let lane = lanes.findIndex(q => q < p - gap);
		if (lane < 0) lane = lanes.length < 4 ? lanes.length : lanes.indexOf(Math.min(...lanes));
		lanes[lane] = p;
		const od = isOverdue(t);
		const cls = `wa-dot${t.high ? ' is-high' : isMed(t) ? ' is-med' : ''}${od ? ' is-over' : ''}${t.status === 'done' ? ' is-done' : ''}${isLater(t) ? ' is-later' : ''}${today.has(t.id) ? ' is-today' : ''}`;
		const dot = area.createEl('button', { cls, attr: { type: 'button', 'data-id': t.id } });
		const tip = `${t.title}, due ${fmtDue(t.due)}${od ? ', overdue' : ''}${t.status === 'done' ? ', done' : ''}${today.has(t.id) ? ', on today' : ''}`;
		dot.setAttribute('aria-label', tip);
		hint(dot, tip);
		dot.addEventListener('click', () => !plugin.drag.quiet && plugin.openCard(t.id));
		dot.addEventListener('contextmenu', e => {
			e.preventDefault();
			const m = new Menu();
			m.addItem(o => o.setTitle('Open card').setIcon('square-kanban').onClick(() => plugin.openCard(t.id)));
			m.addItem(o => o.setTitle('Clear the due date').setIcon('calendar-x').onClick(() => void plugin.act.due(t.id, null)));
			m.showAtMouseEvent(e);
		});
		plugin.drag.source(dot, t.id, b.id, 'dot');
		dots.push([lane, dot]);
	}
	const height = Math.max(1, lanes.length) * 28 + 2;
	area.setCssProps({ '--wa-h': `${height}px` });
	for (const [lane, dot] of dots) {
		const t = plugin.store.cards.get(dot.dataset.id ?? '');
		const i = ddiff(pd(t?.due) ?? start, start);
		dot.setCssProps({ '--wa-l': x(i), '--wa-t': `${lane * 28 + 2}px`, '--wa-stem': `${height - (lane * 28 + 2) - 23}px` });
	}
	if (!all.length) area.createEl('p', { cls: 'wa-time-empty', text: 'Drag a card onto a day to set its due date' });
	else if (!vis.length) area.createEl('p', { cls: 'wa-time-empty', text: 'No dated cards match your filters' });
	const wider = ZOOM[ZOOM.findIndex(z => z[0] === n) + 1];
	const edge = (count: number, left: boolean) => {
		if (!count) return;
		const e = edges.createEl('button', { cls: left ? 'is-left' : 'is-right', text: left ? `← ${count}` : `${count} →`, attr: { type: 'button' } });
		setTooltip(e, `${count} more ${left ? 'before' : 'after'} this${wider ? '. Click to zoom out' : ''}`);
		if (wider) e.addEventListener('click', () => setZoom(wider[0]));
	};
	edge(lo, true);
	edge(hi, false);
	const now = strip.createDiv({ cls: 'wa-now' });
	now.setCssProps({ '--wa-l': x(before) });
	now.createSpan({ text: 'Today' });
	const f = el.createDiv({ cls: 'wa-time-foot' });
	f.createSpan({ text: `${fmtDate(start)} to ${fmtDate(end)}${end.getFullYear() === start.getFullYear() ? '' : `, ${end.getFullYear()}`}` });
	const key = f.createDiv({ cls: 'wa-key' });
	for (const [c, l] of [['', 'due'], ['is-high', 'high'], ['is-over', 'overdue'], ['is-done', 'done'], ['is-today', 'on today']] as const) {
		const k = key.createSpan();
		k.createEl('i', { cls: c });
		k.appendText(l);
	}
}
