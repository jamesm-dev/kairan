/**
 * The YAML frontmatter Kairan writes at the top of a downloaded document. Every value is a JSON
 * string and every list a JSON array on one line: JSON is valid YAML, so quoting never goes wrong
 * whatever a title holds (colons, quotes, `#`, line breaks).
 */

export type FrontmatterInput = {
	title: string;
	/** Names of the departments the document is in, as people wrote them. */
	departments: string[];
	/** When the official text last changed, as an ISO date or timestamp. */
	updated: string;
	/** A link back to the document in Kairan. */
	url: string;
};

/** A department name as an Obsidian tag part: no spaces; only letters with their marks, digits, `_` and `-`. */
export function tagSlug(name: string): string {
	const slug = name
		.normalize('NFC')
		.toLowerCase()
		.replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '-')
		.replace(/-{2,}/g, '-')
		.replace(/^-+|-+$/g, '');
	if (slug === '') return 'unnamed';
	// Obsidian does not treat an all-digit tag as a tag.
	return /^[\p{N}_-]+$/u.test(slug) ? `d-${slug}` : slug;
}

/** The tag for a department: `department/<slug>`. */
export function departmentTag(name: string): string {
	return `department/${tagSlug(name)}`;
}

/** A JSON string that YAML also reads exactly: the line separators JSON allows are escaped. */
export function yamlString(value: string): string {
	return JSON.stringify(
		value.replace(
			/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
			'\ufffd'
		)
	)
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029')
		.replace(
			/[\u007f-\u009f\ufffe\uffff]/g,
			(c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')
		);
}

function yamlList(values: string[]): string {
	return `[${values.map(yamlString).join(', ')}]`;
}

/** The frontmatter block, ending with a newline. Put the Markdown body straight after it. */
export function frontmatter(input: FrontmatterInput): string {
	const tags = [...new Set(input.departments.map(departmentTag))];
	return [
		'---',
		`title: ${yamlString(input.title)}`,
		`departments: ${yamlList(input.departments)}`,
		`tags: ${yamlList(tags)}`,
		`updated: ${yamlString(input.updated)}`,
		`kairan: ${yamlString(input.url)}`,
		'---',
		''
	].join('\n');
}
