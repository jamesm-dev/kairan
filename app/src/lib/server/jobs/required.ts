/** A setting the Netlify functions cannot work without. The message names it and never its value. */
export function required(name: string): string {
	const value = process.env[name]?.trim();
	if (!value) throw new Error(`${name} is not set.`);
	return value;
}
