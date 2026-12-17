import { defineConfig, devices } from '@playwright/test';

/**
 * Each browser has a server and a database of its own, on the one build. They used to share one, and
 * so one address and one sign-in limit (LOOKUPS_PER_WINDOW, 100 email lookups in 15 minutes): the run
 * came to use nearly all of it, and any new test that made an account tipped it over. Tests written
 * when they shared one still make their own names, which does no harm. 4174 is `pnpm perf`'s.
 */
const PORTS = { iphone: 4173, android: 4175, laptop: 4176 } as const;
const at = (port: number) => `http://localhost:${port}`;

// The built app, on a database that lives and dies with it. `--mode test` keeps that database in the
// build (vite.config.ts). The /management dashboard reads the contract's fixture plan and keeps its
// board in memory, so a test never touches the project's real .management/board.db.
const env = {
	DATABASE_URL: 'memory://',
	MANAGEMENT_STATE: '../.management/contract/fixtures/plan.json',
	MANAGEMENT_DB: ':memory:'
};

/**
 * One more server on the build the first one made. Project servers start after the first is up. Vite
 * refuses a second preview of one project unless told: here it is meant.
 */
const another = (port: number) => ({
	command: `pnpm exec vite preview --port ${port} --strictPort --bypass-lock`,
	url: `${at(port)}/health`,
	env,
	timeout: 60_000
});

export default defineConfig({
	testDir: 'tests',
	testMatch: '**/*.e2e.ts',
	// A forgotten test.only would run that one test and pass. The checks run only at push, on any
	// computer, with no CI setting (ADR-0025): refuse it everywhere. To run one test, name its line.
	forbidOnly: true,
	// More than four browsers at once swamps a busy laptop, and the tests then fail for want of time
	// rather than for a fault.
	workers: 4,
	reporter: [['list'], ['junit', { outputFile: 'reports/playwright.xml' }]],
	use: { baseURL: at(PORTS.iphone) },
	// Two phones, because Safari and Chrome differ, and one laptop.
	projects: [
		{ name: 'iphone', use: { ...devices['iPhone 15'], baseURL: at(PORTS.iphone) } },
		{
			name: 'android',
			use: { ...devices['Pixel 7'], baseURL: at(PORTS.android) },
			webServer: another(PORTS.android)
		},
		{
			name: 'laptop',
			use: { ...devices['Desktop Chrome'], baseURL: at(PORTS.laptop) },
			webServer: another(PORTS.laptop)
		}
	],
	// The build, and the iPhone's server on it. It starts first, whichever projects run.
	webServer: {
		command: `pnpm exec vite build --mode test && pnpm exec vite preview --port ${PORTS.iphone} --strictPort`,
		url: `${at(PORTS.iphone)}/health`,
		env,
		timeout: 180_000
	}
});
