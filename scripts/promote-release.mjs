// Runs only from a merged main commit. All PR and artifact data is treated as data.
const stableVersion = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function compareVersions(a, b) {
  const left = stableVersion.exec(a);
  const right = stableVersion.exec(b);
  if (!left || !right) throw new Error('Stable release tags must be vMAJOR.MINOR.PATCH');
  for (let i = 1; i <= 3; i++) {
    const x = BigInt(left[i]);
    const y = BigInt(right[i]);
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

export async function promote(api, sha, repository) {
  const pulls = await api.pages(`/commits/${sha}/pulls`);
  const matches = pulls.filter(pr => pr.merged_at && pr.merge_commit_sha === sha &&
    pr.base.ref === 'main' && pr.head.ref === 'staging' &&
    pr.base.repo?.full_name === repository && pr.head.repo?.full_name === repository);
  if (!matches.length) return 'Not a merged staging-to-main PR';
  if (matches.length !== 1) throw new Error('Ambiguous release PR');

  const commit = await api.get(`/git/commits/${sha}`);
  if (commit.parents.length !== 2 || commit.parents[1].sha !== matches[0].head.sha)
    throw new Error('Release PR must use a merge commit with the recorded staging head');
  const head = commit.parents[1].sha;
  const taggedCommit = await api.get(`/git/commits/${head}`);
  if (taggedCommit.tree.sha !== commit.tree.sha)
    throw new Error('Merged tree differs from release commit');

  const workflow = await api.get('/actions/workflows/release.yml');
  const intents = [];
  for (const intent of ['stable', 'prerelease']) {
    const artifacts = await api.pages(`/actions/artifacts?name=release-intent-${intent}-${head}`);
    for (const artifact of artifacts) {
      if (artifact.expired || artifact.name !== `release-intent-${intent}-${head}`) continue;
      const run = await api.get(`/actions/runs/${artifact.workflow_run.id}`);
      if (run.workflow_id === workflow.id && run.event === 'workflow_dispatch' &&
          run.head_branch === 'staging' && taggedCommit.parents.length === 1 &&
          run.head_sha === taggedCommit.parents[0].sha &&
          (run.status !== 'completed' || run.conclusion === 'success')) intents.push(intent);
    }
  }
  if (!intents.length || new Set(intents).size !== 1)
    throw new Error('Missing or conflicting trusted release intent');
  const file = await api.get(`/contents/package.json?ref=${head}`);
  const version = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')).version;
  if (typeof version !== 'string' || !/^[0-9A-Za-z.+-]+$/.test(version))
    throw new Error('Invalid package version');
  const tag = `v${version}`;
  const ref = await api.get(`/git/ref/tags/${encodeURIComponent(tag)}`);
  if (ref.object.type !== 'commit' || ref.object.sha !== head)
    throw new Error('Release tag does not point to the merged staging head');
  const release = await api.get(`/releases/tags/${encodeURIComponent(tag)}`);
  if (release.tag_name !== tag || release.draft) throw new Error('Release is missing or a draft');
  if (intents[0] === 'prerelease') return 'Intentional prerelease';
  if (!stableVersion.test(tag)) throw new Error('Stable release tags must be vMAJOR.MINOR.PATCH');

  const latest = await api.getOptional('/releases/latest');
  const makeLatest = !latest || compareVersions(tag, latest.tag_name) > 0;
  if (!release.prerelease && !makeLatest) return 'Already stable';
  if (!release.prerelease && latest?.id === release.id) return 'Already latest';
  await api.patch(`/releases/${release.id}`, { prerelease: false, make_latest: makeLatest ? 'true' : 'false' });
  return makeLatest ? 'Promoted and made latest' : 'Promoted without changing latest';
}

export function githubApi(repository, token) {
  const base = `https://api.github.com/repos/${repository}`;
  async function request(path, options = {}, optional = false) {
    const response = await fetch(base + path, {
      ...options,
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    });
    if (optional && response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub API ${path}: ${response.status} ${await response.text()}`);
    return response.json();
  }
  return {
    get: path => request(path),
    getOptional: path => request(path, {}, true),
    patch: (path, body) => request(path, { method: 'PATCH', body: JSON.stringify(body) }),
    async pages(path) {
      const all = [];
      for (let page = 1; ; page++) {
        const data = await request(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
        const items = Array.isArray(data) ? data : data.artifacts;
        all.push(...items);
        if (items.length < 100) return all;
      }
    },
  };
}

if (process.env.PROMOTION_SHA) {
  promote(githubApi(process.env.GITHUB_REPOSITORY, process.env.GH_TOKEN), process.env.PROMOTION_SHA, process.env.GITHUB_REPOSITORY)
    .then(message => console.log(message))
    .catch(error => { console.error(error); process.exitCode = 1; });
}
