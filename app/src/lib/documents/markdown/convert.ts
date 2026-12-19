/**
 * Each run of line breaks, with the white space around it, becomes one space. Linear: the old pattern
 * pattern (white space, line breaks, white space) took the square of a long run of spaces with no
 * line break after it.
 */
export function joinLines(text: string): string {
	const space = (c: string | undefined) => c !== undefined && /\s/.test(c);
	let out = '';
	let at = 0; // text before this is already in `out`
	let i = 0;
	while (i < text.length) {
		if (text[i] !== '\r' && text[i] !== '\n') {
			i++;
			continue;
		}
		let from = i;
		while (from > at && space(text[from - 1])) from--;
		let to = i;
		while (to < text.length && space(text[to])) to++;
		out += text.slice(at, from) + ' ';
		at = i = to;
	}
	return out + text.slice(at);
}

/**
 * Writes plain text so Markdown reads it back as the same text: a leading block marker (`#`, `-`,
 * `1.`, `>`, a fence, a rule, a task box) is escaped, and in a heading so is a closing run of `#`.
 */
function plain(text: string, heading: boolean): string {
	let t = joinLines(text).trim();
	if (/^#{1,6}(\s|$)/.test(t) && !heading) t = `\\${t}`;
	else if (/^[-+*](\s|$)/.test(t) || /^[-*_=](\s*[-*_=]){2,}\s*$/.test(t)) t = `\\${t}`;
	else if (/^\d{1,9}[.)](\s|$)/.test(t)) t = t.replace(/^(\d+)([.)])/, '$1\\$2');
	else if (/^>/.test(t) || /^(```|~~~)/.test(t) || /^\[[ xX]\](\s|$)/.test(t)) t = `\\${t}`;
	if (heading) t = t.replace(/(\s)(#+)$/, '$1\\$2');
	return t;
}

/**
 * Turns the walking skeleton's sections (a heading or a step each) into one Markdown document:
 * a heading becomes `## text`, a step becomes `n. text` with n counting through the whole document
 * (so "step 4" stays step 4), steps in a run are separated by one line break, and a heading has a
 * blank line before and after it. Text is written so it renders back unchanged.
 */
export function fromSections(sections: { kind: 'heading' | 'step'; text: string }[]): string {
	let out = '';
	let n = 0;
	for (const s of sections) {
		if (s.kind === 'heading') {
			out += `${out === '' ? '' : '\n'}## ${plain(s.text, true)}\n\n`;
		} else {
			n += 1;
			out += `${n}. ${plain(s.text, false)}\n`;
		}
	}
	return out;
}
