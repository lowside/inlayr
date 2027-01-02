import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Use the PR timeline, not a mutable body, label, or the latest base alone.
// A deleted branch still has a headRefName on its merged PR.
const fields = `number state baseRefName headRefName headRefOid isCrossRepository
  mergeCommit { oid }
  timelineItems(itemTypes: BASE_REF_CHANGED_EVENT, first: 100) {
    pageInfo { hasNextPage }
    nodes { ... on BaseRefChangedEvent { previousRefName } }
  }`;

function complete(connection) {
  if (connection.pageInfo.hasNextPage) throw Error('Too many PRs or retargets to establish stack order');
  return connection.nodes;
}

function github(repository) {
  const [owner, repo] = repository.split('/');
  function api(...args) {
    return JSON.parse(execFileSync('gh', ['api', ...args], { encoding: 'utf8' }));
  }
  function query(variable, selection, ...args) {
    const result = api('graphql', '-f', `query=query($owner:String!, $repo:String!, ${variable}) {
      repository(owner:$owner, name:$repo) { ${selection} }
    }`, '-f', `owner=${owner}`, '-f', `repo=${repo}`, ...args);
    if (result.errors) throw Error('Cannot read pull request history');
    return result.data.repository;
  }
  return {
    pull(number) {
      return query('$number:Int!', `pullRequest(number:$number) { ${fields} }`, '-F', `number=${number}`).pullRequest;
    },
    parents(branch) {
      const result = query('$branch:String!', `pullRequests(headRefName:$branch, first:100) {
        pageInfo { hasNextPage } nodes { ${fields} }
      }`, '-f', `branch=${branch}`);
      return complete(result.pullRequests);
    },
    includes(base, commit) {
      if (base === commit) return true;
      return api(`repos/${repository}/compare/${commit}...${base}?per_page=1`, '--jq', '{status}').status === 'ahead';
    },
  };
}

export function checkOrder(api, event, context) {
  const { number, base, head } = event.pull_request;
  const current = api.pull(number);
  if (current.state !== 'OPEN' || current.headRefOid !== head.sha ||
      current.headRefName !== head.ref || current.baseRefName !== base.ref)
    throw Error('Stale run: PR state, head or base changed');

  if (context === 'release-order') {
    if (base.ref !== 'main' || current.isCrossRepository || head.ref !== 'staging')
      throw Error('Only staging releases may target main');
    return 'Release from staging';
  }
  if (context === 'stack-fixup') {
    if (current.isCrossRepository || head.ref !== `stack-fix/${base.ref}`)
      throw Error('Review only: land the parent in staging or next first, then retarget this PR there');
    return 'Parent maintenance PR';
  }
  const integration = { 'stack-order': 'staging', 'next-order': 'next' }[context];
  if (base.ref !== integration) throw Error('Unexpected order check for this base');

  // An edit can arrive before its timeline item is visible. Include both.
  const bases = new Set();
  function remember(branch) {
    if (branch !== 'staging' && branch !== 'next' && branch !== 'main') bases.add(branch);
  }
  function history(pr) {
    for (const change of complete(pr.timelineItems)) remember(change.previousRefName);
  }
  if (event.changes?.base?.ref) remember(event.changes.base.ref.from);
  history(current);
  // Follow every level, even when a child skipped several bases in one edit.
  for (const branch of bases) {
    const matches = api.parents(branch).filter(pr => !pr.isCrossRepository && pr.headRefName === branch);
    if (matches.length !== 1) throw Error('Missing or ambiguous parent PR; use unique stack branch names');
    const [parent] = matches;
    if (parent.state !== 'MERGED' || !['staging', 'next'].includes(parent.baseRefName) || !parent.mergeCommit?.oid)
      throw Error(`Parent #${parent.number} has not merged into staging or next`);
    // Test the actual merge result, not the original head (squash/rebase). This
    // also proves a parent merged into the other integration branch arrived here.
    if (!api.includes(base.sha, parent.mergeCommit.oid))
      throw Error(`Tested base predates parent #${parent.number}; start fresh CI once ${base.ref} has it`);
    history(parent);
  }
  return `Verified ${bases.size} parent(s) on ${base.ref}`;
}

if (process.env.STACK_EVENT) {
  const event = JSON.parse(readFileSync(process.env.STACK_EVENT, 'utf8'));
  console.log(checkOrder(github(process.env.GITHUB_REPOSITORY), event, process.env.STACK_CONTEXT));
}
