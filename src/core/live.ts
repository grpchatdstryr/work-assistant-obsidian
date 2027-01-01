/* What a text box draws while you type: reads markdown line by line and says what every piece looks like. The marks stay in
   the text, and show again where the cursor is, the way an Obsidian note does it. No screen in here, so it can be tested. */
import { URL_RE, trimUrl } from './weblinks';

export type Bit =
	/** A whole line gets a look. With a and z: only while the cursor is not between them. */
	| { k: 'line'; at: number; cls: string; depth?: number; a?: number; z?: number }
	/** Letters get a look. */
	| { k: 'mark'; from: number; to: number; cls: string }
	/** Marks that only show while the cursor is between a and z. */
	| { k: 'hide'; from: number; to: number; a: number; z: number }
	/** The start of a list item. `at` is where its line starts, with the indent. */
	| { k: 'item'; at: number; from: number; to: number; what: 'bullet' | 'number' | 'box'; on: boolean }
	/** A card, a person, a note or an address, shown by its name. */
	| { k: 'chip'; from: number; to: number; raw: string }
	| { k: 'link'; from: number; to: number; name: string; href: string }
	/** Too much to draw letter by letter: a picture, a table, a callout, math. Obsidian draws it whole. */
	| { k: 'draw'; from: number; to: number; raw: string; block: boolean };

export interface Known {
	/** Where a card, a person or a note is named in a line. */
	named: (line: string) => [from: number, to: number][];
	/** Is this an address we can show by its name? */
	web: (url: string) => boolean;
}
const NOBODY: Known = { named: () => [], web: () => true };
const ITEM = /^([ \t]*)(?:([-*+])|\d{1,9}[.)])(?: \[([^\]])\])?[ \t]+/;
const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^`\s]*)[^`]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const TABLE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const LINK = /^(!?)\[([^\]\n]*)\]\([ \t]*<?([^)\s>]+)>?(?:[ \t]+"[^"]*")?[ \t]*\)/;
/** An address that runs something when you click it. A card can come from anywhere, so that stays plain text. */
const RUNS = /^[^a-z]*(javascript|vbscript|data):/i;
const TAG = /^#([^\s#.,;:!?'"()[\]{}|\\`*=~<>]+)/;
const WRAPS: [mark: string, cls: string][] = [['**', 'is-bold'], ['__', 'is-bold'], ['~~', 'is-struck'], ['==', 'is-lit'], ['*', 'is-slanted'], ['_', 'is-slanted']];
const word = (c: string): boolean => /[\p{L}\p{N}_]/u.test(c);
const blank = (c: string): boolean => !c || /\s/.test(c);
const wide = (s: string): number => [...s].reduce((n, c) => n + (c === '\t' ? 4 - (n % 4) : 1), 0);

/** Where bold, italic and the like end, or -1 when it isn't one. */
function closing(s: string, i: number, end: number, mark: string): number {
	const n = mark.length;
	const c = mark.charAt(0);
	if (blank(s.charAt(i + n)) || i + n >= end || (c === '_' && word(s.charAt(i - 1)))) return -1;
	for (let j = s.indexOf(mark, i + n); j >= 0 && j + n <= end; j = s.indexOf(mark, j + n)) {
		if (n === 1 && j + 1 < end && s.charAt(j + 1) === c) {
			while (s.charAt(j + 1) === c) j++;
			continue;
		}
		while (n === 2 && j + n < end && s.charAt(j + n) === c) j++;
		if (j === i + n || blank(s.charAt(j - 1)) || s.charAt(j - 1) === '\\') continue;
		if (c === '_' && word(s.charAt(j + n))) continue;
		return j;
	}
	return -1;
}
/** Everything inside one line. `off` is where the line starts in the whole text. */
function inline(s: string, i: number, end: number, off: number, names: Map<number, number>, know: Known, out: Bit[]): void {
	while (i < end) {
		const c = s.charAt(i);
		const rest = s.slice(i, end);
		if (c === '\\' && i + 1 < end) {
			if (/[!-/:-@[-`{-~]/.test(s.charAt(i + 1))) out.push({ k: 'hide', from: off + i, to: off + i + 1, a: off + i, z: off + i + 2 });
			i += 2;
			continue;
		}
		if (c === '`') {
			const ticks = /^`+/.exec(rest)?.[0] ?? '`';
			let j = s.indexOf(ticks, i + ticks.length);
			while (j >= 0 && s.charAt(j + ticks.length) === '`') {
				while (s.charAt(j) === '`') j++;
				j = s.indexOf(ticks, j);
			}
			if (j > i + ticks.length - 1 && j + ticks.length <= end && j > i + ticks.length) {
				const z = j + ticks.length;
				out.push({ k: 'hide', from: off + i, to: off + i + ticks.length, a: off + i, z: off + z }, { k: 'mark', from: off + i + ticks.length, to: off + j, cls: 'is-code' }, { k: 'hide', from: off + j, to: off + z, a: off + i, z: off + z });
				i = z;
			} else i += ticks.length;
			continue;
		}
		const embed = /^!\[\[[^\]\n]+\]\]/.exec(rest)?.[0];
		if (embed) {
			out.push({ k: 'draw', from: off + i, to: off + i + embed.length, raw: embed, block: false });
			i += embed.length;
			continue;
		}
		const named = names.get(i);
		if (named !== undefined && named <= end) {
			out.push({ k: 'chip', from: off + i, to: off + named, raw: s.slice(i, named) });
			i = named;
			continue;
		}
		if (c === '[' || c === '!') {
			const m = LINK.exec(rest);
			if (m) {
				const [raw, bang = '', name = '', href = ''] = m;
				if (bang) out.push({ k: 'draw', from: off + i, to: off + i + raw.length, raw, block: false });
				else if (name.trim() && !RUNS.test(href)) out.push({ k: 'link', from: off + i, to: off + i + raw.length, name, href });
				i += raw.length;
				continue;
			}
		}
		if ((c === 'h' || c === 'H' || c === 'o' || c === 'O') && !word(s.charAt(i - 1))) {
			const m = new RegExp(URL_RE.source, 'i').exec(rest);
			if (m?.index === 0) {
				const u = trimUrl(m[0]);
				if (know.web(u)) out.push({ k: 'chip', from: off + i, to: off + i + u.length, raw: u });
				i += u.length;
				continue;
			}
		}
		if (c === '$' && !blank(s.charAt(i + 1)) && s.charAt(i + 1) !== '$') {
			const j = s.indexOf('$', i + 1);
			if (j > i + 1 && j < end && !blank(s.charAt(j - 1)) && !/\d/.test(s.charAt(j + 1))) {
				out.push({ k: 'draw', from: off + i, to: off + j + 1, raw: s.slice(i, j + 1), block: false });
				i = j + 1;
				continue;
			}
		}
		if (c === '%' && s.charAt(i + 1) === '%') {
			const j = s.indexOf('%%', i + 2);
			const z = j < 0 || j + 2 > end ? end : j + 2;
			out.push({ k: 'mark', from: off + i, to: off + z, cls: 'is-faint' });
			i = z;
			continue;
		}
		if (c === '#' && blank(s.charAt(i - 1))) {
			const m = TAG.exec(rest);
			if (m && /\D/.test(m[1] ?? '')) {
				out.push({ k: 'mark', from: off + i, to: off + i + m[0].length, cls: 'is-hashtag' });
				i += m[0].length;
				continue;
			}
		}
		const w = WRAPS.find(([m]) => s.startsWith(m, i));
		const j = w ? closing(s, i, end, w[0]) : -1;
		if (w && j > 0) {
			const n = w[0].length;
			const [a, z] = [off + i, off + j + n];
			out.push({ k: 'hide', from: a, to: a + n, a, z }, { k: 'mark', from: a + n, to: off + j, cls: w[1] }, { k: 'hide', from: off + j, to: z, a, z });
			inline(s, i + n, j, off, names, know, out);
			i = j + n;
			continue;
		}
		/* a mark that is no mark: all of it, so the second star of two doesn't count again */
		i += w ? w[0].length : 1;
	}
}
/** Reads the whole text. Pieces come in the order they stand in, lines before what is on them. */
export function read(text: string, know: Known = NOBODY): Bit[] {
	const out: Bit[] = [];
	const lines = text.split('\n');
	const starts: number[] = [];
	lines.reduce((n, l) => (starts.push(n), n + l.length + 1), 0);
	const at = (n: number): number => starts[n] ?? text.length;
	const line = (n: number): string => lines[n] ?? '';
	const ends = (n: number): number => at(n) + line(n).length;
	const block = (a: number, z: number) => out.push({ k: 'draw', from: at(a), to: ends(z), raw: lines.slice(a, z + 1).join('\n'), block: true });
	/** The indents of the list items we are in. */
	let deep: number[] = [];
	for (let n = 0; n < lines.length; n++) {
		const s = line(n);
		const off = at(n);
		const fence = FENCE.exec(s);
		if (fence) {
			const mark = fence[1] ?? '```';
			let z = n + 1;
			while (z < lines.length && !new RegExp(`^ {0,3}${mark.charAt(0)}{${mark.length},}[ \\t]*$`).test(line(z))) z++;
			const shut = z < lines.length;
			/* code in a language is colored, and a diagram is a diagram: Obsidian does both */
			if (shut && fence[2]) block(n, z);
			for (let i = n; i <= Math.min(z, lines.length - 1); i++) out.push({ k: 'line', at: at(i), cls: `is-codeline${i === n || (shut && i === z) ? ' is-fence' : ''}` });
			n = z;
			deep = [];
			continue;
		}
		if (/^ {0,3}\$\$/.test(s)) {
			let z = n;
			while (z < lines.length && !/\$\$[ \t]*$/.test(z === n ? line(z).replace(/^ {0,3}\$\$/, '') : line(z))) z++;
			if (z < lines.length) {
				block(n, z);
				n = z;
				continue;
			}
		}
		if (s.includes('|') && line(n + 1).includes('-') && line(n + 1).includes('|') && TABLE.test(line(n + 1))) {
			let z = n + 1;
			while (line(z + 1).includes('|')) z++;
			block(n, z);
			n = z;
			deep = [];
			continue;
		}
		if (/^ {0,3}>[ \t]*\[![^\]\n]+\]/.test(s)) {
			let z = n;
			while (/^ {0,3}>/.test(line(z + 1))) z++;
			block(n, z);
			n = z;
			deep = [];
			continue;
		}
		const names = new Map(know.named(s));
		const head = /^(#{1,6})[ \t]+/.exec(s);
		if (head) {
			out.push({ k: 'line', at: off, cls: `is-head is-h${head[1]?.length ?? 1}` }, { k: 'hide', from: off, to: off + head[0].length, a: off, z: off + s.length });
			inline(s, head[0].length, s.length, off, names, know, out);
			deep = [];
			continue;
		}
		if (RULE.test(s) && (/^ {0,3}[*_]/.test(s) || !line(n - 1).trim())) {
			out.push({ k: 'line', at: off, cls: 'is-rule', a: off, z: off + s.length }, { k: 'hide', from: off, to: off + s.length, a: off, z: off + s.length });
			deep = [];
			continue;
		}
		const quote = /^(?: {0,3}>[ \t]?)+/.exec(s)?.[0];
		if (quote) {
			out.push({ k: 'line', at: off, cls: 'is-quote', depth: quote.split('>').length - 1 }, { k: 'hide', from: off, to: off + quote.length, a: off, z: off + s.length });
			inline(s, quote.length, s.length, off, names, know, out);
			deep = [];
			continue;
		}
		const item = ITEM.exec(s);
		if (item) {
			const pad = item[1] ?? '';
			const w = wide(pad);
			while (deep.length && (deep.at(-1) ?? 0) >= w) deep.pop();
			const on = item[3] !== undefined && item[3] !== ' ';
			out.push(
				{ k: 'line', at: off, cls: `is-item${on ? ' is-ticked' : ''}`, depth: deep.length },
				{ k: 'item', at: off, from: off + pad.length, to: off + item[0].length, what: item[3] !== undefined ? 'box' : item[2] ? 'bullet' : 'number', on },
			);
			deep.push(w);
			inline(s, item[0].length, s.length, off, names, know, out);
			continue;
		}
		if (!/^[ \t]/.test(s) && s.trim()) deep = [];
		inline(s, 0, s.length, off, names, know, out);
	}
	return out;
}
/** Which pieces to draw now. A piece the cursor is in shows as you typed it, and what is inside a drawn block is part of it. */
export function visible(bits: Bit[], touched: (a: number, z: number) => boolean): Bit[] {
	const out: Bit[] = [];
	let skip = -1;
	for (const b of bits) {
		const from = 'from' in b ? b.from : b.at;
		if (from < skip) continue;
		if (b.k === 'draw' || b.k === 'chip' || b.k === 'link') {
			if (touched(b.from, b.to)) continue;
			if (b.k === 'draw' && b.block) skip = b.to + 1;
		} else if (b.k === 'hide') {
			if (touched(b.a, b.z)) continue;
		} else if (b.k === 'line' && b.a !== undefined && touched(b.a, b.z ?? b.a)) continue;
		out.push(b);
	}
	return out;
}
