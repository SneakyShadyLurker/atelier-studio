import { existsSync } from 'node:fs';
import { defineConfig, devices, firefox } from '@playwright/test';

// Firefox joins the anchor lane whenever its build is installed. When it is
// not, say so once per run instead of failing to launch it, so a missing
// engine is a recorded verification gap rather than a silent skip.
const firefoxInstalled = existsSync(firefox.executablePath());
// The dev server port. Another project's Vite on 5173 would otherwise be
// reused (`reuseExistingServer`) and every spec would run against the wrong
// app; parallel checkouts each need their own port too.
const port = Number(process.env.ATELIER_E2E_PORT ?? 5173);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`ATELIER_E2E_PORT must be a TCP port, got "${String(process.env.ATELIER_E2E_PORT)}"`);
}
const origin = `http://localhost:${String(port)}`;
if (!firefoxInstalled) {
  console.warn(`[playwright] Firefox is not installed (${firefox.executablePath()}): the firefox-anchors project is unavailable, so native-anchors.spec.ts runs without Firefox this time.`);
}

// Real-browser lane. happy-dom (the unit-test substrate) implements neither the
// top layer nor light dismiss — `dialog.matches(':modal')` is false and
// `showPopover` is undefined there — so behaviour we hand to the platform can
// only be regression-tested here.
export default defineConfig({
  testDir: './e2e',
  // Deliberately serial. These specs assert frame-accurate scroll behaviour —
  // where a follow lands, whether a row shifts — and eight browsers competing
  // for CPU perturbs exactly the thing under test, producing failures that say
  // nothing about the product. Keep the geometry lane deterministic.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? 'line' : [['list']],
  use: {
    baseURL: origin,
    trace: {
      mode: 'retain-on-failure',
      snapshots: { dom: true, aria: true, screen: true },
    },
  },
  projects: [
    { name: 'chromium', testIgnore: '**/zoetrope/**', use: { ...devices['Desktop Chrome'] } },
    { name: 'zoetrope', testDir: './e2e/zoetrope', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit-zoetrope', testDir: './e2e/zoetrope', use: { ...devices['Desktop Safari'], trace: 'on' } },
    { name: 'webkit-ui', use: { ...devices['Desktop Safari'] }, testMatch: '**/ui-polish.spec.ts' },
    // Motion (reduced-motion collapse, overlay exits, the view stage's
    // <ViewTransition>) is resolved by each engine's animation and view
    // transition implementation, so it runs on WebKit too.
    { name: 'webkit-motion', use: { ...devices['Desktop Safari'] }, testMatch: '**/motion.spec.ts' },
    { name: 'webkit-composer', use: { ...devices['Desktop Safari'] }, testMatch: ['**/composer-typing.spec.ts', '**/phone-reload.spec.ts'] },
    // The plate's etching paints through CSS `mask` / `-webkit-mask`, which
    // each engine resolves itself.
    { name: 'webkit-plate', use: { ...devices['Desktop Safari'] }, testMatch: '**/plate.spec.ts' },
    // The template and list reviews' marks (box-decoration-break),
    // scrollIntoView and focus hand-off are resolved per engine.
    { name: 'webkit-rework', use: { ...devices['Desktop Safari'] }, testMatch: ['**/template-rework-review.spec.ts', '**/list-draft-review.spec.ts'] },
    // Native CSS anchor positioning and popovers are resolved by each engine
    // independently, so their behaviour lane runs on every installed one.
    // Unrelated specs and pixel baselines stay Chromium-only.
    ...(firefoxInstalled
      ? [{ name: 'firefox-anchors', use: { ...devices['Desktop Firefox'] }, testMatch: '**/native-anchors.spec.ts' }]
      : []),
    { name: 'webkit-anchors', use: { ...devices['Desktop Safari'] }, testMatch: '**/native-anchors.spec.ts' },
  ],
  // The overlay harness (e2e/harness/) is a dev-server-only entry, so the specs
  // need Vite running — not a built bundle. No API is involved. Vite 8.4 refuses
  // a second dev process for the same project, so the harness opts out with
  // `--bypass-lock` because `ATELIER_E2E_PORT` exists to run the specs next to
  // another dev server of this checkout.
  webServer: {
    command: `bun run dev -- --port ${String(port)} --strictPort --bypass-lock`,
    url: `${origin}/e2e/harness/index.html`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
