/* Notebook Navigator, when it is there: tags get the color and icon you gave them in it, so you set them once.
   Only asks through the API it offers to other plugins, and never writes. Gone or changed? Then our own tag colors show. */
import type { App } from 'obsidian';
import { tagLook } from './tags';
import type { NavLook } from './tags';

interface Api {
	metadata?: { getTagMeta?: (tag: string) => { color?: unknown; backgroundColor?: unknown; icon?: unknown } | null };
	on?: (event: string, fn: () => void) => unknown;
	off?: (ref: unknown) => void;
}
const isColor = (v: unknown): v is string => typeof v === 'string' && v.length < 80 && CSS.supports('color', v);

export class Navigator {
	private api: Api | null = null;
	private refs: unknown[] = [];
	constructor(
		private app: App,
		private changed: () => void,
	) {
		tagLook.from = tag => this.look(tag);
	}
	/** Finds it, also when you switch it on or off later. */
	find(): void {
		const now = (this.app as App & { plugins?: { plugins?: Record<string, { api?: Api } | undefined> } }).plugins?.plugins?.['notebook-navigator']?.api ?? null;
		if (now === this.api) return;
		this.forget();
		this.api = now;
		try {
			for (const e of ['tag-changed', 'storage-ready']) this.refs.push(now?.on?.(e, () => this.changed()));
		} catch {
			/* no news from it then. the looks are still read on every draw */
		}
		this.changed();
	}
	private look(tag: string): NavLook | null {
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
	}
	stop(): void {
		this.forget();
		tagLook.from = () => null;
	}
}
