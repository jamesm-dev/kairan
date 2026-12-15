import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
	testDir: 'tests',
	testMatch: '**/*.e2e.ts',
	forbidOnly: !!process.env.CI,
	reporter: [['list'], ['junit', { outputFile: 'reports/playwright.xml' }]],
	use: { baseURL: `http://localhost:${PORT}` },
	// Two phones, because Safari and Chrome differ, and one laptop.
	projects: [
		{ name: 'iphone', use: devices['iPhone 15'] },
		{ name: 'android', use: devices['Pixel 7'] },
		{ name: 'laptop', use: devices['Desktop Chrome'] }
	],
	// The built app, on a database that lives and dies with it. `--mode test` keeps that database in
	// the build (vite.config.ts).
	webServer: {
		command: `pnpm exec vite build --mode test && pnpm exec vite preview --port ${PORT} --strictPort`,
		url: `http://localhost:${PORT}/health`,
		env: { DATABASE_URL: 'memory://' },
		timeout: 180_000
	}
});
