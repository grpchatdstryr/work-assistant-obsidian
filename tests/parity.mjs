/* Side by side with Work Assistant itself: the same words in quick add, and the same files read and written by both. */
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cases, tags } from './quickadd.cases.mjs';

export async function parity({ wa, core, fresh, ok, eq }) {
	const { format, quickadd, dates } = core;
	/* quick add: its own parser, on its own table and on more lines */
	const src = readFileSync(join(wa, 'app/js/quickadd.js'), 'utf8');
	const coreSrc = readFileSync(join(wa, 'app/js/core.js'), 'utf8');
	const cut = (s, a) => { const i = s.indexOf(a); return i < 0 ? '' : s.slice(i); };
	void coreSrc;
	const box = { console, Date, pd: s => dates.pd(s), isoD: d => dates.isoD(d), addD: (d, n) => dates.addD(d, n), today0: () => dates.today0() };
	box.window = box;
	vm.createContext(box);
	const end = src.indexOf('/* console test table');
	const table = cut(src, 'function waQATest()').split('\n').length;
	vm.runInContext(`${src.slice(0, end)};globalThis.qaParse=qaParse;`, box);
	ok(table > 10, 'found its test table');
	const people = [{ id: 'mike-jones', name: 'Mike Jones' }];
	const more = ['Buy milk', 'pay rent jan 1, home', 'x @done #a #b', 'fix "the high" thing, high', 'call mike @mike-jones tmr !!', 'thing, in 2 weeks', 'ready player one', 'a, b, c, bug, money, high, fri', 'ship @nobody', '#bug', 'x, next month', '   spaces   here , fri '];
	const now0 = new Date(2026, 11, 16);
	const theirs = src.includes('waQATest') ? [...src.matchAll(/^ {2}\['(.*?)',([WF]|new Date)/gm)].map(m => m[1]) : [];
	eq(theirs.length, cases.length, 'the copied quick add table is as long as the one in Work Assistant');
	for (const text of [...theirs, ...more]) {
		const a = box.qaParse(text, { now: now0, tags, people });
		const b = quickadd.parseQuickAdd(text, { now: now0, tags, people });
		for (const k of ['title', 'due', 'tags', 'people', 'high', 'med', 'low', 'status', 'today', 'tmr', 'energy']) eq(b[k], a[k], `both read "${text}" the same: ${k}`);
	}
	/* files: a vault shared by the plugin's store and Work Assistant's folder mode */
	vm.runInThisContext(readFileSync(join(wa, 'app/js/folder.js'), 'utf8'));
	const { store, done, v } = await fresh();
	const root = 'Work Assistant';
	const P = rel => (rel ? `${root}/${rel}` : root);
	const mk = async dir => { let at = ''; for (const x of dir.split('/')) { at = at ? `${at}/${x}` : x; if (!v.map.has(at)) await v.createFolder(at); } };
	const fs = {
		read: async (rel, stamp) => { const f = v.getFileByPath(P(rel)); if (!f) return null; const s = `${f.stat.mtime}:${f.stat.size}`; return s === stamp ? { stamp: s, same: true } : { stamp: s, text: v.data.get(f.path) }; },
		write: async (rel, text) => { const p = P(rel); const f = v.getFileByPath(p); if (f) return v.modify(f, text); await mk(p.slice(0, p.lastIndexOf('/'))); await v.create(p, text); },
		list: async rel => (v.getFolderByPath(P(rel))?.children ?? []).map(x => ({ name: x.name, dir: !!x.children })),
		exists: async rel => v.map.has(P(rel)),
		remove: async rel => { const f = v.getFileByPath(P(rel)); if (f) await v.drop(f); },
		move: async (a, b) => { const to = P(b); await mk(to.slice(0, to.lastIndexOf('/'))); await v.rename(v.getAbstractFileByPath(P(a)), to); },
		mkdir: async rel => mk(P(rel)),
	};
	const api = globalThis.WAFolder.makeApi(fs, root);
	const call = async (m, p, body, h = {}) => (await api.handle(m, p, h, body == null ? null : JSON.stringify(body))).body;

	/* the plugin writes, Work Assistant reads */
	const bid = await store.addBoard({ name: 'Shared', desc: 'about: this', tagStyle: { bug: { c: 'red', i: 'bug', d: 'broken' } } });
	await store.addPerson(bid, { name: 'Mike Jones', role: 'boss: ops', notes: 'likes short\n\nupdates' });
	await store.addNote(bid, 'a thought');
	const data = {
		title: 'Fix: the “VPN” #2', status: 'progress', high: true, tags: ['work', 'a,b'], people: ['mike-jones'], due: '2026-12-24', summary: '123', why: 'so: it works', goal: 'text\n\n- [ ] one\n- [x] two', handoff: '- **owner:** worker',
		done: 'it works', review: 'ok', next: '- dash', energy: 'easy', later: false, blockers: '', trail: '- 2026-12-08 16:20, assigner: ask changed',
	};
	const a = await store.addCard(bid, data);
	const b = await store.addCard(bid, { title: 'yes', status: 'blocked', med: true, blockers: `[[fix--${a}|Fix]]`, later: true, staleMark: false });
	const c = await store.addCard(bid, { title: 'null', status: 'done', low: true, archived: true, archivedAt: 1766340349000 });
	await store.setToday(bid, [a, c]);
	await done();
	let r = await call('GET', `/api/board/${bid}`);
	eq([r.doc.board.name, r.doc.board.desc, r.doc.board.today, r.doc.board.tagStyle], ['Shared', 'about: this', [a, c], { bug: { c: 'red', i: 'bug', d: 'broken' } }], 'Work Assistant reads the board');
	eq(r.doc.board.people.map(p => [p.id, p.name, p.role, p.notes]), [['mike-jones', 'Mike Jones', 'boss: ops', 'likes short\n\nupdates']], 'and its people');
	eq(r.doc.board.inbox.map(x => x.text), ['a thought'], 'and its inbox');
	const at = id => r.doc.tasks.find(t => t.id === id);
	for (const [k, x] of Object.entries(data)) eq(at(a)[k] ?? (typeof x === 'boolean' ? false : ''), x, `Work Assistant reads ${k}`);
	eq([at(b).title, at(b).med, at(b).later, at(b).blockers, at(c).title, at(c).low, at(c).archived, at(c).archivedAt], ['yes', true, true, `[[fix--${a}|Fix]]`, 'null', true, true, 1766340349000], 'and odd values');

	/* Work Assistant saves the whole board again: the plugin's view does not change */
	const seen = () => JSON.stringify(store.all(bid).map(t => ({ ...t, path: '', updated: 0, ranked: true })).sort((x, y) => (x.id < y.id ? -1 : 1)));
	const before = seen();
	r = await call('PUT', `/api/board/${bid}`, { board: r.doc.board, tasks: r.doc.tasks }, { 'If-Match': r.version });
	ok(!r.error, `Work Assistant saves it: ${JSON.stringify(r).slice(0, 200)}`);
	await done();
	eq(seen(), before, 'nothing changes when Work Assistant saves the same board');

	/* Work Assistant writes, the plugin reads and edits, Work Assistant reads that */
	r = await call('GET', `/api/board/${bid}`);
	const extra = { id: 'tzz9876543210', board: bid, title: 'from the app', status: 'review', goal: 'hello\n\n## my heading\nx', tags: ['q'], people: [], handoff: '', created: 1766340349000, updated: 1766340349000, custom: { deep: [1, 'two'] }, owner: 'Agent 1' };
	await call('PUT', `/api/board/${bid}`, { board: r.doc.board, tasks: [...r.doc.tasks, extra] }, { 'If-Match': r.version });
	await done();
	const t = store.cards.get(extra.id);
	eq([t?.title, t?.status, t?.goal, t?.tags], ['from the app', 'review', extra.goal, ['q']], 'the plugin reads a card the app made');
	await store.setCard(extra.id, { next: 'one: two', tags: ['q', 'yes'] });
	await store.place(extra.id, 'done', 0);
	await done();
	r = await call('GET', `/api/board/${bid}`);
	const now = r.doc.tasks.find(x => x.id === extra.id);
	eq([now.next, now.tags, now.status, typeof now.doneAt, now.custom, now.owner, now.goal], ['one: two', ['q', 'yes'], 'done', 'number', extra.custom, 'Agent 1', extra.goal], 'and the app reads what the plugin changed, with its own extras still there');
	eq(r.warnings ?? [], [], 'no warnings');
	/* trash works both ways */
	await store.removeBoard(bid);
	const tr = await call('GET', '/api/trash');
	eq(tr.boards?.map(x => x.name), ['Shared'], 'Work Assistant lists a board the plugin deleted');
	await call('PUT', '/api/trash', { restore: tr.boards[0].key });
	await done();
	eq([store.boards.get(bid)?.name, store.all(bid).length], ['Shared', 4], 'and can bring it back');
	/* tags under one parent: Work Assistant still reads and saves everything, it only shows the long names */
	const plain = seen();
	eq((await store.nestTags(true)).failed, 0, 'the shared board goes under one tag');
	eq(seen(), plain, 'the plugin shows the same');
	r = await call('GET', `/api/board/${bid}`);
	eq([r.warnings ?? [], r.doc.tasks.length, at(a).tags, at(b).tags], [[], 4, ['work-assistant', 'work-assistant/work', 'work-assistant/a,b'].filter(x => at(a).tags.includes(x)), ['work-assistant']], 'Work Assistant reads it with no warnings, with the long names');
	ok(at(a).tags.includes('work-assistant/work') && at(a).tags.includes('work-assistant/a,b'), 'every tag is there');
	const same = ['title', 'status', 'goal', 'next', 'due', 'summary', 'people', 'review'];
	for (const k of same) eq(at(a)[k], data[k], `and still reads ${k}`);
	r.doc.board.people[0].role = 'new role';
	r.doc.board.desc = 'changed in the app';
	r.doc.board.inbox[0].text = 'changed too';
	at(b).title = 'new title';
	await call('PUT', `/api/board/${bid}`, { board: r.doc.board, tasks: r.doc.tasks }, { 'If-Match': r.version });
	await done();
	eq(store.boards.get(bid).tagRoot, 'work-assistant', 'Work Assistant saves the board and the mark stays');
	eq(store.all(bid).map(t => [t.id, t.tags]).sort(), JSON.parse(plain).map(t => [t.id, t.tags]).sort(), 'and the plugin still shows plain tags');
	eq([...v.data].filter(([p, x]) => p.includes(store.boards.get(bid).folder) && p.endsWith('.md') && !/^tags:/m.test(x)).map(x => x[0]), [], 'no file loses its parent tag');
	eq((await store.nestTags(false)).failed, 0, 'and off again');
	ok(![...v.data].some(([p, x]) => p.includes(store.boards.get(bid).folder) && x.includes('work-assistant')), 'nothing of it is left');
	void format;
	store.close();
}
