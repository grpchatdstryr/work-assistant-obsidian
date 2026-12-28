/* The shapes everything else works with. Field names match Work Assistant's card files. */
export type Status = 'backlog' | 'ready' | 'progress' | 'blocked' | 'review' | 'done';
export type Energy = '' | 'high' | 'med' | 'low' | 'easy';
export type SectionKey = 'goal' | 'handoff' | 'done' | 'review' | 'trail';

export interface CardData {
	title: string;
	status: Status;
	high: boolean;
	med: boolean;
	low: boolean;
	tags: string[];
	people: string[];
	due: string;
	summary: string;
	why: string;
	goal: string;
	handoff: string;
	done: string;
	review: string;
	trail: string;
	next: string;
	blockers: string;
	blockedWas: string;
	energy: string;
	tmr: string;
	staleMark: boolean;
	later: boolean;
	rank?: number;
	created?: number | string;
	updated?: number;
	doneAt?: number;
	archived?: boolean;
	archivedAt?: number;
}

export interface Card extends CardData {
	id: string;
	board: string;
	path: string;
	/** Always set in memory. `ranked` says whether the number is also in the file. */
	rank: number;
	ranked: boolean;
}

export interface TagStyle {
	c?: string;
	i?: string;
	d?: string;
}
export interface Parked {
	id: string;
	text: string;
	at: number;
}
export interface SavedSearch {
	id: string;
	name: string;
	f: Partial<Filters>;
}
export interface Person {
	id: string;
	name: string;
	role: string;
	notes: string;
	path: string;
}
export interface InboxNote {
	id: string;
	text: string;
	at: number;
	path: string;
}
export interface BoardData {
	name: string;
	desc: string;
	look: string;
	today: string[];
	tagStyle: Record<string, TagStyle>;
	/** 'work-assistant' when this board's tags are saved under that one parent tag. */
	tagRoot: string;
	park: Parked[];
	saved: SavedSearch[];
	lastReview: number;
	demo: boolean;
	created: number;
}
export interface Board extends BoardData {
	id: string;
	folder: string;
	people: Person[];
	inbox: InboxNote[];
}
export interface Filters {
	q: string;
	t: string;
	e: string;
	p: string;
	d: string;
}
export const noFilters = (): Filters => ({ q: '', t: '', e: '', p: '', d: '' });
export const hasFilters = (f: Filters): boolean => !!(f.q.trim() || f.t || f.e || f.p || f.d);

export const COLS: readonly [Status, string][] = [
	['backlog', 'Backlog'],
	['ready', 'Ready'],
	['progress', 'In progress'],
	['blocked', 'Blocked'],
	['review', 'In review'],
	['done', 'Done'],
];
export const colName = (s: Status): string => COLS.find(c => c[0] === s)?.[1] ?? 'Backlog';
export const colIndex = (s: Status): number => COLS.findIndex(c => c[0] === s);
