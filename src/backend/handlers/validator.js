/**
 * Workflow validator: the "Done" gate (W-10).
 * Blocks the transition when the agent's work failed verification and
 * nobody has recorded an override.
 */
import { store } from '../services/store.js';
import { gateDecision } from '../core/receipt.js';

export async function validateDone(args) {
  const issueKey = args?.issue?.key;
  if (!issueKey) return { result: true };
  try {
    const decision = gateDecision(await store.getReceipt(issueKey));
    return decision.allow ? { result: true } : { result: false, errorMessage: decision.message };
  } catch (error) {
    console.error('[witness] validator error', error);
    return { result: true };
  }
}
