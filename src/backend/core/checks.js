/**
 * Runs each criterion's check against the ticket "before" (snapshot at job
 * start) and "after" (now). Every result carries the evidence behind it.
 *
 * State shape (built by services/issueState.js):
 *   { descriptionText, headings[], labels[], priority, status,
 *     attachments[{id, filename}], linkCount, comments[{id, authorId, text, created}],
 *     dev: { hasPr, hasOpenPr, hasBuilds, hasFailingBuild } | null }
 * `dev` comes from Jira's development panel (GitHub, Bitbucket, GitLab) and is
 * only loaded when a criterion needs it.
 */

export const RESULT = {
  VERIFIED: 'verified',
  NOT_DONE: 'not_done',
  CANT_VERIFY: 'cant_verify',
};

const norm = (s) => (s || '').toString().toLowerCase().replace(/\s+/g, ' ').trim();

export function evaluateCriteria(criteria, before, after, ctx = {}) {
  return criteria.map((criterion) => ({ ...criterion, ...evaluate(criterion.check, before, after, ctx) }));
}

function evaluate(check, before, after, ctx) {
  switch (check?.type) {
    case 'label': return labelCheck(check.value, before, after);
    case 'priority': return valueCheck('Priority', check.value, before.priority, after.priority);
    case 'status': return valueCheck('Status', check.value, before.status, after.status);
    case 'section': return sectionCheck(check.value, before, after);
    case 'mentions': return mentionsCheck(check.value, before, after, ctx);
    case 'link': return linkCheck(before, after);
    case 'attachment': return countCheck('attachment', before.attachments.length, after.attachments.length);
    case 'comment': return commentCheck(check.value, after, ctx);
    case 'pr_merged': return prCheck(after.dev);
    case 'build_passing': return buildCheck(after.dev);
    default:
      return {
        result: RESULT.CANT_VERIFY,
        evidence: 'No reliable automatic check for this wording. A person should confirm it.',
      };
  }
}

function labelCheck(label, before, after) {
  const has = (state) => state.labels.some((l) => norm(l) === norm(label));
  if (has(after)) {
    return { result: RESULT.VERIFIED, evidence: has(before) ? `Label "${label}" was already present.` : `Label "${label}" added.` };
  }
  return { result: RESULT.NOT_DONE, evidence: `Label "${label}" is not on the ticket.` };
}

function valueCheck(name, expected, beforeValue, afterValue) {
  if (norm(afterValue) === norm(expected)) {
    const note = norm(beforeValue) === norm(expected) ? 'was already' : 'is now';
    return { result: RESULT.VERIFIED, evidence: `${name} ${note} "${afterValue}".` };
  }
  return { result: RESULT.NOT_DONE, evidence: `${name} is "${afterValue || 'empty'}", expected "${expected}".` };
}

function sectionCheck(title, before, after) {
  const find = (state) => state.headings.find((h) => norm(h).includes(norm(title)));
  const found = find(after);
  if (found) {
    return { result: RESULT.VERIFIED, evidence: find(before) ? `Section "${found}" was already present.` : `Section "${found}" added to the description.` };
  }
  return { result: RESULT.NOT_DONE, evidence: `No "${title}" section in the description.` };
}

function mentionsCheck(phrase, before, after, ctx) {
  const target = norm(phrase);
  if (norm(after.descriptionText).includes(target)) {
    return { result: RESULT.VERIFIED, evidence: `Description mentions "${phrase}".` };
  }
  const comment = agentComments(after, ctx).find((c) => norm(c.text).includes(target));
  if (comment) return { result: RESULT.VERIFIED, evidence: `Agent comment mentions "${phrase}".` };
  return { result: RESULT.NOT_DONE, evidence: `"${phrase}" is not in the description or the agent's comments.` };
}

function linkCheck(before, after) {
  const formal = countCheck('link', before.linkCount, after.linkCount);
  if (formal.result === RESULT.VERIFIED) return formal;
  const had = new Set(before.descriptionLinks || []);
  const added = (after.descriptionLinks || []).filter((url) => !had.has(url));
  if (added.length) {
    return { result: RESULT.VERIFIED, evidence: `Link added in the description: ${added[0]}` };
  }
  return { result: RESULT.NOT_DONE, evidence: 'No new link on the ticket or in its description since the agent started.' };
}

function countCheck(kind, beforeCount, afterCount) {
  if (afterCount > beforeCount) {
    const added = afterCount - beforeCount;
    return { result: RESULT.VERIFIED, evidence: `${added} ${kind}${added > 1 ? 's' : ''} added.` };
  }
  return { result: RESULT.NOT_DONE, evidence: `No new ${kind} since the agent started.` };
}

function commentCheck(phrase, after, ctx) {
  const comments = agentComments(after, ctx).filter((c) => !c.isClaim);
  const hit = phrase ? comments.find((c) => norm(c.text).includes(norm(phrase))) : comments[0];
  if (hit) return { result: RESULT.VERIFIED, evidence: 'Agent posted the requested comment.' };
  return { result: RESULT.NOT_DONE, evidence: 'Agent did not post the requested comment.' };
}

function agentComments(state, ctx) {
  const since = ctx.since ? Date.parse(ctx.since) : 0;
  return state.comments.filter(
    (c) => (!ctx.agentIds || ctx.agentIds.includes(c.authorId)) && Date.parse(c.created || 0) >= since,
  );
}

const NO_DEV = 'Jira has no development information for this ticket. Connect GitHub, Bitbucket or GitLab to Jira so pull requests and builds show up.';

function prCheck(dev) {
  if (!dev) return { result: RESULT.CANT_VERIFY, evidence: NO_DEV };
  if (!dev.hasPr) return { result: RESULT.NOT_DONE, evidence: 'No pull request is connected to this ticket.' };
  if (dev.hasOpenPr) return { result: RESULT.NOT_DONE, evidence: 'A connected pull request is still open.' };
  return { result: RESULT.VERIFIED, evidence: 'Pull request connected and none still open.' };
}

function buildCheck(dev) {
  if (!dev) return { result: RESULT.CANT_VERIFY, evidence: NO_DEV };
  if (!dev.hasBuilds) return { result: RESULT.NOT_DONE, evidence: 'No build is connected to this ticket.' };
  if (dev.hasFailingBuild) return { result: RESULT.NOT_DONE, evidence: 'A connected build is failing.' };
  return { result: RESULT.VERIFIED, evidence: 'Connected builds are passing.' };
}
