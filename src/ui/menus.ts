/* The menus of a card. Right click it, or hold it on a phone. */
import { Menu } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import { COLS } from '../core/types';
import { cardAsText, isArchived, isLater, isMed, isStale, isTmr } from '../core/cards';
import { copy } from './kit';
import { cardLink, plain } from './text';

export function columnMenu(plugin: WorkAssistantPlugin, id: string): Menu {
	const m = new Menu();
	const t = plugin.store.cards.get(id);
	if (t) for (const [k, n] of COLS) m.addItem(i => i.setTitle(n).setChecked(t.status === k).onClick(() => void plugin.act.move(id, k)));
	return m;
}
export function cardMenu(plugin: WorkAssistantPlugin, id: string): Menu {
	const m = new Menu();
	const t = plugin.store.cards.get(id);
	const b = t && plugin.store.boards.get(t.board);
	if (!t || !b) return m;
	const { act } = plugin;
	const item = (section: string, title: string, icon: string, go: () => unknown, on?: boolean) =>
		m.addItem(i => {
			i.setSection(section).setTitle(title).setIcon(icon).onClick(() => void go());
			if (on !== undefined) i.setChecked(on);
		});
	const open = t.status !== 'done';
	item('open', 'Open card', 'square-kanban', () => plugin.openCard(id));
	item('open', 'Open as a note', 'file-text', () => plugin.openNote(t.path, true));
	if (open) item('open', 'Focus', 'target', () => plugin.openFocus(id));
	item('when', 'Today', 'sun', () => act.today(id), plugin.store.todayIds(b).includes(id));
	if (open) {
		item('when', 'Tomorrow', 'sunrise', () => act.tomorrow(id), isTmr(t));
		item('when', 'Later', 'circle-pause', () => act.later(id), isLater(t));
		item('when', 'Stale', 'snowflake', () => act.stale(id), isStale(t));
	}
	item('mark', 'High', 'flame', () => act.togglePriority(id, 'high'), t.high);
	item('mark', 'Medium', 'triangle-alert', () => act.togglePriority(id, 'medium'), isMed(t));
	for (const [k, n] of COLS) if (k !== t.status) item('move', `Move to ${n}`, k === 'done' ? 'check' : 'arrow-right', () => act.move(id, k));
	item('copy', 'Copy a link to it', 'link', () => copy(cardLink(plugin, t), 'Link copied. Paste it in any note.'));
	item('copy', 'Copy as text', 'copy', () => copy(cardAsText(t, b, s => plain(plugin, s, b)), 'Copied. Paste it in a chat, an email or an AI.'));
	if (isArchived(t)) item('danger', 'Back to the board', 'archive-restore', () => act.restore(id));
	else item('danger', 'Archive', 'archive', () => act.archive(id));
	m.addItem(i => i.setSection('danger').setTitle('Delete').setIcon('trash-2').setWarning(true).onClick(() => void act.remove(id)));
	return m;
}
