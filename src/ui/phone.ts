/* Phones and tablets: keeps a popup sitting right on top of the on-screen keyboard, and a notice out from under an open side
   panel. The look is in styles.css, under "phones". */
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
/** With a side panel open, Obsidian pushes the page you were on aside, and it lies over part of a notice. This keeps the
    whole notice in the part you can see, for as long as it shows. It looks at what is really on top, so it works for both panels. */
export function keepClear(el: HTMLElement): void {
	const { win, doc } = el;
	/* a finger on it may be pushing it away: don't pull it back */
	let held = false;
	el.addEventListener('touchstart', () => (held = true), { passive: true });
	for (const k of ['touchend', 'touchcancel']) el.addEventListener(k, () => (held = false), { passive: true });
	const look = () => {
		if (held) return;
		/* back to where Obsidian put it, and measure from there. Nothing is painted in between */
		el.removeClass('wa-fit');
		const r = el.getBoundingClientRect();
		const y = (r.top + r.bottom) / 2;
		const free = (x: number): boolean => el.contains(doc.elementFromPoint(x, y));
		let a = r.left + 2;
		let z = r.right - 2;
		if (r.width < 120 || (free(a + 12) && free(z - 12))) return;
		while (a < z && !free(a)) a += 4;
		while (z > a && !free(z)) z -= 4;
		/* still sliding in, or hardly any room: leave it */
		if (z - a < 180) return;
		const left = a > r.left + 2 ? a + 10 : r.left;
		const right = z < r.right - 2 ? z - 10 : r.right;
		el.setCssProps({ '--wa-dx': '0px', '--wa-w': `${right - left}px` });
		el.addClass('wa-fit');
		el.setCssProps({ '--wa-dx': `${left - el.getBoundingClientRect().left}px` });
	};
	win.requestAnimationFrame(look);
	const t = win.setInterval(() => (el.isConnected ? look() : win.clearInterval(t)), 100);
}
