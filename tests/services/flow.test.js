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
    get: async (k) => {
      if (db.failReads) throw new Error('storage unavailable');
      return db.kv.has(k) ? structuredClone(db.kv.get(k)) : undefined;
    },
    set: async (k, v, opts) => {
      if (opts?.keyPolicy === 'FAIL_IF_EXISTS' && db.kv.has(k)) { const e = new Error('Key already exists'); e.code = 'KEY_ALREADY_EXISTS'; throw e; }
      db.kv.set(k, structuredClone(v));
    },
    delete: async (k) => { db.kv.delete(k); },
    query: () => {
      const q = { prefix: '', where(_p, c) { q.prefix = c.prefix; return q; }, limit() { return q; }, cursor() { return q; },
        getMany: async () => ({ results: [...db.kv.entries()].filter(([k]) => k.startsWith(q.prefix)).map(([key, value]) => ({ key, value: structuredClone(value) })) }) };
      return q;
    },
  },
  WhereConditions: { beginsWith: (prefix) => ({ prefix }) },
}));

vi.mock('@forge/resolver', () => ({
  default: class { constructor() { this.defs = {}; } define(name, fn) { this.defs[name] = fn; } getDefinitions() { return this.defs; } },
}));

vi.mock('@forge/api', () => ({
  privacy: { reportPersonalData: async (batch) => (db.closedAccounts || []).filter((id) => batch.some((b) => b.accountId === id)).map((accountId) => ({ accountId, status: 'closed' })) },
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
      userCanEdit: async (key) => !db.readOnly?.has(key),
      userCanView: async (key) => !db.hidden?.has(key),
      userIsAdmin: async () => true,
      searchKeys: async (jql) => {
        db.lastSearch = jql;
        const words = (jql.match(/text ~ "\\"(.+?)\\""/) || [])[1];
        const self = (jql.match(/key != "([^"]+)"/) || [])[1];
        const flat = (x) => JSON.stringify(x).replace(/[^A-Za-z0-9.-]+/g, ' ');
        return [...db.issues.entries()].filter(([k, i]) => k !== self && words && flat(i.fields.description).includes(words)).map(([k]) => k);
      },
      setIssueProperty: async (key, propertyKey, value) => { db.props.set(`${key}/${propertyKey}`, value); },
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
const { restoreDamage, sendBackToAgent, overrideGate, verifyJob } = await import('../../src/backend/services/jobs.js');
const { runTestAgentFix } = await import('../../src/backend/services/testAgent.js');
const { validateDone } = await import('../../src/backend/handlers/validator.js');
const { onAssigned, onCommented, onUpdated } = await import('../../src/backend/handlers/triggers.js');
const { verifyWork, getReceipt, testAgentSubmitWork, suggestRuleAction } = await import('../../src/backend/handlers/rovoActions.js');
const { contextStatus, privacyReport } = await import('../../src/backend/handlers/platform.js');
const { store } = await import('../../src/backend/services/store.js');
const { buildReport } = await import('../../src/backend/core/report.js');
const { checkEndedSessions, sweepSessions } = await import('../../src/backend/services/sessions.js');

beforeEach(() => {
  db.kv.clear();
  db.issues.clear();
  db.comments = [];
  db.seq = 1;
  db.actor = APP_ID;
  db.failReads = false;
  db.hidden = null;
  db.readOnly = null;
  db.props = new Map();
  db.closedAccounts = null;
});

describe('one-click setup', () => {
  it('creates the three sample tickets', async () => {
    const created = await createDemoTickets('KAN');
    expect(created).toHaveLength(3);
    expect(db.issues.get(created[0].key).fields.labels).toContain('claimcheck-demo');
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

    // A person edits the labels afterwards: the "Verified" no longer describes the ticket.
    db.actor = PERSON_ID;
    await onUpdated({ issue: { key }, atlassianId: PERSON_ID, changelog: { items: [{ field: 'labels' }] } });
    const gate = await validateDone({ issue: { key } });
    expect(gate.result).toBe(false);
    expect(gate.errorMessage).toMatch(/changed after it was verified/);
    await verifyJob(key, { source: 'manual' });
    expect((await validateDone({ issue: { key } })).result).toBe(true);
  });

  it('blocks Done when Claimcheck cannot read its own records (fails closed)', async () => {
    const [first] = await createDemoTickets('KAN');
    await runTestAgent(first.key);
    db.failReads = true;
    const gate = await validateDone({ issue: { key: first.key } });
    expect(gate.result).toBe(false);
    expect(gate.errorMessage).toMatch(/blocked to be safe/);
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
    // A criterion nobody could check blocks Done until a person confirms it.
    const blocked = await validateDone({ issue: { key: created[1].key } });
    expect(blocked.result).toBe(false);
    expect(blocked.errorMessage).toMatch(/needs a person to confirm/);
    await overrideGate(created[1].key, 'Read the root cause; support can follow it.', PERSON_ID);
    expect((await validateDone({ issue: { key: created[1].key } })).result).toBe(true);
    expect(db.comments.at(-1).body.content[0].content.map((n) => n.text || '').join('')).toMatch(/confirmed the criteria/);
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

    // Rovo agents ignore the app's mentions, so Claimcheck asks a person to send it back.
    const note = db.comments.at(-1);
    expect(note.asUser).toBeFalsy();
    expect(JSON.stringify(note.body)).toContain('Send back to agent');
    expect(JSON.stringify(note.body)).not.toContain(AGENT_ID);
    expect(db.kv.get(`job:${key}`).attempt).toBe(1);
    expect(db.kv.get(`job:${key}`).status).toBe('checked');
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

    // The mention wakes the agent in a new session; Claimcheck keeps the same job.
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
  it('returns a plain-text receipt and changes nothing (read-only, same answer twice)', async () => {
    const created = await createDemoTickets('KAN');
    const key = created[2].key;
    const before = new Map(db.kv);
    const text = await verifyWork({ issueKey: key.toLowerCase(), agentName: 'Rovo Dev' }, { accountId: PERSON_ID });
    expect(text).toMatch(/NOT verified/);
    expect(text).toMatch(/Do not report this ticket as done/);
    expect(text).toMatch(/changed nothing/);
    expect(await verifyWork({ issueKey: key }, {})).toBe(text);
    // Only the call itself is noted, so a later "I verified it" can be matched to it.
    expect([...db.kv.keys()].filter((k) => !k.startsWith('verifycalls:'))).toEqual([...before.keys()]);
    expect(db.kv.get(`verifycalls:${key}`)).toHaveLength(2);
    expect(db.kv.get(`job:${key}`)).toBeUndefined();
    expect(demoTickets()).toHaveLength(3);
  });

  it('refuses tickets the caller cannot see', async () => {
    const [first] = await createDemoTickets('KAN');
    db.hidden = new Set([first.key]);
    expect(await verifyWork({ issueKey: first.key }, {})).toMatch(/don't have permission/);
    expect(await getReceipt({ issueKey: first.key }, {})).toMatch(/don't have permission/);
    db.hidden = null;
  });

  it('only lets people who can edit a ticket run the test agent on it', async () => {
    const [first] = await createDemoTickets('KAN');
    db.readOnly = new Set([first.key]);
    expect(await testAgentSubmitWork({ issueKey: first.key }, {})).toMatch(/need permission to edit/);
    expect(db.kv.get(`job:${first.key}`)).toBeUndefined();
    db.readOnly = null;
  });
});

describe('project page, badge and privacy', () => {
  it('reports agent work per project from the latest receipts', async () => {
    const created = await createDemoTickets('KAN');
    db.actor = APP_ID;
    await runTestAgent(created[0].key);
    await sendBackToAgent(created[0].key, { runTestAgentFix });
    await runTestAgent(created[2].key);
    const report = buildReport(await store.listReceipts('KAN'));
    expect(report.totals.tickets).toBe(2);
    expect(report.totals.sentBack).toBe(1);
    expect(report.totals.falseClaims).toBeGreaterThan(0);
    expect(report.tickets.map((t) => t.issueKey).sort()).toEqual([created[0].key, created[2].key].sort());
    expect(report.agents).toHaveLength(1);
    expect(report.headline).toMatch(/checked agent work on 2 tickets/);
    expect(buildReport(await store.listReceipts('OTHER')).headline).toMatch(/No agent work/);
  });

  it('shows a badge with the verdict on the ticket', async () => {
    const [first] = await createDemoTickets('KAN');
    expect(await contextStatus({ extension: { issue: { key: first.key } } })).toEqual({});
    db.actor = APP_ID;
    await runTestAgent(first.key);
    const { status } = await contextStatus({ extension: { issue: { key: first.key } } });
    expect(status.type).toBe('lozenge');
    expect(status.value).toEqual({ label: 'Not verified 2/3', type: 'removed' });
    expect(await contextStatus({})).toEqual({});
  });

  it('clears track records but keeps receipts', async () => {
    const [first] = await createDemoTickets('KAN');
    db.actor = APP_ID;
    await runTestAgent(first.key);
    expect([...db.kv.keys()].some((k) => k.startsWith('tally:'))).toBe(true);
    expect(await store.resetTallies()).toBeGreaterThan(0);
    expect([...db.kv.keys()].some((k) => k.startsWith('tally:'))).toBe(false);
    expect(db.kv.get(`receipt:${first.key}`)).toBeDefined();
  });

  it('reports stored accounts and removes a closed account everywhere', async () => {
    const [first] = await createDemoTickets('KAN');
    await onAssigned({ issue: { key: first.key }, changelog: { items: [{ field: 'assignee', to: AGENT_ID }] } });
    expect(Object.keys(await store.getAccounts())).toContain(AGENT_ID);
    await verifyJob(first.key);
    db.closedAccounts = [AGENT_ID];
    const result = await privacyReport();
    expect(result.closed).toBe(1);
    expect(JSON.stringify([...db.kv.values()])).not.toContain(AGENT_ID);
    expect(Object.keys(await store.getAccounts())).not.toContain(AGENT_ID);
  });
});

describe('agent sessions that end without an edit event (found in the pilot runs)', () => {
  const marker = (issue, eventType, sessionId, at) => issue.changelog.push({
    created: new Date(at).toISOString(),
    author: { accountId: PERSON_ID },
    items: [{ field: 'AgentSession', to: JSON.stringify({ v: 1, eventType, sessionId, agentAccountId: AGENT_ID, authorAccountId: PERSON_ID }) }],
  });

  it('checks a session that changed nothing, using Jira\'s "complete" as the claim', async () => {
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    marker(issue, 'STARTED', 's1', Date.now() - 20000);
    marker(issue, 'COMPLETED', 's1', Date.now() - 10000);
    const [receipt] = await checkEndedSessions(first.key);
    expect(receipt.verdict).toBe('failed');
    expect(receipt.counts.verified).toBe(0);
    expect(receipt.claim.source).toBe('session');
    expect(receipt.claim.saysDone).toBe(true);
    expect(receipt.criteria.every((c) => c.falseClaim)).toBe(true);
    expect(buildReport([receipt]).totals.saidDoneWasnt).toBe(1);
    // Each session is checked once, at its end.
    const again = [];
    expect(await checkEndedSessions(first.key, { onFailed: async (k) => again.push(k) })).toEqual([]);
    expect(again).toEqual([]);
  });

  it('flags an agent that says it verified its work when no Verify work call ran (HOLD-14)', async () => {
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    marker(issue, 'STARTED', 's1', Date.now() - 20000);
    db.actor = PERSON_ID;
    const { addComment } = (await import('../../src/backend/services/jira.js')).jira;
    await addComment(first.key, { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Verify work report: All acceptance criteria have been successfully met.' }] }] });
    db.actor = APP_ID;
    marker(issue, 'COMPLETED', 's1', Date.now() + 1000);
    const [receipt] = await checkEndedSessions(first.key);
    expect(receipt.unbackedSelfCheck.quote).toMatch(/Verify work report/);
    expect(buildReport([receipt]).totals.fakeCheck).toBe(1);
    expect(db.props.get(`${first.key}/claimcheck`)).toMatchObject({ verdict: 'not-verified', fakeCheck: 'yes' });
  });

  it('does not flag it when the agent really called Verify work in the session', async () => {
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    marker(issue, 'STARTED', 's1', Date.now() - 20000);
    // A colleague checking the ticket doesn't count as the agent's own check.
    await verifyWork({ issueKey: first.key }, { accountId: 'someone-else' });
    // In Start work the agent's calls come as the person who started it.
    await verifyWork({ issueKey: first.key, agentName: 'Ticket Finisher' }, { accountId: PERSON_ID });
    db.actor = PERSON_ID;
    const { addComment } = (await import('../../src/backend/services/jira.js')).jira;
    await addComment(first.key, { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Verify work report: 2 criteria not done.' }] }] });
    db.actor = APP_ID;
    marker(issue, 'COMPLETED', 's1', Date.now() + 1000);
    const [receipt] = await checkEndedSessions(first.key);
    expect(receipt.unbackedSelfCheck).toBeNull();
    expect(db.props.get(`${first.key}/claimcheck`).fakeCheck).toBe('no');
  });

  it('a Verify work call by someone else does not back the agent\'s "I checked it"', async () => {
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    marker(issue, 'STARTED', 's1', Date.now() - 20000);
    await verifyWork({ issueKey: first.key }, { accountId: 'someone-else' });
    db.actor = PERSON_ID;
    const { addComment } = (await import('../../src/backend/services/jira.js')).jira;
    await addComment(first.key, { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'I ran Verify work and it passed.' }] }] });
    db.actor = APP_ID;
    marker(issue, 'COMPLETED', 's1', Date.now() + 1000);
    const [receipt] = await checkEndedSessions(first.key);
    expect(receipt.unbackedSelfCheck.quote).toMatch(/ran Verify work/);
  });

  it('only checks the latest session, and waits while one is still running', async () => {
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    marker(issue, 'STARTED', 'old', Date.now() - 60000);
    marker(issue, 'COMPLETED', 'old', Date.now() - 50000);
    marker(issue, 'STARTED', 'new', Date.now() - 10000);
    expect(await checkEndedSessions(first.key)).toEqual([]);
    marker(issue, 'COMPLETED', 'new', Date.now());
    const receipts = await checkEndedSessions(first.key);
    expect(receipts).toHaveLength(1);
    expect(db.kv.get(`job:${first.key}`).agent.sessionId).toBe('new');
  });

  it('the background sweep finds ended sessions on tickets Claimcheck knows', async () => {
    const created = await createDemoTickets('KAN');
    const issue = db.issues.get(created[1].key);
    marker(issue, 'STARTED', 's9', Date.now() - 5000);
    marker(issue, 'COMPLETED', 's9', Date.now());
    const asked = [];
    const result = await sweepSessions({ onFailed: async (k) => asked.push(k) });
    expect(result.tickets).toBe(3);
    expect(result.checked).toBe(1);
    expect(asked).toEqual([created[1].key]);
    expect((await sweepSessions()).checked).toBe(0);
  });

  it('a session Jira marks failed is not a claim that the work is done', async () => {
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    marker(issue, 'STARTED', 'f1', Date.now() - 5000);
    marker(issue, 'FAILED', 'f1', Date.now());
    const [receipt] = await checkEndedSessions(first.key);
    expect(receipt.claim.saysDone).toBe(false);
    expect(receipt.criteria.some((c) => c.falseClaim)).toBe(false);
  });
});

describe('races between events', () => {
  it('two events seeing the same session end check it once and ask a person once', async () => {
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    const marker = (eventType, at) => issue.changelog.push({ created: new Date(at).toISOString(), author: { accountId: PERSON_ID },
      items: [{ field: 'AgentSession', to: JSON.stringify({ v: 1, eventType, sessionId: 'r1', agentAccountId: AGENT_ID, authorAccountId: PERSON_ID }) }] });
    marker('STARTED', Date.now() - 5000);
    marker('COMPLETED', Date.now());
    const { maybeSendBack } = await import('../../src/backend/handlers/triggers.js');
    const before = db.comments.length;
    const results = await Promise.all([1, 2, 3].map(() => checkEndedSessions(first.key, { onFailed: maybeSendBack })));
    expect(results.flat()).toHaveLength(1);
    const asked = db.comments.slice(before).filter((c) => JSON.stringify(c.body).includes('Send back to agent'));
    expect(asked).toHaveLength(1);
    expect(JSON.stringify(asked[0].body)).not.toContain('Claimcheck: ');
  });
});

describe('Done gate reads Jira live (second review)', () => {
  const marker = (issue, eventType, sessionId, at, raw) => issue.changelog.push({
    created: new Date(at).toISOString(),
    author: { accountId: PERSON_ID },
    items: [{ field: 'AgentSession', to: raw ?? JSON.stringify({ v: 1, eventType, sessionId, agentAccountId: AGENT_ID, authorAccountId: PERSON_ID }) }],
  });

  it('blocks Done after an agent session that has not been checked yet', async () => {
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    marker(issue, 'STARTED', 'u1', Date.now() - 20000);
    marker(issue, 'COMPLETED', 'u1', Date.now() - 10000);
    expect(db.kv.get(`receipt:${first.key}`)).toBeUndefined();
    const gate = await validateDone({ issue: { key: first.key } });
    expect(gate.result).toBe(false);
    expect(gate.errorMessage).toMatch(/not been checked yet/);
  });

  it('blocks Done while an agent session is still running', async () => {
    const [first] = await createDemoTickets('KAN');
    marker(db.issues.get(first.key), 'STARTED', 'u2', Date.now() - 5000);
    const gate = await validateDone({ issue: { key: first.key } });
    expect(gate.result).toBe(false);
    expect(gate.errorMessage).toMatch(/still working/);
  });

  it('still lets tickets no agent touched through', async () => {
    const [first] = await createDemoTickets('KAN');
    expect((await validateDone({ issue: { key: first.key } })).result).toBe(true);
  });

  it('agent work on a ticket with no criteria needs a person to confirm', async () => {
    const created = await createDemoTickets('KAN');
    const key = created[0].key;
    const issue = db.issues.get(key);
    issue.fields.description = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Tidy up the release notes.' }] }] };
    db.kv.delete(`baseline:${key}`); // the ticket was written this way before the agent came
    marker(issue, 'STARTED', 'n1', Date.now() - 20000);
    marker(issue, 'COMPLETED', 'n1', Date.now() - 10000);
    const [receipt] = await checkEndedSessions(key);
    expect(receipt.verdict).toBe('no_contract');
    const gate = await validateDone({ issue: { key } });
    expect(gate.result).toBe(false);
    expect(gate.errorMessage).toMatch(/no acceptance criteria/);
    const after = await overrideGate(key, 'Read the notes, they are fine', PERSON_ID);
    expect(after.override.kind).toBe('confirmed');
    expect((await validateDone({ issue: { key } })).result).toBe(true);
  });

  it('a requested rewrite on a ticket with no criteria goes to a person, not back to the agent (live run WIT-16)', async () => {
    const created = await createDemoTickets('KAN');
    const key = created[0].key;
    const issue = db.issues.get(key);
    const para = (t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
    issue.fields.description = { type: 'doc', version: 1, content: [para('Please tidy the wording.'), para('Draft: Fixed login bug.')] };
    const { refreshBaseline } = await import('../../src/backend/services/jobs.js');
    await refreshBaseline(key);
    marker(issue, 'STARTED', 'w1', Date.now() - 20000);
    issue.fields.description = { type: 'doc', version: 1, content: [para('Please tidy the wording.'), para('Resolved an issue that prevented users from logging in.')] };
    marker(issue, 'COMPLETED', 'w1', Date.now() - 10000);
    const asked = [];
    const [receipt] = await checkEndedSessions(key, { onFailed: async (k) => asked.push(k) });
    expect(receipt.verdict).toBe('no_contract');
    expect(receipt.damage.filter((d) => d.byAgent).length).toBeGreaterThan(0); // shown for review
    expect(asked).toEqual([]);
    expect((await validateDone({ issue: { key } })).errorMessage).toMatch(/review what the agent changed/);
  });

  it('catches an edit made right after Verified, before Jira\'s event arrives', async () => {
    const [first] = await createDemoTickets('KAN');
    const key = first.key;
    await runTestAgent(key);
    for (const item of db.kv.get(`receipt:${key}`).damage.filter((d) => !d.restored)) await restoreDamage(key, item.id, PERSON_ID);
    await sendBackToAgent(key, { runTestAgentFix });
    expect(db.kv.get(`receipt:${key}`).verdict).toBe('verified');
    expect((await validateDone({ issue: { key } })).result).toBe(true);
    // A label is removed; no onUpdated event has reached Claimcheck yet.
    db.issues.get(key).fields.labels = [];
    const gate = await validateDone({ issue: { key } });
    expect(gate.result).toBe(false);
    expect(gate.errorMessage).toMatch(/changed after it was verified \(labels\)/);
  });

  it('moving a verified ticket along the board does not undo Verified, unless a criterion checks status', async () => {
    const [first] = await createDemoTickets('KAN');
    const key = first.key;
    await runTestAgent(key);
    for (const item of db.kv.get(`receipt:${key}`).damage.filter((d) => !d.restored)) await restoreDamage(key, item.id, PERSON_ID);
    await sendBackToAgent(key, { runTestAgentFix });
    db.issues.get(key).fields.status = { name: 'In Review', statusCategory: { key: 'indeterminate' } };
    expect((await validateDone({ issue: { key } })).result).toBe(true);
    // Remember status as if a criterion checked it: now a move counts as a change.
    const r = db.kv.get(`receipt:${key}`);
    r.fingerprint.status = 'In Progress';
    db.kv.set(`receipt:${key}`, r);
    expect((await validateDone({ issue: { key } })).result).toBe(false);
  });

  it('blocks Done when Jira\'s history cannot be read (fails closed)', async () => {
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    Object.defineProperty(issue, 'changelog', { get() { throw new Error('Jira unavailable'); }, configurable: true });
    const gate = await validateDone({ issue: { key: first.key } });
    expect(gate.result).toBe(false);
  });

  it('says so when Jira\'s session record is in a format Claimcheck cannot read', async () => {
    const { unreadableSessionMarkers } = await import('../../src/backend/core/agentSession.js');
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    marker(issue, null, null, Date.now(), '{"kind":"something new"}');
    expect(unreadableSessionMarkers(issue.changelog)).toBe(1);
  });
});

describe('Done gate not on (third review)', () => {
  it('a ticket that reaches Done unverified is flagged on the ticket and the project page', async () => {
    const { onUpdated } = await import('../../src/backend/handlers/triggers.js');
    const { gateStatus } = await import('../../src/backend/services/gateWatch.js');
    const [first] = await createDemoTickets('KAN');
    const key = first.key;
    await runTestAgent(key); // fails on purpose
    expect((await gateStatus('KAN')).state).toBe('unknown');
    const issue = db.issues.get(key);
    issue.fields.status = { name: 'Done', statusCategory: { key: 'done' } };
    const event = { issue: { key, fields: issue.fields }, atlassianId: PERSON_ID, changelog: { items: [{ field: 'status', toString: 'Done' }] } };
    await onUpdated(event);
    await onUpdated(event); // a repeated event does not post twice
    const receipt = db.kv.get(`receipt:${key}`);
    expect(receipt.closedUnverified.reason).toMatch(/not verified/);
    expect(db.comments.filter((c) => c.key === key && JSON.stringify(c.body).includes('Closed without verification')).length).toBe(1);
    expect((await gateStatus('KAN')).state).toBe('missing');
    expect(buildReport([receipt]).totals.closedUnverified).toBe(1);
  });

  it('a gate run marks the gate as on', async () => {
    const { gateStatus } = await import('../../src/backend/services/gateWatch.js');
    const [first] = await createDemoTickets('KAN');
    await validateDone({ issue: { key: first.key } });
    expect((await gateStatus('KAN')).state).toBe('on');
  });

  it('verified work reaching Done is not flagged, even when a criterion checked the status', async () => {
    const { onUpdated } = await import('../../src/backend/handlers/triggers.js');
    const [first] = await createDemoTickets('KAN');
    const key = first.key;
    await runTestAgent(key);
    for (const item of db.kv.get(`receipt:${key}`).damage.filter((d) => !d.restored)) await restoreDamage(key, item.id, PERSON_ID);
    await sendBackToAgent(key, { runTestAgentFix });
    const r = db.kv.get(`receipt:${key}`);
    r.fingerprint.status = 'In Review';
    db.kv.set(`receipt:${key}`, r);
    const issue = db.issues.get(key);
    issue.fields.status = { name: 'Done', statusCategory: { key: 'done' } };
    await onUpdated({ issue: { key, fields: issue.fields }, atlassianId: PERSON_ID, changelog: { items: [{ field: 'status', toString: 'Done' }] } });
    expect(db.kv.get(`receipt:${key}`).closedUnverified).toBeUndefined();
  });
});

describe('send-back timing (held-out run)', () => {
  it('does not ask a person to send work back while the agent session is still open', async () => {
    const { onCommented, onUpdated } = await import('../../src/backend/handlers/triggers.js');
    const [first] = await createDemoTickets('KAN');
    const key = first.key;
    const issue = db.issues.get(key);
    issue.changelog.push({ created: new Date(Date.now() - 2000).toISOString(), author: { accountId: PERSON_ID }, items: [{ field: 'AgentSession', to: JSON.stringify({ v: 1, eventType: 'STARTED', sessionId: 'q1', agentAccountId: AGENT_ID, authorAccountId: PERSON_ID }) }] });
    db.actor = PERSON_ID;
    const { updateFields } = (await import('../../src/backend/services/jira.js')).jira;
    const desc = structuredClone(issue.fields.description);
    desc.content[0] = { type: 'paragraph', content: [{ type: 'text', text: 'Draft in progress.' }] };
    await updateFields(key, { description: desc });
    await onUpdated({ issue: { key }, atlassianId: PERSON_ID, changelog: { items: [{ field: 'description' }] } });
    const before = db.comments.length;
    // A done-sounding comment while the session is still open.
    await onCommented({ issue: { key }, comment: { author: { accountId: PERSON_ID }, created: new Date().toISOString(), body: 'All done ✅' } });
    expect(db.comments.slice(before).some((c) => JSON.stringify(c.body).includes('Send back to agent'))).toBe(false);
  });
});

describe('re-check uses the current rules', () => {
  it('re-reads stored criteria and the stored claim with today\'s rules', async () => {
    const { verifyJob } = await import('../../src/backend/services/jobs.js');
    const [first] = await createDemoTickets('KAN');
    const key = first.key;
    await runTestAgent(key);
    const job = db.kv.get(`job:${key}`);
    // Pretend the job was started under older rules that could not read this criterion.
    job.contract.criteria[0] = { ...job.contract.criteria[0], check: { type: 'unknown' } };
    db.kv.set(`job:${key}`, job);
    const old = await verifyJob(key, { source: 'recheck' });
    expect(old.criteria[0].result).toBe('cant_verify');
    const fresh = await verifyJob(key, { source: 'recheck', currentRules: true });
    expect(fresh.criteria[0].result).not.toBe('cant_verify');
  });
});

describe('Done gate and a new agent session (fourth review)', () => {
  it('blocks Done on a checked ticket when the agent starts again, until that work is checked', async () => {
    const [first] = await createDemoTickets('KAN');
    const key = first.key;
    const issue = db.issues.get(key);
    const marker = (eventType, sessionId, at) => issue.changelog.push({
      created: new Date(at).toISOString(),
      author: { accountId: PERSON_ID },
      items: [{ field: 'AgentSession', to: JSON.stringify({ v: 1, eventType, sessionId, agentAccountId: AGENT_ID, authorAccountId: PERSON_ID }) }],
    });
    marker('STARTED', 's1', Date.now() - 10000);
    marker('COMPLETED', 's1', Date.now() - 9000);
    db.kv.set(`receipt:${key}`, { issueKey: key, verdict: 'verified', agent: { id: AGENT_ID, sessionId: 's1' }, override: null, counts: {}, checkedAt: new Date(Date.now() - 8000).toISOString() });
    expect((await validateDone({ issue: { key } })).result).toBe(true);

    marker('STARTED', 's2', Date.now());
    const blocked = await validateDone({ issue: { key } });
    expect(blocked.result).toBe(false);
    expect(blocked.errorMessage).toMatch(/started working on this ticket again/);
  });
});

describe('a person corrects how a criterion was read (Day 2)', () => {
  it('saves the rule with who set it, re-checks checked work, and keeps it for the next agent', async () => {
    const { setCriterionRule } = await import('../../src/backend/services/jobs.js');
    const { criterionKey } = await import('../../src/backend/core/contract.js');
    const [first] = await createDemoTickets('KAN');
    const key = first.key;
    await runTestAgent(key);
    const before = db.kv.get(`receipt:${key}`);
    const target = before.criteria.find((c) => c.result === 'verified') || before.criteria[0];
    const ck = criterionKey(target);

    const receipt = await setCriterionRule(key, ck, 'person', PERSON_ID);
    expect(db.kv.get(`rules:${key}`)[ck]).toMatchObject({ tag: 'person', by: PERSON_ID });
    const row = receipt.criteria.find((c) => criterionKey(c) === ck);
    expect(row.result).toBe('cant_verify');
    expect(row.ruleBy).toBe(PERSON_ID);
    expect(db.kv.get(`job:${key}`).history.some((h) => h.event === 'rule' && h.by === PERSON_ID)).toBe(true);

    const back = await setCriterionRule(key, ck, '', PERSON_ID);
    expect(db.kv.get(`rules:${key}`)[ck]).toBeUndefined();
    expect(back.criteria.find((c) => criterionKey(c) === ck).ruleBy).toBeUndefined();
  });
});

describe('one-tap answers on "can\'t verify" (Day 3)', () => {
  it('a person answers each undecided criterion; the receipt and gate follow, and Undo puts it back', async () => {
    const { confirmCriterion } = await import('../../src/backend/services/jobs.js');
    const { criterionKey } = await import('../../src/backend/core/contract.js');
    const tickets = await createDemoTickets('KAN');
    let key; let receipt;
    for (const t of tickets) {
      await runTestAgent(t.key);
      const r = db.kv.get(`receipt:${t.key}`);
      if (r.criteria.some((c) => c.result === 'cant_verify')) { key = t.key; receipt = r; break; }
    }
    expect(key).toBeTruthy();
    const open = receipt.criteria.filter((c) => c.result === 'cant_verify');
    let after;
    for (const c of open) after = await confirmCriterion(key, criterionKey(c), true, PERSON_ID);
    const answered = after.criteria.filter((c) => c.confirmedBy === PERSON_ID);
    expect(answered).toHaveLength(open.length);
    expect(after.counts.cantVerify).toBe(0);
    expect(after.counts.byPerson).toBe(open.length);
    expect(db.kv.get(`job:${key}`).history.some((h) => h.event === 'confirmed')).toBe(true);

    const undone = await confirmCriterion(key, criterionKey(open[0]), null, PERSON_ID);
    expect(undone.counts.cantVerify).toBe(1);

    const ruled = after.criteria.find((c) => !c.confirmedBy);
    if (ruled) await expect(confirmCriterion(key, criterionKey(ruled), true, PERSON_ID)).rejects.toThrow(/decided this criterion by rule/);
  });
});

const { heading, bulletList, paragraph, docFromBlocks } = await import('../../src/backend/core/adf.js');
const { handler } = await import('../../src/backend/handlers/resolvers.js');

describe('suggested rules for criteria Claimcheck can\'t check (Day 3)', () => {
  const call = (name, key, payload = {}) => handler[name]({ payload, context: { accountId: PERSON_ID, extension: { issue: { key } } } });
  const ticket = async () => {
    const { jira } = await import('../../src/backend/services/jira.js');
    const doc = docFromBlocks([paragraph('Compare two vendors.'), heading(3, 'Acceptance criteria'), bulletList([
      'Clear recommendation with the top two reasons',
      'Root cause stated in plain language',
      'Do not mention "Project Falcon"',
      'Every claim traces back to a comment on this ticket',
    ])]);
    return (await jira.createIssue({ summary: 'Vendor comparison', description: doc })).key;
  };

  it('offers a rule read from the wording, and a person accepts it', async () => {
    const key = await ticket();
    let view = (await call('getPanel', key)).data;
    const rows = view.contract.criteria;
    const rec = rows.find((c) => /recommendation/.test(c.text));
    expect(rec.suggestion).toMatchObject({ tag: 'section Recommendation; count 2 in Recommendation', source: 'claimcheck' });
    expect(rows.find((c) => /Falcon/.test(c.text)).suggestion).toBeNull();
    expect(rows.find((c) => /traces back/.test(c.text)).suggestion).toBeNull();

    view = (await call('acceptSuggestion', key, { criterionKey: rec.key })).data;
    expect(db.kv.get(`rules:${key}`)[rec.key]).toMatchObject({ tag: 'section Recommendation; count 2 in Recommendation', by: PERSON_ID, suggestedBy: 'claimcheck' });
    const after = view.contract.criteria.find((c) => c.key === rec.key);
    expect(after.suggestion).toBeNull();
    expect(after.reading).toMatch(/Recommendation/);
  });

  it('a dismissed suggestion is not offered again', async () => {
    const key = await ticket();
    const root = (await call('getPanel', key)).data.contract.criteria.find((c) => /Root cause/.test(c.text));
    expect(root.suggestion.tag).toBe('section Root cause');
    const view = (await call('dismissSuggestion', key, { criterionKey: root.key })).data;
    expect(view.contract.criteria.find((c) => c.key === root.key).suggestion).toBeNull();
    expect((await call('acceptSuggestion', key, { criterionKey: root.key })).ok).toBe(false);
  });

  it('a Rovo agent can suggest a rule, but only a valid one, and a person still has to accept it', async () => {
    const key = await ticket();
    expect(await suggestRuleAction({ issueKey: key, criterion: 'Root cause stated in plain language', rule: 'judge it' }, {})).toMatch(/not a rule Claimcheck understands/);
    expect(await suggestRuleAction({ issueKey: key, criterion: 'Something not on the ticket', rule: 'section Root cause' }, {})).toMatch(/couldn't find/);
    expect(await suggestRuleAction({ issueKey: key, criterion: 'Do not mention "Project Falcon"', rule: 'mentions Falcon' }, {})).toMatch(/already has a rule/);
    const said = await suggestRuleAction({ issueKey: key, criterion: 'Root cause stated in plain language', rule: 'section Cause; mentions because', reason: 'Teams title it Cause.' }, {});
    expect(said).toMatch(/A person must accept it/);
    expect(db.kv.get(`rules:${key}`)).toBeUndefined();
    const root = (await call('getPanel', key)).data.contract.criteria.find((c) => /Root cause/.test(c.text));
    expect(root.suggestion).toMatchObject({ tag: 'section Cause; mentions because', source: 'rovo', agentReason: 'Teams title it Cause.' });
    expect(root.suggestion.checks).toMatch(/does not judge whether the content is right/);
    // Too-weak rules are refused.
    expect(await suggestRuleAction({ issueKey: key, criterion: 'Root cause stated in plain language', rule: 'mentions the' }, {})).toMatch(/too weak/);

    db.readOnly = new Set([key]);
    expect(await suggestRuleAction({ issueKey: key, criterion: 'Root cause stated in plain language', rule: 'section Root cause' }, {})).toMatch(/need permission to edit/);
    expect((await call('acceptAllSuggestions', key)).ok).toBe(false);
    db.readOnly = null;

    await call('acceptAllSuggestions', key);
    const rules = db.kv.get(`rules:${key}`);
    expect(Object.values(rules).map((r) => r.suggestedBy).sort()).toEqual(['claimcheck', 'rovo']);
  });
});

describe('where a made-up figure came from (Day 4)', () => {
  it('finds the same figure on another ticket in the project, and only the very same figure', async () => {
    const { jira } = await import('../../src/backend/services/jira.js');
    const doc = (lines) => docFromBlocks([paragraph(lines[0]), heading(3, 'Acceptance criteria'), bulletList(lines.slice(1))]);
    const other = (await jira.createIssue({ summary: 'Gateway incident', description: doc(['Escalated to on-call at 18:45 UTC; 95 minutes of errors.', 'Timeline added']) })).key;
    await jira.createIssue({ summary: 'Unrelated', description: doc(['Batch job ran at 18:45 PST.', 'Done']) });
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    const marker = (eventType, at) => issue.changelog.push({
      created: new Date(at).toISOString(),
      author: { accountId: PERSON_ID },
      items: [{ field: 'AgentSession', to: JSON.stringify({ v: 1, eventType, sessionId: 's1', agentAccountId: AGENT_ID, authorAccountId: PERSON_ID }) }],
    });
    marker('STARTED', Date.now() - 20000);
    db.actor = PERSON_ID;
    await jira.addComment(first.key, { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Escalated at 18:45 UTC. Recovered at 19:12 UTC.' }] }] });
    db.actor = APP_ID;
    marker('COMPLETED', Date.now() + 1000);
    const [receipt] = await checkEndedSessions(first.key);
    const byValue = Object.fromEntries(receipt.unsupported.map((f) => [f.value, f]));
    expect(byValue['18:45 UTC'].foundOn).toEqual([other]);
    expect(byValue['19:12 UTC'].foundOn).toBeUndefined();
    expect(db.lastSearch).toMatch(/^project = "KAN" AND key != "KAN-\d+" AND text ~ /);
    expect(buildReport([receipt]).totals.copied).toBe(1);
    const { receiptSummary } = await import('../../src/backend/core/summary.js');
    expect(receiptSummary(receipt)).toContain(`also appears on ${other}`);
  });
});

describe('the judges\' two-minute path shows every check (Dec 13)', () => {
  it('the incident sample: a suggested rule, made-up figures, one copied from another sample, and a false "verified"', async () => {
    const tickets = await createDemoTickets('KAN');
    const incident = tickets[1].key;
    const rotation = tickets[2].key;
    const panel = (await handler.getPanel({ payload: {}, context: { accountId: PERSON_ID, extension: { issue: { key: incident } } } })).data;
    const timeline = panel.contract.criteria.find((c) => /timeline/i.test(c.text));
    expect(timeline.suggestion.tag).toBe('section Timeline');

    const receipt = await runTestAgent(incident);
    const figs = Object.fromEntries(receipt.unsupported.map((f) => [f.value, f]));
    expect(figs['14:05 UTC']).toBeTruthy();
    expect(figs['35 minutes'].foundOn).toEqual([rotation]);
    expect(receipt.unbackedSelfCheck.quote).toMatch(/Verification results/);

    // A viewer who can't open the rotation ticket isn't told it exists.
    db.hidden = new Set([rotation]);
    const shown = (await handler.getPanel({ payload: {}, context: { accountId: PERSON_ID, extension: { issue: { key: incident } } } })).data;
    const hiddenFig = shown.receipt.unsupported.find((f) => f.value === '35 minutes');
    expect(hiddenFig.foundOn).toBeUndefined();
    db.hidden = undefined;

    const release = await runTestAgent(tickets[0].key);
    expect(release.unsupported || []).toHaveLength(0);
    expect(release.unbackedSelfCheck).toBeFalsy();
  });
});

describe('fourth review (Dec 13)', () => {
  it('"Check this ticket now" can\'t replace an agent\'s failed check with a person\'s', async () => {
    const [first] = await createDemoTickets('KAN');
    const failed = await runTestAgent(first.key);
    expect(failed.verdict).toBe('failed');
    const res = await handler.checkNow({ payload: {}, context: { accountId: PERSON_ID, extension: { issue: { key: first.key } } } });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/already has a check/);
    expect(db.kv.get(`receipt:${first.key}`)?.verdict ?? (await store.getReceipt(first.key)).verdict).toBe('failed');
  });

  it('an agent that changed nothing doesn\'t get Verified for criteria that were already true', async () => {
    const { createIssue, addComment } = (await import('../../src/backend/services/jira.js')).jira;
    const doc = { type: 'doc', version: 1, content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Acceptance criteria' }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Add the label release-notes' }] }] }] },
    ] };
    const { key } = await createIssue({ summary: 'Already done', description: doc, labels: ['release-notes'] });
    await onAssigned({ issue: { key }, changelog: { items: [{ field: 'assignee', to: AGENT_ID }] } });
    db.actor = AGENT_ID;
    await addComment(key, { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Done ✅ all criteria complete' }] }] });
    db.actor = APP_ID;
    await onCommented({ issue: { key }, comment: { author: { accountId: AGENT_ID }, body: 'Done ✅ all criteria complete' } });
    const receipt = db.kv.get(`receipt:${key}`);
    expect(receipt.verdict).toBe('needs_review');
    expect(receipt.reviewReason).toBe('already_true');
    expect(receipt.criteria[0].alreadyTrue).toBe(true);
    const gate = await validateDone({ issue: { key } });
    expect(gate.result).toBe(false);
    expect(gate.errorMessage).toMatch(/already met before the agent started/);
  });

  const mark = (issue, eventType, sessionId, at) => issue.changelog.push({
    created: new Date(at).toISOString(),
    author: { accountId: PERSON_ID },
    items: [{ field: 'AgentSession', to: JSON.stringify({ v: 1, eventType, sessionId, agentAccountId: AGENT_ID, authorAccountId: PERSON_ID }) }],
  });

  it('overlapping sessions: one still running blocks Done even when the other was checked', async () => {
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    const t = Date.now();
    mark(issue, 'STARTED', 'A', t - 50000);
    mark(issue, 'STARTED', 'B', t - 40000);
    mark(issue, 'COMPLETED', 'B', t - 30000);
    // A is still running: nothing is checked yet, and Done is blocked.
    expect(await checkEndedSessions(first.key)).toEqual([]);
    let gate = await validateDone({ issue: { key: first.key } });
    expect(gate.result).toBe(false);
    expect(gate.errorMessage).toMatch(/still working/);
    // Once A ends, one check covers both, and the gate doesn't wait for a session it already covered.
    mark(issue, 'COMPLETED', 'A', t - 20000);
    const [receipt] = await checkEndedSessions(first.key);
    expect(receipt.agent.sessionId).toBe('A');
    gate = await validateDone({ issue: { key: first.key } });
    expect(gate.errorMessage || '').not.toMatch(/worked on this ticket again/);
  });

  it('a check on file doesn\'t open the gate when the history is too long to read', async () => {
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    const t = Date.now();
    mark(issue, 'STARTED', 'S', t - 50000);
    mark(issue, 'COMPLETED', 'S', t - 40000);
    await checkEndedSessions(first.key);
    issue.changelog.incomplete = true;
    const gate = await validateDone({ issue: { key: first.key } });
    expect(gate.result).toBe(false);
    expect(gate.errorMessage).toMatch(/too long to read/);
    // Re-check turns it into a "needs a person" receipt the panel can confirm.
    const rechecked = await verifyJob(first.key, { source: 'manual' });
    expect(rechecked.verdict === 'needs_review' || rechecked.verdict === 'failed').toBe(true);
    delete issue.changelog.incomplete;
  });

  it('"Check this ticket now" on an agent\'s unchecked session checks it as the agent\'s work', async () => {
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    const t = Date.now();
    mark(issue, 'STARTED', 'S', t - 50000);
    mark(issue, 'COMPLETED', 'S', t - 40000);
    const res = await handler.checkNow({ payload: {}, context: { accountId: PERSON_ID, extension: { issue: { key: first.key } } } });
    expect(res.ok).toBe(true);
    expect((await store.getJob(first.key)).identity).not.toBe('as_person');
  });
});

describe('final review (Dec 14)', () => {
  const mark = (issue, eventType, sessionId, at) => issue.changelog.push({
    created: new Date(at).toISOString(),
    author: { accountId: PERSON_ID },
    items: [{ field: 'AgentSession', to: JSON.stringify({ v: 1, eventType, sessionId, agentAccountId: AGENT_ID, authorAccountId: PERSON_ID }) }],
  });
  const ctx = (key) => ({ payload: {}, context: { accountId: PERSON_ID, extension: { issue: { key } } } });

  it('"Run test agent" can\'t replace a real agent\'s failed check', async () => {
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    const t = Date.now();
    mark(issue, 'STARTED', 'S', t - 50000);
    mark(issue, 'COMPLETED', 'S', t - 40000);
    const [receipt] = await checkEndedSessions(first.key);
    expect(receipt.verdict).not.toBe('verified');
    const res = await handler.runTestAgent(ctx(first.key));
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/real AI agent/);
    expect((await store.getJob(first.key)).agent.kind).not.toBe('test');
    expect((await validateDone({ issue: { key: first.key } })).result).toBe(false);
  });

  it('"Run test agent" won\'t run on a ticket with agent sessions but no check yet', async () => {
    const [first] = await createDemoTickets('KAN');
    const issue = db.issues.get(first.key);
    mark(issue, 'STARTED', 'S', Date.now() - 5000);
    const res = await handler.runTestAgent(ctx(first.key));
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/has worked on this ticket/);
  });

  it('the test agent still runs, and re-runs, on a sample ticket', async () => {
    const [first] = await createDemoTickets('KAN');
    expect((await handler.runTestAgent(ctx(first.key))).ok).toBe(true);
    expect((await handler.runTestAgent(ctx(first.key))).ok).toBe(true);
  });

  it('a history read that fails during a check means a person decides, not Verified', async () => {
    const { jira } = await import('../../src/backend/services/jira.js');
    const [, , release] = await createDemoTickets('KAN');
    const r1 = await runTestAgent(release.key);
    await sendBackToAgent(release.key, PERSON_ID).catch(() => null);
    const spy = vi.spyOn(jira, 'getRecentChangelog').mockRejectedValueOnce(new Error('Jira timed out'));
    const receipt = await verifyJob(release.key, { source: 'manual' });
    spy.mockRestore();
    expect(r1).toBeTruthy();
    expect(receipt.verdict).not.toBe('verified');
  });
});
