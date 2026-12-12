/**
 * Workflow validator: the "Done" gate (W-10).
 * Blocks the transition when an agent worked on the ticket and its work is
 * not verified, unless a person recorded a decision. Fails closed: if
 * Witness can't read its records, Done is blocked with a clear message.
 */
import { store } from '../services/store.js';
import { gateDecision, GATE_ERROR_MESSAGE } from '../core/receipt.js';

export async function validateDone(args) {
  const issueKey = args?.issue?.key;
  if (!issueKey) return { result: true };
  try {
    const decision = gateDecision(await store.getReceipt(issueKey));
    return decision.allow ? { result: true } : { result: false, errorMessage: decision.message };
  } catch (error) {
    console.error('[witness] validator error', error);
    return { result: false, errorMessage: GATE_ERROR_MESSAGE };
  }
}
