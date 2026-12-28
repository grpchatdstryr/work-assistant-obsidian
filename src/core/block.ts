/* One block of text in a note that belongs to the plugin, between two marker lines. Everything else stays as it is. */
export const START = '%% work-assistant:today (made by Work Assistant, changes in here are replaced) %%';
export const END = '%% /work-assistant:today %%';
const START_RE = /^%% work-assistant:today\b[^\r\n]*%%[ \t]*$/m;
export function putBlock(raw: string, lines: string): string {
	const nl = raw.includes('\r\n') ? '\r\n' : '\n';
	const block = [START, lines, END].join('\n').replace(/\n/g, nl);
	const m = START_RE.exec(raw);
	if (m) {
		const end = raw.indexOf(END, m.index);
		const again = raw.slice(m.index + m[0].length).search(START_RE);
		/* the end mark is gone: touching anything could eat your own text, so leave the note alone */
		if (end < 0 || (again >= 0 && m.index + m[0].length + again < end)) return raw;
		return raw.slice(0, m.index) + block + raw.slice(end + END.length);
	}
	const gap = !raw ? '' : raw.endsWith(nl + nl) ? '' : raw.endsWith(nl) ? nl : nl + nl;
	return raw + gap + block + nl;
}
