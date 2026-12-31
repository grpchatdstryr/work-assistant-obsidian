/* Readable names for pasted web links. Ported from Work Assistant's core.js: Microsoft 365 links show the app and
   the file, bible.com links show the passage. Everything is read from the address, nothing is fetched. */
export interface WebLink {
	/** Short key for the badge color, '' for an ordinary site. */
	kind: string;
	badge: string;
	name: string;
	href: string;
}
const APPS: Record<string, [string, string]> = {
	w: ['W', 'Word'], x: ['X', 'Excel'], p: ['P', 'PowerPoint'], o: ['N', 'OneNote'], v: ['V', 'Visio'], t: ['T', 'Teams'],
	m: ['O', 'Outlook'], s: ['S', 'SharePoint'], l: ['L', 'Loop'], f: ['F', 'Forms'], b: ['PDF', 'PDF'],
};
const EXT: Record<string, string> = {
	doc: 'w', docx: 'w', dotx: 'w', docm: 'w', xls: 'x', xlsx: 'x', xlsm: 'x', xlsb: 'x', csv: 'x', ppt: 'p', pptx: 'p', ppsx: 'p', pptm: 'p', one: 'o', vsdx: 'v', pdf: 'b', loop: 'l',
};
const BOOKS: Record<string, string> = Object.fromEntries(
	(
		'GEN Genesis,EXO Exodus,LEV Leviticus,NUM Numbers,DEU Deuteronomy,JOS Joshua,JDG Judges,RUT Ruth,1SA 1 Samuel,2SA 2 Samuel,1KI 1 Kings,2KI 2 Kings,1CH 1 Chronicles,2CH 2 Chronicles,EZR Ezra,NEH Nehemiah,EST Esther,JOB Job,PSA Psalm,PRO Proverbs,ECC Ecclesiastes,SNG Song of Songs,ISA Isaiah,JER Jeremiah,LAM Lamentations,EZK Ezekiel,DAN Daniel,HOS Hosea,JOL Joel,AMO Amos,OBA Obadiah,JON Jonah,MIC Micah,NAM Nahum,HAB Habakkuk,ZEP Zephaniah,HAG Haggai,ZEC Zechariah,MAL Malachi,' +
		'MAT Matthew,MRK Mark,LUK Luke,JHN John,ACT Acts,ROM Romans,1CO 1 Corinthians,2CO 2 Corinthians,GAL Galatians,EPH Ephesians,PHP Philippians,COL Colossians,1TH 1 Thessalonians,2TH 2 Thessalonians,1TI 1 Timothy,2TI 2 Timothy,TIT Titus,PHM Philemon,HEB Hebrews,JAS James,1PE 1 Peter,2PE 2 Peter,1JN 1 John,2JN 2 John,3JN 3 John,JUD Jude,REV Revelation'
	)
		.split(',')
		.map(x => [x.slice(0, 3), x.slice(4)]),
);
const decode = (s: string): string => {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
};
function bible(u: URL): string {
	if (!/^((www|m|my)\.)?bible\.com$/i.test(u.hostname)) return '';
	for (const s of decode(u.pathname).split('/')) {
		const m = /^([1-3]?[a-z]{2,3})\.(\d{1,3})(?:\.(\d{1,3}(?:[-,+]\d{1,3})*))?(?:\.([\p{L}\p{N}-]{1,20}))?$/iu.exec(s);
		const b = m?.[1] ? BOOKS[m[1].toUpperCase()] : undefined;
		if (m && b) return `${b} ${m[2] ?? ''}${m[3] ? ':' + m[3].replace(/[,+]/g, ', ') : ''}${m[4] ? ' ' + m[4].toUpperCase() : ''}`;
	}
	return '';
}
function office(u: URL): [string, string] | null {
	const h = u.hostname.toLowerCase();
	const path = decode(u.pathname);
	const lp = path.toLowerCase();
	const seg = path.split('/').filter(Boolean);
	if (/(^|\.)teams\.(microsoft|live)\.com$|^teams\.cloud\.microsoft$/.test(h)) {
		if (lp.includes('/l/meetup-join/')) return ['t', 'Teams meeting'];
		if (lp.includes('/l/message/')) return ['t', 'Teams message'];
		if (lp.includes('/l/chat/')) return ['t', 'Teams chat'];
		return ['t', lp.includes('/l/channel/') ? (seg.length > 3 ? '# ' + (seg[3] ?? '') : 'Teams channel') : 'Teams'];
	}
	if (/^outlook\.(office|office365|live)\.com$|^outlook\.cloud\.microsoft$/.test(h))
		return ['m', /calendar|\/event/.test(lp) || u.hash.includes('calendar') ? 'Outlook event' : 'Outlook email'];
	if (!/(\.sharepoint\.com|\.sharepoint\.us|onedrive\.live\.com|^1drv\.ms|(^|\.)office\.com|officeapps\.live\.com|(^|\.)cloud\.microsoft|onenote\.com)$/.test(h)) return null;
	const file = u.searchParams.get('file') ?? u.searchParams.get('filename') ?? seg[seg.length - 1] ?? '';
	const ext = EXT[/\.([a-z0-9]{2,5})$/i.exec(file)?.[1]?.toLowerCase() ?? ''];
	const short = { w: 'w', x: 'x', p: 'p', o: 'o', v: 'v', b: 'b' }[/^\/:([a-z]):\//.exec(lp)?.[1] ?? ''];
	const sub = { word: 'w', excel: 'x', powerpoint: 'p', onenote: 'o', loop: 'l', forms: 'f' }[h.split('.')[0] ?? ''];
	const k = ext ?? short ?? sub ?? (h.includes('onenote') ? 'o' : lp.includes('forms') ? 'f' : 's');
	if (ext) return [k, file];
	const name = seg.filter(s => !/^:[a-z]:$|^(r|g|s|sites|teams|personal|_layouts|15|forms|allitems\.aspx)$/i.test(s)).pop();
	return [k, (k === 's' && name?.replace(/\.aspx$/i, '')) || `${APPS[k]?.[1] ?? 'SharePoint'} file`];
}
/** What to call a link, or null when it isn't one we open (only http, https and obsidian links). */
export function webLink(raw: string): WebLink | null {
	let u: URL;
	try {
		u = new URL(raw);
	} catch {
		return null;
	}
	if (u.protocol === 'obsidian:') {
		const f = u.searchParams.get('file') ?? u.searchParams.get('path') ?? '';
		return { kind: 'obsidian', badge: '', href: u.href, name: f.split('/').filter(Boolean).pop()?.replace(/\.md$/i, '') || 'Obsidian link' };
	}
	if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
	const b = bible(u);
	if (b) return { kind: 'bible', badge: '', name: b, href: u.href };
	const o = office(u);
	if (o) return { kind: o[0], badge: APPS[o[0]]?.[0] ?? 'S', name: o[1].slice(0, 60), href: u.href };
	return { kind: '', badge: '', name: u.hostname.replace(/^www\./, ''), href: u.href };
}
/** The vault and note an Obsidian link opens, or null when it does something else. */
export function obsidianNote(href: string): { vault: string; file: string } | null {
	const m = /^obsidian:\/\/open\/?\?(.*)$/i.exec(href);
	if (!m) return null;
	const q = new URLSearchParams((m[1] ?? '').replace(/\+/g, '%2B'));
	const file = q.get('file');
	return file ? { vault: q.get('vault') ?? '', file } : null;
}
/** Is a drawn link just its own address, with no name someone gave it? */
export const isBare = (text: string, href: string): boolean => {
	const same = (s: string) => decode(s.trim()).replace(/\/$/, '');
	return !!text.trim() && same(text) === same(href);
};
export const URL_RE = /(?:https?|obsidian):\/\/[^\s<>"'`]+/gi;
/** Drops the period or bracket that belongs to the sentence, not to the link. */
export const trimUrl = (u: string): string => u.replace(/[.,;:!?)\]}]+$/, '');
