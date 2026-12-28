/* All of the plugin's tags under one parent, so they don't fill up your tag list: "bible" is saved as "work-assistant/bible".
   On the board you still see and type "bible". A board that works this way says so in its board.md: `tagRoot: work-assistant`.
   On such a board the bare tag "work-assistant" only means "a card with no tags of its own", so nothing of ours is untagged.
   A tag you made that is really called work-assistant is saved as "work-assistant/work-assistant". */
import { BOARD_ORDER, CARD_ORDER, changeFile, readFields } from './format';

export const ROOT = 'work-assistant';
/** `tagRoot` while a board is on its way back to plain tags, so a stop half way can be finished later. */
export const LEAVING = 'off';
const HEAD = `---\ntags: [${ROOT}]\n---\n`;
const under = (t: string): boolean => t.toLowerCase().startsWith(`${ROOT}/`);
const isRoot = (t: string): boolean => t.toLowerCase() === ROOT;
/** Would Obsidian take this as a tag? With a space in it, it would not. */
const fine = (t: string): boolean => /^[\p{L}\p{N}\p{M}\p{Extended_Pictographic}_/-]+$/u.test(t);

/** Tags as they stand in a file of a nested board, the way the board shows them. */
export const showTags = (tags: string[]): string[] => [...new Set(tags.filter(t => !isRoot(t)).map(t => (under(t) ? t.slice(ROOT.length + 1) : t)).filter(Boolean))];
/** Tags from the board, the way they are saved in a nested board. */
export const saveTags = (tags: string[]): string[] => {
	const l = tags.map(t => (under(t) ? t : `${ROOT}/${t}`));
	return l.some(fine) ? l : [ROOT, ...l];
};
/** The tags in a file, or null when they are not something to touch. */
function tagsIn(raw: string): string[] | null {
	const v = readFields(raw).f.tags;
	if (v === undefined || v === null || v === '') return [];
	const l: unknown[] = typeof v === 'string' ? v.split(',') : Array.isArray(v) ? v : [v];
	if (!l.every(x => typeof x === 'string' || typeof x === 'number')) return null;
	return l.map(x => String(x).trim().replace(/^#/, '')).filter(Boolean);
}
const same = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
function put(raw: string, was: string[], now: string[], order: string[]): string {
	if (same(was, now)) return raw;
	if (!now.length && raw.startsWith(HEAD)) return raw.slice(HEAD.length);
	if (!was.length && same(now, [ROOT]) && !raw.replace(/^\ufeff/, '').startsWith('---')) return HEAD + raw;
	return changeFile(raw, order, { fields: { tags: now.length ? now : undefined } });
}
/** A card's tags go under the parent. `nested` says whether its board already works that way. */
export function nestCard(raw: string, nested: boolean): string {
	const was = tagsIn(raw);
	return was ? put(raw, was, saveTags(nested ? was.filter(t => !isRoot(t)) : was), CARD_ORDER) : raw;
}
/** Has this card, on a board that is not nested yet, a tag of its own that is called work-assistant? */
export const hasRootTag = (raw: string): boolean => !!tagsIn(raw)?.some(isRoot);
/** Takes the "no tags" mark off, and the parent off every tag. What would become a bare work-assistant waits for `last`. */
export function flatCard(raw: string, last: boolean): string {
	const was = tagsIn(raw);
	if (!was) return raw;
	const now = (last ? was : was.filter(t => !isRoot(t))).map(t => (under(t) && (last || !isRoot(t.slice(ROOT.length + 1))) ? t.slice(ROOT.length + 1) : t));
	return put(raw, was, [...new Set(now.filter(Boolean))], CARD_ORDER);
}
/** Boards, people, inbox notes and reports only get the parent tag, and only when they have no tags at all. */
export function markOther(raw: string, on: boolean): string {
	const was = tagsIn(raw);
	if (!was) return raw;
	if (on) return was.length ? raw : put(raw, was, [ROOT], []);
	return was.length === 1 && isRoot(was[0] ?? '') ? put(raw, was, [], []) : raw;
}
export const markBoard = (raw: string, root: string): string => changeFile(root === LEAVING ? raw : markOther(raw, root === ROOT), BOARD_ORDER, { fields: { tagRoot: root || undefined } });
/** A text of our own, like a report. */
export const withRoot = (text: string, on: boolean): string => (on ? HEAD + text : text);
