/* Typing in a text box the way an Obsidian note does it: lists that go on, Tab to indent, marks around a selection.
   Plain text in, one change out, so it can be tested. */
export interface Change {
	/** What to replace, and with what. */
	from: number;
	to: number;
	text: string;
	/** What is selected after it. */
	a: number;
	z: number;
}
const ITEM = /^([ \t]*)(?:([-*+])|(\d+)([.)]))( \[[^\]]\])?[ \t]+/;
const lineAt = (s: string, pos: number): [number, number] => {
	const a = s.lastIndexOf('\n', pos - 1) + 1;
	const z = s.indexOf('\n', pos);
	return [a, z < 0 ? s.length : z];
};
const inCode = (s: string, pos: number): boolean => (s.slice(0, pos).match(/^[ \t]*(```|~~~)/gm)?.length ?? 0) % 2 === 1;
const cut = (l: string): string => l.replace(/^(\t| {1,4})/, '');

/** Enter in a list: the next item. On an empty item: one step out, and then out of the list. */
export function enter(s: string, pos: number): Change | null {
	const [a, z] = lineAt(s, pos);
	const line = s.slice(a, z);
	const m = ITEM.exec(line);
	if (!m || pos < a + m[0].length || inCode(s, a)) return null;
	if (!line.slice(m[0].length).trim()) {
		const text = m[1] ? cut(line) : '';
		return { from: a, to: z, text, a: a + text.length, z: a + text.length };
	}
	const text = `\n${m[1] ?? ''}${m[2] ?? `${Number(m[3]) + 1}${m[4] ?? '.'}`}${m[5] ? ' [ ]' : ''} `;
	return { from: pos, to: pos, text, a: pos + text.length, z: pos + text.length };
}
/** Tab and Shift + Tab on list items. Anywhere else Tab goes to the next box, as in any form. */
export function indent(s: string, a: number, z: number, out: boolean): Change | null {
	const from = lineAt(s, a)[0];
	const to = lineAt(s, z > a && s[z - 1] === '\n' ? z - 1 : z)[1];
	const was = s.slice(from, to).split('\n');
	if (!ITEM.test(was[0] ?? '') || inCode(s, from)) return null;
	const now = was.map(l => (out ? cut(l) : l && `\t${l}`));
	const first = (now[0]?.length ?? 0) - (was[0]?.length ?? 0);
	const all = now.join('\n').length - (to - from);
	return { from, to, text: now.join('\n'), a: Math.max(from, a + first), z: Math.max(from, z + all) };
}
const PAIR: Record<string, string> = { '*': '*', _: '_', '`': '`', '=': '=', '~': '~', '"': '"', '(': ')', '[': ']', '{': '}' };
/** A mark typed over selected words goes around them. */
export function around(s: string, a: number, z: number, key: string): Change | null {
	const end = Object.hasOwn(PAIR, key) ? PAIR[key] : undefined;
	if (!end || a === z) return null;
	return { from: a, to: z, text: key + s.slice(a, z) + end, a: a + 1, z: z + 1 };
}
/** Bold or italic on what is selected, and off again. */
export function wrap(s: string, a: number, z: number, mark: string): Change {
	const t = s.slice(a, z);
	const n = mark.length;
	if (t.startsWith(mark) && t.endsWith(mark) && t.length > 2 * n) return { from: a, to: z, text: t.slice(n, -n), a, z: z - 2 * n };
	if (t && s.slice(a - n, a) === mark && s.slice(z, z + n) === mark) return { from: a - n, to: z + n, text: t, a: a - n, z: z - n };
	return { from: a, to: z, text: mark + t + mark, a: a + n, z: z + n };
}
/** A link pasted over selected words becomes a link with that name. */
export function linkOver(s: string, a: number, z: number, pasted: string): Change | null {
	const name = s.slice(a, z);
	const url = pasted.trim();
	if (!name.trim() || /[\n[\]]/.test(name) || !/^(https?|obsidian):\/\/\S+$/i.test(url) || /^\w+:\/\//.test(name.trim())) return null;
	const text = `[${name}](${url.replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
	return { from: a, to: z, text, a: a + text.length, z: a + text.length };
}

/** Markdown without its marks: every letter you can see, and where in the text it came from. */
function seen(src: string): { ch: string; at: number }[] {
	const out: { ch: string; at: number }[] = [];
	const add = (text: string, at: number) => {
		for (let k = 0; k < text.length; k++) out.push({ ch: text.charAt(k), at: at + k });
	};
	let off = 0;
	for (const line of src.split('\n')) {
		const lead = /^[ \t]*(?:>[ \t]*)*(?:#{1,6}[ \t]+|(?:[-*+]|\d+[.)])[ \t]+(?:\[[^\]]\][ \t]+)?)?/.exec(line)?.[0].length ?? 0;
		const re = /!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]|!?\[([^\]]*)\]\([^)\s]*\)|(?:https?|obsidian):\/\/[^\s<>"'`]+|\*\*|__|~~|==|[*`]/g;
		re.lastIndex = lead;
		let last = lead;
		for (let m = re.exec(line); m; m = re.exec(line)) {
			add(line.slice(last, m.index), off + last);
			last = m.index + m[0].length;
			const name = m[2] ?? m[1] ?? m[3];
			if (name !== undefined) add(name, off + m.index + m[0].indexOf(name, m[2] === undefined ? 0 : (m[1]?.length ?? 0) + 2));
			else if (m[0].includes('://')) add(CHIP, off + last - 1);
		}
		add(line.slice(last), off + last);
		off += line.length + 1;
	}
	return out;
}
/** Stands for a chip, in the letters you give to sourceAt. */
export const CHIP = '\uFFFC';
/** Where in the text you clicked, from the drawn letters before the click. When the two don't match somewhere, it looks further on for the
    next few letters and goes on from there. */
export function sourceAt(src: string, before: string): number {
	const l = seen(src).filter(x => x.ch.trim());
	const have = l.map(x => x.ch).join('');
	const want = before.replace(/\s+/g, '');
	let i = 0;
	let pos = -1;
	for (let j = 0; j < want.length; j++) {
		if (have[i] !== want[j]) {
			const next = want.slice(j, j + 5);
			const at = next.length > 2 ? have.indexOf(next, i) : -1;
			if (at < 0) continue;
			i = at;
		}
		pos = (l[i]?.at ?? 0) + 1;
		i++;
	}
	return Math.min(pos >= 0 ? pos : (l[0]?.at ?? src.length), src.length);
}
