/**
 * The companies a team's own AI key may come from (ADR-0022). Kairan will send text only to each one's
 * own address, written in the code, never to one a team gives: there is no box for an address. Adding
 * a company is a change here and in the database's check on `team_key.provider`.
 *
 * `starts` is how the company's keys begin, kept only where that is long established; the others are
 * checked for their shape alone, so that a real key is never refused on a guess.
 */
export const PROVIDERS = [
	{
		id: 'anthropic',
		name: 'Anthropic',
		label: 'Anthropic (Claude)',
		article: 'An',
		console: 'console.anthropic.com',
		starts: 'sk-ant-'
	},
	{
		id: 'openai',
		name: 'OpenAI',
		label: 'OpenAI',
		article: 'An',
		console: 'platform.openai.com',
		starts: 'sk-'
	},
	{
		id: 'google',
		name: 'Google',
		label: 'Google (Gemini)',
		article: 'A',
		console: 'aistudio.google.com',
		starts: 'AIza'
	},
	{
		id: 'mistral',
		name: 'Mistral',
		label: 'Mistral',
		article: 'A',
		console: 'console.mistral.ai',
		starts: null
	},
	{
		id: 'xai',
		name: 'xAI',
		label: 'xAI (Grok)',
		article: 'An',
		console: 'console.x.ai',
		starts: null
	},
	{
		id: 'deepseek',
		name: 'DeepSeek',
		label: 'DeepSeek',
		article: 'A',
		console: 'platform.deepseek.com',
		starts: null
	}
] as const;

export type Provider = (typeof PROVIDERS)[number];
export type ProviderId = Provider['id'];

export const providerOf = (id: unknown): Provider | undefined => PROVIDERS.find((p) => p.id === id);

/** "An OpenAI key", or "an OpenAI key" in the middle of a sentence. */
export const keyName = (p: Provider, start = true) =>
	`${start ? p.article : p.article.toLowerCase()} ${p.name} key`;
