/* Notebook Navigator, when it is there: tags get the color and icon you gave them in it, so you set them once.
   Only asks through the API it offers to other plugins, and never writes. Gone or changed? Then our own tag colors show. */
import type { App } from 'obsidian';
import { tagLook } from './tags';
import type { NavLook } from './tags';

/** Two of its own settings about tags. They are not part of its API, so a missing one counts as off. */
interface Own {
	api?: Api;
	settings?: { showFileTagAncestors?: unknown; inheritTagColors?: unknown };
}
interface Api {
	metadata?: { getTagMeta?: (tag: string) => { color?: unknown; backgroundColor?: unknown; icon?: unknown } | null };
	on?: (event: string, fn: () => void) => unknown;
	off?: (ref: unknown) => void;
}
const isColor = (v: unknown): v is string => typeof v === 'string' && v.length < 80 && CSS.supports('color', v);

export class Navigator {
	private api: Api | null = null;
	private own: Own | null = null;
	private refs: unknown[] = [];
	constructor(
		private app: App,
		private changed: () => void,
	) {
		tagLook.from = tag => this.look(tag);
		tagLook.parents = () => this.own?.settings?.showFileTagAncestors === true;
	}
	/** Finds it, also when you switch it on or off later. */
	find(): void {
		const own = (this.app as App & { plugins?: { plugins?: Record<string, Own | undefined> } }).plugins?.plugins?.['notebook-navigator'] ?? null;
		const now = own?.api ?? null;
		if (now === this.api) return;
		this.forget();
		this.api = now;
		this.own = own;
		try {
			for (const e of ['tag-changed', 'storage-ready']) this.refs.push(now?.on?.(e, () => this.changed()));
		} catch {
			/* no news from it then. the looks are still read on every draw */
		}
		this.changed();
	}
	/** A tag without a color gets the one of the tag it is in, when Notebook Navigator is set to do that. */
	private look(tag: string): NavLook | null {
		const l = this.one(tag);
		if (!this.own?.settings?.inheritTagColors || l?.color) return l;
		for (let up = tag; up.includes('/'); ) {
			up = up.slice(0, up.lastIndexOf('/'));
			const p = this.one(up);
			if (p?.color) return { color: p.color, back: l?.back ?? '', icon: l?.icon ?? '', via: up };
		}
		return l;
	}
	private one(tag: string): NavLook | null {
		try {
			const m = this.api?.metadata?.getTagMeta?.(tag);
			if (!m) return null;
			const l: NavLook = {
				color: isColor(m.color) ? m.color : '',
				back: isColor(m.backgroundColor) ? m.backgroundColor : '',
				icon: typeof m.icon === 'string' ? m.icon : '',
			};
			return l.color || l.back || l.icon ? l : null;
		} catch {
			return null;
		}
	}
	forget(): void {
		try {
			for (const r of this.refs) if (r) this.api?.off?.(r);
		} catch {
			/* it is gone already */
		}
		this.refs = [];
		this.api = null;
		this.own = null;
	}
	stop(): void {
		this.forget();
		tagLook.from = () => null;
		tagLook.parents = () => false;
	}
}
