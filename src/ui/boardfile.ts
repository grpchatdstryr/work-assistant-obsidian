/* A board's file (board.md) opens as the board, like Excalidraw does with its drawings. Obsidian has no setting for "this one
   markdown file opens in that view", so this stands in front of the one function every tab opens through. It changes nothing
   in the file, and with the plugin off the file is a normal note again. */
import { WorkspaceLeaf } from 'obsidian';
import type { TFile, ViewState } from 'obsidian';
import type WorkAssistantPlugin from '../main';
import { BOARD_VIEW } from './board';

/** Tabs that are about to show a board's file as text, because you asked for that. */
const asText = new WeakSet<WorkspaceLeaf>();

/** What a tab really opens: the board when it is asked for the text of a board's file, anything else as it is. */
export function route(leaf: WorkspaceLeaf, s: ViewState, isBoard: (path: string) => boolean): ViewState {
	const path = s.state?.file;
	if (s.type !== 'markdown' || typeof path !== 'string' || asText.has(leaf) || !isBoard(path)) return s;
	/* back and forward show what was there, text or board */
	if ((s as { popstate?: boolean }).popstate) return s;
	/* this tab shows the text already, and only goes from editing to reading or the other way */
	const now = leaf.getViewState();
	if (now.type === 'markdown' && now.state?.file === path) return s;
	return { ...s, type: BOARD_VIEW, state: { file: path } };
}
/** Gives back the way to stop. */
export function openAsBoards(plugin: WorkAssistantPlugin): () => void {
	const proto = WorkspaceLeaf.prototype;
	// eslint-disable-next-line @typescript-eslint/unbound-method -- called with the right leaf below
	const was = proto.setViewState;
	let on = true;
	const now = function (this: WorkspaceLeaf, s: ViewState, e?: unknown): Promise<void> {
		return was.call(this, on ? route(this, s, p => plugin.store.whatIs(p)?.kind === 'board') : s, e);
	};
	proto.setViewState = now;
	return () => {
		on = false;
		/* another plugin may stand in front of ours by now. Then ours stays, and only passes things on */
		if (proto.setViewState === now) proto.setViewState = was;
	};
}
/** Opens the plain text of a board's file. */
export async function openText(leaf: WorkspaceLeaf, file: TFile): Promise<void> {
	asText.add(leaf);
	try {
		await leaf.openFile(file, { active: true });
	} finally {
		asText.delete(leaf);
	}
}
