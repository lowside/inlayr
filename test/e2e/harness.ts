/**
 * Browser harness for the end-to-end specs.
 *
 * Starts the real app on a real port and drives it through the page's own test
 * hook, so a click targets a named point on a face rather than a guessed pixel.
 * Playwright's Chromium is used with the cached headless shell when present, so
 * no download is needed on a machine that already ran Playwright.
 */

import { createServer, type ViteDevServer } from 'vite';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildDefines } from '../../vite.define';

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

export async function startHarness(): Promise<Harness> {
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
  const context: BrowserContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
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
