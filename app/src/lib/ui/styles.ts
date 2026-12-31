/**
 * The signed-in app's shared look: quiet panels with a hairline edge, rows divided by lines, one solid
 * button per task. The marketing page keeps the spec page's heavy outlines; inside the app they read as
 * noise, especially in dark mode.
 */

/** A panel: a surface a shade off the page, with a hairline edge. Sections inside it are divided by lines. */
// No overflow-hidden: a menu dropping from a row must not be cut off at the panel's edge.
export const panel = 'rounded-2xl border border-line bg-panel';
/** A panel with its own padding, for a page of a few short sections. */
export const card = 'rounded-2xl border border-line bg-panel p-6 sm:p-7';
/** A panel's heading row: title and description on the left, an action on the right. */
export const panelHead =
	'flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-5 pt-6 pb-5 sm:px-7';
export const panelTitle = 'font-sans text-base font-semibold';
export const panelText = 'text-sm leading-relaxed text-mute';
/** Padding for a panel's body. */
export const panelBody = 'px-5 pb-6 sm:px-7';
/** A panel's last row: a hint on the left, the action on the right. */
export const panelFoot =
	'flex flex-wrap items-center justify-between gap-3 rounded-b-2xl border-t border-line bg-soft px-5 py-4 sm:px-7';
/** A list of rows inside a panel. */
export const rows = 'divide-y divide-line border-t border-line';
export const row = 'flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4 sm:px-7';

const field =
	'block rounded-lg border border-edge bg-paper transition-colors duration-150 hover:border-mute';
/** Text boxes and lists to choose from, as wide as their column. */
export const input = `${field} min-h-11 w-full px-3 text-[0.9375rem] sm:min-h-10`;
/** A small list to choose from inside a row, as wide as its longest choice. */
export const selectSm = `${field} min-h-9 px-2 text-sm`;
/** A text box on an open page: a soft surface instead of an outline. */
export const softInput =
	'block min-h-11 w-full sm:min-h-10 rounded-xl bg-soft px-4 text-[0.9375rem] transition-colors duration-150 hover:bg-hi/60';
/** The same inside a soft panel: the colour of the page. */
export const panelInput =
	'block min-h-11 w-full sm:min-h-10 rounded-xl bg-paper px-4 text-[0.9375rem] transition-colors duration-150 hover:bg-hi/60';
export const label = 'mb-2 block text-sm font-medium';

// Each class list names every property once, so no two utilities fight over one.
const action =
	'inline-flex items-center justify-center gap-2 rounded-lg font-semibold whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50';
const md = 'min-h-11 px-4 text-[0.9375rem] sm:min-h-10';
const sm = 'min-h-9 px-3 text-sm';
/** As tall as the sidebar's rows: for a page's own main actions. */
const lg = 'min-h-11 px-5 text-base [&_svg]:size-5';
const looks = {
	solid: 'bg-ink text-paper hover:bg-ink/85',
	button: 'border border-edge bg-paper text-ink hover:bg-soft',
	soft: 'bg-soft text-ink hover:bg-hi',
	paper: 'bg-paper text-ink hover:bg-hi',
	quiet: 'text-mute hover:bg-paper hover:text-ink',
	ghost: 'text-mute hover:bg-soft hover:text-ink',
	danger: 'text-red hover:bg-red/10',
	dangerSolid: 'bg-red text-paper hover:bg-red/85'
};
/** The one main action of a panel. */
export const solid = `${action} ${md} ${looks.solid}`;
/** Any other action. */
export const button = `${action} ${md} ${looks.button}`;
/** Any other action, on an open page without panels: a soft surface instead of an outline. */
export const soft = `${action} ${md} ${looks.soft}`;
/** The same on a soft panel: the colour of the page. */
export const paper = `${action} ${md} ${looks.paper}`;
/** A quiet action in a row. */
export const ghost = `${action} ${md} ${looks.ghost}`;
/** Removing or withdrawing something. */
export const danger = `${action} ${md} ${looks.danger}`;
export const dangerSolid = `${action} ${md} ${looks.dangerSolid}`;
/** The same, small, for actions inside a row or a menu. */
export const solidSm = `${action} ${sm} ${looks.solid}`;
export const buttonSm = `${action} ${sm} ${looks.button}`;
export const softSm = `${action} ${sm} ${looks.soft}`;
export const ghostSm = `${action} ${sm} ${looks.ghost}`;
export const dangerSm = `${action} ${sm} ${looks.danger}`;
/** The same, small, on a soft panel: an action, and a quiet one. */
export const paperSm = `${action} ${sm} ${looks.paper}`;
export const quietSm = `${action} ${sm} ${looks.quiet}`;
/** The same, large, for the main actions of a page (New document; Create, Cancel, Preview). */
export const solidLg = `${action} ${lg} ${looks.solid}`;
export const buttonLg = `${action} ${lg} ${looks.button}`;
export const ghostLg = `${action} ${lg} ${looks.ghost}`;
/** Removing something for good, as the one action of a sheet. */
export const dangerSolidLg = `${action} ${lg} ${looks.dangerSolid}`;

/** A small label beside a name: Owner, You, Built in. */
export const badge =
	'inline-flex items-center rounded-full bg-soft px-2 py-0.5 text-xs font-medium text-mute ring-1 ring-line';
/** A department or role named in a row. */
export const chip = 'inline-flex items-center rounded-md bg-soft px-2 py-0.5 text-xs font-medium';

/** A thing with settings of its own, on an open page: a soft surface with no outline and no lines inside. */
export const softPanel = 'rounded-3xl bg-soft px-5 py-6 sm:p-8';
/** A badge on a soft panel. */
export const paperBadge =
	'inline-flex items-center rounded-full bg-paper px-2.5 py-0.5 text-xs font-medium text-mute';

/** Answers to a form. */
export const problemBox = 'rounded-lg bg-red/10 px-3 py-2 text-sm text-red';
export const savedBox = 'rounded-lg bg-hi px-3 py-2 text-sm';

/** A menu or panel that drops down from a `<details>` summary, right-aligned under it. Give it a width. */
export const popover =
	'absolute right-0 z-30 mt-2 rounded-xl border border-line bg-panel shadow-pop';
/** A `<summary>` that looks like what it holds, without the browser's triangle. */
export const summary = 'cursor-pointer list-none [&::-webkit-details-marker]:hidden';
