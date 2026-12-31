/**
 * What an email says, in rules only (no database, no clock, no sending). An email names who, which document,
 * what kind of thing and any deadline, and links to the document and to the notice settings. It never holds
 * a step's text or anyone's reason: an item has no place to put them, so no caller can add one by accident.
 * Everything a person typed (a name, a document's title, a key's name) is escaped in the HTML.
 */
import { noticePath, noticeTitle, type NoticeKind } from '#lib/notices.ts';

/** One thing the email is about. */
export type EmailItem = {
	/** A notice of this kind, or a reminder that an answer is still waited for. */
	about: NoticeKind | 'reminder';
	/** Who did it: a label a person chose. */
	who: string;
	/** The name of the key it went through, when an assistant did it. */
	agentName?: string | null;
	documentId: string;
	/** The document's title, typed by a person. */
	title: string;
	deadline: Date | null;
};

export type Email = { subject: string; text: string; html: string; link: string };

/** Escapes text for HTML, including inside a quoted attribute. */
export function escapeHtml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

/** One line of plain text: a line break in a typed name must not start a new header or line. */
const oneLine = (value: string) => value.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim();

/** The longest subject: a typed title could otherwise make it as long as it likes. */
export const MOST_SUBJECT = 150;

const when = (at: Date) =>
	`${new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(at)} UTC`;

/** What happened, as a short plain phrase. */
function what(about: EmailItem['about']): string {
	return about === 'reminder' ? 'Still waiting for your answer' : noticeTitle(about);
}

const by = (item: EmailItem) =>
	item.agentName
		? `${oneLine(item.who)}, through the key "${oneLine(item.agentName)}"`
		: oneLine(item.who);

/**
 * One email for one person, for everything that waits for them in this run. `base` is the site's address
 * ("" gives links that start at the site's own root, which is all a computer's outbox has).
 */
export function renderEmail(items: EmailItem[], base: string): Email {
	if (items.length === 0) throw new Error('An email needs at least one thing to say.');
	const root = base.replace(/\/+$/, '');
	const settings = `${root}/account/notices`;
	// A freshness check opens on its own page, every other kind on the document (`noticePath`).
	const link = (item: EmailItem) =>
		`${root}${(item.about === 'reminder' ? null : noticePath(item.about, item.documentId)) ?? `/documents/${item.documentId}`}`;
	const first = items[0]!;
	const subject = (
		items.length === 1
			? `Kairan: ${what(first.about).toLowerCase()}, ${oneLine(first.title)}`
			: `Kairan: ${items.length} things are waiting for you`
	).slice(0, MOST_SUBJECT);
	const lines = items.map((item) => ({
		head: `${by(item)}: ${what(item.about).toLowerCase()}`,
		doc: oneLine(item.title),
		deadline: item.deadline ? `Answer by ${when(item.deadline)}.` : null,
		link: link(item)
	}));
	const text = [
		'Something in Kairan is waiting for you.',
		'',
		...lines.flatMap((l) => [
			`${l.head}`,
			`Document: ${l.doc}`,
			...(l.deadline ? [l.deadline] : []),
			`Open it: ${l.link}`,
			''
		]),
		`Choose which emails you get: ${settings}`
	].join('\n');
	const html = [
		'<p>Something in Kairan is waiting for you.</p>',
		...lines.map(
			(l) =>
				`<p><strong>${escapeHtml(l.head)}</strong><br>Document: ${escapeHtml(l.doc)}${
					l.deadline ? `<br>${escapeHtml(l.deadline)}` : ''
				}<br><a href="${escapeHtml(l.link)}">Open it</a></p>`
		),
		`<p><a href="${escapeHtml(settings)}">Choose which emails you get</a></p>`
	].join('\n');
	return { subject, text, html, link: link(first) };
}
