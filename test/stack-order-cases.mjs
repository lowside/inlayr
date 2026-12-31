import { describe, expect, it } from 'vitest';
import { checkOrder } from '../scripts/stack-order.mjs';

function pull(number, head, base, previous = []) {
  return {
    number, headRefName: head, headRefOid: `head-${number}`, baseRefName: base,
    state: 'OPEN', isCrossRepository: false, mergeCommit: null,
    timelineItems: { pageInfo: { hasNextPage: false }, nodes: previous.map(previousRefName => ({ previousRefName })) },
  };
}

function fixture() {
  const root = pull(45, 'lowside/pub/05-lifecycle', 'staging');
  const middle = pull(46, 'lowside/pub/06-usability', 'staging', [root.headRefName]);
  const top = pull(47, 'lowside/pub/07-dimensions', 'staging', [middle.headRefName]);
  const pulls = [root, middle, top];
  const staging = new Set();
  function merge(pr) {
    pr.state = 'MERGED';
    pr.mergeCommit = { oid: `squash-${pr.number}` };
    staging.add(pr.mergeCommit.oid);
  }
  function event(pr) {
    return { pull_request: { number: pr.number, head: { sha: pr.headRefOid, ref: pr.headRefName },
      base: { ref: pr.baseRefName, sha: 'tested' } } };
  }
  function run(pr, context = 'stack-order', payload = event(pr)) {
    return checkOrder({
      pull: n => pulls.find(p => p.number === n),
      parents: branch => pulls.filter(p => p.headRefName === branch),
      includes: (base, sha) => base === 'tested' && staging.has(sha),
    }, payload, context);
  }
  return { root, middle, top, pulls, merge, event, run };
}

describe('stack order', () => {
  it('allows unrelated PRs, forks and the bottom layer without relying on a naming pattern', () => {
    const { root, pulls, run } = fixture();
    const other = pull(44, 'lowside/pub/04-slicers', 'staging');
    other.isCrossRepository = true;
    pulls.push(other);
    expect(run(other)).toContain('0 parent');
    expect(run(root)).toContain('0 parent');
  });

  it('rejects merges into either parent even after it lands; permits only scoped maintenance', () => {
    const { root, middle, top, merge, pulls, run } = fixture();
    middle.baseRefName = root.headRefName;
    top.baseRefName = middle.headRefName;
    for (const child of [middle, top]) expect(() => run(child, 'stack-fixup')).toThrow(/Review only/);
    merge(root);
    expect(() => run(middle, 'stack-fixup')).toThrow(/retarget/);
    const fix = pull(52, `stack-fix/${middle.headRefName}`, middle.headRefName);
    pulls.push(fix);
    expect(run(fix, 'stack-fixup')).toContain('maintenance');
    fix.isCrossRepository = true;
    expect(() => run(fix, 'stack-fixup')).toThrow(/Review only/);
    fix.isCrossRepository = false;
    fix.baseRefName = root.headRefName;
    expect(() => run(fix, 'stack-fixup')).toThrow(/Review only/);
  });

  it('unblocks #46 then #47 on tested squash results, not parent head ancestry', () => {
    const { root, middle, top, merge, run } = fixture();
    expect(() => run(middle)).toThrow(/#45/);
    merge(root);
    expect(run(middle)).toContain('1 parent');
    expect(() => run(top)).toThrow(/#46/);
    merge(middle);
    expect(run(top)).toContain('2 parent');
  });

  it('follows all past bases after multiple edits, including the edit not yet in the timeline', () => {
    const { root, middle, top, event, run, merge } = fixture();
    merge(root);
    top.timelineItems.nodes = [{ previousRefName: root.headRefName }, { previousRefName: 'staging' }];
    const payload = event(top);
    payload.changes = { base: { ref: { from: middle.headRefName } } };
    expect(() => run(top, 'stack-order', payload)).toThrow(/#46/);
  });

  it('fails closed for a missing, ambiguous, fork-only or closed parent and an incomplete timeline', () => {
    const { root, middle, pulls, merge, run } = fixture();
    root.state = 'CLOSED';
    expect(() => run(middle)).toThrow(/#45/);
    merge(root);
    root.baseRefName = 'other';
    expect(() => run(middle)).toThrow(/#45/);
    root.baseRefName = 'staging';
    root.isCrossRepository = true;
    expect(() => run(middle)).toThrow(/Missing/);
    const duplicate = pull(51, root.headRefName, 'staging');
    pulls.push(duplicate);
    root.isCrossRepository = false;
    expect(() => run(middle)).toThrow(/ambiguous/);
    duplicate.isCrossRepository = true;
    expect(run(middle)).toContain('1 parent');
    middle.timelineItems.pageInfo.hasNextPage = true;
    expect(() => run(middle)).toThrow(/Too many/);
  });

  it('does not accept a stale tested base, an old head, a retarget or a closed child on retry', () => {
    const { root, middle, event, run, merge } = fixture();
    const old = event(middle);
    merge(root);
    old.pull_request.base.sha = 'before-merge';
    expect(() => run(middle, 'stack-order', old)).toThrow(/predates/);
    const payload = event(middle);
    middle.headRefOid = 'updated';
    expect(() => run(middle, 'stack-order', payload)).toThrow(/Stale/);
    expect(run(middle)).toContain('1 parent');
    const updated = event(middle);
    middle.baseRefName = root.headRefName;
    expect(() => run(middle, 'stack-order', updated)).toThrow(/Stale/);
    middle.state = 'CLOSED';
    expect(() => run(middle)).toThrow(/Stale/);
  });

  it('gives next its own context and never swaps it with staging', () => {
    const { root, run } = fixture();
    expect(() => run(root, 'next-order')).toThrow(/Unexpected/);
    root.baseRefName = 'next';
    expect(run(root, 'next-order')).toContain('0 parent(s) on next');
    expect(() => run(root, 'stack-order')).toThrow(/Unexpected/);
    expect(() => run(root, 'release-order')).toThrow(/Only staging/);
  });

  it('does not treat next as a missing parent, for retargeted or batch PRs', () => {
    const { root, pulls, event, run } = fixture();
    root.timelineItems.nodes = [{ previousRefName: 'next' }];
    const payload = event(root);
    payload.changes = { base: { ref: { from: 'next' } } };
    expect(run(root, 'stack-order', payload)).toContain('0 parent');
    const batch = pull(60, 'next', 'staging');
    pulls.push(batch);
    expect(run(batch)).toContain('0 parent');
  });

  it('holds stacked children of next to the same parent rules', () => {
    const { root, middle, merge, run } = fixture();
    middle.baseRefName = 'next';
    expect(() => run(middle, 'next-order')).toThrow(/#45/);
    merge(root);
    root.baseRefName = 'next';
    expect(run(middle, 'next-order')).toContain('1 parent');
  });

  it('accepts a parent merged into next on staging only once its merge result is there', () => {
    const { root, middle, merge, run } = fixture();
    root.state = 'MERGED';
    root.baseRefName = 'next';
    root.mergeCommit = { oid: 'squash-45' };
    expect(() => run(middle)).toThrow(/predates parent #45/);
    merge(root);
    expect(run(middle)).toContain('1 parent');
  });

  it('keeps release checks separate and refuses a child redirected to main', () => {
    const { top, run } = fixture();
    top.baseRefName = 'main';
    expect(() => run(top, 'release-order')).toThrow(/Only staging/);
    top.headRefName = 'staging';
    expect(run(top, 'release-order')).toContain('Release');
    top.isCrossRepository = true;
    expect(() => run(top, 'release-order')).toThrow(/Only staging/);
  });
});
