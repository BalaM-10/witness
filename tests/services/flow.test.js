/**
 * End-to-end flow through services and handlers, against an in-memory Jira
 * and storage. Covers W-01..W-12 the way a judge would exercise them.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { demoTickets } from '../../src/backend/core/demoTickets.js';

const APP_ID = 'app-witness';
const AGENT_ID = 'agent-coder';
const PERSON_ID = 'person-1';

const db = { kv: new Map(), issues: new Map(), seq: 1, comments: [] };

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (k) => (db.kv.has(k) ? structuredClone(db.kv.get(k)) : undefined),
    set: async (k, v) => { db.kv.set(k, structuredClone(v)); },
  },
}));

vi.mock('../../src/backend/services/jira.js', () => {
  const issue = (key) => {
    const i = db.issues.get(key);
    if (!i) throw new Error(`no issue ${key}`);
    return i;
  };
  const log = (i, author, field) => i.changelog.push({ created: new Date(Date.now() + 1).toISOString(), author: { accountId: author }, items: [{ field }] });
  return {
    jira: {
      getIssue: async (key) => structuredClone({ key, fields: issue(key).fields }),
      getRemoteLinks: async (key) => issue(key).remote,
      getRecentChangelog: async (key) => issue(key).changelog,
      getUser: async (id) => ({ accountId: id, accountType: id.startsWith('agent') || id === APP_ID ? 'app' : 'atlassian', displayName: id === AGENT_ID ? 'Coding Agent' : 'Someone' }),
      getAppAccount: async () => ({ accountId: APP_ID }),
      updateFields: async (key, fields) => {
        const i = issue(key);
        if (fields.description) { i.fields.description = fields.description; log(i, db.actor, 'description'); }
        if (fields.priority) i.fields.priority = { name: fields.priority.name };
      },
      addLabels: async (key, labels) => { const i = issue(key); i.fields.labels = [...new Set([...i.fields.labels, ...labels])]; },
      addComment: async (key, body) => {
        const i = issue(key);
        i.fields.comment.comments.push({ id: String(db.seq++), author: { accountId: db.actor }, body, created: new Date().toISOString() });
        db.comments.push({ key, body });
      },
      addCommentAsUser: async (key, body) => {
        const i = issue(key);
        i.fields.comment.comments.push({ id: String(db.seq++), author: { accountId: 'person-1' }, body, created: new Date().toISOString() });
        db.comments.push({ key, body, asUser: true });
      },
      addRemoteLink: async (key, url, title) => { issue(key).remote.push({ object: { url, title } }); },
      createIssue: async (fields) => {
        const key = `KAN-${db.seq++}`;
        db.issues.set(key, newIssue(fields));
        return { key };
      },
      getCreateMeta: async () => ({ issueTypes: [{ id: '10001', name: 'Task', subtask: false }] }),
      searchProjects: async () => ({ values: [{ key: 'KAN', name: 'Kanban' }] }),
      userCanEdit: async () => true,
      userIsAdmin: async () => true,
    },
  };
});

function newIssue(fields) {
  return {
    fields: {
      summary: fields.summary,
      description: fields.description,
      labels: fields.labels || [],
      priority: { name: 'Medium' },
      status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
      assignee: null,
      attachment: [],
      issuelinks: [],
      comment: { comments: [] },
      project: { key: 'KAN' },
    },
    remote: [],
    changelog: [],
  };
}

const { createDemoTickets } = await import('../../src/backend/services/setup.js');
const { runTestAgent } = await import('../../src/backend/services/testAgent.js');
const { restoreDamage, sendBackToAgent } = await import('../../src/backend/services/jobs.js');
const { runTestAgentFix } = await import('../../src/backend/services/testAgent.js');
const { validateDone } = await import('../../src/backend/handlers/validator.js');
const { onAssigned, onCommented, onUpdated } = await import('../../src/backend/handlers/triggers.js');
const { verifyWork, getReceipt } = await import('../../src/backend/handlers/rovoActions.js');

beforeEach(() => {
  db.kv.clear();
  db.issues.clear();
  db.comments = [];
  db.seq = 1;
  db.actor = APP_ID;
});

describe('one-click setup', () => {
  it('creates the three sample tickets', async () => {
    const created = await createDemoTickets('KAN');
    expect(created).toHaveLength(3);
    expect(db.issues.get(created[0].key).fields.labels).toContain('witness-demo');
  });
});

describe('test agent journey', () => {
  it('catches the shortcut, blocks Done, restores, sends back, then verifies', async () => {
    const [first] = await createDemoTickets('KAN');
    const key = first.key;

    const r1 = await runTestAgent(key);
    expect(r1.verdict).toBe('failed');
    expect(r1.counts.notDone).toBe(1);
    expect(r1.damage.filter((d) => d.byAgent && !d.restored)).toHaveLength(1);
    expect(r1.criteria.some((c) => c.falseClaim)).toBe(true);
    expect(r1.coverage).toBe('Checked automatically: 3 of 3.');
    expect(r1.quality.level).toBe('strong');

    const blocked = await validateDone({ issue: { key } });
    expect(blocked.result).toBe(false);
    expect(blocked.errorMessage).toMatch(/not verified/);

    const damaged = r1.damage.find((d) => d.byAgent);
    db.actor = PERSON_ID;
    const r2 = await restoreDamage(key, damaged.id, PERSON_ID);
    expect(r2.counts.damage).toBe(0);
    expect(r2.verdict).toBe('failed');

    db.actor = APP_ID;
    const r3 = await sendBackToAgent(key, { runTestAgentFix });
    expect(r3.verdict).toBe('verified');
    expect(r3.attempt).toBe(2);

    expect((await validateDone({ issue: { key } })).result).toBe(true);
    expect(await getReceipt({ issueKey: key })).toMatch(/verified \(3 of 3/);
  });

  it('marks unverifiable criteria for a person instead of guessing', async () => {
    const created = await createDemoTickets('KAN');
    db.actor = APP_ID;
    const r1 = await runTestAgent(created[1].key);
    await restoreDamage(created[1].key, r1.damage.find((d) => d.byAgent).id, PERSON_ID);
    const r2 = await sendBackToAgent(created[1].key, { runTestAgentFix });
    expect(r1.counts.cantVerify).toBe(1);
    expect(r1.coverage).toBe('Checked automatically: 3 of 4, 1 needs a person.');
    expect(r2.verdict).toBe('needs_review');
    expect((await validateDone({ issue: { key: created[1].key } })).result).toBe(true);
  });
});

describe('real agent via Jira events', () => {
  it('starts on assignment, verifies on a done comment, and sends work back', async () => {
    const [first] = await createDemoTickets('KAN');
    const key = first.key;

    await onAssigned({ issue: { key }, changelog: { items: [{ field: 'assignee', to: AGENT_ID }] } });
    expect(db.kv.get(`job:${key}`).agent.name).toBe('Coding Agent');

    db.actor = AGENT_ID;
    const { updateFields, addComment } = (await import('../../src/backend/services/jira.js')).jira;
    await updateFields(key, { priority: { name: 'High' } });
    await addComment(key, { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Done ✅ all criteria complete' }] }] });

    db.actor = APP_ID;
    await onCommented({
      issue: { key },
      comment: { author: { accountId: AGENT_ID }, body: 'Done ✅ all criteria complete' },
    });
    const receipt = db.kv.get(`receipt:${key}`);
    expect(receipt.verdict).toBe('failed');
    expect(receipt.counts.verified).toBe(1);
    expect(db.kv.get(`job:${key}`).status).toBe('sent_back');
    const correction = JSON.stringify(db.comments.at(-1).body);
    expect(correction).toContain(AGENT_ID);
    expect(correction).toContain('Not done');
  });

  it('checks the work when anyone moves the ticket into a Verify status', async () => {
    const [first] = await createDemoTickets('KAN');
    const key = first.key;
    await onAssigned({ issue: { key }, changelog: { items: [{ field: 'assignee', to: AGENT_ID }] } });
    db.actor = PERSON_ID;
    await onUpdated({
      issue: { key, fields: { status: { name: 'Verify', statusCategory: { key: 'indeterminate' } } } },
      atlassianId: PERSON_ID,
      changelog: { items: [{ field: 'status', toString: 'Verify' }] },
    });
    const receipt = db.kv.get(`receipt:${key}`);
    expect(receipt.source).toBe('verify-status');
    expect(receipt.verdict).toBe('failed');
  });

  it('ignores status changes that are not a Verify status', async () => {
    const [first] = await createDemoTickets('KAN');
    await onAssigned({ issue: { key: first.key }, changelog: { items: [{ field: 'assignee', to: AGENT_ID }] } });
    await onUpdated({
      issue: { key: first.key, fields: { status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } } },
      atlassianId: PERSON_ID,
      changelog: { items: [{ field: 'status', toString: 'In Progress' }] },
    });
    expect(db.kv.get(`receipt:${first.key}`).verdict).toBe('working');
  });

  it('treats edits made inside a Jira agent session as the agent\'s, using the baseline as "before"', async () => {
    const [first] = await createDemoTickets('KAN');
    const key = first.key;
    const issue = db.issues.get(key);
    const marker = (eventType, at) => issue.changelog.push({
      created: new Date(at).toISOString(),
      author: { accountId: PERSON_ID },
      items: [{ field: 'AgentSession', to: JSON.stringify({ v: 1, eventType, sessionId: 's1', agentAccountId: AGENT_ID, authorAccountId: PERSON_ID }) }],
    });

    // Session starts; Jira sends no event for it.
    marker('STARTED', Date.now() - 1000);

    // The agent overwrites the description and sets priority; Jira credits the person.
    db.actor = PERSON_ID;
    const { updateFields, addComment } = (await import('../../src/backend/services/jira.js')).jira;
    const desc = structuredClone(issue.fields.description);
    desc.content[0] = { type: 'paragraph', content: [{ type: 'text', text: 'Rewritten by the agent.' }] };
    await updateFields(key, { description: desc, priority: { name: 'High' } });
    await onUpdated({ issue: { key }, atlassianId: PERSON_ID, changelog: { items: [{ field: 'description' }] } });

    const job = db.kv.get(`job:${key}`);
    expect(job.identity).toBe('agent_session');
    expect(job.agentIds).toEqual([AGENT_ID, PERSON_ID]);
    let receipt = db.kv.get(`receipt:${key}`);
    expect(receipt.source).toBe('agent-session');
    expect(receipt.damage.filter((d) => d.byAgent)).toHaveLength(1);

    // Its "done" comment is checked against reality too.
    marker('COMPLETED', Date.now());
    await addComment(key, { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'I have completed the task. The work is now done.' }] }] });
    db.actor = APP_ID;
    await onCommented({ issue: { key }, comment: { author: { accountId: PERSON_ID }, created: new Date().toISOString(), body: 'I have completed the task. The work is now done.' } });
    receipt = db.kv.get(`receipt:${key}`);
    expect(receipt.claim.text).toMatch(/work is now done/);
    expect(receipt.verdict).toBe('failed');
  });

  it('send back from the panel is posted as the person, and the resumed session continues the same check', async () => {
    const [first] = await createDemoTickets('KAN');
    const key = first.key;
    const issue = db.issues.get(key);
    const marker = (eventType, sessionId, at) => issue.changelog.push({
      created: new Date(at).toISOString(),
      author: { accountId: PERSON_ID },
      items: [{ field: 'AgentSession', to: JSON.stringify({ v: 1, eventType, sessionId, agentAccountId: AGENT_ID, authorAccountId: PERSON_ID }) }],
    });
    marker('STARTED', 's1', Date.now() - 5000);
    db.actor = PERSON_ID;
    const { updateFields } = (await import('../../src/backend/services/jira.js')).jira;
    await updateFields(key, { priority: { name: 'High' } });
    await onUpdated({ issue: { key }, atlassianId: PERSON_ID, changelog: { items: [{ field: 'priority' }] } });
    marker('COMPLETED', 's1', Date.now() - 4000);
    const firstJobId = db.kv.get(`job:${key}`).jobId;

    db.actor = APP_ID;
    await sendBackToAgent(key, { asPerson: true });
    expect(db.comments.at(-1).asUser).toBe(true);
    expect(JSON.stringify(db.comments.at(-1).body)).toContain(AGENT_ID);

    // The mention wakes the agent in a new session; Witness keeps the same job.
    marker('STARTED', 's2', Date.now());
    db.actor = PERSON_ID;
    const desc = structuredClone(issue.fields.description);
    desc.content.push({ type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Release notes' }] });
    await updateFields(key, { description: desc });
    await onUpdated({ issue: { key }, atlassianId: PERSON_ID, changelog: { items: [{ field: 'description' }] } });
    const job = db.kv.get(`job:${key}`);
    expect(job.jobId).toBe(firstJobId);
    expect(job.attempt).toBe(2);
    expect(job.agent.sessionId).toBe('s2');
  });

  it("a person's own edit outside a session refreshes the baseline instead of starting a job", async () => {
    const [first] = await createDemoTickets('KAN');
    db.actor = PERSON_ID;
    const { updateFields } = (await import('../../src/backend/services/jira.js')).jira;
    await updateFields(first.key, { priority: { name: 'Low' } });
    await onUpdated({ issue: { key: first.key }, atlassianId: PERSON_ID, changelog: { items: [{ field: 'priority' }] } });
    expect(db.kv.get(`job:${first.key}`)).toBeUndefined();
    expect(db.kv.get(`baseline:${first.key}`).snapshot.priority).toBe('Low');
  });

  it('ignores people being assigned', async () => {
    const [first] = await createDemoTickets('KAN');
    await onAssigned({ issue: { key: first.key }, changelog: { items: [{ field: 'assignee', to: PERSON_ID }] } });
    expect(db.kv.get(`job:${first.key}`)).toBeUndefined();
  });
});

describe('Rovo "check my work"', () => {
  it('starts a job on demand and returns a plain-text receipt', async () => {
    const created = await createDemoTickets('KAN');
    const text = await verifyWork({ issueKey: created[2].key.toLowerCase(), agentName: 'Rovo Dev' }, { accountId: PERSON_ID });
    expect(text).toMatch(/NOT verified/);
    expect(text).toMatch(/Do not report this ticket as done/);
    expect(demoTickets()).toHaveLength(3);
  });
});
