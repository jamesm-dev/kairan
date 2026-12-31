import { describe, expect, it } from 'vitest';
import { escapeHtml, renderEmail, type EmailItem } from './email.ts';

const item = (more: Partial<EmailItem> = {}): EmailItem => ({
	about: 'needs_answer',
	who: 'Ben',
	documentId: '11111111-1111-4111-8111-111111111111',
	title: 'Safety SOP',
	deadline: null,
	...more
});

describe('TSK-56963D what an email says', () => {
	it('links a freshness check to its own page and a sign-off to the document', () => {
		const id = '11111111-1111-4111-8111-111111111111';
		const fresh = renderEmail([item({ about: 'fresh_check' })], 'https://k.example');
		expect(fresh.link).toBe(`https://k.example/documents/${id}/fresh`);
		expect(fresh.text).toContain(`Open it: https://k.example/documents/${id}/fresh`);
		const owner = renderEmail([item({ about: 'owner_decision' })], 'https://k.example');
		expect(owner.link).toBe(`https://k.example/documents/${id}`);
		expect(renderEmail([item({ about: 'reminder' })], '').link).toBe(`/documents/${id}`);
	});

	it('names who, which document, what kind and the deadline, and links to both places', () => {
		const e = renderEmail(
			[item({ deadline: new Date('2027-01-08T14:00:00Z') })],
			'https://k.example/'
		);
		expect(e.subject).toBe('Kairan: needs your answer, Safety SOP');
		expect(e.text).toContain('Ben: needs your answer');
		expect(e.text).toContain('Document: Safety SOP');
		expect(e.text).toContain('Answer by 8 Jan 2027, 14:00 UTC.');
		expect(e.text).toContain('https://k.example/documents/11111111-1111-4111-8111-111111111111');
		expect(e.text).toContain('https://k.example/account/notices');
		expect(e.link).toBe('https://k.example/documents/11111111-1111-4111-8111-111111111111');
	});

	it('holds no step text and no reason: the item has nowhere to carry one', () => {
		const marker = 'ZZ-STEP-WORDS-ZZ';
		// A caller who sneaks extra fields in cannot get them out: only the named fields are read.
		const sneaky = { ...item(), text: marker, reason: marker, after: marker } as EmailItem;
		const e = renderEmail([sneaky], '');
		expect(JSON.stringify(e)).not.toContain(marker);
	});

	it('says the key an assistant used, and reminders in their own words', () => {
		const e = renderEmail([item({ agentName: 'Ben laptop' }), item({ about: 'reminder' })], '');
		expect(e.text).toContain('Ben, through the key "Ben laptop": needs your answer');
		expect(e.text).toContain('Ben: still waiting for your answer');
		expect(e.subject).toBe('Kairan: 2 things are waiting for you');
	});

	it('escapes every name a person typed in the HTML, and keeps a line break out of the subject', () => {
		const bad = '<img src=x onerror=alert(1)>"&\'';
		const e = renderEmail(
			[item({ who: bad, agentName: bad, title: `${bad}\nBcc: x@example.com` })],
			''
		);
		expect(e.html).not.toContain('<img');
		expect(e.html).toContain('&lt;img src=x onerror=alert(1)&gt;&quot;&amp;&#39;');
		expect(e.subject).not.toMatch(/[\r\n]/);
		// Other control characters too, and a long title does not make a long subject.
		const odd = renderEmail([item({ title: `A\u0000B\u001bC\u0085D${'x'.repeat(400)}` })], '');
		expect(odd.subject).not.toMatch(/\p{Cc}/u);
		expect(odd.subject.length).toBeLessThanOrEqual(150);
		expect(escapeHtml('<a href="x">')).toBe('&lt;a href=&quot;x&quot;&gt;');
	});

	it('refuses an email about nothing', () => {
		expect(() => renderEmail([], '')).toThrow();
	});
});
