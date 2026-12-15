/**
 * Writes plain text so Markdown reads it back as the same text: a leading block marker (`#`, `-`,
 * `1.`, `>`, a fence, a rule, a task box) is escaped, and in a heading so is a closing run of `#`.
 */
function plain(text: string, heading: boolean): string {
	let t = text.replace(/\s*[\r\n]+\s*/g, ' ').trim();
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
