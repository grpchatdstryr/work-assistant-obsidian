/* Makes a small vault to try the plugin in: npm run build && node scripts/sample.mjs <folder>
   The cards are written by the plugin's own code, so they are always in the current format. */
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const to = process.argv[2];
if (!to || existsSync(to)) {
	console.error('Give the name of a folder that does not exist yet.');
	process.exit(1);
}
const out = join(mkdtempSync(join(tmpdir(), 'wa-sample-')), 'core.mjs');
await build({ entryPoints: [join(root, 'tests/core.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error', alias: { obsidian: join(root, 'tests/fake/vault.ts') } });
globalThis.window = globalThis;
const { Store, Vault, makeApp, makeWelcome, dates } = await import(pathToFileURL(out).href);
const app = makeApp(new Vault());
const store = new Store(app, { folder: 'Work Assistant', plainNames: false, nestTags: true });
await store.scan();
const day = n => dates.isoD(dates.addD(dates.today0(), n));
const now = Date.now();
const D = 864e5;

const bid = await store.addBoard({
	name: 'Sample project', created: now + 5, desc: 'A made-up project, so you can see a full board. Delete it any time.',
	tagStyle: { network: { c: 'blue', i: 'server' }, bug: { c: 'red', i: 'bug' }, home: { c: 'amber', i: 'home' }, learn: { c: 'purple', i: 'book-open' }, money: { c: 'green', i: 'dollar-sign' } },
	park: [{ id: 'k1', text: 'A lamp that shows how many cards are blocked', at: now - 2 * D }],
});
for (const [name, role] of [['Dana Reed', 'Team lead, likes short updates'], ['Mike Jones', 'Network, approves firewall changes'], ['Priya Shah', 'Finance']]) await store.addPerson(bid, { name, role });
const add = (status, title, x) => store.addCard(bid, { created: now - 5 * D, updated: now - D, ...x, status, title }, { top: false });
const sw = await add('progress', 'Replace the core switch', {
	high: true, energy: 'high', tags: ['network'], people: ['mike-jones'], due: day(3), summary: 'The old one drops packets under load.', next: 'Ask @mike-jones for the change window', why: 'No more dropped calls',
	goal: 'Swap it in one evening, with a way back. Notes are in [[Switch notes]].\n\n- [x] Pick a model\n- [x] Get a price\n- [ ] Book the change window\n- [ ] Swap it\n- [ ] Watch it for a day',
	handoff: `- **owner:** worker\n- **latest ask:** ${day(-1)} 08:50, mike, chat: "can you get that switch replaced this week?"\n- **decided:** ${day(-3)}, buy the 48 port one (dana, meeting)`,
	done: '- All ports are up\n- No drops for a day', trail: `- ${day(-5)} 09:05, you: made from a chat with mike\n- ${day(-1)} 08:55, assigner: due moved to this week (mike, chat 08:50)`,
});
await add('backlog', 'Clean up old firewall rules', { tags: ['network'], people: ['mike-jones'], energy: 'med', summary: 'About 40 rules nobody remembers.' });
await add('backlog', 'Learn the new report tool', { tags: ['learn'], later: true, summary: 'Nice to have. Not this month.' });
await add('backlog', 'Sort the cable box', { low: true, tags: ['home'], energy: 'easy', updated: now - 9 * D });
await add('ready', 'Send the budget numbers', { med: true, tags: ['money'], people: ['priya-shah'], energy: 'easy', due: day(1), summary: 'Three lines, one table.', next: "Open last quarter's sheet" });
const vpn = await add('ready', 'Fix the VPN on the laptops', { tags: ['network', 'bug'], due: day(7), summary: 'It drops after sleep on two of them.', goal: '- [ ] Try the new client\n- [ ] Check the sleep setting' });
await add('ready', 'Call the plumber', { tags: ['home'], energy: 'low', due: day(12) });
await add('progress', 'Write the onboarding page', { tags: ['learn'], people: ['dana-reed'], summary: 'One page a new person can follow alone.', next: 'Write the first five steps', goal: '- [x] List the accounts\n- [ ] Write the steps\n- [ ] Let someone try it' });
await add('blocked', 'Turn off the old server', { tags: ['network'], blockers: `Waiting on [[replace-the-core-switch--${sw}|Replace the core switch]]`, due: day(16) });
await add('review', 'Backup test', { tags: ['network'], people: ['dana-reed'], handoff: '- **owner:** you', review: 'Restored 3 of 3 files in 4 minutes.', next: 'Look at the result and say yes', summary: 'The restore worked. Needs your eyes.', due: day(-1) });
await add('done', 'New monitor alerts', { tags: ['network'], doneAt: now - 0.2 * D, summary: 'Only the ones that matter.' });
await add('done', 'Pay the domain bill', { tags: ['money'], doneAt: now - 1.1 * D });
await store.addNote(bid, 'Ask about the parking badge');
await store.addNote(bid, 'Idea: a weekly 10 minute network check');
await store.setToday(bid, [sw, vpn]);
await makeWelcome(store);
await store.settled();

const write = (p, t) => {
	mkdirSync(dirname(join(to, p)), { recursive: true });
	writeFileSync(join(to, p), t);
};
for (const [p, t] of app.vault.data) write(p, t);
write('Switch notes.md', `# Switch notes\n\nA normal note. The card links here, and this note links back: [[replace-the-core-switch--${sw}|Replace the core switch]].\n\n- 48 ports, 4 uplinks\n- Keep the old one on the shelf for a week\n`);
write('Start here.md', '# Start here\n\n1. Click the board icon in the bar on the left (or press Cmd + P and type "open the board").\n2. The board name at the top switches between **Sample project** and **Welcome**.\n3. The sliders button turns on the side panel with today and people.\n');
write('.obsidian/community-plugins.json', '["work-assistant"]\n');
for (const f of ['main.js', 'manifest.json', 'styles.css']) {
	mkdirSync(join(to, '.obsidian/plugins/work-assistant'), { recursive: true });
	cpSync(join(root, f), join(to, '.obsidian/plugins/work-assistant', f));
}
console.log(`Made ${to}`);
process.exit(0);
