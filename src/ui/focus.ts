/* Focus: one card, its next step, and a timer. Closing it ends the timer, the same as in Work Assistant. */
import type WorkAssistantPlugin from '../main';
import { colName } from '../core/types';
import { isMed } from '../core/cards';
import { Popup, button, icon, pill, segment, tap, toast } from './kit';
import { plain } from './text';

const ROUND = 2 * Math.PI * 52;
const MIN = 60_000;
export class FocusPopup extends Popup {
	private len: number;
	private left: number;
	private end = 0;
	private timer = 0;
	private clock!: HTMLElement;
	private ring!: SVGCircleElement;
	private go!: HTMLButtonElement;

	constructor(
		plugin: WorkAssistantPlugin,
		private id: string,
	) {
		super(plugin, 'Focus', 'small');
		this.modalEl.addClass('wa-focus');
		const m = Number(plugin.local('focus')) || 25;
		this.len = ([15, 25, 50].includes(m) ? m : 25) * MIN;
		this.left = this.len;
	}
	override onOpen(): void {
		super.onOpen();
		this.draw();
	}
	override onClose(): void {
		window.clearInterval(this.timer);
		super.onClose();
	}
	private draw(): void {
		const t = this.plugin.store.cards.get(this.id);
		const b = t && this.plugin.store.boards.get(t.board);
		if (!t || !b) {
			this.finish();
			return;
		}
		const el = this.contentEl;
		el.empty();
		const m = el.createDiv({ cls: 'wa-pills' });
		pill(m, colName(t.status), `is-st-${t.status}`);
		if (t.high) pill(m, 'High', 'is-high');
		else if (isMed(t)) pill(m, 'Medium', 'is-med');
		el.createEl('h2', { text: t.title });
		if (t.next) {
			const s = el.createDiv({ cls: 'wa-focus-next' });
			s.createEl('b', { text: 'Next step' });
			const p = s.createEl('p');
			icon(p, 'arrow-right');
			p.createSpan({ text: plain(this.plugin, t.next, b) });
		}
		if (t.done) {
			const s = el.createDiv({ cls: 'wa-focus-done' });
			s.createEl('b', { text: 'Done when' });
			s.createEl('p', { text: plain(this.plugin, t.done, b).replace(/^\s*[-*+]\s+(\[.\]\s+)?/gm, '• ') });
		}
		if (!t.next && !t.done) el.createEl('p', { cls: 'wa-dim', text: 'No next step yet. Open the card and add one tiny first action.' });
		const w = el.createDiv({ cls: 'wa-timer' });
		const svg = w.createSvg('svg', { attr: { viewBox: '0 0 120 120', 'aria-hidden': 'true' } });
		svg.createSvg('circle', { attr: { cx: 60, cy: 60, r: 52 } });
		this.ring = svg.createSvg('circle', { cls: 'is-left', attr: { cx: 60, cy: 60, r: 52, 'stroke-dasharray': ROUND.toFixed(1) } });
		this.clock = w.createDiv({ cls: 'wa-clock', attr: { role: 'timer' } });
		segment(el, 'Timer length', [[15, '15 min'], [25, '25 min'], [50, '50 min']], this.len / MIN, n => {
			this.stop();
			this.len = this.left = n * MIN;
			this.plugin.setLocal('focus', String(n));
			this.draw();
		});
		const { left, right } = this.bar();
		button(left, {
			text: 'Open card',
			onClick: () => {
				this.finish();
				this.plugin.openCard(this.id);
			},
		});
		button(right, {
			text: 'Reset',
			onClick: () => {
				this.stop();
				this.left = this.len;
				this.tick();
			},
		});
		this.go = this.main(right, 'Start', () => this.toggle());
		this.tick();
		this.focus(this.go);
	}
	private stop(): void {
		window.clearInterval(this.timer);
		this.end = 0;
		this.go?.setText('Start');
	}
	private toggle(): void {
		if (this.end) {
			this.left = Math.max(0, this.end - Date.now());
			this.stop();
		} else {
			if (this.left <= 0) this.left = this.len;
			this.end = Date.now() + this.left;
			window.clearInterval(this.timer);
			this.timer = window.setInterval(() => this.tick(), 250);
			this.go.setText('Pause');
		}
		this.tick();
	}
	private tick(): void {
		let rest = this.end ? this.end - Date.now() : this.left;
		if (this.end && rest <= 0) {
			this.stop();
			this.left = rest = 0;
			toast('Focus time is up. Nice work.');
			tap();
		}
		const s = Math.ceil(rest / 1000);
		this.clock.setText(rest <= 0 ? "Time's up" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
		this.ring.setCssProps({ '--wa-off': (ROUND * (1 - rest / this.len)).toFixed(1) });
	}
}
