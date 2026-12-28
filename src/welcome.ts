/* The welcome board. Every card shows one thing the plugin does. Change a menu or a key? Read these again. */
import type { CardData, Status } from './core/types';
import type { Store } from './store';
import { addD, isoD, today0 } from './core/dates';
import { linkName } from './core/links';

type Demo = [Status, string, Partial<CardData>];
export async function makeWelcome(store: Store): Promise<string> {
	const now = Date.now();
	const start = { c: 'green', i: 'rocket' };
	const tips = { c: 'purple', i: 'sparkles' };
	const bid = await store.addBoard({ name: 'Welcome', demo: true, tagStyle: { start, tips }, desc: 'Look around, move things, break things. Done with it? Open the board name, **Board settings**, and delete it.' });
	await store.addPerson(bid, { name: 'Sam', role: 'Example person' });
	const cards: Demo[] = [
		['backlog', 'Welcome to Work Assistant!', { summary: 'A calm board for your work. Every card here shows one thing it can do.', next: 'Click a card to open it', tags: ['start'] }],
		['backlog', 'Not now? Press later', { later: true, summary: 'The card fades and stops nagging you.' }],
		['backlog', 'Cards get dusty after a week', { staleMark: true, summary: 'So old work never hides. Keep it or drop it.' }],
		['ready', 'Getting started', { high: true, energy: 'easy', tags: ['start'], summary: 'Four small steps, two minutes.', goal: '- [ ] Drag a card to another column\n- [ ] Press **N** (or **New card**) and type `call sam fri, tips`\n- [ ] Open this card and tick a box\n- [ ] Make your own board: click the board name, then New board' }],
		['ready', 'Learn 3 keys', { med: true, tags: ['tips'], summary: 'N = new card. B = inbox. / = search. Press ? to see them all.' }],
		['ready', 'Every card is a note', { low: true, tags: ['tips'], summary: 'Link cards and notes both ways.', goal: 'Right click a card and pick **Open as a note** to see the file behind it. Type `[[` in a card to link any note in your vault. Paste a card link in a note, and that note shows up here under **Linked from**.' }],
		['progress', 'Drag me to done', { due: isoD(addD(today0(), 1)), tags: ['start'], summary: 'My due date shows on the timeline up top.' }],
		['progress', 'Work with people', { people: ['sam'], summary: 'Type @ in a card. @sam joins it.' }],
		['blocked', 'See the side panel', { summary: 'Today, people and numbers. Drag cards onto Today. Cards can wait on other cards too.' }],
		['review', 'Finished with the week?', { tags: ['tips'], summary: 'Click the board name: weekly review, wins and "What I did" live there.', review: 'The report is made from your cards. Copy it, or save it as a note.' }],
		['done', 'Open Work Assistant for the first time', { doneAt: now, summary: 'Look, one done already.' }],
	];
	const ids: string[] = [];
	for (const [i, [status, title, x]] of cards.entries()) ids.push(await store.addCard(bid, { ...x, status, title, rank: 1000 * (i + 1), created: now, updated: now }));
	const first = store.cards.get(ids[3] ?? '');
	if (first && ids[8]) await store.setCard(ids[8], { blockers: `Waiting on [[${(first.path.split('/').pop() ?? '').replace(/\.md$/, '')}|${linkName(first.title)}]]` }, { stamp: false });
	await store.setToday(bid, [ids[0], ids[3], ids[6]].filter((x): x is string => !!x));
	return bid;
}
