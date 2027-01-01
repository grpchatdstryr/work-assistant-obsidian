/* A board's file opens as the board and a card's file as the card, like Excalidraw does with its drawings. Obsidian has no setting
   for "this one markdown file opens in that view", so this stands in front of the one function every tab opens through. It changes nothing
   in the file, and with the plugin off the file is a normal note again. */
import { WorkspaceLeaf } from 'obsidian';
import type { FileView, TFile, ViewState } from 'obsidian';

/** Tabs that are about to show one of our files as text, because you asked for that. */
const asText = new WeakSet<WorkspaceLeaf>();

/** What a tab really opens: our view when it is asked for the text of one of our files, anything else as it is. */
function route(leaf: WorkspaceLeaf, s: ViewState, viewFor: (path: string) => string): ViewState {
	const path = s.state?.file;
	if (s.type !== 'markdown' || typeof path !== 'string' || asText.has(leaf)) return s;
	const type = viewFor(path);
	if (!type) return s;
	/* back and forward show what was there, text or not */
	if ((s as { popstate?: boolean }).popstate) return s;
	/* this tab shows the text already, and only goes from editing to reading or the other way */
	const now = leaf.getViewState();
	if (now.type === 'markdown' && now.state?.file === path) return s;
	return { ...s, type, state: { file: path } };
}
/** `viewFor` says which view a file opens in, or nothing when it isn't ours. Gives back the way to stop. */
export function openInViews(viewFor: (path: string) => string): () => void {
	const proto = WorkspaceLeaf.prototype;
	// eslint-disable-next-line @typescript-eslint/unbound-method -- called with the right leaf below
	const was = proto.setViewState;
	let on = true;
	const now = function (this: WorkspaceLeaf, s: ViewState, e?: unknown): Promise<void> {
		return was.call(this, on ? route(this, s, viewFor) : s, e);
	};
	proto.setViewState = now;
	return () => {
		on = false;
		/* another plugin may stand in front of ours by now. Then ours stays, and only passes things on */
		if (proto.setViewState === now) proto.setViewState = was;
	};
}
/** Puts a tab's own name on it again, when that changed. Obsidian writes the file's name there after a rename. */
export function retitle(view: FileView, renamed = false): void {
	const title = view.getDisplayText();
	if (!renamed && view.contentEl.dataset.title === title) return;
	view.contentEl.dataset.title = title;
	(view.leaf as WorkspaceLeaf & { updateHeader?: () => void }).updateHeader?.();
}
/** Opens the plain text of a file, also of one that has a view of ours. */
export async function openText(leaf: WorkspaceLeaf, file: TFile): Promise<void> {
	asText.add(leaf);
	try {
		await leaf.openFile(file, { active: true });
	} finally {
		asText.delete(leaf);
	}
}
