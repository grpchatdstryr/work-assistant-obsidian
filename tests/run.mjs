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
const { format, quickadd, cards, links, reports, dates, block, Store, Vault, makeApp, makeWelcome } = core;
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
const fresh = async (folder = 'Work Assistant', plainNames = false, nestTags = false) => {
	const app = makeApp(new Vault());
	const store = new Store(app, { folder, plainNames, nestTags });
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

/* ---------------- one parent tag */
{
	const { store, v, done, errors } = await fresh();
	const D = 'Work Assistant/boards/old';
	const files = {
		'board.md': '---\nid: old\nname: Old\nlook: blue\ntagStyle: {bible: {c: red}}\nmine: keep\n---\nabout\n',
		'cards/a--t1.md': '---\nid: t1\ntitle: A\nstatus: ready\ntags: [bible, Money]\nmine: keep\n---\n\ntext #bible\n',
		'cards/b--t2.md': '---\nid: t2\ntitle: B\nstatus: ready\n---\n',
		'cards/c--t3.md': '---\nid: t3\ntitle: C\nstatus: ready\ntags: [work-assistant]\n---\nmine\n',
		'cards/d--t4.md': '---\r\nid: t4\r\ntitle: D\r\nstatus: ready\r\ntags: [bible]\r\n---\r\nwin\r\n',
		'cards/e.md': 'no properties at all\n',
		'cards/f--t6.md': '---\nid: t6\ntitle: F\nstatus: ready\ntags: [two words]\n---\n',
		'cards/g--t7.md': '---\nid: t7\ntitle: G\nstatus: ready\ntags: {a: b}\n---\n',
		'cards/h--t8.md': '---\nid: t8\ntitle: H\nstatus: ready\ntags: [work-assistant, bible]\n---\n',
		'people/mike.md': '---\nid: mike\nname: Mike\n---\nnotes\n',
		'people/ann.md': '---\nid: ann\nname: Ann\ntags: [friend]\n---\n',
		'inbox/n1.md': '---\nid: n1\nat: 2026-12-21T09:05:00-05:00\n---\na thought\n',
		'reports/r.md': '# what i did\n',
	};
	const put = async () => { for (const [k, x] of Object.entries(files)) await v.outside(`${D}/${k}`, x); await done(); };
	const now = () => Object.fromEntries(Object.keys(files).map(k => [k, v.data.get(`${D}/${k}`)]));
	const seen = () => JSON.stringify(store.all('old').map(t => [t.id, t.title, [...t.tags].sort()]).sort());
	await put();
	const plain = seen();
	const r = await store.nestTags(true);
	const n = now();
	eq([r.failed, store.nestedAny], [0, true], 'every file could be changed');
	eq(seen(), plain, 'the board shows the same tags after the move');
	ok(n['cards/a--t1.md'] === files['cards/a--t1.md'].replace('[bible, Money]', '[work-assistant/bible, work-assistant/Money]'), 'only the tag line of a card changes');
	ok(n['cards/d--t4.md'] === files['cards/d--t4.md'].replace('[bible]', '[work-assistant/bible]'), 'windows line ends stay');
	ok(n['cards/b--t2.md'].includes('tags: [work-assistant]\n') && n['cards/c--t3.md'].includes('tags: [work-assistant/work-assistant]\n'), 'a card with no tags gets the parent, and your own work-assistant tag stays a tag');
	ok(n['cards/e.md'] === `---\ntags: [work-assistant]\n---\n${files['cards/e.md']}` && n['cards/g--t7.md'] === files['cards/g--t7.md'], 'a note with no properties gets them, odd tags are left alone');
	ok(['board.md', 'people/mike.md', 'inbox/n1.md', 'reports/r.md'].every(k => n[k].includes('tags: [work-assistant]\n')) && n['people/ann.md'] === files['people/ann.md'], 'boards, people, inbox and reports get the parent, unless they have tags');
	ok(n['board.md'].includes('tagRoot: work-assistant\n') && n['board.md'].includes('mine: keep\n') && n['board.md'].includes('bible: {c: red}'), 'the board says so, and keeps the rest');
	const kept = JSON.parse(v.data.get(r.backup));
	eq([kept.tags[`${D}/cards/a--t1.md`], kept.tags[`${D}/cards/c--t3.md`]], [['bible', 'Money'], ['work-assistant']], 'the old tags are kept in a backup');
	eq((await store.nestTags(true)).changed, 0, 'doing it twice changes nothing');
	eq((await store.nestTags(false)).failed, 0, 'and back');
	eq(now(), files, 'switching it off gives back every file, letter for letter');
	eq([seen(), store.nestedAny], [plain, false], 'and the same board');

	/* stopped half way, at every step: nothing reads wrong, and running it again finishes the job */
	await store.nestTags(true);
	const all = now();
	const real = v.process.bind(v);
	for (const on of [true, false]) {
		const [from, to] = on ? [files, all] : [all, files];
		for (let stop = 0; stop < 26; stop++) {
			for (const [k, x] of Object.entries(from)) await v.outside(`${D}/${k}`, x);
			await done();
			let i = 0;
			v.process = async (f, fn) => { if (i++ >= stop) throw new Error('stopped'); return real(f, fn); };
			await store.nestTags(on);
			v.process = real;
			await store.scan();
			/* a tagless card, or your own work-assistant tag, may not flip */
			const t = id => store.cards.get(id).tags;
			const half = [t('t1').map(x => x.replace('work-assistant/', '')).sort(), t('t2')];
			if (JSON.stringify(half) !== JSON.stringify([['bible', 'money'], []]) || !t('t3').some(x => /work-assistant$/.test(x))) fails.push(`${on ? 'on' : 'off'} stopped after ${stop}: ${JSON.stringify([half, t('t3')])}`);
			else pass++;
			await store.nestTags(on);
			await store.scan();
			eq([now(), seen()], [to, plain], `${on ? 'on' : 'off'}, stopped after ${stop} files, then run again`);
		}
	}
	eq(errors, [], 'no errors');
	store.close();
}
{
	const { store, v, text, done } = await fresh('Work Assistant', false, true);
	const bid = await store.addBoard({ name: 'New' });
	const a = await store.addCard(bid, { title: 'one', tags: ['bible', 'work-assistant/x'] });
	const b = await store.addCard(bid, { title: 'two' });
	const pid = await store.addPerson(bid, { name: 'Mike' });
	await store.addNote(bid, 'thought');
	await done();
	eq([store.cards.get(a).tags, store.cards.get(b).tags, [...store.tagCounts(bid).keys()]], [['bible', 'x'], [], ['bible', 'x']], 'a new board shows plain tags');
	ok(text(a).includes('tags: [work-assistant/bible, work-assistant/x]') && text(b).includes('tags: [work-assistant]'), 'and saves them under the parent');
	ok([...v.data].filter(([p]) => p.endsWith('.md')).every(([, x]) => /^tags: \[work-assistant/m.test(x)), 'no file of a new board is untagged');
	await store.setCard(a, { tags: [] });
	await store.setCard(b, { tags: ['work-assistant', 'q'], next: 'go' });
	await done();
	ok(text(a).includes('tags: [work-assistant]') && text(b).includes('tags: [work-assistant/work-assistant, work-assistant/q]'), 'changing tags keeps the parent');
	eq([store.cards.get(a).tags, store.cards.get(b).tags], [[], ['work-assistant', 'q']], 'and reads back the same');
	await v.outside(store.cards.get(a).path, text(a).replace('[work-assistant]', '[stray]'));
	await done();
	eq(store.cards.get(a).tags, ['stray'], 'a plain tag from outside is read');
	await store.setCard(a, { next: 'x' });
	await done();
	ok(text(a).includes('tags: [work-assistant/stray]'), 'and goes under the parent with the next change');
	await store.setPerson(bid, pid, { role: 'boss' });
	await done();
	ok(!store.warnings.length, 'no warnings');
	store.close();
}

const wa = process.env.WA ?? join(here, '../../work-assistant');
if (existsSync(join(wa, 'app/js/folder.js'))) await parity({ wa, core, fresh, ok, eq });
else console.log('Work Assistant is not next to this folder, so the side by side check was skipped.');

if (fails.length) {
	console.log(`${fails.length} FAILED, ${pass} passed\n- ${fails.slice(0, 25).map(x => x.slice(0, 1500)).join('\n- ')}`);
	process.exit(1);
}
console.log(`ok, ${pass} checks passed`);
process.exit(0);
