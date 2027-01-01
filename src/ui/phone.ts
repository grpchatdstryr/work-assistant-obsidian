/* Phones and tablets: keeps a popup sitting right on top of the on-screen keyboard, a notice out from under an open side
   panel, and a popup under your finger while you swipe it down. And swipes to the side panels. The look is in styles.css, under "phones". */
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
	let cover = 0;
	/* Obsidian lets you swipe a sheet down to close it, and the keyboard goes away during that swipe. Following it then would
	   pull the sheet away from your finger. So while a finger is down, and until Obsidian's own animation after it is over, the
	   sheet keeps its size and its place: this is how tall its area was when the finger came down */
	let held: number | null = null;
	let settle = 0;
	const look = () => {
		if (!el.isConnected) return;
		if (held !== null) {
			el.setCssProps({ '--wa-kb': `${Math.max(0, cover + area.offsetHeight - held)}px` });
			was = '';
			return;
		}
		const at = doc.activeElement;
		const r = room(win, area.getBoundingClientRect().bottom);
		const open = r.open && types(at);
		const tall = r.end - r.top;
		const now = [r.cover, r.top, tall, open].join();
		if (now === was) return;
		was = now;
		cover = r.cover;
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
	const down = (e: TouchEvent) => {
		win.clearTimeout(settle);
		held ??= area.offsetHeight;
		const from = e.touches[0]?.clientY ?? 0;
		let moved = false;
		const on = e.target;
		const move = (x: TouchEvent) => {
			if (Math.abs((x.touches[0]?.clientY ?? from) - from) > 8) moved = true;
		};
		const up = (x: TouchEvent) => {
			if (x.touches.length) return;
			on?.removeEventListener('touchmove', move as EventListener);
			for (const k of ['touchend', 'touchcancel']) on?.removeEventListener(k, up as EventListener);
			const free = () => {
				held = null;
				el.toggleClass('is-settling', moved);
				look();
				settle = win.setTimeout(() => el.removeClass('is-settling'), 260);
			};
			win.clearTimeout(settle);
			if (moved) settle = win.setTimeout(free, 450);
			else free();
		};
		/* on the thing you touched: it hears the end even when a tap redraws the popup and takes it away */
		on?.addEventListener('touchmove', move as EventListener, { passive: true });
		for (const k of ['touchend', 'touchcancel']) on?.addEventListener(k, up as EventListener, { passive: true });
	};
	area.addEventListener('touchstart', down, { passive: true, capture: true });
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
		win.clearTimeout(settle);
		area.removeEventListener('touchstart', down, { capture: true });
		sized.disconnect();
		vars.disconnect();
		v?.removeEventListener('resize', look);
		v?.removeEventListener('scroll', look);
		win.removeEventListener('resize', soon);
		doc.removeEventListener('focusin', soon);
		doc.removeEventListener('focusout', soon);
	};
}
/** Tells Obsidian that a sideways swipe on this is not for its side panels. */
export function ownSwipe(el: HTMLElement, on = true): void {
	if (on) el.dataset.ignoreSwipe = 'true';
	else delete el.dataset.ignoreSwipe;
}
/** A thin strip along both edges of the screen, over the board. A swipe that starts there doesn't touch the board, so Obsidian
    opens its side panel like in a note. A tap goes through to what is under it. Gives back the way to stop. */
export function edges(scroll: HTMLElement): () => void {
	const { doc, win } = scroll;
	const rail = scroll.createDiv({ cls: 'wa-swipe-edges', attr: { 'aria-hidden': 'true' } });
	scroll.prepend(rail);
	rail.createDiv();
	rail.createDiv({ cls: 'is-end' });
	rail.addEventListener('click', e => {
		e.stopPropagation();
		rail.hide();
		const at = doc.elementFromPoint(e.clientX, e.clientY);
		rail.show();
		at?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, view: win }));
	});
	const sized = new ResizeObserver(() => rail.setCssProps({ '--wa-h': `${scroll.clientHeight}px` }));
	sized.observe(scroll);
	return () => sized.disconnect();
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
