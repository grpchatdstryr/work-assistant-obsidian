/* All reading and writing of files happens here. The screen code calls the methods and listens with onChange().
   The vault is the truth: the store keeps a copy in memory, reads a file again when it changes, and writes one card
   at a time, only the lines that changed. */
import { TFile, TFolder, normalizePath } from 'obsidian';
import type { App, TAbstractFile } from 'obsidian';
import type { Board, BoardData, Card, CardData, InboxNote, Person, Status } from './core/types';
import { COLS, colName } from './core/types';
import type { FileChange } from './core/format';
import {
	BOARD_ORDER, CARD_ORDER, INBOX_ORDER, PERSON_ORDER, boardChange, cardChange, changeFile, emptyCard, fileOk, goodId, newFile, parseBoard, parseCard, parseInbox, parsePerson, safeId, slug, localTimes, whole,
} from './core/format';
import { hasDone, isArchived, rankAt } from './core/cards';
import { isoD, newId, nowStamp, today0 } from './core/dates';
import { buildIndex } from './core/aifiles';
import { LEAVING, ROOT, flatCard, flatOther, markBoard, ownTags, saveTags, showTags } from './core/nest';

export interface StoreSettings {
	folder: string;
	plainNames: boolean;
}
export interface TrashedBoard {
	path: string;
	name: string;
	day: string;
	cards: number;
}
interface Cached {
	stamp: string;
	text: string;
}
const FRESH: BoardData = { name: '', desc: '', look: '', today: [], tagStyle: {}, tagRoot: '', park: [], saved: [], lastReview: 0, demo: false, created: 0 };

export class Store {
	boards = new Map<string, Board>();
	cards = new Map<string, Card>();
	/** Files that could not be read well, in plain words. */
	warnings: string[] = [];
	loaded = false;
	/** Set by the plugin: says something went wrong with a save. */
	onError: (msg: string) => void = () => {};
	/** Set by the plugin: a card was moved to Blocked and nobody said why yet. */
	onBlocked: (id: string) => void = () => {};

	private cache = new Map<string, Cached>();
	private listeners = new Set<() => void>();
	/** Changes on their way to a file, laid over what is read meanwhile. */
	private pending = new Map<string, object[]>();
	private queue = new Map<string, Promise<unknown>>();
	private files = new Map<string, TFile>();
	private byPath = new Map<string, string>();
	/** Every board as it was last read well, by folder. */
	private lastGood = new Map<string, ReturnType<typeof parseBoard>>();
	private scanning = false;
	private again = false;
	private timer = 0;
	private indexTimer = 0;
	private closed = false;
	/** Many files are being changed at once. Look again when that is over. */
	private bulk = false;
	/** How many files are still saved the way an older version, or the Work Assistant app, does it. */
	old = 0;

	constructor(
		private app: App,
		private settings: StoreSettings,
	) {}

	/* ---------------- listening */
	onChange(fn: () => void): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}
	private emit(): void {
		if (this.closed) return;
		this.listeners.forEach(fn => fn());
	}
	close(): void {
		this.closed = true;
		window.clearTimeout(this.timer);
		window.clearTimeout(this.indexTimer);
		this.listeners.clear();
	}

	/* ---------------- where things are */
	get root(): string {
		return normalizePath(this.settings.folder.trim() || 'Work Assistant');
	}
	path(...p: string[]): string {
		return normalizePath([this.root, ...p].join('/'));
	}
	fileOf(kind: 'card' | 'board' | 'person' | 'inbox', id: string, board = ''): TFile | null {
		return this.files.get(kind === 'card' || kind === 'board' ? `${kind}:${id}` : `${kind}:${board}:${id}`) ?? null;
	}
	/** What a file in the vault is to us, like "card:tmx1k2abc". */
	whatIs(path: string): { kind: string; id: string; board: string } | null {
		const k = this.byPath.get(path);
		if (!k) return null;
		const [kind = '', a = '', b = ''] = k.split(':');
		return b ? { kind, board: a, id: b } : { kind, id: a, board: kind === 'card' ? (this.cards.get(a)?.board ?? '') : a };
	}
	owns(path: string): boolean {
		return path === this.root || path.startsWith(this.root + '/');
	}
	/** A file changed somewhere. Look again soon, all changes of a moment together. */
	touch(file: TAbstractFile, oldPath?: string): void {
		if (!this.owns(file.path) && !(oldPath && this.owns(oldPath))) return;
		/* a renamed file is still the same card. Known at once, not only after the next look */
		if (oldPath)
			for (const [p, key] of [...this.byPath])
				if (p === oldPath || p.startsWith(`${oldPath}/`)) {
					this.byPath.delete(p);
					this.byPath.set(file.path + p.slice(oldPath.length), key);
				}
		if (file.path === this.path('INDEX.md') || file.path === this.path('AGENTS.md')) return;
		if (this.bulk) return;
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.scan(), 60);
	}

	/* ---------------- reading */
	private async read(f: TFile): Promise<string> {
		const stamp = `${f.stat.mtime}:${f.stat.size}`;
		const c = this.cache.get(f.path);
		if (c?.stamp === stamp) return c.text;
		const text = await this.app.vault.cachedRead(f);
		this.cache.set(f.path, { stamp, text });
		return text;
	}
	/** The id in a file that can't be read as a whole. */
	private idIn(f: TFile): string {
		return /^id:[ \t]*["']?([A-Za-z0-9_-]{1,80})["']?[ \t]*\r?$/m.exec(this.cache.get(f.path)?.text ?? '')?.[1] ?? '';
	}
	private md(folder: string): TFile[] {
		const f = this.app.vault.getFolderByPath(folder);
		return f ? f.children.filter((x): x is TFile => x instanceof TFile && x.extension === 'md').sort((a, b) => (a.path < b.path ? -1 : 1)) : [];
	}
	async scan(): Promise<void> {
		if (this.scanning) {
			this.again = true;
			return;
		}
		this.scanning = true;
		try {
			do {
				this.again = false;
				await this.scanOnce();
			} while (this.again && !this.closed);
		} catch (e) {
			this.onError(`Could not read the ${this.root} folder: ${msg(e)}`);
		} finally {
			this.scanning = false;
			this.loaded = true;
		}
		this.emit();
		this.indexSoon();
	}
	private async scanOnce(): Promise<void> {
		const boards = new Map<string, Board>();
		const cards = new Map<string, Card>();
		const files = new Map<string, TFile>();
		const byPath = new Map<string, string>();
		const warnings: string[] = [];
		let old = 0;
		/** Counts a file whose times have a time zone. */
		const zoned = (raw: string) => {
			if (localTimes(raw) !== raw) old++;
			return raw;
		};
		const add = (key: string, f: TFile) => {
			files.set(key, f);
			byPath.set(f.path, key);
		};
		const load = async <T>(f: TFile, parse: (raw: string, name: string) => T, then = 'so it was skipped'): Promise<T | null> => {
			try {
				return parse(await this.read(f), f.basename);
			} catch (e) {
				warnings.push(`${f.path}: ${msg(e)}, ${then}`);
				return null;
			}
		};
		const top = this.app.vault.getFolderByPath(this.path('boards'));
		for (const dir of (top?.children ?? []).filter((x): x is TFolder => x instanceof TFolder)) {
			const bf = this.app.vault.getFileByPath(`${dir.path}/board.md`);
			if (!bf) continue;
			/* a board.md that is broken or locked for a moment is still the same board. its cards never disappear with it */
			const read = await load(bf, raw => parseBoard(zoned(raw), dir.name), 'so the board shows without its latest settings');
			if (read) this.lastGood.set(dir.path, read);
			const b = read ?? this.lastGood.get(dir.path) ?? { id: this.idIn(bf) || safeId(dir.name), warn: '', board: { ...FRESH, name: dir.name } };
			let bid = b.id;
			if (boards.has(bid)) bid = slug(dir.name, 80) || newId('b');
			if (boards.has(bid)) {
				warnings.push(`${dir.path} has the same id as another board, so it was skipped`);
				continue;
			}
			if (b.board.tagRoot) old++;
			const board: Board = { ...b.board, id: bid, folder: dir.path, people: [], inbox: [] };
			if (b.warn) warnings.push(`${bf.path}: ${b.warn}`);
			for (const p of this.pending.get(`board:${bid}`) ?? []) Object.assign(board, p);
			boards.set(bid, board);
			add(`board:${bid}`, bf);

			const people = this.md(`${dir.path}/people`);
			const inbox = this.md(`${dir.path}/inbox`);
			const list = this.md(`${dir.path}/cards`);
			for (const f of people) {
				const p = await load(f, parsePerson);
				if (!p) continue;
				if (board.people.some(x => x.id === p.id)) warnings.push(`${f.path} has the same id as another person, so it was skipped`);
				else {
					board.people.push({ ...p, path: f.path });
					add(`person:${bid}:${p.id}`, f);
				}
			}
			board.people.sort((x, y) => x.name.localeCompare(y.name));
			for (const f of inbox) {
				const n = await load(f, (raw, name) => parseInbox(zoned(raw), name));
				if (!n || board.inbox.some(x => x.id === n.id)) continue;
				board.inbox.push({ ...n, at: n.at || f.stat.ctime, path: f.path });
				add(`inbox:${bid}:${n.id}`, f);
			}
			board.inbox.sort((x, y) => y.at - x.at);
			const mine: Card[] = [];
			const parsed = await Promise.all(list.map(async f => ({ f, c: await load(f, (raw, name) => parseCard(zoned(raw), name)) })));
			/* a copy of a card has the same id in it. the one named after its id is the real one, then the oldest */
			const real = (x: (typeof parsed)[number]) => (x.c && x.f.basename.endsWith(`--${x.c.id}`) ? 0 : 1);
			parsed.sort((x, y) => real(x) - real(y) || x.f.stat.ctime - y.f.stat.ctime);
			for (const { f, c } of parsed) {
				if (!c) continue;
				if (c.warn) warnings.push(`${f.path}: ${c.warn}`);
				/* a copied note has the id of the first one. it gets its own, made from its file name */
				let id = c.id;
				if (cards.has(id)) id = slug(f.basename, 60) || 'copy';
				while (cards.has(id)) id += '-2';
				const card: Card = { ...c.card, id, board: bid, path: f.path, rank: c.card.rank ?? 0, ranked: c.card.rank !== undefined };
				if (nested(board)) card.tags = showTags(card.tags);
				for (const p of this.pending.get(`card:${id}`) ?? []) Object.assign(card, p);
				cards.set(id, card);
				mine.push(card);
				add(`card:${id}`, f);
			}
			rankNewOnTop(mine);
		}
		this.boards = boards;
		this.cards = cards;
		this.files = files;
		this.byPath = byPath;
		this.warnings = warnings;
		this.old = old;
		for (const p of this.cache.keys()) if (!byPath.has(p)) this.cache.delete(p);
	}

	/* ---------------- asking */
	boardList(): Board[] {
		return [...this.boards.values()].sort((a, b) => a.created - b.created || a.name.localeCompare(b.name));
	}
	all(bid: string): Card[] {
		return [...this.cards.values()].filter(t => t.board === bid);
	}
	live(bid: string): Card[] {
		return this.all(bid).filter(t => !isArchived(t));
	}
	column(bid: string, st: Status): Card[] {
		return this.live(bid)
			.filter(t => t.status === st)
			.sort((a, b) => a.rank - b.rank);
	}
	todayIds(b: Board): string[] {
		return b.today.filter(id => {
			const t = this.cards.get(id);
			return !!t && t.board === b.id && !isArchived(t);
		});
	}
	/** Finds a card from what stands in a [[link]]: an id, a file name, a path, or its exact title. */
	find(ref: string, bid: string): Card | null {
		const r = (ref.split('#')[0] ?? '').trim().replace(/\.md$/i, '');
		if (!r) return null;
		const on = (t?: Card) => (t && t.board === bid ? t : null);
		const name = r.split('/').pop() ?? r;
		const i = name.lastIndexOf('--');
		const hit = on(this.cards.get(name)) ?? (i > 0 ? on(this.cards.get(name.slice(i + 2))) : null);
		if (hit) return hit;
		const all = this.all(bid);
		const file = all.find(t => t.path === `${r}.md` || t.path.endsWith(`/${name}.md`));
		if (file) return file;
		const same = all.filter(t => t.title.trim().toLowerCase() === r.toLowerCase());
		/* a note of that name wins over a card title, the way Obsidian would open it */
		return same.length === 1 && !this.app.metadataCache.getFirstLinkpathDest(r, '') ? (same[0] ?? null) : null;
	}
	tagCounts(bid: string): Map<string, number> {
		const m = new Map<string, number>();
		for (const t of this.all(bid)) for (const g of t.tags) m.set(g, (m.get(g) ?? 0) + 1);
		return m;
	}

	/* ---------------- writing */
	/** Shows a change at once and writes it to the file behind it. One write per file at a time. */
	private write(key: string, patch: object, change: () => FileChange, order: string[], after?: (f: TFile) => Promise<void>): Promise<void> {
		const l = this.pending.get(key) ?? [];
		l.push(patch);
		this.pending.set(key, l);
		this.emit();
		const run = async () => {
			try {
				const f = this.files.get(key);
				if (!f) throw new Error('its file is gone');
				await this.app.vault.process(f, raw => {
					const now = changeFile(raw, order, change());
					return order === PERSON_ORDER ? now : localTimes(now);
				});
				if (after) await after(f);
			} catch (e) {
				this.onError(`Not saved: ${msg(e)}`);
				throw e;
			} finally {
				const now = (this.pending.get(key) ?? []).filter(p => p !== patch);
				if (now.length) this.pending.set(key, now);
				else this.pending.delete(key);
				window.clearTimeout(this.timer);
				this.timer = window.setTimeout(() => void this.scan(), 60);
			}
		};
		const p = (this.queue.get(key) ?? Promise.resolve()).catch(() => {}).then(run);
		this.queue.set(key, p);
		void p.catch(() => {}).then(() => {
			if (this.queue.get(key) === p) this.queue.delete(key);
		});
		return p;
	}
	/** Everything that is on its way to disk. */
	async settled(): Promise<void> {
		while (this.queue.size) await Promise.allSettled([...this.queue.values()]);
	}
	private async folder(path: string): Promise<void> {
		const v = this.app.vault;
		let at = '';
		for (const p of path.split('/')) {
			at = at ? `${at}/${p}` : p;
			if (!v.getAbstractFileByPath(at)) await v.createFolder(at).catch(() => {});
		}
	}
	private freePath(dir: string, name: string): string {
		let p = `${dir}/${name}.md`;
		for (let n = 2; this.app.vault.getAbstractFileByPath(p); n++) p = `${dir}/${name} ${n}.md`;
		return p;
	}
	/** The file name for a card: "fix-the-vpn--tmx1k2abc" like Work Assistant, or just "Fix the VPN". */
	private cardName(title: string, id: string): string {
		if (!this.settings.plainNames) return `${slug(title, 50) || 'card'}--${id}`;
		const n = title.replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/\s+/g, ' ').replace(/^\.+|\.+$/g, '').trim().slice(0, 90).trim();
		return fileOk(whole(n)) || 'Card';
	}

	/* ---------------- cards */
	async addCard(bid: string, data: Partial<CardData>, opts: { top?: boolean } = {}): Promise<string> {
		const b = this.boards.get(bid);
		if (!b) throw new Error('that board is gone');
		const id = newId('t');
		const now = Date.now();
		const st = data.status ?? 'backlog';
		const col = this.column(bid, st);
		const c: CardData = { ...emptyCard(), created: now, updated: now, ...data, status: st };
		c.rank = data.rank ?? rankAt(col, opts.top === false ? col.length : 0);
		if (st === 'done' && !c.doneAt) c.doneAt = now;
		const dir = `${b.folder}/cards`;
		await this.folder(dir);
		const path = this.freePath(dir, this.cardName(c.title, id));
		const ch = cardChange(c, c);
		if (nested(b)) ch.fields = { ...ch.fields, tags: c.tags.length ? saveTags(c.tags) : undefined };
		const text = newFile(CARD_ORDER, { ...ch, fields: dropEmpty({ id, ...ch.fields }) });
		const f = await this.app.vault.create(path, text);
		this.cards.set(id, { ...c, id, board: bid, path, rank: c.rank, ranked: true });
		this.files.set(`card:${id}`, f);
		this.byPath.set(path, `card:${id}`);
		this.emit();
		return id;
	}
	/** Changes a card, with the rules that come with a move: done dates, the trail, the blocked reason. */
	setCard(id: string, patch: Partial<CardData>, opts: { stamp?: boolean; ask?: boolean } = {}): Promise<void> {
		const was = this.cards.get(id);
		if (!was) return Promise.resolve();
		const p: Partial<CardData> = { ...patch };
		let trailAdd = '';
		if (opts.stamp !== false) p.updated = Date.now();
		if (p.status && p.status !== was.status) {
			if (was.trail.trim() && p.trail === undefined) trailAdd = `- ${nowStamp()}, you: moved to ${colName(p.status).toLowerCase()}`;
			if (was.status === 'blocked' && was.blockers && (p.blockers === undefined || p.blockers === was.blockers)) {
				p.blockedWas = was.blockers;
				p.blockers = '';
			}
			if (p.status === 'done') {
				if (p.doneAt === undefined) p.doneAt = Date.now();
			} else if (was.doneAt !== undefined || p.doneAt !== undefined) p.doneAt = undefined;
			if (p.status === 'blocked' && opts.ask !== false && !(p.blockers ?? was.blockers).trim()) window.setTimeout(() => this.onBlocked(id), 150);
		}
		const after: Card = { ...was, ...p, rank: p.rank ?? was.rank, ranked: was.ranked || p.rank !== undefined };
		if (trailAdd) after.trail = `${was.trail.trimEnd()}\n${trailAdd}`;
		this.cards.set(id, after);
		const f = this.files.get(`card:${id}`);
		const ch = cardChange(p, after);
		/* a copy of a note still holds the first one's id. give the file its own before anything else is saved in it */
		if (f && !goodCardId(this.cache.get(f.path)?.text, id)) ch.fields = { id, ...ch.fields };
		return this.write(`card:${id}`, { ...p, ...(trailAdd ? { trail: after.trail } : {}), ...(p.rank === undefined ? {} : { ranked: true }) }, () => {
			const b = this.boards.get(was.board);
			return { ...ch, trailAdd, ...(p.tags?.length && b && nested(b) ? { fields: { ...ch.fields, tags: saveTags(p.tags) } } : {}) };
		}, CARD_ORDER, async file => {
			if (p.title === undefined || p.title === was.title) return;
			const name = this.cardName(p.title, id);
			/* only names the plugin made follow the title. a name you gave a note yourself stays */
			const made = file.basename === `${slug(was.title, 50) || 'card'}--${id}` || file.basename.replace(/ \d+$/, '') === this.cardName(was.title, id) || file.basename.endsWith(`--${id}`);
			if (!made || file.basename === name || !file.parent) return;
			await this.app.fileManager.renameFile(file, this.freePath(file.parent.path, name));
			const now = this.cards.get(id);
			if (now) now.path = file.path;
		});
	}
	/** Puts a card in a column at a place. Neighbors without a saved place get one first, so the order holds. */
	place(id: string, st: Status, index: number, opts: { ask?: boolean } = {}): Promise<void> {
		const t = this.cards.get(id);
		if (!t) return Promise.resolve();
		const col = this.column(t.board, st).filter(x => x.id !== id);
		for (const x of col) if (!x.ranked) void this.setCard(x.id, { rank: x.rank }, { stamp: false }).catch(() => {});
		return this.setCard(id, { ...(st === t.status ? {} : { status: st }), rank: rankAt(col, Math.max(0, Math.min(index, col.length))) }, opts);
	}
	/** Deletes a card the way the vault is set up to delete files. Gives back what an undo needs. */
	async removeCard(id: string): Promise<() => Promise<void>> {
		return this.removeFile(`card:${id}`, () => this.cards.delete(id));
	}
	private async removeFile(key: string, forget: () => void): Promise<() => Promise<void>> {
		await (this.queue.get(key) ?? Promise.resolve()).catch(() => {});
		const f = this.files.get(key);
		if (!f) throw new Error('its file is gone');
		const path = f.path;
		const text = await this.app.vault.read(f);
		if (!(await this.app.fileManager.trashFile(f))) throw new Error('Obsidian kept the file');
		forget();
		this.files.delete(key);
		this.byPath.delete(path);
		this.emit();
		return async () => {
			await this.folder(path.slice(0, path.lastIndexOf('/')));
			if (!this.app.vault.getAbstractFileByPath(path)) await this.app.vault.create(path, text);
			await this.scan();
		};
	}

	/* ---------------- boards */
	async addBoard(data: Partial<BoardData> & { name: string }): Promise<string> {
		const id = newId('b');
		const base = this.path('boards', fileOk(slug(data.name) || 'board'));
		let dir = base;
		for (let n = 2; this.app.vault.getAbstractFileByPath(dir); n++) dir = `${base}-${n}`;
		const b: BoardData = { ...FRESH, created: Date.now(), ...data };
		await this.folder(`${dir}/cards`);
		const ch = boardChange(b);
		const f = await this.app.vault.create(`${dir}/board.md`, newFile(BOARD_ORDER, { ...ch, fields: dropEmpty({ id, ...ch.fields }) }));
		this.boards.set(id, { ...b, id, folder: dir, people: [], inbox: [] });
		this.files.set(`board:${id}`, f);
		this.byPath.set(f.path, `board:${id}`);
		this.emit();
		return id;
	}
	setBoard(id: string, patch: Partial<BoardData>): Promise<void> {
		const was = this.boards.get(id);
		if (!was) return Promise.resolve();
		this.boards.set(id, { ...was, ...patch });
		return this.write(`board:${id}`, patch, () => boardChange(patch), BOARD_ORDER);
	}
	/** Moves a board's folder to trash/<day>/ inside the Work Assistant folder, where "Deleted boards" finds it. */
	async removeBoard(id: string): Promise<string> {
		await this.settled();
		const b = this.boards.get(id);
		const dir = b ? this.app.vault.getFolderByPath(b.folder) : null;
		if (!b || !dir) throw new Error('that board is gone');
		const day = this.path('trash', isoD(today0()));
		await this.folder(day);
		const base = `${day}/board-${dir.name}`;
		let to = base;
		for (let n = 2; this.app.vault.getAbstractFileByPath(to); n++) to = `${base}-${n}`;
		await this.app.vault.rename(dir, to);
		await this.scan();
		return to;
	}
	async trashed(): Promise<TrashedBoard[]> {
		const out: TrashedBoard[] = [];
		const top = this.app.vault.getFolderByPath(this.path('trash'));
		for (const day of top?.children ?? []) {
			if (!(day instanceof TFolder) || !/^\d{4}-\d{2}-\d{2}$/.test(day.name)) continue;
			for (const d of day.children) {
				const f = d instanceof TFolder && d.name.startsWith('board-') ? this.app.vault.getFileByPath(`${d.path}/board.md`) : null;
				if (!f) continue;
				let name = d.name.slice(6);
				try {
					name = parseBoard(await this.app.vault.cachedRead(f), name).board.name;
				} catch {
					/* still listed, under its folder's name */
				}
				out.push({ path: d.path, name, day: day.name, cards: this.md(`${d.path}/cards`).length });
			}
		}
		return out.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : a.name.localeCompare(b.name)));
	}
	trashCount(): number {
		const top = this.app.vault.getFolderByPath(this.path('trash'));
		return (top?.children ?? []).reduce((n, d) => n + (d instanceof TFolder ? d.children.filter(x => x instanceof TFolder && x.name.startsWith('board-')).length : 0), 0);
	}
	async restoreBoard(path: string): Promise<string> {
		const dir = this.app.vault.getFolderByPath(path);
		if (!dir) throw new Error('that board is not in the trash any more');
		const base = this.path('boards', dir.name.replace(/^board-/, '') || 'board');
		let to = base;
		for (let n = 2; this.app.vault.getAbstractFileByPath(to); n++) to = `${base}-${n}`;
		await this.folder(this.path('boards'));
		await this.app.vault.rename(dir, to);
		await this.scan();
		return [...this.boards.values()].find(b => b.folder === to)?.id ?? '';
	}

	/* ---------------- today, tomorrow, later */
	async setToday(bid: string, ids: string[]): Promise<void> {
		await this.setBoard(bid, { today: [...new Set(ids)] });
		for (const id of ids) {
			const t = this.cards.get(id);
			if (t && (t.tmr || t.later)) await this.setCard(id, { tmr: '', later: false });
		}
	}
	/** Cards marked for tomorrow land on the today list when that day comes. */
	async rollTomorrow(): Promise<void> {
		const day = isoD(today0());
		for (const b of this.boards.values()) {
			const due = this.live(b.id).filter(t => /^\d{4}-\d{2}-\d{2}$/.test(t.tmr) && t.tmr <= day);
			if (!due.length) continue;
			await this.setBoard(b.id, { today: [...new Set([...b.today, ...due.map(t => t.id)])] });
			for (const t of due) await this.setCard(t.id, { tmr: '' }, { stamp: false });
		}
	}

	/* ---------------- people and the inbox */
	async addPerson(bid: string, p: { name: string; role?: string; notes?: string }): Promise<Person> {
		const b = this.boards.get(bid);
		if (!b) throw new Error('that board is gone');
		const base = slug(p.name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')) || 'person';
		let id = base;
		for (let n = 2; b.people.some(x => x.id === id); n++) id = `${base}-${n}`;
		const dir = `${b.folder}/people`;
		await this.folder(dir);
		const f = await this.app.vault.create(this.freePath(dir, fileOk(id)), newFile(PERSON_ORDER, { fields: dropEmpty({ id, name: p.name, role: p.role || undefined }), body: p.notes ?? '' }));
		const person: Person = { id, name: p.name, role: p.role ?? '', notes: p.notes ?? '', path: f.path };
		const now = this.boards.get(bid);
		if (now) now.people = [...now.people, person].sort((x, y) => x.name.localeCompare(y.name));
		this.files.set(`person:${bid}:${id}`, f);
		this.byPath.set(f.path, `person:${bid}:${id}`);
		this.emit();
		return person;
	}
	setPerson(bid: string, id: string, p: { name: string; role: string; notes: string }): Promise<void> {
		const b = this.boards.get(bid);
		const was = b?.people.find(x => x.id === id);
		if (!b || !was) return Promise.resolve();
		b.people = b.people.map(x => (x.id === id ? { ...x, ...p } : x));
		const ch: FileChange = { fields: { name: p.name, role: p.role || undefined } };
		if (p.notes !== was.notes) ch.body = p.notes;
		return this.write(`person:${bid}:${id}`, {}, () => ch, PERSON_ORDER);
	}
	async removePerson(bid: string, id: string): Promise<() => Promise<void>> {
		return this.removeFile(`person:${bid}:${id}`, () => {
			const b = this.boards.get(bid);
			if (b) b.people = b.people.filter(p => p.id !== id);
		});
	}
	async addNote(bid: string, text: string): Promise<InboxNote> {
		const b = this.boards.get(bid);
		if (!b) throw new Error('that board is gone');
		const id = newId('i');
		const at = Date.now();
		const dir = `${b.folder}/inbox`;
		await this.folder(dir);
		const f = await this.app.vault.create(`${dir}/${id}.md`, newFile(INBOX_ORDER, { fields: { id, at }, body: text }));
		const note = { id, text, at, path: f.path };
		const now = this.boards.get(bid);
		if (now) now.inbox = [note, ...now.inbox];
		this.files.set(`inbox:${bid}:${id}`, f);
		this.byPath.set(f.path, `inbox:${bid}:${id}`);
		this.emit();
		return note;
	}
	async removeNote(bid: string, id: string): Promise<() => Promise<void>> {
		return this.removeFile(`inbox:${bid}:${id}`, () => {
			const b = this.boards.get(bid);
			if (b) b.inbox = b.inbox.filter(n => n.id !== id);
		});
	}

	/* ---------------- files from an older version */
	/** The notes in a board's folder that are not its cards. */
	private others(b: Board): TFile[] {
		const out: TFile[] = [];
		const walk = (d: TFolder) => {
			for (const x of d.children) {
				if (x instanceof TFolder) {
					if (x.path !== `${b.folder}/cards`) walk(x);
				} else if (x instanceof TFile && x.extension === 'md' && x.path !== `${b.folder}/board.md`) out.push(x);
			}
		};
		const dir = this.app.vault.getFolderByPath(b.folder);
		if (dir) walk(dir);
		return out;
	}
	/** The tag lists 0.2.0 kept, oldest first. */
	private async tagLists(): Promise<unknown[]> {
		const when = (f: TFile) => f.basename.replace(/^(tags(?:-\d+){5})$/, '$1-1').split('-').map(n => n.padStart(4, '0')).join('-');
		const l = (this.app.vault.getFolderByPath(this.path('backup'))?.children ?? []).filter((f): f is TFile => f instanceof TFile && /^tags-.*\.json$/.test(f.name));
		l.sort((x, y) => (when(x) < when(y) ? -1 : 1));
		return Promise.all(
			l.map(async f => {
				try {
					return JSON.parse(await this.app.vault.read(f)) as unknown;
				} catch {
					return null;
				}
			}),
		);
	}
	/** Times become date and time properties, and tags 0.2.0 put under work-assistant are plain again. Changes only those
	    lines, and first keeps the properties as they were. It can stop anywhere (a crash, a full disk) and the boards still
	    read right; run it again to finish. */
	async updateOld(): Promise<{ changed: number; failed: number; backup: string }> {
		await this.settled();
		await this.scan();
		this.bulk = true;
		const { vault } = this.app;
		let changed = 0;
		let failed = 0;
		let backup = '';
		const change = async (f: TFile, fn: (raw: string) => string): Promise<boolean> => {
			try {
				let hit = false;
				await vault.process(f, raw => {
					const now = fn(raw);
					hit = now !== raw;
					return now;
				});
				if (hit) changed++;
				return true;
			} catch {
				failed++;
				return false;
			}
		};
		try {
			const boards = [...this.boards.values()].flatMap(b => {
				const file = vault.getFileByPath(`${b.folder}/board.md`);
				return file ? [{ b, file, cards: this.md(`${b.folder}/cards`), inbox: this.md(`${b.folder}/inbox`), others: b.tagRoot ? this.others(b) : [] }] : [];
			});
			const marked = boards.some(x => x.b.tagRoot);
			const loose = marked ? [this.app.vault.getFileByPath(this.path('INDEX.md')), this.app.vault.getFileByPath(this.path('AGENTS.md')), ...this.md(this.path('reports'))].filter((f): f is TFile => !!f) : [];
			const was: Record<string, string> = {};
			for (const { b, file, cards, inbox, others } of boards)
				for (const f of new Set([file, ...cards, ...inbox, ...others])) {
					const raw = await vault.read(f);
					const head = /^\ufeff?---[ \t]*\r?\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?=\r?\n|$)/.exec(raw)?.[0];
					if (head && (b.tagRoot || localTimes(raw) !== raw)) was[f.path] = head;
				}
			if (Object.keys(was).length) {
				await this.folder(this.path('backup'));
				const base = this.path('backup', `properties-${nowStamp().replace(/\D+/g, '-')}`);
				backup = `${base}.json`;
				for (let n = 2; vault.getAbstractFileByPath(backup); n++) backup = `${base}-${n}.json`;
				await vault.create(backup, JSON.stringify({ about: 'The properties of these notes before Work Assistant updated them.', properties: was }, null, '\t') + '\n');
			}
			const lists = marked ? await this.tagLists() : [];
			for (const { b, file, cards, inbox, others } of boards) {
				if (b.tagRoot) {
					const own = ownTags(lists, b.folder);
					let ok = true;
					if (nested(b)) for (const f of cards) ok = (await change(f, raw => flatCard(raw, false, own[f.path]))) && ok;
					if (!ok || !(await change(file, raw => markBoard(raw, LEAVING)))) continue;
					b.tagRoot = LEAVING;
					for (const f of cards) ok = (await change(f, raw => flatCard(raw, true, own[f.path]))) && ok;
					for (const f of others) ok = (await change(f, flatOther)) && ok;
					if (ok && (await change(file, raw => markBoard(raw, '')))) b.tagRoot = '';
				}
				for (const f of [file, ...cards, ...inbox]) await change(f, localTimes);
			}
			for (const f of loose) await change(f, raw => flatOther(raw).replace(/^- `tags`: when the board's `board\.md` says .*\n/m, ''));
		} finally {
			this.bulk = false;
			await this.scan();
		}
		return { changed, failed, backup };
	}

	/* ---------------- other files */
	/** Writes a whole file of our own, like a report. */
	async saveText(path: string, text: string): Promise<TFile> {
		await this.folder(path.slice(0, path.lastIndexOf('/')));
		const f = this.app.vault.getFileByPath(path);
		if (!f) return this.app.vault.create(path, text);
		await this.app.vault.process(f, () => text);
		return f;
	}
	/** INDEX.md is what an AI helper reads first. It is only kept up to date when it is there. */
	private indexSoon(): void {
		if (this.closed) return;
		window.clearTimeout(this.indexTimer);
		this.indexTimer = window.setTimeout(() => void this.writeIndex().catch(() => {}), 1500);
	}
	async writeIndex(make = false): Promise<void> {
		const path = this.path('INDEX.md');
		const f = this.app.vault.getFileByPath(path);
		if (!f && !make) return;
		const text = buildIndex(this.boardList(), id => this.all(id), this.root, this.warnings);
		if (f && (await this.app.vault.cachedRead(f)) === text) return;
		await this.saveText(path, text);
	}
}

const nested = (b: BoardData): boolean => b.tagRoot === ROOT;
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const dropEmpty = (f: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined));
/** Does this text's own id line say this id? No text read yet counts as yes. */
function goodCardId(raw: string | undefined, id: string): boolean {
	if (raw === undefined) return true;
	const m = /^id:[ \t]*["']?([^"'\n\r]+?)["']?[ \t]*$/m.exec(raw.split(/\n---[ \t]*\r?\n/)[0] ?? '');
	return !m || m[1] === id || !goodId(m[1]);
}
/** A card with no rank (made by hand or by an AI) goes to the top of its column, newest first. */
function rankNewOnTop(cards: Card[]): void {
	for (const [col] of COLS) {
		const mine = cards.filter(t => t.status === col);
		const fresh = mine.filter(t => !t.ranked);
		const top = Math.min(...mine.filter(t => t.ranked).map(t => t.rank), 1000 * fresh.length + 1000);
		const at = (t: Card) => (typeof t.created === 'number' ? t.created : 0);
		fresh.sort((a, b) => at(b) - at(a) || (a.path < b.path ? -1 : 1)).forEach((t, i) => (t.rank = top - 1000 * (fresh.length - i)));
	}
}
export { hasDone };
