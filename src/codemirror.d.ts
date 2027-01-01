/* Obsidian gives plugins its own copy of this package while they run, so it is not in package.json. This is the part we use. */
declare module '@codemirror/commands' {
	import type { Extension } from '@codemirror/state';
	import type { KeyBinding } from '@codemirror/view';
	export function history(): Extension;
	export const historyKeymap: readonly KeyBinding[];
	export const defaultKeymap: readonly KeyBinding[];
}
