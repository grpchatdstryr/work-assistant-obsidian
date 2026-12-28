/* Version 0.2.0 saved every tag under one parent: "bible" as "work-assistant/bible", and "work-assistant" alone on whatever
   had no tags. A board like that says so in its board.md: `tagRoot: work-assistant`. Tags are plain again, so this only
   reads such boards and takes the parent off. */
import { BOARD_ORDER, CARD_ORDER, changeFile, readFields } from './format';

export const ROOT = 'work-assistant';
/** `tagRoot` while a board is on its way back to plain tags, so a stop half way can be finished later. */
export const LEAVING = 'off';
const HEAD = `---\ntags: [${ROOT}]\n---\n`;
const under = (t: string): boolean => t.toLowerCase().startsWith(`${ROOT}/`);
const isRoot = (t: string): boolean => t.toLowerCase() === ROOT;
const cut = (t: string): string => t.slice(ROOT.length + 1);

/** Tags as they stand in a file of such a board, the way the board shows them. */
export const showTags = (tags: string[]): string[] => [...new Set(tags.filter(t => !isRoot(t)).map(t => (under(t) ? cut(t) : t)).filter(Boolean))];
/** Tags from the board, for a file of such a board. Plain ones read fine there, only a bare "work-assistant" would mean "no tags". */
export const saveTags = (tags: string[]): string[] => tags.map(t => (isRoot(t) ? `${ROOT}/${ROOT}` : t));
/** The tags in a file, or null when they are not something to touch. */
function tagsIn(raw: string): string[] | null {
	const v = readFields(raw).f.tags;
	if (v === undefined || v === null || v === '') return [];
	const l: unknown[] = typeof v === 'string' ? v.split(',') : Array.isArray(v) ? v : [v];
	if (!l.every(x => typeof x === 'string' || typeof x === 'number')) return null;
	return l.map(x => String(x).trim().replace(/^#/, '')).filter(Boolean);
}
function put(raw: string, was: string[], now: string[], order: string[]): string {
	if (was.length === now.length && was.every((x, i) => x === now[i])) return raw;
	if (!now.length && raw.startsWith(HEAD)) return raw.slice(HEAD.length);
	return changeFile(raw, order, { fields: { tags: now.length ? now : undefined } });
}
/** Takes the "no tags" mark off, and the parent off every tag but `own`, the ones you had put under it yourself.
    What would become a bare work-assistant waits for `last`. */
export function flatCard(raw: string, last: boolean, own: string[] = []): string {
	const was = tagsIn(raw);
	if (!was) return raw;
	const mine = new Set(own.map(t => t.toLowerCase()));
	const now = (last ? was : was.filter(t => !isRoot(t))).map(t => (under(t) && !mine.has(t.toLowerCase()) && (last || !isRoot(cut(t))) ? cut(t) : t));
	return put(raw, was, [...new Set(now.filter(Boolean))], CARD_ORDER);
}
/** Boards, people, inbox notes and reports only ever got the bare parent. */
export function flatOther(raw: string): string {
	const was = tagsIn(raw);
	return was?.length === 1 && isRoot(was[0] ?? '') ? put(raw, was, [], []) : raw;
}
export const markBoard = (raw: string, root: '' | typeof LEAVING): string => changeFile(root ? raw : flatOther(raw), BOARD_ORDER, { fields: { tagRoot: root || undefined } });

/** From the lists 0.2.0 made before it moved tags (oldest first): the tags you had put under work-assistant yourself, by file.
    When a board in the list has no plain tag at all, it had been moved already, so that list says nothing about it. */
export function ownTags(backups: unknown[], folder: string): Record<string, string[]> {
	for (const b of backups) {
		const all = b && typeof b === 'object' && 'tags' in b && b.tags && typeof b.tags === 'object' ? Object.entries(b.tags as Record<string, unknown>) : [];
		const mine = all.filter(([p]) => p.startsWith(`${folder}/`)).map(([p, l]) => [p, Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string').map(x => x.replace(/^#/, '')) : []] as const);
		if (!mine.length) continue;
		if (!mine.some(([, l]) => l.some(t => !under(t) && !isRoot(t)))) return {};
		return Object.fromEntries(mine.map(([p, l]) => [p, l.filter(under)] as const).filter(([, l]) => l.length));
	}
	return {};
}
