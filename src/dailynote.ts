/* Puts the today list in today's daily note. Off until you turn it on. It only ever writes between its own two marker
   lines, and leaves every other letter of the note alone. */
import { MarkdownView, moment, normalizePath } from 'obsidian';
import type { TFile } from 'obsidian';
import type WorkAssistantPlugin from './main';
import { colName } from './core/types';
import { cardLink } from './ui/text';
import { START, END, putBlock } from './core/block';

interface DailySettings {
	folder?: unknown;
	format?: unknown;
}
/** Today's daily note, where the Daily notes core plugin puts it. null when there is none yet. */
export async function todaysNote(plugin: WorkAssistantPlugin): Promise<TFile | null> {
	const { vault } = plugin.app;
	let s: DailySettings = {};
	try {
		s = JSON.parse(await vault.adapter.read(normalizePath(`${vault.configDir}/daily-notes.json`))) as DailySettings;
	} catch {
		/* no file means the defaults */
	}
	const folder = typeof s.folder === 'string' ? s.folder.trim() : '';
	const format = typeof s.format === 'string' && s.format.trim() ? s.format.trim() : 'YYYY-MM-DD';
	const name = moment().format(format);
	return vault.getFileByPath(normalizePath(`${folder ? `${folder}/` : ''}${name}${name.endsWith('.md') ? '' : '.md'}`));
}
function todayLines(plugin: WorkAssistantPlugin): string {
	const { store } = plugin;
	const boards = store
		.boardList()
		.filter(b => !b.demo)
		.map(b => ({ b, cards: store.todayIds(b).flatMap(id => store.cards.get(id) ?? []) }))
		.filter(x => x.cards.length);
	const out = ['## Today on the board', ''];
	if (!boards.length) out.push('Nothing on today yet.');
	boards.forEach(({ b, cards }, i) => {
		if (boards.length > 1) out.push(...(i ? [''] : []), `**${b.name}**`, '');
		out.push(...cards.map(t => `- ${cardLink(plugin, t)} · ${colName(t.status)}`));
	});
	return out.join('\n');
}
/** Writes the list. Says what happened, so the command can tell you. */
export async function writeToday(plugin: WorkAssistantPlugin, create = false): Promise<'none' | 'same' | 'done'> {
	const f = await todaysNote(plugin);
	if (!f) return 'none';
	const lines = todayLines(plugin);
	/* never start a section by itself for an empty list */
	const empty = lines.endsWith('Nothing on today yet.');
	const next = (raw: string) => (empty && !create && !raw.includes(START) ? raw : putBlock(raw, lines));
	/* a note you have open is changed through its editor, so your cursor and undo stay */
	for (const leaf of plugin.app.workspace.getLeavesOfType('markdown')) {
		const v = leaf.view;
		if (!(v instanceof MarkdownView) || v.file?.path !== f.path || v.getMode() !== 'source') continue;
		const ed = v.editor;
		const was = ed.getValue();
		const now = next(was);
		if (now === was) return 'same';
		let a = 0;
		while (a < was.length && a < now.length && was[a] === now[a]) a++;
		let z = 0;
		while (z < was.length - a && z < now.length - a && was[was.length - 1 - z] === now[now.length - 1 - z]) z++;
		ed.replaceRange(now.slice(a, now.length - z), ed.offsetToPos(a), ed.offsetToPos(was.length - z));
		return 'done';
	}
	let changed = false;
	await plugin.app.vault.process(f, raw => {
		const now = next(raw);
		changed = now !== raw;
		return now;
	});
	return changed ? 'done' : 'same';
}
export { START, END };
