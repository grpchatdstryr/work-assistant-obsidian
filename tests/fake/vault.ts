/* A small stand-in for Obsidian's vault, kept in memory. Only what the plugin uses. */
export class TAbstractFile { path = ''; name = ''; parent: TFolder | null = null; vault!: Vault; }
export class TFile extends TAbstractFile { basename = ''; extension = ''; stat = { ctime: 0, mtime: 0, size: 0 }; }
export class TFolder extends TAbstractFile { children: TAbstractFile[] = []; isRoot() { return this.path === '/'; } }
type Fn = (...a: any[]) => void;
export class Events {
	private h: Record<string, Set<Fn>> = {};
	on(n: string, f: Fn) { (this.h[n] ??= new Set()).add(f); return { off: () => this.h[n]?.delete(f) } as any; }
	off(n: string, f: Fn) { this.h[n]?.delete(f); }
	trigger(n: string, ...a: any[]) { this.h[n]?.forEach(f => f(...a)); }
}
export const normalizePath = (p: string) => p.replace(/[\\/]+/g, '/').replace(/^\/+|\/+$/g, '').replace(/\u00a0/g, ' ').normalize('NFC') || '/';
let clock = 1;
export class Vault extends Events {
	configDir = '.obsidian';
	root: TFolder;
	map = new Map<string, TAbstractFile>();
	data = new Map<string, string>();
	hidden = new Map<string, string>();
	writes: string[] = [];
	/** Set to make the next write fail. */
	fail = '';
	adapter = { read: async (p: string) => { const t = this.hidden.get(p); if (t === undefined) throw new Error('ENOENT'); return t; } };
	constructor() { super(); this.root = new TFolder(); this.root.path = '/'; }
	private add(f: TAbstractFile, path: string) {
		const i = path.lastIndexOf('/');
		f.path = path; f.name = path.slice(i + 1); f.vault = this as any;
		f.parent = i < 0 ? this.root : (this.map.get(path.slice(0, i)) as TFolder);
		if (!f.parent) throw new Error(`no folder for ${path}`);
		f.parent.children.push(f); this.map.set(path, f);
		if (f instanceof TFile) { const d = f.name.lastIndexOf('.'); f.basename = d > 0 ? f.name.slice(0, d) : f.name; f.extension = d > 0 ? f.name.slice(d + 1) : ''; }
	}
	getAbstractFileByPath(p: string) { return p === '/' ? this.root : this.map.get(p) ?? null; }
	getFileByPath(p: string) { const f = this.map.get(p); return f instanceof TFile ? f : null; }
	getFolderByPath(p: string) { const f = this.map.get(p); return f instanceof TFolder ? f : null; }
	getMarkdownFiles() { return [...this.map.values()].filter((f): f is TFile => f instanceof TFile && f.extension === 'md'); }
	async createFolder(p: string) { if (this.map.has(p)) throw new Error('Folder already exists.'); const f = new TFolder(); this.add(f, p); this.trigger('create', f); return f; }
	async create(p: string, text: string) {
		await null;
		if (this.map.has(p)) throw new Error('File already exists.');
		if (/[\\:*?"<>|]/.test(p)) throw new Error('bad file name');
		const f = new TFile(); this.add(f, p); this.put(f, text); f.stat.ctime = Date.now(); this.trigger('create', f); return f;
	}
	put(f: TFile, text: string) { this.data.set(f.path, text); f.stat.mtime = Date.now() + clock++; f.stat.size = text.length; this.writes.push(f.path); }
	async read(f: TFile) { await null; const t = this.data.get(f.path); if (t === undefined) throw new Error('ENOENT'); return t; }
	cachedRead(f: TFile) { return this.read(f); }
	async process(f: TFile, fn: (s: string) => string) {
		await null;
		if (this.fail) { const m = this.fail; this.fail = ''; throw new Error(m); }
		const was = await this.read(f); const now = fn(was);
		if (now !== was) { this.put(f, now); this.trigger('modify', f); }
		return now;
	}
	async modify(f: TFile, t: string) { this.put(f, t); this.trigger('modify', f); }
	async rename(f: TAbstractFile, to: string) {
		if (this.map.has(to)) throw new Error('Destination file already exists!');
		const old = f.path;
		const kids = f instanceof TFolder ? [...f.children] : [];
		f.parent!.children = f.parent!.children.filter(x => x !== f); this.map.delete(old);
		const text = this.data.get(old); this.data.delete(old);
		if (f instanceof TFolder) f.children = [];
		this.add(f, to); if (text !== undefined) this.data.set(to, text);
		for (const k of kids) { f instanceof TFolder && f.children.push(k); await this.rename(k, `${to}/${k.name}`); }
		this.trigger('rename', f, old);
	}
	async drop(f: TAbstractFile) { f.parent!.children = f.parent!.children.filter(x => x !== f); this.map.delete(f.path); this.data.delete(f.path); this.trigger('delete', f); }
	/** Test helper: write a file as if someone else did. */
	async outside(p: string, text: string) {
		const f = this.getFileByPath(p);
		if (f) return this.modify(f, text);
		let at = '';
		for (const x of p.split('/').slice(0, -1)) { at = at ? `${at}/${x}` : x; if (!this.map.has(at)) await this.createFolder(at); }
		await this.create(p, text);
	}
}
export function makeApp(vault = new Vault()): any {
	const links = (from: string) => { void from; return {}; };
	const base = (l: string) => l.split('#')[0]!.replace(/\.md$/, '');
	const app: any = {
		vault, scope: {},
		metadataCache: Object.assign(new Events(), {
			getFirstLinkpathDest: (l: string) => { const n = base(l); return vault.getFileByPath(`${n}.md`) ?? vault.getMarkdownFiles().find(f => f.basename === n) ?? null; },
			fileToLinktext: (f: TFile) => (vault.getMarkdownFiles().filter(x => x.basename === f.basename).length > 1 ? f.path.replace(/\.md$/, '') : f.basename),
			get resolvedLinks() {
				const out: Record<string, Record<string, number>> = {};
				for (const f of vault.getMarkdownFiles()) {
					const o: Record<string, number> = (out[f.path] = {});
					for (const m of (vault.data.get(f.path) ?? '').matchAll(/\[\[([^\]|]+)/g)) { const t = app.metadataCache.getFirstLinkpathDest(m[1]!); if (t) o[t.path] = (o[t.path] ?? 0) + 1; }
				}
				return out;
			},
		}),
		fileManager: {
			trashFile: async (f: TAbstractFile) => { await vault.drop(f); return true; },
			renameFile: (f: TAbstractFile, p: string) => vault.rename(f, p),
		},
	};
	void links;
	return app;
}
