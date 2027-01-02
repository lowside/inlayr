// The CI step that lets a documentation-only PR skip the browser suite, run as
// written in ci.yml against real merge commits.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const script = ci.match(/- id: docs\n(?:.*\n)*?\s+run: \|\n((?: {10}.*\n)+)/)![1].replace(/^ {10}/gm, '');

const root = mkdtempSync(join(tmpdir(), 'ci-docs-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.invalid',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.invalid',
};
let repos = 0;

function write(repo: string, paths: string[], text: string) {
  for (const path of paths) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
}

/** HEAD is the PR merged into a base that has moved on, as Actions checks it out. */
function merged(change: (repo: string) => void) {
  const repo = join(root, String(++repos));
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, env, stdio: 'pipe' });
  git('init', '-b', 'base');
  write(repo, ['src/app.ts', 'src/old.ts', 'README.md'], 'one\n');
  git('add', '-A');
  git('commit', '-m', 'base');
  git('checkout', '-b', 'pr');
  change(repo);
  git('add', '-A');
  git('commit', '--allow-empty', '-m', 'pr');
  git('checkout', 'base');
  write(repo, ['src/base-moved.ts'], 'two\n');
  git('add', '-A');
  git('commit', '-m', 'base moved');
  git('merge', '--no-ff', '-m', 'merge', 'pr');
  return repo;
}

function skips(repo: string) {
  const output = join(root, `output-${++repos}`);
  writeFileSync(output, '');
  // `bash -e` is what Actions runs a `run` block with.
  execFileSync('bash', ['-e', '-c', script], {
    cwd: repo, env: { ...env, RUNNER_TEMP: root, GITHUB_OUTPUT: output }, stdio: 'pipe',
  });
  return readFileSync(output, 'utf8').includes('only=true');
}

const adds = (...paths: string[]) => merged(repo => write(repo, paths, 'new\n'));
const many = Array.from({ length: 150 }, (_, i) => `docs/notes/${i}.md`);

describe('ci.yml documentation-only skip', () => {
  it('skips for markdown anywhere and images under docs/', () => {
    expect(skips(adds('README.md', '.agents/x.md', 'docs/a.png', 'docs/b/c.svg', 'docs/d.jpeg'))).toBe(true);
    expect(skips(adds(...many, 'docs/a b.md', 'docs/é "q".md'))).toBe(true);
    expect(skips(merged(repo => rmSync(join(repo, 'README.md'))))).toBe(true);
  });

  it.each([
    ['one code file among many docs', [...many, 'src/new.ts']],
    ['an image outside docs/', ['public/icon.png']],
    ['a non-image under docs/', ['docs/tool.js']],
    ['an upper-case extension', ['notes.MD']],
    ['a name that only contains .md', ['src/readme.md.ts']],
    ['a newline that fakes two documentation names', ['public/a.md\ndocs/b.png']],
  ])('runs for %s', (_, paths) => {
    expect(skips(adds(...paths))).toBe(false);
  });

  it('runs for a deleted code file', () => {
    expect(skips(merged(repo => rmSync(join(repo, 'src/old.ts'))))).toBe(false);
  });

  it('runs for code renamed to markdown', () => {
    expect(skips(merged(repo => renameSync(join(repo, 'src/old.ts'), join(repo, 'src/old.md'))))).toBe(false);
  });

  it('runs when there is no list to trust', () => {
    expect(skips(merged(() => {}))).toBe(false); // empty diff
    const plain = adds('docs/a.md');
    execFileSync('git', ['checkout', 'pr'], { cwd: plain, env, stdio: 'pipe' });
    expect(skips(plain)).toBe(false); // not a merge commit
    expect(skips(root)).toBe(false); // git fails
  });
});
