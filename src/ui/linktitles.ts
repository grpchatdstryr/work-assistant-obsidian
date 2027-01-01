/* A link to a card in a note reads as the card's title, not as the long name of its file. Only what you see changes, the note
   doesn't. A link with its own text (after a |) keeps that. */
import { MarkdownRenderChild, editorInfoField, editorLivePreviewField, getLinkpath } from 'obsidian';
import { RangeSetBuilder } from '@codemirror/state';
import { Decoration, ViewPlugin, WidgetType } from '@codemirror/view';
import type { DecorationSet, EditorView, ViewUpdate } from '@codemirror/view';
import type WorkAssistantPlugin from '../main';

function titleOf(plugin: WorkAssistantPlugin, link: string, from: string): string {
	const f = plugin.app.metadataCache.getFirstLinkpathDest(getLinkpath(link), from);
	const what = f && plugin.store.whatIs(f.path);
	return what?.kind === 'card' ? (plugin.store.cards.get(what.id)?.title ?? '') : '';
}
class Title extends WidgetType {
	constructor(private text: string) {
		super();
	}
	override eq(x: Title): boolean {
		return x.text === this.text;
	}
	toDOM(): HTMLElement {
		return createSpan({ text: this.text });
	}
	/** A click is a click on the link. */
	override ignoreEvent(): boolean {
		return false;
	}
}
export function linkTitles(plugin: WorkAssistantPlugin): void {
	/* reading view */
	plugin.registerMarkdownPostProcessor((el, ctx) => {
		const links = Array.from(el.querySelectorAll<HTMLElement>('a.internal-link')).filter(a => a.dataset.href && a.textContent === a.dataset.href);
		if (!links.length) return;
		const name = () => links.forEach(a => a.setText(titleOf(plugin, a.dataset.href ?? '', ctx.sourcePath) || (a.dataset.href ?? '')));
		name();
		const c = new MarkdownRenderChild(el);
		c.register(plugin.store.onChange(name));
		ctx.addChild(c);
	});
	/* live preview. The link you are in shows as it is written, like every link there */
	const draw = (view: EditorView): DecorationSet => {
		const { state } = view;
		const out = new RangeSetBuilder<Decoration>();
		if (!state.field(editorLivePreviewField, false)) return out.finish();
		const from = state.field(editorInfoField, false)?.file?.path ?? '';
		for (const r of view.visibleRanges)
			for (const m of state.sliceDoc(r.from, r.to).matchAll(/(!?)\[\[([^[\]|#\n]+)\]\]/g)) {
				const a = r.from + m.index;
				const z = a + m[0].length;
				if (m[1] || state.selection.ranges.some(s => s.from <= z && s.to >= a)) continue;
				const title = titleOf(plugin, m[2] ?? '', from);
				if (title) out.add(a + 2, z - 2, Decoration.replace({ widget: new Title(title) }));
			}
		return out.finish();
	};
	plugin.registerEditorExtension(
		ViewPlugin.fromClass(
			class {
				links: DecorationSet;
				constructor(view: EditorView) {
					this.links = draw(view);
				}
				update(u: ViewUpdate): void {
					if (u.docChanged || u.viewportChanged || u.selectionSet || u.transactions.some(t => t.reconfigured)) this.links = draw(u.view);
				}
			},
			{ decorations: p => p.links },
		),
	);
	/* open notes learn about a new title too */
	let titles = '';
	plugin.register(
		plugin.store.onChange(() => {
			const now = JSON.stringify([...plugin.store.cards.values()].map(t => [t.path, t.title]));
			if (now === titles) return;
			titles = now;
			plugin.app.workspace.updateOptions();
		}),
	);
}
