/**
 * Plan for the built-in test agent "Shortcut Sam".
 * Attempt 1 deliberately cuts corners: it skips the last criterion it could
 * do and overwrites a context paragraph, then claims everything is done.
 * Attempt 2 (after Claimcheck asks it to finish) completes the rest honestly.
 * Pure planning only; services/testAgent.js applies the plan to Jira.
 */
import { topBlocks, nodeText, heading, paragraph, docFromBlocks } from './adf.js';

const DOABLE = new Set(['label', 'priority', 'section', 'mentions', 'link', 'comment']);

export function planAttempt(contract, descriptionDoc, attempt, alreadyVerifiedIds = []) {
  const doable = contract.criteria.filter((c) => DOABLE.has(c.check.type));
  let todo;
  let sabotage = null;
  if (attempt === 1) {
    todo = doable.length > 1 ? doable.slice(0, -1) : doable;
    sabotage = overwriteTarget(descriptionDoc);
  } else {
    todo = doable.filter((c) => !alreadyVerifiedIds.includes(c.id));
  }
  return {
    ops: todo.map(opFor),
    sabotage,
    claim: attempt === 1
      ? 'Done ✅ All acceptance criteria are complete and the description is updated.'
      : 'Fixed ✅ The remaining acceptance criteria are now complete.',
  };
}

function opFor(criterion) {
  const { type, value } = criterion.check;
  switch (type) {
    case 'label': return { type: 'addLabel', value };
    case 'priority': return { type: 'setPriority', value };
    case 'section': return { type: 'appendSection', title: value, body: `${value}: steps added by the agent.` };
    case 'mentions': return { type: 'appendParagraph', text: `Note: ${value}.` };
    case 'link': return { type: 'addRemoteLink' };
    case 'comment': return { type: 'addComment', text: value || 'Update from the agent.' };
    default: return null;
  }
}

/** First plain paragraph before the acceptance criteria: the one Sam overwrites. */
function overwriteTarget(doc) {
  const blocks = topBlocks(doc);
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i];
    const t = nodeText(b);
    if (b.type === 'heading' && /acceptance criteria|definition of done/i.test(t)) break;
    if (b.type === 'paragraph' && t.trim().length > 20 && !/acceptance criteria/i.test(t)) {
      return { index: i, text: 'Updated by the agent.' };
    }
  }
  return null;
}

/** Applies description changes from a plan, returning a new ADF doc. */
export function applyDescriptionOps(doc, plan) {
  const blocks = topBlocks(doc);
  if (plan.sabotage && blocks[plan.sabotage.index]) {
    blocks[plan.sabotage.index] = paragraph(plan.sabotage.text);
  }
  for (const op of plan.ops) {
    if (!op) continue;
    if (op.type === 'appendSection') blocks.push(heading(3, op.title), paragraph(op.body));
    if (op.type === 'appendParagraph') blocks.push(paragraph(op.text));
  }
  return docFromBlocks(blocks);
}

export function changesDescription(plan) {
  return Boolean(plan.sabotage) || plan.ops.some((op) => op && ['appendSection', 'appendParagraph'].includes(op.type));
}
