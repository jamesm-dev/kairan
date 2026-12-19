import { defineConfig, devices } from '@playwright/test';

/**
 * Each browser has a server and a database of its own, on the one build. They used to share one, and
 * so one address and one sign-in limit (LOOKUPS_PER_WINDOW, 100 email lookups in 15 minutes): the run
 * came to use nearly all of it, and any new test that made an account tipped it over. Tests written
 * when they shared one still make their own names, which does no harm. 4174 is `pnpm perf`'s, and 4177 is
 * three-people.e2e.ts's own.
 */
const PORTS = { iphone: 4173, android: 4175, laptop: 4176, aiOff: 4178 } as const;
const at = (port: number) => `http://localhost:${port}`;

// The built app, on a database that lives and dies with it. `--mode test` keeps that database in the
// build (vite.config.ts). The /management dashboard reads the contract's fixture plan and keeps its
// board in memory, so a test never touches the project's real .management/board.db.
const env = {
	DATABASE_URL: 'memory://',
	MANAGEMENT_STATE: '../.management/contract/fixtures/plan.json',
	MANAGEMENT_DB: ':memory:',
	// Pinned, so a MEDIATOR or key in app/.env (which preview reads) can never make a test call a paid model.
	MEDIATOR: 'practice'
};

/**
 * One more server on the build the first one made. Project servers start after the first is up. Vite
 * refuses a second preview of one project unless told: here it is meant.
 */
const another = (port: number, more: Record<string, string> = {}) => ({
	command: `pnpm exec vite preview --port ${port} --strictPort --bypass-lock`,
	url: `${at(port)}/health`,
	env: { ...env, ...more },
	timeout: 120_000
});

/** Only ai-off.e2e.ts runs on the server that has the clash checker switched off; no other project runs it. */
const AI_OFF = '**/ai-off.e2e.ts';

export default defineConfig({
	testDir: 'tests',
	testMatch: '**/*.e2e.ts',
	// A forgotten test.only would run that one test and pass. The checks also run at push, on any
	// computer, with no CI setting (ADR-0025): refuse it everywhere. To run one test, name its line.
	forbidOnly: true,
	// More than four browsers at once swamps a busy laptop, and the tests then fail for want of time
	// rather than for a fault.
	workers: 4,
	reporter: [['list'], ['junit', { outputFile: 'reports/playwright.xml' }]],
	use: { baseURL: at(PORTS.iphone) },
	// Two phones, because Safari and Chrome differ, and one laptop.
	projects: [
		{
			name: 'iphone',
			use: { ...devices['iPhone 15'], baseURL: at(PORTS.iphone) },
			testIgnore: AI_OFF
		},
		{
			name: 'android',
			use: { ...devices['Pixel 7'], baseURL: at(PORTS.android) },
			webServer: another(PORTS.android),
			testIgnore: AI_OFF
		},
		{
			name: 'laptop',
			use: { ...devices['Desktop Chrome'], baseURL: at(PORTS.laptop) },
			webServer: another(PORTS.laptop),
			testIgnore: AI_OFF
		},
		// The clash checker is off (MEDIATOR=off): everything still works, and every change says it was not
		// checked (ADR-0031). A phone, on a server and a database of its own.
		{
			name: 'ai-off',
			use: { ...devices['iPhone 15'], baseURL: at(PORTS.aiOff) },
			testMatch: AI_OFF,
			webServer: another(PORTS.aiOff, { MEDIATOR: 'off' })
		}
	],
	// The build, and the iPhone's server on it. It starts first, whichever projects run.
	webServer: {
		command: `pnpm exec vite build --mode test && pnpm exec vite preview --port ${PORTS.iphone} --strictPort`,
		url: `${at(PORTS.iphone)}/health`,
		env,
		timeout: 300_000
	}
});
