/**
 * App storage (Forge key-value store). Data never leaves Atlassian.
 * Keys:
 *   job:<ISSUE>      the active or last agent job on a ticket (snapshot, contract, history)
 *   receipt:<ISSUE>  the latest receipt for that ticket
 *   tally:<AGENT>    per-agent verified/total counts
 *   baseline:<ISSUE> the ticket before agent work, used when Witness learns of an agent late
 *   settings         app settings
 */
import { kvs } from '@forge/kvs';

const DEFAULT_SETTINGS = { autoCorrect: true, maxAttempts: 3, extraAgentIds: [], verifyStatuses: ['Verify', 'In Review'] };

export const store = {
  getJob: (issueKey) => kvs.get(`job:${issueKey}`),
  saveJob: (job) => kvs.set(`job:${job.issueKey}`, job),

  getReceipt: (issueKey) => kvs.get(`receipt:${issueKey}`),
  saveReceipt: (receipt) => kvs.set(`receipt:${receipt.issueKey}`, receipt),

  getTally: async (agentId) => (await kvs.get(`tally:${agentId}`)) || { jobs: 0, verified: 0 },
  saveTally: (agentId, tally) => kvs.set(`tally:${agentId}`, tally),

  getSettings: async () => ({ ...DEFAULT_SETTINGS, ...((await kvs.get('settings')) || {}) }),
  saveSettings: async (patch) => {
    const next = { ...(await store.getSettings()), ...patch };
    await kvs.set('settings', next);
    return next;
  },

  /** The ticket as it was before any agent touched it (refreshed on people's edits). */
  getBaseline: (issueKey) => kvs.get(`baseline:${issueKey}`),
  saveBaseline: (issueKey, snapshot) => kvs.set(`baseline:${issueKey}`, { snapshot, at: new Date().toISOString() }),

  getMeta: (name) => kvs.get(`meta:${name}`),
  saveMeta: (name, value) => kvs.set(`meta:${name}`, value),
};
