/**
 * App storage (Forge key-value store). Data never leaves Atlassian.
 * Keys:
 *   job:<ISSUE>      the active or last agent job on a ticket (snapshot, contract, history)
 *   receipt:<ISSUE>  the latest receipt for that ticket
 *   tally:<AGENT>    per-agent verified/total counts
 *   baseline:<ISSUE> the ticket before agent work, used when Claimcheck learns of an agent late
 *   suggest:<ISSUE>  rules a Rovo agent suggested for criteria, and suggestions a person dismissed
 *   verifycalls:<ISSUE> times an agent called "Verify work" on the ticket (last 20)
 *   settings         app settings
 *   meta:accounts    account ids Claimcheck stores, for Atlassian's personal data reporting
 */
import { kvs, WhereConditions } from '@forge/kvs';
import { jira } from './jira.js';
import { verdictProperty, PROPERTY_KEY } from '../core/verdictProperty.js';

const DEFAULT_SETTINGS = { autoCorrect: true, maxAttempts: 3, extraAgentIds: [], verifyStatuses: ['Verify', 'In Review'] };

export const store = {
  getJob: (issueKey) => kvs.get(`job:${issueKey}`),
  saveJob: (job) => kvs.set(`job:${job.issueKey}`, job),

  getReceipt: (issueKey) => kvs.get(`receipt:${issueKey}`),
  // Rules a person set for this ticket's criteria: { criterionKey: tag text }.
  getRules: async (issueKey) => (await kvs.get(`rules:${issueKey}`)) || {},
  saveRules: (issueKey, rules) => kvs.set(`rules:${issueKey}`, rules),
  async saveReceipt(receipt) {
    await kvs.set(`receipt:${receipt.issueKey}`, receipt);
    await publishVerdict(receipt);
  },

  getSuggestions: async (issueKey) => (await kvs.get(`suggest:${issueKey}`)) || {},
  saveSuggestions: (issueKey, value) => kvs.set(`suggest:${issueKey}`, value),

  getVerifyCalls: async (issueKey) => (await kvs.get(`verifycalls:${issueKey}`)) || [],
  async noteVerifyCall(issueKey, call) {
    const calls = await store.getVerifyCalls(issueKey);
    await kvs.set(`verifycalls:${issueKey}`, [...calls, call].slice(-20));
  },

  getTally: async (agentId) => (await kvs.get(`tally:${agentId}`)) || { jobs: 0, verified: 0 },
  saveTally: async (agentId, tally) => {
    await kvs.set(`tally:${agentId}`, tally);
    await store.noteAccount(agentId);
  },

  /** Every stored value whose key starts with the prefix (paged, capped). */
  async listByPrefix(prefix, max = 1000) {
    const items = [];
    let cursor;
    do {
      let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
      if (cursor) q = q.cursor(cursor);
      const page = await q.getMany();
      items.push(...(page.results || []));
      cursor = page.nextCursor;
    } while (cursor && items.length < max);
    return items.slice(0, max);
  },

  /** Latest receipt of every ticket in a project. */
  listReceipts: async (projectKey) => (await store.listByPrefix(`receipt:${projectKey}-`)).map((r) => r.value),

  /** Clears every agent's track record (used before a fresh demo). Returns how many were cleared. */
  async resetTallies() {
    const tallies = await store.listByPrefix('tally:');
    await Promise.all(tallies.map((t) => kvs.delete(t.key)));
    return tallies.length;
  },

  /** Remembers that an account id is stored, so it can be reported to Atlassian. */
  async noteAccount(accountId) {
    if (!accountId || !/^[\w:-]{10,}$/.test(accountId)) return;
    const accounts = (await kvs.get('meta:accounts')) || {};
    if (accounts[accountId]) return;
    accounts[accountId] = new Date().toISOString();
    await kvs.set('meta:accounts', accounts);
  },
  getAccounts: async () => (await kvs.get('meta:accounts')) || {},
  saveAccounts: (accounts) => kvs.set('meta:accounts', accounts),
  deleteKey: (key) => kvs.delete(key),

  getSettings: async () => ({ ...DEFAULT_SETTINGS, ...((await kvs.get('settings')) || {}) }),
  saveSettings: async (patch) => {
    const next = { ...(await store.getSettings()), ...patch };
    await kvs.set('settings', next);
    return next;
  },

  /** The ticket as it was before any agent touched it (refreshed on people's edits). */
  getBaseline: (issueKey) => kvs.get(`baseline:${issueKey}`),
  saveBaseline: (issueKey, snapshot) => kvs.set(`baseline:${issueKey}`, { snapshot, at: new Date().toISOString() }),

  /**
   * True the first time it is called for a key, false after that, even when
   * two events race. Used so each agent session is checked once and a person is
   * asked to send work back once per attempt.
   */
  async claimOnce(key) {
    try {
      await kvs.set(`once:${key}`, new Date().toISOString(), { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 90, unit: 'DAYS' } });
      return true;
    } catch (error) {
      if (/exist|conflict|precondition|409|412/i.test(`${error.code || ''} ${error.message || ''}`)) return false;
      throw error;
    }
  },

  getMeta: (name) => kvs.get(`meta:${name}`),
  saveMeta: (name, value) => kvs.set(`meta:${name}`, value),
};

/** Keeps the searchable verdict on the ticket in step with the receipt. Never blocks a save. */
async function publishVerdict(receipt) {
  const value = verdictProperty(receipt);
  if (!value || !receipt.issueKey) return;
  try {
    await jira.setIssueProperty(receipt.issueKey, PROPERTY_KEY, value);
  } catch (error) {
    console.warn(`[claimcheck] could not save the verdict property on ${receipt.issueKey}: ${error.message}`);
  }
}
