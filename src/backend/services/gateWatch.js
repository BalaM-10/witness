/**
 * Knows whether the Done gate is actually on.
 *
 * Jira only lets a person add the workflow rule, and an app can't read
 * workflows without admin-level access. So Claimcheck watches instead:
 *   - every time the rule runs, it notes that the gate is on for the project;
 *   - when a ticket reaches Done although the gate would have blocked it, the
 *     gate can't be on for that ticket's workflow. Claimcheck says so on the
 *     ticket, marks the receipt "closed without verification" and shows it
 *     on the project page.
 */
import { store } from './store.js';
import { jira } from './jira.js';
import { gateDecision } from '../core/receipt.js';
import { docFromBlocks, paragraph, text } from '../core/adf.js';

const log = (...args) => console.log('[claimcheck]', ...args);
export const projectOf = (issueKey) => String(issueKey || '').split('-')[0];

export async function noteGateRan(issueKey) {
  await store.saveMeta(`gate-seen:${projectOf(issueKey)}`, { at: new Date().toISOString(), issueKey })
    .catch(() => {});
}

export async function gateStatus(projectKey) {
  const [seen, missing] = await Promise.all([
    store.getMeta(`gate-seen:${projectKey}`),
    store.getMeta(`gate-missing:${projectKey}`),
  ]);
  if (missing && (!seen || missing.at > seen.at)) return { state: 'missing', ...missing };
  if (seen) return { state: 'on', ...seen };
  return { state: 'unknown' };
}

/**
 * Called when a ticket's status moved into the Done category.
 * `liveGateInput` is the validator's own live read, passed in to avoid a cycle.
 */
export async function checkClosedWithoutVerification(issueKey, liveGateInput) {
  const receipt = await store.getReceipt(issueKey);
  let live;
  try {
    live = await liveGateInput(issueKey, receipt, { ignoreStatus: true });
  } catch (e) {
    log(`${issueKey}: closed-ticket check skipped: ${e.message}`);
    return null;
  }
  const decision = gateDecision(receipt, live);
  if (decision.allow) return null;
  if (!(await store.claimOnce(`closed:${issueKey}:${receipt?.checkedAt || 'none'}`))) return null;

  const at = new Date().toISOString();
  const reason = decision.message.replace(/^Claimcheck:\s*/, '').replace(/\s*Open the Claimcheck panel.*$/, '');
  if (receipt) await store.saveReceipt({ ...receipt, closedUnverified: { at, reason } });
  await store.saveMeta(`gate-missing:${projectOf(issueKey)}`, { at, issueKey });
  await jira.addComment(issueKey, docFromBlocks([
    paragraph(text(`Closed without verification: ${reason} Nothing stopped the move, so the Claimcheck Done gate is probably not on for this ticket's workflow. To turn it on, open the workflow, select the transition into Done, choose Add rule, pick "Claimcheck verified work gate", and save.`)),
  ])).catch((e) => log(`${issueKey}: note skipped: ${e.message}`));
  log(`${issueKey}: reached Done without verification`);
  return { at, reason };
}
