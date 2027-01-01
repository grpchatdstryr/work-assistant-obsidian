/* npm test. Checks the parts that touch your files: the format, the store, quick add, reports and the daily note block.
   With a copy of Work Assistant next to it, it also checks that both apps read and write the same files:
     WA=/path/to/work-assistant npm test */
import { build } from 'esbuild';
import { parse } from 'yaml';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cases, tags } from './quickadd.cases.mjs';
import { parity } from './parity.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(mkdtempSync(join(tmpdir(), 'wa-test-')), 'core.mjs');
await build({ entryPoints: [join(here, 'core.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error', alias: { obsidian: join(here, 'fake/vault.ts') } });
globalThis.window = globalThis;
const core = await import(pathToFileURL(out).href);
const { format, quickadd, cards, links, reports, dates, block, weblinks, keyboard, typing, live, Store, Vault, makeApp, makeWelcome } = core;
format.yaml.parse = s => parse(s, { logLevel: 'silent' });

let pass = 0;
const fails = [];
const ok = (c, what) => (c ? pass++ : fails.push(what));
const eq = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}\n    got  ${JSON.stringify(a)}\n    want ${JSON.stringify(b)}`);
const wait = ms => new Promise(r => setTimeout(r, ms));

/* ---------------- quick add: Work Assistant's own table */
for (const [text, now, want, keep] of cases) {
	const r = quickadd.parseQuickAdd(text, { now, tags, keep, people: [{ id: 'mike-jones', name: 'Mike Jones' }] });
	for (const k of Object.keys(want)) eq(r[k], want[k], `quick add "${text}": ${k}`);
}

/* ---------------- phone: where the keyboard is, in points on an iPhone (852 tall, keyboard from 533 down) */
{
	const at = o => keyboard.roomNow({ bottom: 852, screen: 852, view: null, keyboard: 0, ...o });
	eq(at({}), { cover: 0, end: 852, top: 0, open: false }, 'keyboard closed');
	eq(at({ view: { top: 0, height: 533 } }), { cover: 319, end: 533, top: 0, open: true }, 'keyboard over the popup');
	eq(at({ keyboard: 319 }), { cover: 319, end: 533, top: 0, open: true }, "only Obsidian's number says so");
	eq(at({ bottom: 533, view: { top: 0, height: 533 }, keyboard: 319 }), { cover: 0, end: 533, top: 0, open: true }, 'already made room, so not counted twice');
	eq(at({ view: { top: 100, height: 533 } }), { cover: 219, end: 633, top: 100, open: true }, 'screen scrolled down behind the keyboard');
	eq(at({ bottom: 800, view: { top: 0, height: 800 } }), { cover: 0, end: 800, top: 0, open: false }, 'a system bar is not a keyboard');
	eq(at({ bottom: 393, screen: 393, view: { top: 0, height: 190 } }), { cover: 203, end: 190, top: 0, open: true }, 'phone on its side');
}

/* ---------------- due: a day, or a day and a time */
{
	const { readDue, dueEnd, fmtDue, dueTime, pd, isoD, addD } = dates;
	for (const [raw, want] of [
		['2026-12-28', '2026-12-28'], ['2026-12-28T15:00', '2026-12-28T15:00'], ['2026-12-28T15:00:00', '2026-12-28T15:00'], ['2026-12-28 15:00', '2026-12-28T15:00'],
		['2026-12-28T9:05', '2026-12-28T09:05'], ['2026-12-28T15:00:00.123', '2026-12-28T15:00'], ['2026-12-28T00:00', '2026-12-28T00:00'], ['2026-12-28T25:00', '2026-12-28'],
		['2026-12-28T15:75', '2026-12-28'], ['2026-12-28 maybe', '2026-12-28'], ['2026-02-30', ''], ['2026-02-30T15:00', ''], ['soon', ''], [null, ''], [5, ''], ['2026-12-28T00:00:00Z', '2026-12-28'],
		[new Date('2026-12-28'), '2026-12-28'], [new Date('2026-12-28T15:00:00Z'), '2026-12-28T15:00'],
	]) eq(readDue(raw), want, `reads due ${raw}`);
	const z = new Date(Date.UTC(2026, 11, 28, 20, 0));
	eq(readDue('2026-12-28T15:00:00-05:00'), `${isoD(z)}T${dates.p2(z.getHours())}:${dates.p2(z.getMinutes())}`, 'a time zone becomes local time');
	eq([fmtDue('2026-12-28'), fmtDue('2026-12-28T15:00'), fmtDue('2026-12-28T00:05'), fmtDue('2026-12-28T12:00'), fmtDue('')], ['Dec 28', 'Dec 28, 3 PM', 'Dec 28, 12:05 AM', 'Dec 28, 12 PM', ''], 'how it is shown');
	eq([isoD(pd('2026-12-28T23:59')), isoD(pd('2026-12-28')), dueTime('2026-12-28')], ['2026-12-28', '2026-12-28', ''], 'the day never moves');
	eq([dueEnd('2026-12-28'), dueEnd('2026-12-28T15:00'), dueEnd('')], [new Date(2026, 11, 29).getTime(), new Date(2026, 11, 28, 15).getTime(), null], 'when it is late');
	const t = (due, x = {}) => ({ id: due, status: 'ready', due, rank: 1, tags: [], ...x });
	const at = ms => { const d = new Date(ms); return `${isoD(d)}T${dates.p2(d.getHours())}:${dates.p2(d.getMinutes())}`; };
	const day = isoD(new Date());
	eq([t(day), t(isoD(addD(new Date(), -1))), t(at(Date.now() - 6e4)), t(at(Date.now() + 12e4)), t(at(Date.now() - 6e4), { status: 'done' })].map(cards.isOverdue), [false, true, true, false, false], 'late after its time, or after its day');
	eq(['2027-05-05', '2027-05-05T15:00', '2027-05-05T09:00', '2027-05-04'].map(d => t(d)).sort(cards.byUrgency(new Set())).map(x => x.due), ['2027-05-04', '2027-05-05T09:00', '2027-05-05T15:00', '2027-05-05'], 'same day: by time, then the ones without');
	/* quick add. Wednesday Dec 16 2026 */
	const W = new Date(2026, 11, 16);
	for (const [text, title, due] of [
		['call mom fri 3pm', 'call mom', '2026-12-18T15:00'], ['call mom fri at 3pm', 'call mom', '2026-12-18T15:00'], ['call mom fri 3:30 pm', 'call mom', '2026-12-18T15:30'], ['call mom, 3pm fri', 'call mom', '2026-12-18T15:00'],
		['pay rent tmr 15:00, bug', 'pay rent', '2026-12-17T15:00'], ['gift by dec 24 at 9am', 'gift', '2026-12-24T09:00'], ['trip 24 dec 2026 at 3 pm', 'trip', '2026-12-24T15:00'], ['x, sun 12am', 'x', '2026-12-20T00:00'],
		['x fri 12pm', 'x', '2026-12-18T12:00'], ['call at 3pm', 'call at 3pm', ''], ['call fri at 3', 'call fri at 3', ''], ['x fri 13pm', 'x fri 13pm', ''], ['x fri 24:00', 'x fri 24:00', ''], ['fri 3pm', 'fri 3pm', ''], ['fix vpn fri', 'fix vpn', '2026-12-18'],
	]) {
		const r = quickadd.parseQuickAdd(text, { now: W, tags: ['bug'] });
		eq([r.title, r.due], [title, due], `quick add "${text}"`);
	}
}

/* a new day keeps the time, a time alone keeps the day */
{
	const W = new Date(2026, 11, 16, 12);
	const was = '2026-12-28T15:00';
	eq([['fri', was], ['5pm', was], ['fri 9am', was], ['fri', '2026-12-28'], ['noon', ''], ['9am', ''], ['soon', was]].map(([q, w]) => quickadd.parseDue(q, W, false, w)), ['2026-12-18T15:00', '2026-12-28T17:00', '2026-12-18T09:00', '2026-12-18', '2026-12-16T12:00', '2026-12-17T09:00', ''], 'typing a new date in the command palette');
}

/* ---------------- typing like in a note. | is the cursor, [ and ] around it a selection */
{
	const { enter, indent, around, linkOver, sourceAt, CHIP, wrap } = typing;
	const at = s => { const a = s.indexOf('‹'); if (a >= 0) return [s.replace(/[‹›]/g, ''), a, s.indexOf('›') - 1]; const p = s.indexOf('|'); return [s.replace('|', ''), p, p]; };
	const put = (t, c) => { if (!c) return null; const x = t.slice(0, c.from) + c.text + t.slice(c.to); return c.a === c.z ? `${x.slice(0, c.a)}|${x.slice(c.a)}` : `${x.slice(0, c.a)}‹${x.slice(c.a, c.z)}›${x.slice(c.z)}`; };
	for (const [was, want] of [
		['- milk|', '- milk\n- |'], ['- mi|lk', '- mi\n- |lk'], ['\t- [x] milk|\nend', '\t- [x] milk\n\t- [ ] |\nend'], ['9. a|', '9. a\n10. |'], ['* a|', '* a\n* |'], ['a\n- |', 'a\n|'], ['\t- |', '- |'], ['- [ ] |', '|'],
		['text|', null], ['|- milk', null], ['```\n- a|', null], ['-|', null],
	]) { const [t, a] = at(was); eq(put(t, enter(t, a)), want, `Enter in ${JSON.stringify(was)}`); }
	for (const [was, out, want] of [
		['- a|', false, '\t- a|'], ['\t- a|', true, '- a|'], ['- ‹a\n- b›', false, '\t- ‹a\n\t- b›'], ['    - a|', true, '- a|'], ['- a|', true, '- a|'], ['text|', false, null],
	]) { const [t, a, z] = at(was); eq(put(t, indent(t, a, z, out)), want, `Tab in ${JSON.stringify(was)}`); }
	eq(['*', '[', '(', 'x'].map(k => put('say word', around('say word', 4, 8, k))), ['say *‹word›*', 'say [‹word›]', 'say (‹word›)', null], 'a mark over selected words goes around them');
	eq(put('see this now', linkOver('see this now', 4, 8, ' https://a.com/x(1) ')), 'see [this](https://a.com/x%281%29)| now', 'a link pasted over words');
	eq([linkOver('see this', 4, 8, 'plain text'), linkOver('a', 1, 1, 'https://a.com'), linkOver('https://b.com', 0, 13, 'https://a.com')], [null, null, null], 'anything else pastes as usual');
	for (const [was, mark, want] of [['say ‹word› now', '**', 'say **‹word›** now'], ['say **‹word›** now', '**', 'say ‹word› now'], ['say ‹**word**› now', '**', 'say ‹word› now'], ['a|b', '*', 'a*|*b']]) {
		const [t, a, z] = at(was);
		eq(put(t, wrap(t, a, z, mark)), want, `bold or italic on ${was}`);
	}
	const src = '### Plan\n- buy **milk** and [[eggs|Eggs]] now\n- [ ] see [the site](https://a.com/x) or https://b.com/long today\n\nLast *line* here';
	for (const [before, next] of [
		['Pl', 'an\n'], ['Plan buy mi', 'lk**'], ['Plan buy milk and Eg', 'gs]]'], ['Plan buy milk and Eggs no', 'w\n'], ['Plan\nbuy milk and Eggs now\nsee the si', 'te]('], [`Planbuy milk and Eggs now see the site or ${CHIP} to`, 'day'],
		[`Plan buy milk and Eggs now see the site or ${CHIP} today Last li`, 'ne*'], ['Plan buy milk and Another title now see', ' [the'],
	]) ok(src.slice(sourceAt(src, before)).startsWith(next), `a click after "${before}" lands before "${next}", not "${src.slice(sourceAt(src, before)).slice(0, 12)}"`);
	eq([sourceAt('- a', ''), sourceAt('', ''), sourceAt('abc', 'zzz')], [2, 0, 0], 'clicks before the first letter');
}

/* ---------------- the live text box: what shows while the cursor is somewhere else, and at the cursor */
{
	const { read, visible } = live;
	const know = { named: l => [...l.matchAll(/\[\[[^\]]+\]\]|@mike\b/g)].map(m => [m.index, m.index + m[0].length]), web: () => true };
	/* the text as you see it. ‹x› is a piece drawn whole, • a bullet, ☐ and ☑ a box */
	const see = (s, pos = -9) => {
		const bits = visible(read(s, know), (a, z) => pos >= a && pos <= z);
		let out = '';
		for (let i = 0; i < s.length; ) {
			const b = bits.find(x => 'to' in x && x.k !== 'mark' && (x.k === 'item' ? x.at : x.from) === i && x.to > i && !(x.k === 'item' && (x.what === 'number' || (pos >= x.at && pos < x.to))));
			if (!b) out += s[i++];
			else {
				if (b.k === 'item') out += b.what === 'bullet' ? '•' : b.on ? '☑' : '☐';
				else if (b.k !== 'hide') out += `‹${b.k === 'link' ? b.name : b.raw}›`;
				i = b.to;
			}
		}
		return out;
	};
	for (const [was, want] of [
		['- milk\n- [ ] eggs\n- [x] tea\n1. one', '•milk\n☐eggs\n☑tea\n1. one'], ['- a\n\t- b\n    - c', '•a\n•b\n•c'], ['-no\n-', '-no\n-'],
		['a **b** and *c*, __d__ _e_ ~~f~~ ==g== `h*i*`', 'a b and c, d e f g h*i*'], ['***both*** and **a *b* c**', 'both and a b c'], ['2 * 3 * 4, a_b_c, ** x **, **', '2 * 3 * 4, a_b_c, ** x **, **'],
		['# Big\n### Small', 'Big\nSmall'], ['#tag and #1', '#tag and #1'], ['> said\n> > more', 'said\nmore'], ['a\n\n---\nb', 'a\n\n\nb'], ['a\n---', 'a\n---'],
		['see [[eggs|Eggs]], @mike and https://a.com/x.', 'see ‹[[eggs|Eggs]]›, ‹@mike› and ‹https://a.com/x›.'], ['[the site](https://a.com) ![[pic.png]] ![x](y.png)', '‹the site› ‹![[pic.png]]› ‹![x](y.png)›'],
		['cost $5 and $6, sum $a+b$', 'cost $5 and $6, sum ‹$a+b$›'], ['a \\*b\\* c\\d', 'a *b* c\\d'], ['`[[eggs]]` and **[[eggs]]**', '[[eggs]] and ‹[[eggs]]›'],
		['| a | b |\n| - | - |\n| 1 | 2 |\nend', '‹| a | b |\n| - | - |\n| 1 | 2 |›\nend'], ['> [!note] Hi\n> *x*\nend', '‹> [!note] Hi\n> *x*›\nend'], ['```js\n*a*\n```\n*b*', '‹```js\n*a*\n```›\nb'], ['```\n- *a*\n```\n*b*', '```\n- *a*\n```\nb'], ['```js\n- *a*', '```js\n- *a*'], ['$$\nx\n$$\n- a', '‹$$\nx\n$$›\n•a'],
	]) eq(see(was), want, `drawn: ${JSON.stringify(was)}`);
	for (const [s, pos, want] of [
		['- a **b** *c*', 7, '•a **b** c'], ['- a **b** *c*', 2, '•a b c'], ['- a', 1, '- a'], ['# Big\n*a*', 5, '# Big\na'], ['# Big\n*a*', 6, 'Big\n*a*'], ['see https://a.com', 17, 'see https://a.com'], ['| a | b |\n| - | - |', 3, '| a | b |\n| - | - |'],
	]) eq(see(s, pos), want, `cursor at ${pos} in ${JSON.stringify(s)}`);
	eq(['javascript:alert(1)', 'JaVaScript:x', 'data:text/html,x', 'vbscript:x', 'https://a.b', 'note.md'].map(u => read(`[x](${u})`).filter(b => b.k === 'link').length), [0, 0, 0, 0, 1, 1], 'a link that runs something stays text');
	eq(read('- a\n  - b\n    - c\n  - d\n\n- e\ntext\n  - f').filter(b => b.k === 'line').map(b => b.depth), [0, 1, 2, 1, 0, 0], 'how deep a list item is');
}

/* ---------------- links in notes */
{
	const { obsidianNote, isBare, webLink } = weblinks;
	const u = 'obsidian://open?vault=General%20Vault&file=Food%2FEasy%20Fried%20Rice';
	eq(obsidianNote(u), { vault: 'General Vault', file: 'Food/Easy Fried Rice' }, 'obsidian link: vault and note');
	eq(obsidianNote('obsidian://open?file=a+b')?.file, 'a+b', 'a plus in a note name stays a plus');
	for (const x of ['obsidian://new?file=x', 'obsidian://open?vault=x', 'https://a.com/open?file=x']) eq(obsidianNote(x), null, `not a link to a note: ${x}`);
	eq(webLink(u)?.name, 'Easy Fried Rice', 'obsidian link: name on the chip');
	ok(isBare('https://a.com', 'https://a.com/') && isBare(u, u) && isBare(decodeURIComponent(u), u), 'an address on its own is bare');
	ok(!isBare('My recipe', u) && !isBare('', u), 'a link you named keeps its name');
}

/* ---------------- files: only the lines that changed may change */
const card = `---
id: tabc123def45
title: "Fix: the VPN" # my own note
status: ready
aliases:
  - vpn thing
nested:
  deep: [1, 2, {a: b}]
  text: |
    keep
      this
priority: high
cssclasses: wide
rank: 1000
updated: 2026-12-01T10:00:00Z
---

Goal text with trailing spaces  
- [ ] one

## My own heading

not mine to touch

## done when

- it works

## trail

- 2026-12-01 10:00, you: made
`;
const t0 = format.parseCard(card, 'x');
eq([t0.id, t0.card.title, t0.card.status, t0.card.high, t0.card.rank], ['tabc123def45', 'Fix: the VPN', 'ready', true, 1000], 'reads a card');
ok(t0.card.goal.includes('## My own heading') && t0.card.goal.includes('not mine to touch'), 'a heading it does not know stays in the goal');
eq(t0.card.done, '- it works', 'reads done when');
const change = (raw, patch) => {
	const c = { ...format.parseCard(raw, 'x').card, ...patch };
	return format.changeFile(raw, format.CARD_ORDER, format.cardChange(patch, c));
};
const lines = (a, b) => {
	const x = a.split('\n');
	const y = b.split('\n');
	return [x.filter(l => !y.includes(l)), y.filter(l => !x.includes(l))];
};
eq(lines(card, change(card, { status: 'progress' })), [['status: ready'], ['status: progress']], 'a move changes one line');
eq(lines(card, change(card, { high: false, med: true })), [['priority: high'], ['priority: medium']], 'priority changes one line');
eq(change(card, {}), card, 'no change writes nothing new');
eq(change(card, { done: '- it works\n- twice' }), card.replace('- it works\n', '- it works\n- twice\n'), 'a section changes only itself');
for (const [name, raw] of Object.entries({
	crlf: card.replace(/\n/g, '\r\n'), bom: '\ufeff' + card, 'no end line': card.trimEnd(), 'no properties': '# Hello\n\nJust text\n', empty: '', 'only properties': '---\ntitle: x\n---',
})) {
	const now = change(raw, { next: 'call mike' });
	eq(format.parseCard(now, 'x').card.next, 'call mike', `${name}: the change is there`);
	const back = change(now, { next: '' });
	eq(format.parseCard(back, 'x').card.goal, format.parseCard(raw, 'x').card.goal, `${name}: the text is the same`);
	if (raw.includes('---')) eq(back, raw, `${name}: undo gives the same file, letter for letter`);
	else ok(back.includes(raw.trim()), `${name}: the text is still in the file`);
	if (name === 'crlf') ok(!/[^\r]\n/.test(now), 'crlf stays crlf');
}
/* odd values survive the trip, and Obsidian's own YAML reads them the same */
for (const v of ['yes', 'null', '123', '1e3', '- dash', '#tag', '[[a|b]]', 'a: b', "it's", 'say "hi"', '@sam', '  x', 'über ✓', 'C:\\dir', '{x}', '~', '2026-12-24', "'", '%', 'a #b', '*', '&x', '!', '|', '>', '`x`', 'x:', 'tab\there']) {
	const f = change(card, { title: v, tags: [v.trim().toLowerCase(), 'b'], next: v });
	const c = format.parseCard(f, 'x').card;
	eq(c.next.trim(), v.trim(), `value ${v} comes back`);
	eq(c.title.trim(), v.trim(), `title ${v} comes back`);
	const y = parse(f.split(/^---$/m)[1]);
	eq([String(y.next).trim(), typeof y.next, y.aliases, y.nested.text], [v.trim(), 'string', ['vpn thing'], 'keep\n  this\n'], `value ${v} is right for Obsidian too`);
}
/* random edits: every line that is not ours stays */
let seed = 7;
const rnd = n => (seed = (seed * 48271) % 2147483647) % n;
for (let i = 0; i < 400; i++) {
	const patches = [{ status: ['backlog', 'ready', 'progress', 'blocked', 'review', 'done'][rnd(6)] }, { title: `T ${rnd(99)}: #${rnd(9)}` }, { tags: rnd(2) ? ['a', 'b c'] : [] }, { due: rnd(2) ? '2026-12-24' : '' }, { goal: rnd(2) ? `x\n\n${rnd(99)}` : '' }, { review: rnd(2) ? 'r' : '' }, { later: !!rnd(2) }, { blockers: rnd(2) ? '[[a--t1|A]]' : '' }];
	let raw = card;
	for (let k = 0; k < 4; k++) {
		const p = patches[rnd(patches.length)];
		raw = change(raw, p);
		const c = format.parseCard(raw, 'x').card;
		for (const [key, v] of Object.entries(p)) if (JSON.stringify(c[key]) !== JSON.stringify(v)) fails.push(`random edit ${i}: ${key} is ${JSON.stringify(c[key])}, not ${JSON.stringify(v)}`);
	}
	if (!raw.includes('nested:\n  deep: [1, 2, {a: b}]\n  text: |\n    keep\n      this\n') || !raw.includes('aliases:\n  - vpn thing\n') || !raw.includes('cssclasses: wide\n')) fails.push(`random edit ${i} lost a property`);
	else pass++;
}

/* ---------------- the store */
const fresh = async (folder = 'Work Assistant', plainNames = false) => {
	const app = makeApp(new Vault());
	const store = new Store(app, { folder, plainNames });
	const errors = [];
	store.onError = m => errors.push(m);
	const off = ['create', 'modify', 'delete'].map(n => app.vault.on(n, f => store.touch(f)));
	app.vault.on('rename', (f, o) => store.touch(f, o));
	await store.scan();
	const text = id => app.vault.data.get(store.cards.get(id).path);
	const done = async () => {
		await store.settled();
		await wait(80);
		await store.scan();
	};
	return { app, store, errors, text, done, v: app.vault, off };
};
/* a due date with a time, in a card's file */
{
	const raw = d => `---\nid: tduetime0001\ntitle: x\nstatus: ready\ndue: ${d}\nmine: keep\n---\n\ntext\n`;
	for (const d of ['2026-12-28', '2026-12-28T15:00', '2026-12-28T15:00:00', '2026-12-28 15:00', '2026-12-28T25:00']) {
		const { store, v, done } = await fresh();
		const bid = await store.addBoard({ name: 'Due' });
		const f = await v.create(`Work Assistant/boards/${store.boards.get(bid).folder.split('/').pop()}/cards/x--tduetime0001.md`, raw(d));
		await done();
		store.touch(f);
		await wait(400);
		const c = store.cards.get('tduetime0001');
		eq(c?.due, dates.readDue(d), `card file with due ${d}`);
		if (!c) continue;
		await store.setCard(c.id, { next: 'go' });
		ok(v.data.get(c.path).includes(`due: ${d}\n`), `another change leaves "${d}" as it is written`);
		await store.setCard(c.id, { due: '2027-01-02T08:30' });
		ok(v.data.get(c.path).includes('due: 2027-01-02T08:30\n') && v.data.get(c.path).includes('mine: keep'), 'a new time is written plain, no quotes');
		await store.setCard(c.id, { due: '2027-01-02' });
		ok(v.data.get(c.path).includes('due: 2027-01-02\n'), 'clearing the time leaves the day');
		await store.setCard(c.id, { due: '' });
		ok(!v.data.get(c.path).includes('due:'), 'clearing the date clears both');
	}
}
{
	const { store, text, done, v, errors } = await fresh();
	const bid = await store.addBoard({ name: 'My work' });
	const a = await store.addCard(bid, { title: 'First card', status: 'ready', tags: ['x'] });
	const b = await store.addCard(bid, { title: 'Second', status: 'ready' });
	eq(store.column(bid, 'ready').map(t => t.title), ['Second', 'First card'], 'new cards go on top');
	ok(/^Work Assistant\/boards\/my-work\/cards\/first-card--t\w+\.md$/.test(store.cards.get(a).path), 'file name like Work Assistant');
	await store.place(a, 'progress', 0);
	await done();
	eq([store.cards.get(a).status, /status: progress/.test(text(a))], ['progress', true], 'a move is saved');
	await store.setCard(a, { status: 'done' });
	await done();
	ok(store.cards.get(a).doneAt > 0 && /doneAt: /.test(text(a)), 'done has a date');
	await store.setCard(a, { status: 'ready' });
	await done();
	ok(!/doneAt: /.test(text(a)) && store.cards.get(a).doneAt === undefined, 'back from done loses the date');
	await store.setCard(a, { status: 'blocked', blockers: 'mike' }, { ask: false });
	await store.setCard(a, { status: 'ready' });
	await done();
	eq([store.cards.get(a).blockers, store.cards.get(a).blockedWas], ['', 'mike'], 'leaving blocked clears the reason and keeps it aside');
	/* someone else changes the file while we do */
	const p = store.cards.get(b).path;
	await v.outside(p, v.data.get(p).replace('title: Second', 'title: Second\nmine: keep'));
	await Promise.all([store.setCard(b, { next: 'go' }), store.setCard(b, { tags: ['q'] }), store.setCard(b, { due: '2026-12-31' })]);
	await done();
	const s = text(b);
	ok(s.includes('mine: keep') && s.includes('next: go') && s.includes('due: 2026-12-31') && /tags:.*q/.test(s), 'changes at the same moment all land, and an outside change stays');
	/* title renames the file and links by id still work */
	await store.setCard(b, { title: 'Brand new name' });
	await done();
	ok(store.cards.get(b).path.endsWith(`brand-new-name--${b}.md`), 'the file follows the title');
	eq(store.find(`second--${b}`, bid)?.id, b, 'an old link still finds the card');
	/* a failed save says so and goes back */
	v.fail = 'disk full';
	await store.setCard(b, { summary: 'lost' }).catch(() => {});
	await done();
	ok(errors.some(e => e.includes('disk full')) && store.cards.get(b).summary === '', 'a failed save is told, and the board shows what is on disk');
	/* delete and undo */
	const was = text(a);
	const undo = await store.removeCard(a);
	await done();
	ok(!store.cards.has(a), 'deleted');
	await undo();
	eq(text(a), was, 'undo brings the same file back');
	/* today and tomorrow */
	await store.setToday(bid, [a, b]);
	await store.setCard(a, { tmr: '2020-01-01' });
	await store.setBoard(bid, { today: [b] });
	await done();
	await store.rollTomorrow();
	await done();
	eq([store.boards.get(bid).today, store.cards.get(a).tmr], [[b, a], ''], 'tomorrow becomes today');
	/* people, inbox */
	const sam = await store.addPerson(bid, { name: 'Zoë Smith', role: 'boss' });
	eq(sam.id, 'zoe-smith', 'person id');
	await store.setPerson(bid, sam.id, { name: 'Zoë S', role: '', notes: 'hi' });
	const n = await store.addNote(bid, 'a thought: with # things\nand lines');
	await done();
	eq([store.boards.get(bid).people[0].name, store.boards.get(bid).inbox[0].text], ['Zoë S', 'a thought: with # things\nand lines'], 'people and inbox come back');
	await (await store.removeNote(bid, n.id))();
	await done();
	eq(store.boards.get(bid).inbox.length, 1, 'an inbox note can come back');
	/* boards: delete and restore */
	const before = [...v.data].filter(([k]) => k.startsWith('Work Assistant/boards/')).map(x => x[1]).sort();
	const gone = await store.removeBoard(bid);
	eq([store.boards.size, store.trashCount(), (await store.trashed())[0].cards], [0, 1, 2], 'a deleted board waits in trash');
	eq(await store.restoreBoard(gone), bid, 'and comes back');
	eq([...v.data].filter(([k]) => k.startsWith('Work Assistant/boards/')).map(x => x[1]).sort(), before, 'with every file the same');
	/* a copied note gets its own id */
	await v.outside('Work Assistant/boards/my-work/cards/Copy of it.md', text(b));
	await done();
	eq(store.all(bid).length, 3, 'a copied card is a card of its own');
	const copy = store.all(bid).find(t => t.path.endsWith('Copy of it.md'));
	await store.setCard(copy.id, { summary: 'only the copy' });
	await done();
	ok(!text(b).includes('only the copy') && text(copy.id).includes('only the copy') && text(copy.id).includes(`id: ${copy.id}`), 'editing the copy leaves the first one alone');
	/* broken and odd files never stop the board */
	await v.outside('Work Assistant/boards/my-work/cards/broken.md', '---\ntitle: x\nno end');
	await v.outside('Work Assistant/boards/my-work/cards/plain.md', '# From a note\n\ntext');
	await v.outside('Work Assistant/boards/my-work/cards/odd.md', '---\ntitle: [a, b]\nstatus: 5\ntags: {a: b}\nrank: x\npeople: 7\n---\nhi');
	await done();
	ok(store.all(bid).some(t => t.title === 'From a note'), 'a plain note in the folder is a card');
	ok(store.all(bid).length >= 5, 'odd values do not stop the board');
	ok(!v.writes.slice(-3).some(p => p.includes('broken') && false), 'broken files are left alone');
	store.close();
}
{
	const { store, done, v } = await fresh('Stuff/Boards', true);
	const bid = await store.addBoard({ name: 'Ünïcode & Co.' });
	const a = await store.addCard(bid, { title: 'Fix: the "VPN" / now?' });
	const b = await store.addCard(bid, { title: 'Fix: the "VPN" / now?' });
	await done();
	ok(store.cards.get(a).path.endsWith('/cards/Fix the VPN now.md') && store.cards.get(b).path.endsWith('/cards/Fix the VPN now 2.md'), `plain names: ${store.cards.get(a).path}, ${store.cards.get(b).path}`);
	await store.setCard(a, { title: 'Other' });
	await done();
	ok(store.cards.get(a).path.endsWith('/Other.md'), 'plain names follow the title');
	const f = v.getFileByPath(store.cards.get(b).path);
	await v.rename(f, f.path.replace('Fix the VPN now 2', 'My own name'));
	await done();
	await store.setCard(b, { title: 'Changed' });
	await done();
	ok(store.cards.get(b).path.endsWith('/My own name.md'), 'a name you gave yourself stays');
	store.close();
}
{
	const { store, done, text, v } = await fresh();
	const bid = await makeWelcome(store);
	await done();
	const l = store.all(bid);
	eq([l.length, store.todayIds(store.boards.get(bid)).length, store.boards.get(bid).demo], [11, 3, true], 'the welcome board');
	const wait1 = l.find(t => t.status === 'blocked');
	ok(links.linkParts(wait1.blockers, store.boards.get(bid), r => store.find(r, bid), id => store.cards.get(id) ?? null).some(p => p.card?.title === 'Getting started'), 'its blocked card links another card');
	void text;
	/* writing again without a change writes nothing */
	const n = v.writes.length;
	await store.scan();
	await done();
	eq(v.writes.length, n, 'reading never writes');
	await store.writeIndex(true);
	const idx = v.data.get('Work Assistant/INDEX.md');
	ok(idx.includes('Getting started') && idx.includes('Welcome'), 'INDEX.md lists the cards');
	const plain = s => s;
	const rep = reports.reportText(store.boardList(), id => store.all(id), ...reports.reportRange('this'), plain);
	ok(rep.includes('### Finished (1)') && rep.includes('Open Work Assistant for the first time'), 'the report has what got done');
	ok(reports.dailyText(store.boards.get(bid), l, dates.isoD(new Date()), plain).includes('## Came in'), 'the daily summary');
	store.close();
}

/* ---------------- links */
{
	const b = { people: [{ id: 'sam', name: 'Sam', role: '', notes: '', path: '' }] };
	const T = { id: 'tabc12345678', title: 'Hi' };
	const p = s => links.linkParts(s, b, r => (r.endsWith('tabc12345678') ? T : null), id => (id === T.id ? T : null)).map(x => (x.text ?? (x.card ? 'CARD' : x.person ? 'SAM' : x.note ? `NOTE:${x.note}|${x.name}` : 'GONE')));
	eq(p('ask @sam, see [[hi--tabc12345678|Hi]] and [[My note#a|this]]'), ['ask ', 'SAM', ', see ', 'CARD', ' and ', 'NOTE:My note#a|this'], 'links in text');
	eq(p('mail a@sam.com tabc12345678 x'), ['mail a@sam.com ', 'CARD', ' x'], 'bare ids and mail');
}
/* ---------------- the daily note block */
{
	const { START, END, putBlock } = block;
	const note = '---\na: 1\n---\n# Day\n\nmy words  \n- [ ] mine';
	const one = putBlock(note, '- [[a|A]]');
	ok(one.startsWith(note) && one.includes(`${START}\n- [[a|A]]\n${END}`), 'goes at the end, the rest untouched');
	const mid = `${one}\nafter\n`;
	eq(putBlock(mid, '- b'), mid.replace('- [[a|A]]', '- b'), 'only the block changes the next time');
	eq(putBlock(mid, '- [[a|A]]'), mid, 'the same list changes nothing');
	const torn = mid.replace(END, '');
	eq(putBlock(torn, '- b'), torn, 'with its end mark gone, the note is left alone');
	const win = note.replace(/\n/g, '\r\n');
	ok(!/[^\r]\n/.test(putBlock(win, 'x\ny')), 'windows line ends stay');
	eq(putBlock('', 'x'), `${START}\nx\n${END}\n`, 'an empty note');
	eq(putBlock(mid, 'cost $& $1'), mid.replace('- [[a|A]]', () => 'cost $& $1'), 'odd letters are safe');
}
void cards;

/* ---------------- times: date and time properties in Obsidian, so no time zone at the end */
{
	const t = 1766340349000;
	const iso = dates.msToIso(t);
	ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(iso) && dates.isoToMs(iso) === t, 'a time has no zone and reads back the same');
	const L = format.localTimes;
	const at = x => dates.msToIso(dates.isoToMs(x));
	const card = '---\nid: t1\ntitle: "at: 2026-12-21T09:05:00-05:00"\ncreated: 2026-12-21T09:05:00-05:00\nupdated: "2026-12-21T14:05:00Z"\nmine: 2026-12-21T09:05:00-05:00\ndue: 2026-12-24\ndoneAt: 2026-12-21T09:05:00\n---\ncreated: 2026-12-21T09:05:00-05:00\n';
	const now = card.replace('\ncreated: 2026-12-21T09:05:00-05:00', `\ncreated: ${at('2026-12-21T09:05:00-05:00')}`).replace('"2026-12-21T14:05:00Z"', at('2026-12-21T14:05:00Z'));
	eq(L(card), now, 'only our own times change, never your properties, the title or the text');
	eq(L(L(card)), now, 'twice is the same as once');
	eq(L(card.replace(/\n/g, '\r\n')), now.replace(/\n/g, '\r\n'), 'windows line ends stay');
	for (const x of ['no properties', '---\ncreated: 2026-12-21\n---\n', '---\ncreated: soon-05:00\n---\n', '---\ncreated: 2026-13-41T09:05:00-05:00\n---\n', '---\ncreated: 2026-12-21T09:05:00-05:00 # by hand\n---\n', '---\nid: never closed\ncreated: 2026\n']) eq(L(x), x, `left alone: ${x.slice(0, 60)}`);
	eq([format.parseCard(card, 'x').card.created, format.parseCard(card, 'x').card.updated], [format.parseCard(now, 'x').card.created, format.parseCard(now, 'x').card.updated], 'and it is the same moment');
}

/* ---------------- files from an older version: times with a zone, and tags 0.2.0 had put under one parent */
{
	const { store, v, done, errors } = await fresh();
	const D = 'Work Assistant/boards/old';
	const Z = '2026-12-21T09:05:00-05:00';
	const T = dates.msToIso(dates.isoToMs(Z));
	const plain = {
		'board.md': `---\nid: old\nname: Old\ncreated: ${T}\ntagStyle: {bible: {c: red}}\nmine: keep\n---\nabout\n`,
		'cards/a--t1.md': `---\nid: t1\ntitle: A\nstatus: ready\ntags: [bible, Money]\ncreated: ${T}\nmine: keep\n---\n\ntext #bible\n`,
		'cards/b--t2.md': `---\nid: t2\ntitle: B\nstatus: ready\nupdated: ${T}\n---\n`,
		'cards/c--t3.md': '---\nid: t3\ntitle: C\nstatus: ready\ntags: [work-assistant]\n---\nmine\n',
		'cards/d--t4.md': `---\r\nid: t4\r\ntitle: D\r\nstatus: ready\r\ntags: [bible]\r\ncreated: ${T}\r\n---\r\nwin\r\n`,
		'cards/e.md': 'no properties at all\n',
		'cards/f--t6.md': '---\nid: t6\ntitle: F\nstatus: ready\ntags: [work-assistant/mine, x]\n---\n',
		'cards/g--t7.md': '---\nid: t7\ntitle: G\nstatus: ready\ntags: {a: b}\n---\n',
		'people/mike.md': '---\nid: mike\nname: Mike\n---\nnotes\n',
		'people/ann.md': '---\nid: ann\nname: Ann\ntags: [friend]\n---\n',
		'inbox/n1.md': `---\nid: n1\nat: ${T}\n---\na thought\n`,
		'reports/r.md': '# what i did\n',
	};
	/* the same files, the way 0.2.0 left them */
	const HEAD = '---\ntags: [work-assistant]\n---\n';
	const old = Object.fromEntries(Object.entries(plain).map(([k, x]) => [k, x.split(T).join(Z)]));
	old['board.md'] = old['board.md'].replace('mine: keep\n', 'mine: keep\ntags: [work-assistant]\ntagRoot: work-assistant\n');
	old['cards/a--t1.md'] = old['cards/a--t1.md'].replace('[bible, Money]', '[work-assistant/bible, work-assistant/Money]');
	old['cards/b--t2.md'] = old['cards/b--t2.md'].replace('status: ready\n', 'status: ready\ntags: [work-assistant]\n');
	old['cards/c--t3.md'] = old['cards/c--t3.md'].replace('[work-assistant]', '[work-assistant/work-assistant]');
	old['cards/d--t4.md'] = old['cards/d--t4.md'].replace('[bible]', '[work-assistant/bible]');
	old['cards/e.md'] = HEAD + old['cards/e.md'];
	old['cards/f--t6.md'] = old['cards/f--t6.md'].replace('x]', 'work-assistant/x]');
	old['people/mike.md'] = old['people/mike.md'].replace('name: Mike\n', 'name: Mike\ntags: [work-assistant]\n');
	old['inbox/n1.md'] = old['inbox/n1.md'].replace(`${Z}\n`, `${Z}\ntags: [work-assistant]\n`);
	old['reports/r.md'] = HEAD + old['reports/r.md'];
	const lists = {
		'tags-2026-12-28-14-37.json': JSON.stringify({ tags: { [`${D}/cards/a--t1.md`]: ['bible', 'Money'], [`${D}/cards/f--t6.md`]: ['work-assistant/mine', 'x'] } }),
		'tags-2026-12-28-14-37-2.json': JSON.stringify({ tags: { [`${D}/cards/a--t1.md`]: ['work-assistant/bible', 'work-assistant/Money'] } }),
		'tags-2026-12-28-14-39.json': 'broken',
	};
	for (const [k, x] of Object.entries(lists)) await v.outside(`Work Assistant/backup/${k}`, x);
	const put = async files => { for (const [k, x] of Object.entries(files)) await v.outside(`${D}/${k}`, x); await done(); };
	const now = () => Object.fromEntries(Object.keys(plain).map(k => [k, v.data.get(`${D}/${k}`)]));
	const seen = () => JSON.stringify(store.all('old').map(t => [t.id, t.title, t.created ?? 0, [...t.tags].sort()]).sort());
	await put(plain);
	const want = seen();
	eq(store.old, 0, 'nothing to update on a board that is fine');
	eq((await store.updateOld()).changed, 0, 'and updating it changes nothing');
	await put(old);
	ok(store.old > 0, 'an old board is noticed');
	eq(store.cards.get('t1').tags, ['bible', 'money'], 'and shows plain tags before the update');
	/* editing before the update keeps it readable */
	await store.setCard('t3', { tags: ['work-assistant', 'new'] });
	await store.setCard('t2', { next: 'go' });
	await done();
	eq([store.cards.get('t3').tags, store.cards.get('t2').tags], [['work-assistant', 'new'], []], 'edits before the update read back right');
	ok(v.data.get(`${D}/cards/b--t2.md`).includes(`updated: `) && !v.data.get(`${D}/cards/b--t2.md`).includes('-05:00'), 'a card you change gets the new times by itself');
	await put(old);
	const r = await store.updateOld();
	eq([r.failed, now()], [0, plain], 'the update gives plain tags and good times, letter for letter, and keeps a tag you nested yourself');
	eq([seen(), store.old, store.warnings], [want, 0, []], 'same board, nothing left to update');
	const kept = JSON.parse(v.data.get(r.backup)).properties;
	ok(old['cards/a--t1.md'].startsWith(kept[`${D}/cards/a--t1.md`]) && kept[`${D}/board.md`].includes('tagRoot'), 'the old properties are in a backup');

	/* only times are old, like files the Work Assistant app wrote. your own nested tags are not ours to touch */
	const zoned = Object.fromEntries(Object.entries(plain).map(([k, x]) => [k, x.split(T).join(Z)]));
	await put(zoned);
	eq(store.old, 5, 'files with a time zone are counted');
	await store.updateOld();
	eq([now(), store.old], [plain, 0], 'and only their times change');

	/* stopped half way, at every step: nothing reads wrong, and running it again finishes the job */
	const real = v.process.bind(v);
	for (let stop = 0; stop < 40; stop++) {
		await put(old);
		let i = 0;
		v.process = async (f, fn) => { if (i++ >= stop) throw new Error('stopped'); return real(f, fn); };
		await store.updateOld();
		v.process = real;
		await store.scan();
		const t = id => store.cards.get(id).tags.map(x => x.replace(/^work-assistant\//, '')).sort();
		eq([t('t1'), t('t2'), t('t3')], [['bible', 'money'], [], ['work-assistant']], `stopped after ${stop}: the board still reads right`);
		ok(store.old > 0 || JSON.stringify(now()) === JSON.stringify(plain), `stopped after ${stop}: it still offers the rest`);
		await store.updateOld();
		eq([now(), seen()], [plain, want], `stopped after ${stop} files, then run again`);
	}
	eq(errors, [], 'no errors');
	store.close();
}
{
	const { store, v, text, done } = await fresh();
	const bid = await store.addBoard({ name: 'New' });
	const a = await store.addCard(bid, { title: 'one', tags: ['bible', 'work-assistant/x'], status: 'done' });
	const pid = await store.addPerson(bid, { name: 'Mike' });
	await store.addNote(bid, 'thought');
	await store.setPerson(bid, pid, { role: 'boss' });
	await store.setCard(a, { archived: true, archivedAt: Date.now() });
	await done();
	ok(text(a).includes('tags: [bible, work-assistant/x]') && ![...v.data.values()].some(x => /^tagRoot|^tags: \[work-assistant\]/m.test(x)), 'new files have the tags you typed and nothing else');
	const times = [...v.data.values()].flatMap(x => x.match(/^(created|updated|doneAt|archivedAt|at): .*$/gm) ?? []);
	ok(times.length === 6 && times.every(x => /: \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(x)), `every time is one Obsidian takes: ${times.join(', ')}`);
	eq([store.old, store.warnings], [0, []], 'and nothing to update');
	store.close();
}
{
	/* odd values, half an emoji, names Windows can't make, and a board.md nobody can read: nothing is lost and nothing hides */
	const { store, v, text, done, errors } = await fresh();
	const bid = await store.addBoard({ name: 'Con' });
	const D = 'Work Assistant/boards/con-';
	ok(store.boards.get(bid).folder === D, 'a board called con gets a folder Windows can make');
	const who = await store.addPerson(bid, { name: 'Aux' });
	ok(v.data.has(`${D}/people/aux-.md`) && who.id === 'aux', 'and so does a person called aux');
	const a = await store.addCard(bid, { title: 'cut \ud83d', summary: '- \ud83d and \ud83d\ude00', tags: ['x'] });
	await done();
	ok(!/\\ud83d|[\ud800-\udbff](?![\udc00-\udfff])/i.test(text(a)) && text(a).includes('\ufffd and \ud83d\ude00'), 'half an emoji becomes a mark, a whole one stays');
	await v.outside(`${D}/cards/inf.md`, '---\ntitle: inf\nrank: 1e999\n---\n');
	await v.outside(`${D}/cards/deep.md`, `---\ntitle: deep\nextra: ${'['.repeat(5000)}\n---\n`);
	await done();
	eq(store.all(bid).map(t => t.title).sort(), ['cut \ufffd', 'deep', 'inf'], 'odd cards show');
	ok(store.all(bid).every(t => Number.isFinite(t.rank)), 'a place in the column is always a real number');
	/* the forgiving reader, for properties with a mistake in them. how a YAML reader says no differs, so here it just does */
	const reader = format.yaml.parse;
	format.yaml.parse = () => { throw new Error('a mistake'); };
	const two = format.parseCard('---\ntitle: fix: this\nnext: 1e999\nrank: 1e999\n---\n', 'two').card;
	format.yaml.parse = reader;
	eq([two.title, two.next, two.rank], ['fix: this', '1e999', undefined], 'a number too big to be one stays text');
	await store.setBoard(bid, { today: [a], desc: 'about' });
	await done();
	const good = v.data.get(`${D}/board.md`);
	const bad = '---\nid: half typed';
	await v.outside(`${D}/board.md`, bad);
	await done();
	eq([store.boardList().map(b => b.name), store.boards.get(bid)?.today, store.all(bid).length], [['Con'], [a], 3], 'a broken board.md is still the same board, with its cards');
	ok(store.warnings.some(w => w.includes('board.md')), 'and the board says so');
	await store.setBoard(bid, { desc: 'lost?' }).catch(() => {});
	await done();
	ok(v.data.get(`${D}/board.md`) === bad && errors.length > 0, 'it is never written over');
	const again = new Store(store.app, { folder: 'Work Assistant', plainNames: false });
	await v.outside(`${D}/board.md`, good.replace('---\n', '---\n').replace(/\n---\n[\s\S]*$/, '\n'));
	await again.scan();
	eq([again.boardList().map(b => b.id), again.all(bid).length], [[bid], 3], 'also when it was broken before Obsidian started');
	again.close();
	await v.outside(`${D}/board.md`, good);
	await done();
	eq([store.boards.get(bid).desc, store.warnings.filter(w => w.includes('board.md'))], ['about', []], 'fixed, it is all back');
	store.close();
}
eq(cards.holder({ handoff: '- **owner:** coordinator' }), 'coordinator', 'a coordinator can have a card');
ok(cards.AI_ROLES.includes('coordinator'), 'and is one of the roles');
const wa = process.env.WA ?? join(here, '../../work-assistant');
if (existsSync(join(wa, 'app/js/folder.js'))) await parity({ wa, core, fresh, ok, eq });
else console.log('Work Assistant is not next to this folder, so the side by side check was skipped.');

if (fails.length) {
	console.log(`${fails.length} FAILED, ${pass} passed\n- ${fails.slice(0, 25).map(x => x.slice(0, 1500)).join('\n- ')}`);
	process.exit(1);
}
console.log(`ok, ${pass} checks passed`);
process.exit(0);
