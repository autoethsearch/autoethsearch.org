// Run from a scheduled Worker outside the application host. No API credentials.
export async function inspectPublicSite(read = fetch, now = Date.now()) {
  const [health, status] = await Promise.all(['/api/health', '/api/v1/status'].map(async path => {
    const response = await read('https://autoethsearch.org' + path, {
      signal: AbortSignal.timeout(10000), redirect: 'error', cache: 'no-store'
    });
    if (!response.ok) throw Error('Public API unavailable');
    return response.json();
  }));
  const ops = status.operations;
  if (!health.ok || !status.ok || !ops?.ready || !Array.isArray(ops.projects) ||
      !ops.projects.length || ops.projects.length !== health.projects) {
    throw Error('No consistent, ready catalog');
  }
  if (ops.incidents?.some(i => i.status === 'open')) throw Error('Open incident');
  for (const project of ops.projects) {
    if (project.state === 'paused') continue;
    const age = now - Date.parse(project.checkedAt);
    if (project.state !== 'current' || !(age >= -60000 && age <= 20 * 60000)) {
      throw Error('Source check stale or changed');
    }
  }
}

export default {
  async scheduled() {
    await inspectPublicSite();
  }
};
