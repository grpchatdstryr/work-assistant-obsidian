/* The file format. Same files as Work Assistant (its AGENTS.md and app/js/folder.js), with one difference in how they are saved:
   only the lines that changed are touched. Every other line, any property the plugin doesn't know, comments and the
   order of things stay exactly as they were. So a card is also a normal note you can write in. */
import type { BoardData, CardData, Parked, SavedSearch, SectionKey, Status, TagStyle } from './types';
import { isoD, isoToMs, msToIso, pd } from './dates';

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const COLUMNS: Status[] = ['backlog', 'ready', 'progress', 'blocked', 'review', 'done'];
const STATUS_ALIASES: Record<string, Status> = {
	'in progress': 'progress',
	'in-progress': 'progress',
	doing: 'progress',
	wip: 'progress',
	'in review': 'review',
	'in-review': 'review',
	todo: 'backlog',
	'to do': 'backlog',
	'to-do': 'backlog',
	complete: 'done',
	completed: 'done',
	finished: 'done',
};
const TIME_KEYS = new Set(['created', 'updated', 'doneAt', 'archivedAt', 'at']);
export const CARD_ORDER = [
	'id', 'title', 'status', 'priority', 'tags', 'people', 'due', 'summary', 'why', 'next', 'blockers', 'energy',
	'owner', 'from', 'to', 'created', 'updated', 'doneAt',
];
export const BOARD_ORDER = ['id', 'name', 'created', 'theme'];
export const PERSON_ORDER = ['id', 'name', 'role'];
export const INBOX_ORDER = ['id', 'at'];
const SECTION_ORDER: SectionKey[] = ['goal', 'handoff', 'done', 'review', 'trail'];
const SECTION_HEAD: Record<SectionKey, string> = {
	goal: '',
	handoff: '## handoff',
	done: '## done when',
	review: '## review',
	trail: '## trail',
};
const SECTION_ALIASES: Record<string, SectionKey> = {
	'## done when': 'done',
	'## done': 'done',
	'## review': 'review',
	'## review details': 'review',
	'## context': 'goal',
	'## goal': 'goal',
	'## goal / context': 'goal',
	'## handoff': 'handoff',
	'## trail': 'trail',
};
const sectionOf = (line: string): SectionKey | undefined => {
	const k = line.trim().toLowerCase();
	return Object.hasOwn(SECTION_ALIASES, k) ? SECTION_ALIASES[k] : undefined;
};
const NUM_RE = /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/;
const KEY_RE = /^([A-Za-z_][A-Za-z0-9_ -]*?)\s*:(?:\s+([\s\S]*))?$/;
const RESERVED = new Set(['true', 'false', 'null', '~', 'yes', 'no', 'on', 'off', '']);

export type Fields = Record<string, unknown>;
export class BadFile extends Error {}

/** Obsidian's parseYaml in the app, any YAML reader in the tests. */
export const yaml: { parse: (s: string) => unknown } = {
	parse: () => {
		throw new Error('no yaml reader set');
	},
};

const stripNL = (s: string): string => s.replace(/^\n+|\n+$/g, '');
export const slug = (s: string, n = 60): string =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, n)
		.replace(/^-+|-+$/g, '');
export const goodId = (s: unknown): s is string => typeof s === 'string' && ID_RE.test(s);
export const safeId = (s: string): string => (ID_RE.test(s) ? s : slug(s, 80) || 'x');
/** Half an emoji, cut off by a length limit, can't be saved in a file. It becomes a replacement mark. */
export const whole = (s: string): string => s.replace(/[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g, m => (m.length === 2 ? m : '\ufffd'));
/** Windows can't make a file or folder called con, aux, nul or com1, so those get a dash. */
export const fileOk = (n: string): string => (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n) ? `${n}-` : n);
/** JSON writes half an emoji as \ud83d. Same thing, other spelling. */
const json = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (typeof x === 'string' ? whole(x) : x));
const text = (v: unknown): string =>
	typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : v instanceof Date ? isoD(v) : '';

/* ---------------- writing one value */
function plainOk(s: string, inList: boolean): boolean {
	if (s !== s.trim() || /[\n\r\t]/.test(s) || RESERVED.has(s.toLowerCase()) || NUM_RE.test(s) || /^[+.]?\d[\d_]*$|^0[xo]/i.test(s)) return false;
	if ('-?:,[]{}#&*!|>\'"%@`='.includes(s.charAt(0)) || s.includes(': ') || s.includes(' #') || s.endsWith(':')) return false;
	return !(inList && /[,[\]{}]/.test(s));
}
export function enc(key: string, v: unknown): string {
	if (TIME_KEYS.has(key) && typeof v === 'number' && v > 1e11 && v < 1e14) {
		const iso = msToIso(v);
		if (iso) return iso;
	}
	if (v === null || v === undefined) return 'null';
	if (typeof v === 'string') return plainOk(v, false) ? whole(v) : json(v);
	if (Array.isArray(v) && v.every((x): x is string => typeof x === 'string'))
		return '[' + v.map(x => (plainOk(x, true) ? whole(x) : json(x))).join(', ') + ']';
	return json(v);
}

/* ---------------- a file as lines */
interface Doc {
	bom: string;
	eol: string;
	/** Lines between the two --- lines, or null when the note has none. */
	head: string[] | null;
	open: string;
	shut: string;
	body: string[];
}
function split(raw: string): Doc {
	const bom = /^\ufeff*/.exec(raw)?.[0] ?? '';
	const eol = raw.includes('\r\n') ? '\r\n' : '\n';
	const lines = raw.slice(bom.length).replace(/\r\n?/g, '\n').split('\n');
	if (lines[0]?.trim() !== '---') return { bom, eol, head: null, open: '---', shut: '---', body: lines };
	const end = lines.findIndex((l, i) => i > 0 && (l.trim() === '---' || l.trim() === '...'));
	if (end < 0) throw new BadFile('the properties start with --- but never end with ---');
	return { bom, eol, head: lines.slice(1, end), open: lines[0] ?? '---', shut: lines[end] ?? '---', body: lines.slice(end + 1) };
}
const joinDoc = (d: Doc): string => whole(d.bom + (d.head ? [d.open, ...d.head, d.shut, ...d.body] : d.body).join(d.eol));

/* ---------------- reading properties */
function splitFlow(s: string): string[] {
	const out: string[] = [];
	let cur = '';
	let q = '';
	for (let i = 0; i < s.length; i++) {
		const c = s.charAt(i);
		if (q) {
			cur += c;
			if (c === '\\' && q === '"' && i + 1 < s.length) cur += s.charAt(++i);
			else if (c === q) q = '';
		} else if ((c === '"' || c === "'") && !cur.trim()) {
			q = c;
			cur += c;
		} else if (c === ',') {
			out.push(cur);
			cur = '';
		} else cur += c;
	}
	out.push(cur);
	return out;
}
function dec(raw: string): unknown {
	const s = raw.trim();
	if (!s) return null;
	if ('"[{'.includes(s.charAt(0))) {
		try {
			return JSON.parse(s) as unknown;
		} catch {
			if (s.startsWith('[[') && s.endsWith(']]')) return s;
			if (s.startsWith('[') && s.endsWith(']'))
				return splitFlow(s.slice(1, -1))
					.filter(x => x.trim())
					.map(dec);
			return s.startsWith('"') && s.endsWith('"') && s.length > 1 ? s.slice(1, -1) : s;
		}
	}
	if (s.startsWith("'") && s.endsWith("'") && s.length > 1) return s.slice(1, -1).split("''").join("'");
	const low = s.toLowerCase();
	if (low === 'true') return true;
	if (low === 'false') return false;
	if (low === 'null' || low === '~') return null;
	/* a number too big to be one, like 1e999, stays text */
	return NUM_RE.test(s) && Number.isFinite(Number(s)) ? Number(s) : s;
}
/** Work Assistant's own forgiving reader, used when the YAML has a mistake in it (like `title: fix: the vpn`). */
function lenient(head: string[]): Fields {
	const f: Fields = {};
	let i = 0;
	while (i < head.length) {
		const line = head[i++] ?? '';
		if (!line.trim() || line.trimStart().startsWith('#')) continue;
		const m = KEY_RE.exec(line);
		if (!m?.[1]) continue;
		const key = m[1].trim();
		const raw = (m[2] ?? '').trim();
		if (['|', '|-', '>', '>-'].includes(raw)) {
			const block: string[] = [];
			while (i < head.length && (/^[ \t]/.test(head[i] ?? '') || !(head[i] ?? '').trim())) block.push((head[i++] ?? '').trim());
			f[key] = block.join(raw.startsWith('|') ? '\n' : ' ').trim();
		} else if (!raw) {
			const items: unknown[] = [];
			while (i < head.length && /^\s*-(\s|$)/.test(head[i] ?? '')) items.push(dec((head[i++] ?? '').trim().slice(1)));
			f[key] = items.length ? items : null;
		} else f[key] = dec(raw);
	}
	return f;
}
export function readFields(raw: string): { f: Fields; body: string[]; warn: string } {
	const d = split(raw);
	if (!d.head) return { f: {}, body: d.body, warn: '' };
	try {
		const y = yaml.parse(d.head.join('\n'));
		return { f: y && typeof y === 'object' && !Array.isArray(y) ? { ...(y as Fields) } : {}, body: d.body, warn: '' };
	} catch {
		return { f: lenient(d.head), body: d.body, warn: 'its properties have a mistake in them, so some may be missing' };
	}
}
const time = (v: unknown): number | undefined => {
	if (v instanceof Date) return v.getTime();
	if (typeof v === 'number' && Number.isFinite(v)) return v;
	return isoToMs(v) ?? undefined;
};
const list = (v: unknown): string[] =>
	(typeof v === 'string' ? v.split(',') : Array.isArray(v) ? v : []).map(x => text(x).trim()).filter(Boolean);

/* ---------------- a card's sections */
interface Seg {
	key: SectionKey;
	/** Line of the heading, or -1 for the text on top. */
	head: number;
	from: number;
	to: number;
}
function segments(body: string[]): Seg[] {
	const out: Seg[] = [{ key: 'goal', head: -1, from: 0, to: body.length }];
	body.forEach((l, i) => {
		const k = sectionOf(l);
		if (!k) return;
		const last = out[out.length - 1];
		if (last) last.to = i;
		out.push({ key: k, head: i, from: i + 1, to: body.length });
	});
	return out;
}
const sectionText = (body: string[], key: SectionKey): string =>
	stripNL(
		segments(body)
			.filter(s => s.key === key)
			.map(s => stripNL(body.slice(s.from, s.to).join('\n')))
			.filter(Boolean)
			.join('\n'),
	);
function setSection(body: string[], key: SectionKey, value: string): string[] {
	const val = stripNL(value);
	const segs = segments(body);
	const mine = segs.filter(s => s.key === key);
	const keep = mine.find(s => body.slice(s.from, s.to).some(l => l.trim())) ?? mine[0];
	const out: string[] = [];
	const put = (lines: string[]) => {
		if (out.length && out[out.length - 1]?.trim()) out.push('');
		out.push(...lines);
	};
	const block = (head: string): string[] => [...(head ? [head, ''] : []), ...val.split('\n'), ''];
	const rank = SECTION_ORDER.indexOf(key);
	let done = !val;
	for (const s of segs) {
		if (s.key === key) {
			if (s === keep && !done) {
				if (s.head < 0) out.push('');
				put(block(s.head < 0 ? '' : (body[s.head] ?? '')));
				done = true;
			} else if (s.head < 0) out.push('');
			continue;
		}
		if (!done && SECTION_ORDER.indexOf(s.key) > rank && !segs.some(x => x !== s && x.from > s.from && SECTION_ORDER.indexOf(x.key) < rank)) {
			put(block(SECTION_HEAD[key]));
			done = true;
		}
		const chunk = body.slice(s.head < 0 ? s.from : s.head, s.to);
		if (s.head < 0) out.push(...chunk);
		else put(chunk);
	}
	if (!done) put(block(SECTION_HEAD[key]));
	while (out.length > 1 && !out[out.length - 1]?.trim() && !out[out.length - 2]?.trim()) out.pop();
	return out;
}

/* ---------------- changing properties, one block of lines at a time */
function blockOf(head: string[], key: string): [number, number] | null {
	const re = new RegExp(`^(["']?)${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1\\s*:(\\s|$)`);
	const i = head.findIndex(l => re.test(l));
	if (i < 0) return null;
	let end = i + 1;
	for (let j = i + 1; j < head.length; j++) {
		const l = head[j] ?? '';
		if (/^[ \t]+\S/.test(l) || /^-(\s|$)/.test(l)) end = j + 1;
		else if (l.trim()) break;
	}
	return [i, end];
}
function setField(head: string[], order: string[], key: string, value: unknown): void {
	const at = blockOf(head, key);
	if (value === undefined) {
		if (at) head.splice(at[0], at[1] - at[0]);
		return;
	}
	const line = `${key}: ${enc(key, value)}`;
	if (at) {
		head.splice(at[0], at[1] - at[0], line);
		return;
	}
	const n = order.indexOf(key);
	for (let k = n - 1; k >= 0; k--) {
		const b = blockOf(head, order[k] ?? '');
		if (b) {
			head.splice(b[1], 0, line);
			return;
		}
	}
	if (n === 0) head.unshift(line);
	else head.push(line);
}

export interface FileChange {
	/** A property to set. undefined takes it out. */
	fields?: Fields;
	sections?: Partial<Record<SectionKey, string>>;
	/** A line to add at the end of the trail, whatever it holds by now. */
	trailAdd?: string;
	/** The whole text under the properties (people, inbox notes and boards). */
	body?: string;
}
export function changeFile(raw: string, order: string[], c: FileChange): string {
	const d = split(raw);
	const head = d.head ? [...d.head] : [];
	const secs: Partial<Record<SectionKey, string>> = { ...(c.sections ?? {}) };
	if (c.trailAdd) {
		const was = secs.trail ?? sectionText(d.body, 'trail');
		secs.trail = (was ? was.trimEnd() + '\n' : '') + c.trailAdd;
	}
	for (const [k, v] of Object.entries(c.fields ?? {})) setField(head, order, k, v);
	for (const key of SECTION_ORDER) {
		const v = secs[key];
		if (v === undefined) continue;
		/* text that holds a section heading of its own would split the card, so it waits in a property, like in Work Assistant */
		if (v.split('\n').some(l => sectionOf(l))) {
			setField(head, order, key, v);
			d.body = setSection(d.body, key, '');
		} else {
			setField(head, order, key, undefined);
			d.body = setSection(d.body, key, v);
		}
	}
	if (c.body !== undefined) d.body = stripNL(c.body) ? ['', ...stripNL(c.body).split('\n'), ''] : [''];
	d.head = head.length || d.head ? head : null;
	return joinDoc(d);
}
const ZONED = /T\d{2}:?\d{2}\S*(?:Z|[+-]\d{2}(?::?\d{2})?)["']?[ \t]*$/im;
/** Times with a time zone at the end, like Work Assistant writes them, become times Obsidian takes as date and time:
    the same moment, on this device's clock. Nothing else in the file changes. */
export function localTimes(raw: string): string {
	if (!ZONED.test(raw)) return raw;
	const d = split(raw);
	if (!d.head) return raw;
	let hit = false;
	d.head = d.head.map(l => {
		const m = /^(["']?)([A-Za-z]+)\1:[ \t]+(["']?)(\S+)\3[ \t]*$/.exec(l);
		if (!m || !TIME_KEYS.has(m[2] ?? '') || !ZONED.test(m[4] ?? '')) return l;
		const ms = isoToMs(m[4]);
		const now = ms === null ? null : msToIso(ms);
		if (!now) return l;
		hit = true;
		return `${m[2] ?? ''}: ${now}`;
	});
	return hit ? joinDoc(d) : raw;
}
/** A new file from scratch. */
export const newFile = (order: string[], c: FileChange): string => changeFile('---\n---\n', order, c);

/* ---------------- cards */
export const CARD_DEFAULTS = {
	summary: '', why: '', next: '', blockers: '', due: '', energy: '', tmr: '', blockedWas: '', staleMark: false, later: false,
} as const;
export const emptyCard = (): CardData => ({
	title: '', status: 'backlog', high: false, med: false, low: false, tags: [], people: [], goal: '', handoff: '', done: '', review: '', trail: '',
	...CARD_DEFAULTS,
});

export function parseCard(raw: string, fallback: string): { id: string; card: CardData; warn: string } {
	const { f, body, warn } = readFields(raw);
	const warns = warn ? [warn] : [];
	const card = emptyCard();
	const secs: Record<SectionKey, string> = { goal: '', handoff: '', done: '', review: '', trail: '' };
	for (const k of SECTION_ORDER) secs[k] = sectionText(body, k) || text(f[k]);
	let title = text(f.title).trim();
	if (!title) {
		const lines = secs.goal.split('\n');
		const i = lines.findIndex(l => l.startsWith('# '));
		if (i >= 0) {
			title = (lines[i] ?? '').slice(2).trim();
			lines.splice(i, 1);
			secs.goal = stripNL(lines.join('\n'));
		}
	}
	const file = fallback.includes('--') ? fallback.slice(fallback.lastIndexOf('--') + 2) : fallback;
	const id = f.id === null || f.id === undefined || text(f.id) === '' ? safeId(file) : text(f.id);
	Object.assign(card, secs);
	card.title = title || fallback.replace(/--[A-Za-z0-9_]+$/, '').split('-').join(' ');
	const st = (text(f.status) || 'backlog').trim().toLowerCase();
	const col = COLUMNS.find(c => c === st) ?? (Object.hasOwn(STATUS_ALIASES, st) ? STATUS_ALIASES[st] : undefined);
	if (!col) warns.push(`status "${st}" is not a column, so it shows in Backlog`);
	card.status = col ?? 'backlog';
	const pr = text(f.priority).trim().toLowerCase();
	card.high = pr === 'high';
	card.med = pr === 'medium' || pr === 'med';
	card.low = pr === 'low';
	for (const k of ['summary', 'why', 'next', 'blockers', 'energy', 'tmr', 'blockedWas'] as const) card[k] = text(f[k]);
	/* an unquoted [[link]] is a list inside a list in YAML. read it back as the link it was meant to be */
	for (const k of ['summary', 'why', 'next', 'blockers'] as const) {
		const v = f[k];
		if (Array.isArray(v) && v.length === 1 && Array.isArray(v[0])) card[k] = `[[${v[0].map(text).join(', ')}]]`;
	}
	const due = f.due instanceof Date ? f.due.toISOString().slice(0, 10) : text(f.due).slice(0, 10);
	card.due = pd(due) ? due : '';
	card.tags = [...new Set(list(f.tags).map(t => t.replace(/^#/, '').toLowerCase()))];
	card.people = list(f.people);
	card.staleMark = f.staleMark === true;
	card.later = f.later === true;
	if (typeof f.rank === 'number' && Number.isFinite(f.rank)) card.rank = f.rank;
	card.created = time(f.created) ?? (pd(f.created) ? (f.created as string) : undefined);
	card.updated = time(f.updated);
	card.doneAt = time(f.doneAt);
	card.archivedAt = time(f.archivedAt);
	if (typeof f.archived === 'boolean') card.archived = f.archived;
	return { id, card, warn: warns.join('. ') };
}

/** What changed on a card, as file changes. `after` is the whole card with the change in it. */
export function cardChange(patch: Partial<CardData>, after: CardData): FileChange {
	const fields: Fields = {};
	const sections: Partial<Record<SectionKey, string>> = {};
	for (const [k, v] of Object.entries(patch) as [keyof CardData, unknown][]) {
		if (k === 'high' || k === 'med' || k === 'low') fields.priority = after.high ? 'high' : after.med ? 'medium' : after.low ? 'low' : undefined;
		else if (SECTION_ORDER.includes(k as SectionKey)) sections[k as SectionKey] = text(v);
		else if (k in CARD_DEFAULTS) fields[k] = v === CARD_DEFAULTS[k as keyof typeof CARD_DEFAULTS] ? undefined : v;
		else if (Array.isArray(v)) fields[k] = v.length ? v : undefined;
		else fields[k] = v;
	}
	return { fields, sections };
}

/* ---------------- boards, people, inbox notes */
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const parkIn = (v: unknown): Parked[] =>
	(Array.isArray(v) ? v : []).filter(obj).flatMap(x => (typeof x.text === 'string' ? [{ id: text(x.id) || x.text.slice(0, 20), text: x.text, at: time(x.at) ?? 0 }] : []));
export function parseBoard(raw: string, fallback: string): { id: string; board: BoardData; warn: string } {
	const { f, body, warn } = readFields(raw);
	const styles: Record<string, TagStyle> = {};
	if (obj(f.tagStyle))
		for (const [g, m] of Object.entries(f.tagStyle)) {
			if (!obj(m) || g === '__proto__') continue;
			const s: TagStyle = {};
			for (const k of ['c', 'i', 'd'] as const) if (typeof m[k] === 'string' && m[k]) s[k] = m[k];
			styles[g] = s;
		}
	const saved: SavedSearch[] = (Array.isArray(f.saved) ? f.saved : [])
		.filter(obj)
		.flatMap(x => (typeof x.name === 'string' && obj(x.f) ? [{ id: text(x.id), name: x.name, f: x.f }] : []));
	return {
		id: goodId(text(f.id)) ? text(f.id) : safeId(fallback),
		warn,
		board: {
			name: text(f.name) || fallback,
			desc: body.join('\n').trim(),
			look: text(f.look),
			today: list(f.today),
			tagStyle: styles,
			tagRoot: text(f.tagRoot),
			park: parkIn(f.park),
			saved,
			lastReview: time(f.lastReview) ?? 0,
			demo: f.demo === true,
			created: time(f.created) ?? 0,
		},
	};
}
export function boardChange(patch: Partial<BoardData>): FileChange {
	const { desc, ...rest } = patch;
	const fields: Fields = {};
	for (const [k, v] of Object.entries(rest)) {
		const empty = v === '' || v === false || (Array.isArray(v) && !v.length) || (obj(v) && !Object.keys(v).length);
		fields[k] = empty ? undefined : v;
	}
	return { fields, ...(desc === undefined ? {} : { body: desc }) };
}
export function parseItem(raw: string, fallback: string): { id: string; f: Fields; body: string } {
	const { f, body } = readFields(raw);
	return { id: goodId(text(f.id)) ? text(f.id) : safeId(fallback), f, body: body.join('\n').trim() };
}
export const parsePerson = (raw: string, fallback: string) => {
	const x = parseItem(raw, fallback);
	let name = text(x.f.name);
	let notes = x.body;
	const h = /^# (.+)\n?/.exec(notes);
	if (!name && h?.[1]) {
		name = h[1].trim();
		notes = notes.slice(h[0].length).trim();
	}
	return { id: x.id, name: name || x.id, role: text(x.f.role), notes };
};
export const parseInbox = (raw: string, fallback: string) => {
	const x = parseItem(raw, fallback);
	return { id: x.id, text: x.body, at: time(x.f.at) ?? 0 };
};
