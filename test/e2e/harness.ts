/**
 * Browser harness for the end-to-end specs.
 *
 * Starts the real app on a real port and drives it through the page's own test
 * hook, so a click targets a named point on a face rather than a guessed pixel.
 * Playwright's Chromium is used with the cached headless shell when present, so
 * no download is needed on a machine that already ran Playwright.
 */

import { createServer, type ViteDevServer } from 'vite';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildDefines } from '../../vite.define';

/** Opens a folded sidebar section by its heading, as a user would (spec 0012). */
export async function openSection(page: Page, id: 'filesSection' | 'facesSection' | 'settingsSection'): Promise<void> {
  const section = page.locator(`#${id}`);
  if (!(await section.evaluate((element) => (element as HTMLDetailsElement).open))) await section.locator(':scope > summary').click();
}

/** Presses By fill colour and waits until the groups are made: the work starts a frame after the click. */
export async function groupByFill(page: Page): Promise<void> {
  await page.click('#byColor');
  await page.locator('#byColor:not([aria-busy])').waitFor();
}

/** Real input prefixes, followed by a keyboard commit or cancellation. */
export async function editNumber(field: Locator, value: string, key: 'Enter' | 'Tab' | 'Escape' = 'Enter'): Promise<void> {
  await field.selectText();
  if (value) await field.pressSequentially(value);
  else await field.press('Backspace');
  await field.press(key);
}

export interface Harness {
  page: Page;
  /** Writes a file for an <input type=file> upload. */
  upload(selector: string, name: string, data: string | Uint8Array): Promise<void>;
  /** Screen point of (u, v) on the active face, in page coordinates. */
  pointOnFace(u: number, v: number): Promise<{ x: number; y: number }>;
  clickFacePoint(u: number, v: number): Promise<void>;
  text(selector: string): Promise<string>;
  /** Page errors and console errors observed during the run. */
  failures: string[];
  close(): Promise<void>;
}

export interface HarnessOptions {
  /**
   * Pre-set the persistent welcome-dialog opt-out before the app script runs, so
   * the first-run modal does not cover the page. Default true: only the welcome
   * and privacy specs are about that dialog. Pass false to see it.
   */
  welcomeDismissed?: boolean;
  /**
   * Seed the pre-0022 single-key flag (`welcomeDismissed = '1'`) instead of the
   * preferences object, for the migration read-precedence path.
   */
  legacyWelcomeDismissed?: boolean;
  hasTouch?: boolean;
}

export async function startHarness(options: HarnessOptions = {}): Promise<Harness> {
  const { welcomeDismissed = true, legacyWelcomeDismissed = false, hasTouch = false } = options;
  const dir = await mkdtemp(join(tmpdir(), 'inlayr-e2e-'));
  const server: ViteDevServer = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { host: '127.0.0.1', port: 0 },
    assetsInclude: ['**/*.wasm'],
    // The production config declares these; without them the app throws on the
    // first `__APP_VERSION__` read and nothing renders.
    define: buildDefines(),
  });
  await server.listen();
  const address = server.httpServer!.address();
  if (!address || typeof address === 'string') throw new Error('No test server address');
  const url = `http://127.0.0.1:${address.port}/`;

  const browser: Browser = await chromium.launch();
  const context: BrowserContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch });
  // A locator that never appears fails in 15 s, not Playwright's 30 s. Waits that
  // need longer (generation, export) pass their own timeout. Page loads keep 30 s.
  context.setDefaultTimeout(15_000);
  context.setDefaultNavigationTimeout(30_000);
  // addInitScript runs before the page's own scripts on every navigation, so the
  // stored document is already there when main.ts decides whether to open the
  // welcome. Seeding the preferences object is what the app itself writes
  // (spec 0022), not the legacy single-key flag it migrates from.
  if (legacyWelcomeDismissed) {
    await context.addInitScript(() => localStorage.setItem('welcomeDismissed', '1'));
  } else if (welcomeDismissed) {
    // Seed only an empty store, so a document the app wrote survives a reload.
    await context.addInitScript(() => {
      if (localStorage.getItem('inlayr.preferences') === null) {
        localStorage.setItem('inlayr.preferences', '{"version":1,"welcomeDismissed":true,"units":"metric"}');
      }
    });
  }
  const page = await context.newPage();
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(String(error)));
  page.on('console', (message) => { if (message.type() === 'error') failures.push(message.text()); });
  await page.goto(url);
  await page.waitForSelector('#view canvas');

  let uploads = 0;
  const harness: Harness = {
    page,
    failures,
    async upload(selector, name, data) {
      const path = join(dir, `${uploads++}-${name}`);
      await writeFile(path, typeof data === 'string' ? data : Buffer.from(data));
      await page.setInputFiles(selector, path);
    },
    async pointOnFace(u, v) {
      const point = await page.evaluate(([x, y]) => window.inlayr.faceScreenPoint(null, x, y), [u, v] as [number, number]);
      if (!point) throw new Error(`No screen point for face-plane (${u}, ${v})`);
      const rect = await page.evaluate(() => window.inlayr.canvasRect());
      return { x: rect.x + point.x, y: rect.y + point.y };
    },
    async clickFacePoint(u, v) {
      const { x, y } = await harness.pointOnFace(u, v);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.up();
      // Face picking runs on pointerup; give the preview a frame to settle.
      await page.waitForTimeout(120);
    },
    text: (selector) => page.locator(selector).innerText(),
    async close() {
      await context.close();
      await browser.close();
      await server.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
  return harness;
}
