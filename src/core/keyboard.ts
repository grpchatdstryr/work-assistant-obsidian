/* Where the on-screen keyboard is, worked out from what the phone tells us. Only numbers in and out, so it can be tested. */
export interface ScreenNow {
	/** Bottom edge of the area the popup lives in. Some phones already shrink it for the keyboard, some don't. */
	bottom: number;
	/** Height of the whole screen, the way the phone is held now. */
	screen: number;
	/** The part you can really see, and how far it is scrolled down. Null when the phone doesn't say. */
	view: { top: number; height: number } | null;
	/** Obsidian's own number for the keyboard's height, 0 when there is none. */
	keyboard: number;
}
export interface Room {
	/** How much of the popup's area the keyboard covers. 0 when that area already ends above it. */
	cover: number;
	/** Bottom edge of what you can see. */
	end: number;
	/** How far the screen itself is scrolled down. */
	top: number;
	open: boolean;
}
/** Less than this is a system bar, not a keyboard. */
const LEAST = 120;
export function roomNow(s: ScreenNow): Room {
	const top = Math.max(0, s.view?.top ?? 0);
	let end = s.bottom;
	if (s.view) end = Math.min(end, top + s.view.height);
	if (s.keyboard >= LEAST) end = Math.min(end, s.screen - s.keyboard);
	return { cover: Math.max(0, Math.round(s.bottom - end)), end: Math.round(end), top: Math.round(top), open: s.screen - end >= LEAST };
}
