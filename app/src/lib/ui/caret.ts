/**
 * Where a position in a text area is drawn, in pixels from the text area's top-left corner, as it is
 * scrolled now. A hidden copy of the box with the same font, padding and wrapping holds the text up to
 * the position, then a marker; the marker's place is the caret's.
 */
const COPIED = [
	'paddingTop',
	'paddingRight',
	'paddingBottom',
	'paddingLeft',
	'fontFamily',
	'fontSize',
	'fontWeight',
	'fontStyle',
	'fontVariant',
	'fontFeatureSettings',
	'letterSpacing',
	'lineHeight',
	'tabSize',
	'textIndent',
	'textTransform',
	'wordSpacing',
	'overflowWrap',
	'wordBreak'
] as const;

export function caretAt(box: HTMLTextAreaElement, position: number) {
	const style = getComputedStyle(box);
	const copy = document.createElement('div');
	for (const name of COPIED) copy.style[name] = style[name];
	copy.style.position = 'absolute';
	copy.style.visibility = 'hidden';
	copy.style.top = '0';
	copy.style.left = '-9999px';
	copy.style.whiteSpace = 'pre-wrap';
	// The width the text wraps in: inside the borders, without a scroll bar.
	copy.style.boxSizing = 'border-box';
	copy.style.width = `${box.clientWidth}px`;
	copy.style.overflow = 'hidden';
	copy.style.height = 'auto';
	copy.textContent = box.value.slice(0, position);
	const marker = document.createElement('span');
	// A character, so the marker has a line's height even at the end of the text.
	marker.textContent = box.value.slice(position, position + 1) || '.';
	copy.append(marker);
	document.body.append(copy);
	const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
	const at = {
		top: marker.offsetTop - box.scrollTop + box.clientTop,
		left: marker.offsetLeft - box.scrollLeft + box.clientLeft,
		height: lineHeight
	};
	copy.remove();
	return at;
}
