import { AbstractInputSuggest, PluginSettingTab, Setting, normalizePath } from 'obsidian';
import type { App, TFolder } from 'obsidian';
import type WorkAssistantPlugin from './main';
import type { StoreSettings } from './store';
import { say, toast } from './ui/kit';

export interface Settings extends StoreSettings {
	/** Keep INDEX.md and AGENTS.md for AI helpers. */
	aiFiles: boolean;
	/** Keep the today list in the daily note. */
	daily: boolean;
	/** Draw markdown while you type in a card's big text boxes. */
	live: boolean;
}
export const DEFAULTS: Settings = { folder: 'Work Assistant', plainNames: false, aiFiles: false, daily: false, live: true };

/** The folders in your vault, while you type, like in Obsidian's own folder settings. */
class FolderSuggest extends AbstractInputSuggest<TFolder> {
	constructor(
		app: App,
		input: HTMLInputElement,
		private pick: (path: string) => void,
	) {
		super(app, input);
	}
	getSuggestions(q: string): TFolder[] {
		const k = q.trim().toLowerCase();
		return this.app.vault.getAllFolders().filter(f => f.path.toLowerCase().includes(k)).sort((a, b) => a.path.localeCompare(b.path)).slice(0, 50);
	}
	renderSuggestion(f: TFolder, el: HTMLElement): void {
		el.setText(f.path);
	}
	override selectSuggestion(f: TFolder): void {
		this.setValue(f.path);
		this.pick(f.path);
		this.close();
	}
}
/** Obsidian's page with hotkeys. Plugins have no official way to open it, so without it the button isn't there. */
interface Pages {
	setting?: { openTabById?: (id: string) => { searchComponent?: { setValue?: (v: string) => void }; updateHotkeyVisibility?: () => void } | null };
}

export class SettingsTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: WorkAssistantPlugin,
	) {
		super(app, plugin);
	}
	override display(): void {
		const { containerEl: el, plugin: p } = this;
		el.empty();
		let folder = p.settings.folder;
		const save = async () => {
			const v = normalizePath(folder.trim() || DEFAULTS.folder);
			if (v === p.settings.folder) return;
			if (v.split('/').some(x => x.startsWith('.'))) {
				toast("A folder can't start with a dot. Obsidian hides those.");
				return;
			}
			p.settings.folder = v;
			await p.saveSettings();
			await p.store.scan();
			toast(`Boards are read from ${v}`);
		};
		new Setting(el)
			.setName('Folder')
			.setDesc('Where boards and cards live. Changing this does not move anything: move the folder first, then change it here. A Work Assistant folder you already have works as it is.')
			.addText(t => {
				t.setPlaceholder(DEFAULTS.folder)
					.setValue(folder)
					.onChange(v => (folder = v));
				new FolderSuggest(this.app, t.inputEl, v => {
					folder = v;
					void save();
				});
				t.inputEl.addEventListener('blur', () => void save());
				t.inputEl.addEventListener('keydown', e => e.key === 'Enter' && t.inputEl.blur());
			});
		new Setting(el)
			.setName('Plain file names')
			.setDesc('New cards get a file name like "Fix the VPN". Off, they are named like Work Assistant does it: "fix-the-vpn--t1a2b3c". Both kinds work side by side, and Work Assistant reads both.')
			.addToggle(t =>
				t.setValue(p.settings.plainNames).onChange(async v => {
					p.settings.plainNames = v;
					await p.saveSettings();
				}),
			);
		new Setting(el)
			.setName('Live preview in cards')
			.setDesc('The big text boxes in a card draw lists, links and bold text while you type, like a note does. Off, they show plain text while you are in them.')
			.addToggle(t =>
				t.setValue(p.settings.live).onChange(async v => {
					p.settings.live = v;
					await p.saveSettings();
				}),
			);
		new Setting(el).setName('Your notes and your AI').setHeading();
		new Setting(el)
			.setName('Today list in the daily note')
			.setDesc("Keeps today's cards in a small block in your daily note, as links. It only changes the text between its own two marker lines, and never makes the daily note for you.")
			.addToggle(t =>
				t.setValue(p.settings.daily).onChange(async v => {
					p.settings.daily = v;
					await p.saveSettings();
					if (v) p.dailySoon();
				}),
			);
		new Setting(el)
			.setName('Files for AI helpers')
			.setDesc('Keeps AGENTS.md (how the card files work) and INDEX.md (every open card on one page) in the folder above. The plugin itself never talks to an AI.')
			.addToggle(t =>
				t.setValue(p.settings.aiFiles).onChange(async v => {
					try {
						await p.setAiFiles(v);
					} catch (e) {
						toast(`Not changed: ${say(e)}`);
					}
				}),
			);
		new Setting(el).setName('Getting around').setHeading();
		const pages = (this.app as App & Pages).setting;
		const keys = new Setting(el)
			.setName('Keyboard shortcuts')
			.setDesc('Every action is a command, so you can give it your own keys.')
			.addButton(b => b.setButtonText('Show the keys').onClick(() => p.openKeys()));
		if (pages?.openTabById)
			keys.addButton(b =>
				b.setButtonText('Set your own').onClick(() => {
					const t = pages.openTabById?.('hotkeys');
					t?.searchComponent?.setValue?.(p.manifest.name);
					t?.updateHotkeyVisibility?.();
				}),
			);
		new Setting(el)
			.setName('Welcome board')
			.setDesc('A small board that shows what everything does.')
			.addButton(b => b.setButtonText('Make it').onClick(() => void p.makeWelcome()));
	}
}
