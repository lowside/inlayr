/**
 * Build-time constants shared by the production config and the e2e harness.
 *
 * The end-to-end specs start their own Vite server with `configFile: false`, so
 * these defines must be supplied there too or the app throws on an undefined
 * identifier before it renders anything.
 */

import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';

/** Short git SHA; falls back to the Cloudflare Pages commit env, then 'dev'. */
export function gitSha(): string {
  const cf = process.env['CF_PAGES_COMMIT_SHA'];
  if (cf) return cf.slice(0, 7);
  try {
    return execSync('git rev-parse --short HEAD', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'dev';
  }
}

export function appVersion(): string {
  const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { version: string };
  return pkg.version;
}

/** The `define` map injected into the bundle. */
export function buildDefines(): Record<string, string | boolean> {
  return {
    __APP_VERSION__: JSON.stringify(appVersion()),
    __GIT_SHA__: JSON.stringify(gitSha()),
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
    // Set VITE_SHOW_SOURCE_LINK=true in Cloudflare Pages env when the repo goes public (AGPL §13).
    SHOW_SOURCE_LINK: process.env['VITE_SHOW_SOURCE_LINK'] === 'true',
  };
}
