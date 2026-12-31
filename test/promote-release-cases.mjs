import { describe, expect, it } from 'vitest';
import { promote } from '../scripts/promote-release.mjs';

function fixture() {
  const state = {
    sha: 'merge', head: 'head', parent: 'parent', tree: 'tree', intent: 'stable',
    version: '1.2.3', latest: { id: 1, tag_name: 'v1.2.2' }, prerelease: true,
    pr: { merged_at: 'now', merge_commit_sha: 'merge', base: { ref: 'main', repo: { full_name: 'owner/repo' } },
      head: { ref: 'staging', sha: 'head', repo: { full_name: 'owner/repo' } } },
    run: { workflow_id: 42, event: 'workflow_dispatch', head_branch: 'staging', head_sha: 'parent', status: 'completed', conclusion: 'success' },
    patches: [],
  };
  const api = {
    async pages(path) {
      if (path.startsWith('/commits/')) return state.pr ? [state.pr] : [];
      return path.includes(`name=release-intent-${state.intent}-${state.head}`)
        ? [{ name: `release-intent-${state.intent}-${state.head}`, expired: false, workflow_run: { id: 7 } }] : [];
    },
    async get(path) {
      if (path === '/git/commits/merge') return { parents: [{ sha: 'base' }, { sha: state.head }], tree: { sha: state.tree } };
      if (path === '/git/commits/head') return { parents: [{ sha: state.parent }], tree: { sha: 'tree' } };
      if (path === '/actions/workflows/release.yml') return { id: 42 };
      if (path === '/actions/runs/7') return state.run;
      if (path.startsWith('/contents/package.json')) return { content: Buffer.from(JSON.stringify({ version: state.version })).toString('base64') };
      if (path.startsWith('/git/ref/tags/')) return { object: { type: 'commit', sha: state.tagSha ?? state.head } };
      if (path.startsWith('/releases/tags/')) return { id: 2, tag_name: `v${state.version}`, draft: false, prerelease: state.prerelease };
      throw Error(`unexpected ${path}`);
    },
    async getOptional() { return state.latest; },
    async patch(path, body) { state.patches.push({ path, body }); state.prerelease = false; if (body.make_latest === 'true') state.latest = { id: 2, tag_name: `v${state.version}` }; },
  };
  return { state, run: () => promote(api, state.sha, 'owner/repo') };
}

describe('release promotion', () => {
  it('promotes a verified stable release and makes it latest, then retries without another write', async () => {
    const f = fixture();
    expect(await f.run()).toBe('Promoted and made latest');
    expect(f.state.patches).toEqual([{ path: '/releases/2', body: { prerelease: false, make_latest: 'true' } }]);
    expect(await f.run()).toBe('Already stable');
    expect(f.state.patches).toHaveLength(1);
  });
  it('promotes an older release without regressing latest', async () => {
    const f = fixture(); f.state.latest = { id: 3, tag_name: 'v1.10.0' };
    expect(await f.run()).toBe('Promoted without changing latest');
    expect(f.state.patches[0].body.make_latest).toBe('false');
    expect(await f.run()).toBe('Already stable');
  });
  it('makes the first stable release latest', async () => {
    const f = fixture(); f.state.latest = null;
    expect(await f.run()).toBe('Promoted and made latest');
    expect(f.state.patches[0].body.make_latest).toBe('true');
  });
  it('preserves intentional prereleases even when retried', async () => {
    const f = fixture(); f.state.intent = 'prerelease';
    expect(await f.run()).toBe('Intentional prerelease');
    expect(await f.run()).toBe('Intentional prerelease');
    expect(f.state.patches).toEqual([]);
  });
  it('ignores unrelated main pushes', async () => {
    const f = fixture(); f.state.pr = null;
    expect(await f.run()).toBe('Not a merged staging-to-main PR');
  });
  it.each([
    ['changed merge tree', f => { f.state.tree = 'other'; }, /tree differs/],
    ['wrong PR head', f => { f.state.pr.head.sha = 'other'; }, /merge commit/],
    ['moved tag', f => { f.state.tagSha = 'other'; }, /tag does not point/],
    ['untrusted workflow', f => { f.state.run.workflow_id = 99; }, /trusted release intent/],
    ['wrong run parent', f => { f.state.run.head_sha = 'other'; }, /trusted release intent/],
    ['failed release run', f => { f.state.run.conclusion = 'failure'; }, /trusted release intent/],
    ['missing intent', f => { f.state.intent = 'other'; }, /trusted release intent/],
    ['nonstable version', f => { f.state.version = '1.2.3-rc.1'; }, /Stable release tags/],
    ['unknown latest version', f => { f.state.latest.tag_name = 'custom'; }, /Stable release tags/],
  ])('refuses %s without writing', async (_name, mutate, error) => {
    const f = fixture(); mutate(f);
    await expect(f.run()).rejects.toThrow(error);
    expect(f.state.patches).toEqual([]);
  });
});
