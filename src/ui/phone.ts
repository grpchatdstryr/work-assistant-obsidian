/* Phones only: keeps a popup sitting right on top of the on-screen keyboard. The look is in styles.css, under "phones". */
import { roomNow } from '../core/keyboard';
import type { Room } from '../core/keyboard';

const types = (el: Element | null): boolean => !!el?.matches('textarea, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="date"], [type="time"], [type="button"])');

/** Where you can see on this screen right now, for something that lives in an area ending at `bottom`. */
export function room(win: Window, bottom: number): Room {
	const v = win.visualViewport;
	const { width, height } = win.screen;
	const upright = win.innerHeight >= win.innerWidth || win.innerWidth <= Math.min(width, height);
	return roomNow({
		bottom,
		screen: Math.max(win.innerHeight, upright ? Math.max(width, height) : Math.min(width, height)),
		view: v && v.scale < 1.05 ? { top: v.offsetTop, height: v.height } : null,
		keyboard: parseFloat(win.getComputedStyle(win.document.body).getPropertyValue('--keyboard-height')) || 0,
	});
}
/** Follows the keyboard while the popup is open. Gives back the way to stop. */
export function followKeyboard(el: HTMLElement): () => void {
	const { win, doc } = el;
	const area = el.parentElement ?? doc.body;
	let was = '';
	const look = () => {
		if (!el.isConnected) return;
		const at = doc.activeElement;
		const r = room(win, area.getBoundingClientRect().bottom);
		const open = r.open && types(at);
		const tall = r.end - r.top;
		const now = [r.cover, r.top, tall, open].join();
		if (now === was) return;
		was = now;
		el.setCssProps({ '--wa-kb': `${r.cover}px`, '--wa-vt': `${r.top}px`, '--wa-room': `${tall}px` });
		el.toggleClass('is-typing', open);
		el.toggleClass('is-tight', open && tall < 340);
		if (open && at && el.contains(at)) win.requestAnimationFrame(() => at.isConnected && at.scrollIntoView({ block: 'nearest' }));
	};
	/* the keyboard slides in, and not every phone says when it is done */
	const timers = new Set<number>();
	const soon = (e?: Event) => {
		/* going from one box to the next leaves and enters: wait, so the buttons don't jump under your finger */
		if (e?.type !== 'focusout') look();
		for (const ms of [120, 350, 700]) {
			const t = win.setTimeout(() => {
				timers.delete(t);
				look();
			}, ms);
			timers.add(t);
		}
	};
	const v = win.visualViewport;
	const sized = new ResizeObserver(look);
	sized.observe(area);
	const vars = new MutationObserver(look);
	for (const x of [doc.body, doc.documentElement]) vars.observe(x, { attributes: true, attributeFilter: ['style', 'class'] });
	v?.addEventListener('resize', look);
	v?.addEventListener('scroll', look);
	win.addEventListener('resize', soon);
	doc.addEventListener('focusin', soon);
	doc.addEventListener('focusout', soon);
	soon();
	return () => {
		timers.forEach(t => win.clearTimeout(t));
		sized.disconnect();
		vars.disconnect();
		v?.removeEventListener('resize', look);
		v?.removeEventListener('scroll', look);
		win.removeEventListener('resize', soon);
		doc.removeEventListener('focusin', soon);
		doc.removeEventListener('focusout', soon);
	};
}
