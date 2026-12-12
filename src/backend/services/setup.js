/**
 * One-click setup (W-12): creates sample tickets so the app can be tried
 * on a fresh site, and reports what is configured.
 */
import { jira } from './jira.js';
import { store } from './store.js';
import { refreshBaseline } from './jobs.js';
import { demoTickets, DEMO_LABEL } from '../core/demoTickets.js';

export async function createDemoTickets(projectKey) {
  const meta = await jira.getCreateMeta(projectKey);
  const types = meta?.issueTypes || meta?.values || [];
  const type = types.find((t) => /^task$/i.test(t.name) && !t.subtask)
    || types.find((t) => /story/i.test(t.name) && !t.subtask)
    || types.find((t) => !t.subtask);
  if (!type) throw new Error(`No usable work type found in project ${projectKey}.`);

  const created = [];
  for (const ticket of demoTickets()) {
    const result = await jira.createIssue({
      project: { key: projectKey },
      issuetype: { id: type.id },
      summary: ticket.summary,
      description: ticket.description,
      labels: [DEMO_LABEL],
    });
    created.push({ key: result.key, summary: ticket.summary });
    await refreshBaseline(result.key).catch(() => {});
  }
  await store.saveMeta('demoTickets', { projectKey, created, at: new Date().toISOString() });
  return created;
}

export async function adminState() {
  const [projects, settings, demo] = await Promise.all([
    jira.searchProjects().then((r) => (r?.values || []).map((p) => ({ key: p.key, name: p.name, style: p.style }))),
    store.getSettings(),
    store.getMeta('demoTickets'),
  ]);
  return { projects, settings, demo: demo || null };
}
