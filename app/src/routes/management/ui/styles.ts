/** Class strings shared by every section: the one place a button or a pill is described. */
const control = 'min-h-11 sm:min-h-9';

export const cls = {
	// The surface: 1px border, 12px radius, 16px padding.
	card: 'rounded-xl border border-line bg-paper p-4',
	// An inline caveat: a 3px leading edge in warn, muted text, 78ch.
	note: 'max-w-[78ch] border-l-[3px] border-warn pl-3 text-mute',
	lede: 'max-w-[78ch] text-mute',
	h2: 'font-display text-[1.5rem] tracking-[-0.01em]',
	h3: 'text-[0.8rem] tracking-[0.06em] text-mute uppercase',
	pill: 'inline-flex items-center rounded-[99px] border border-line px-2 text-[0.72rem] text-mute tabular-nums',
	pillOk:
		'inline-flex items-center rounded-[99px] border border-green px-2 text-[0.72rem] text-green',
	pillWarn:
		'inline-flex items-center rounded-[99px] border border-warn px-2 text-[0.72rem] text-warn',
	pillAccent:
		'inline-flex items-center rounded-[99px] border border-accent px-2 text-[0.72rem] font-semibold text-accent',
	// Three kinds of button and no more: action, create, linkish.
	action: `${control} inline-flex items-center justify-center rounded-lg border border-line bg-soft px-3 hover:border-accent disabled:opacity-50`,
	create: `${control} inline-flex items-center justify-center rounded-[10px] border-2 border-accent px-4 font-semibold text-accent`,
	linkish: 'min-h-11 sm:min-h-0 underline underline-offset-2 hover:text-red',
	danger: 'border-red text-red',
	clear: `${control} inline-flex items-center rounded-[99px] border border-warn px-3 text-warn`,
	field: `${control} w-full rounded-[7px] border border-line bg-paper px-2`,
	toolbarField: `${control} rounded-lg border border-line bg-paper px-2`,
	label: 'flex flex-col gap-1 text-[0.85rem] text-mute',
	mono: 'font-mono text-[0.72rem] text-mute',
	empty: 'text-mute',
	cards: 'grid grid-cols-[repeat(auto-fit,minmax(230px,1fr))] gap-6'
};
