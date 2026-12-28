/* Links inside a card's text. Ported from Work Assistant's text.js.
   A card link is [[file name|card name]], the normal Obsidian way, so backlinks and the graph see it. Work Assistant's
   own form [[card id|card name]] is understood too, and so is @person-id. Any other [[link]] is a note in the vault. */
import type { Board, Card, Person } from './types';
import { findPerson } from './cards';

export type Part = { text: string } | { card: Card; raw: string } | { person: Person; raw: string } | { note: string; name: string; raw: string } | { gone: string; raw: string };
/** Finds a card on a board by id, file name, path or exact title. */
export type FindCard = (ref: string) => Card | null;

const RE = /!?\[\[([^[\]|\n]{1,300})(?:\|([^[\]\n]{0,200}))?\]\]|t[a-z0-9]{9,15}|@([A-Za-z0-9](?:[\w-]*[A-Za-z0-9])?)/g;
export const LINK_KEYS = ['summary', 'why', 'goal', 'handoff', 'done', 'next', 'blockers', 'review'] as const;

export function linkParts(s: string, b: Board, find: FindCard, byId: (id: string) => Card | null): Part[] {
	const out: Part[] = [];
	let last = 0;
	const re = new RegExp(RE.source, 'g');
	for (let m = re.exec(s); m; m = re.exec(s)) {
		const raw = m[0];
		const before = s.charAt(m.index - 1) || ' ';
		const after = s.slice(re.lastIndex, re.lastIndex + 3);
		let p: Part | null = null;
		if (m[1] !== undefined) {
			const card = find(m[1]);
			const name = (m[2] ?? '').trim();
			if (card) p = { card, raw };
			else if (/^t[a-z0-9]{9,15}$/.test(m[1])) p = { gone: name || m[1], raw };
			else p = { note: m[1].trim(), name: name || (m[1].split('/').pop() ?? m[1]), raw };
		} else if (m[3] !== undefined) {
			if (!/[\w.@/-]/.test(before) && !/^(\w|@|\.\w)/.test(after)) {
				const person = b.people.find(x => x.id.toLowerCase() === m?.[3]?.toLowerCase());
				if (person) p = { person, raw };
			}
		} else if (/\d/.test(raw) && !/[\w\-/.=#?&%@]/.test(before) && !/^(\w|-|\.md)/.test(after)) {
			const card = byId(raw);
			if (card) p = { card, raw };
		}
		if (!p) continue;
		if (m.index > last) out.push({ text: s.slice(last, m.index) });
		out.push(p);
		last = re.lastIndex;
	}
	if (last < s.length) out.push({ text: s.slice(last) });
	return out;
}
export const partName = (p: Part): string => ('text' in p ? p.text : 'card' in p ? p.card.title : 'person' in p ? p.person.name : 'note' in p ? p.name : p.gone);
/** A name that is safe inside [[ | ]]. */
export const linkName = (title: string): string => {
	const n = title.replace(/[[\]|\n]+/g, ' ').replace(/\s+/g, ' ').trim();
	return n.length > 60 ? n.slice(0, 59).trim() + '…' : n;
};
export const peopleIn = (parts: Part[]): string[] => [...new Set(parts.flatMap(p => ('person' in p ? [p.person.id] : [])))];
/** Adds people newly named in a text to a card's list. */
export const withNamed = (b: Board, have: string[], was: string[], now: string[]): string[] => [
	...have,
	...now.filter(i => !was.includes(i) && !have.some(k => findPerson(b, k)?.id === i)),
];
