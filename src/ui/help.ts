/* The keyboard sheet, and how AI helpers work with the board. */
import { Component, MarkdownRenderer } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import { COLLECTOR, GUIDE } from '../core/guide';
import { MOD, Popup, button, copy, say, toast } from './kit';

export class KeysPopup extends Popup {
	constructor(plugin: WorkAssistantPlugin) {
		super(plugin, 'Keyboard shortcuts', 'wide');
		const el = this.contentEl;
		const G: [string, [string, string][]][] = [
			['On the board', [['N', 'Quick add a card'], ['B', 'Inbox: dump a thought, sort it later'], ['P', 'Park an idea, focus stays put'], [`/`, `Search or filter (${MOD} + F too)`], ['T', 'Show or hide the timeline'], ['?', 'This list']]],
			['On a card (hover it, or tab to it)', [['D', 'Move it to done, with undo'], ['A', 'Archive it, with undo'], ['Shift D', 'Delete it, with undo'], ['C', 'Copy its id. Paste it in another card to link this one'], ['E', 'Edit it (Enter works too, on a card you tabbed to)'], [`${MOD} click`, 'Open it as a note (the middle button works too)'], [`${MOD} hover`, 'See its note without opening it'], ['Alt arrows', 'Move it to another column, or up and down']]],
			['While you write in a card', [[`${MOD} B`, 'Bold what you highlighted, again to undo'], [`${MOD} I`, 'Italic, same way'], ['[[', 'Link another card or a note'], ['@', 'Name a person, they join the card'], ['Tab', 'Indent a list item, Shift Tab moves it back'], [`${MOD} hover`, 'See the linked note without opening it'], [`${MOD} Enter`, 'Save']]],
			['In any popup', [['Esc', 'Close it'], ['Enter', 'Save in quick add and small questions'], [`${MOD} Enter`, 'Press the main button']]],
		];
		const g = el.createDiv({ cls: 'wa-keys' });
		for (const [h, l] of G) {
			const s = g.createEl('section');
			s.createEl('h3', { text: h });
			for (const [k, d] of l) {
				const r = s.createDiv();
				const ks = r.createSpan();
				k.split(' ').forEach(x => ks.createEl('kbd', { text: x }));
				r.createSpan({ text: d });
			}
		}
		el.createEl('p', { cls: 'wa-dim', text: 'Single letters only work while the board is the open tab, and never while you type in a box.' });
		el.createEl('p', { cls: 'wa-dim', text: `Everything is in the command palette too: ${MOD} + P, then type "work assistant". You can give any of those your own keys in Settings, under Hotkeys.` });
	}
}

export class GuidePopup extends Popup {
	private comp = new Component();
	constructor(plugin: WorkAssistantPlugin) {
		super(plugin, 'How AI helpers work with your board', 'wide');
	}
	override onOpen(): void {
		super.onOpen();
		this.comp.load();
		const el = this.contentEl.createDiv({ cls: 'wa-guide markdown-rendered' });
		void MarkdownRenderer.render(this.plugin.app, GUIDE, el, '', this.comp);
		const { left, right } = this.bar();
		button(left, { text: "Copy the collector's prompt", onClick: () => void copy(COLLECTOR, 'Prompt copied. Paste it in the AI that sees your messages.') });
		if (!this.plugin.settings.aiFiles)
			button(left, {
				text: 'Make the files for AI helpers',
				onClick: e => {
					(e.currentTarget as HTMLElement).hide();
					void this.plugin
						.setAiFiles(true)
						.then(() => toast('Made AGENTS.md and INDEX.md in your Work Assistant folder'))
						.catch(err => toast(`Not made: ${say(err)}`));
				},
			});
		this.cancel(right, 'Close');
	}
	override onClose(): void {
		this.comp.unload();
		super.onClose();
	}
}
