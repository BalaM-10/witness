/**
 * Runs each criterion's check against the ticket "before" (snapshot at job
 * start) and "after" (now). Every result carries the evidence behind it.
 *
 * State shape (built by services/issueState.js):
 *   { descriptionText, bodyText, headings[], labels[], priority, status,
 *     attachments[{id, filename}], linkCount, links[], comments[{id, authorId, text, created}],
 *     dev: { hasPr, hasOpenPr, hasMergedPr, hasBuilds, hasFailingBuild, hasPassingBuild } | null }
 * `bodyText` is the description without the acceptance criteria, so a
 * criterion's own wording never counts as the work being done.
 * hasMergedPr / hasPassingBuild are null when Jira can't say.
 * `dev` comes from Jira's development panel (GitHub, Bitbucket, GitLab) and is
 * only loaded when a criterion needs it.
 */

import { isCompletionClaim } from './claim.js';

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
    case 'attachment': return attachmentCheck(check.value, before, after);
    case 'comment': return commentCheck(check.value, after, ctx, check.needsPerson);
    case 'issue_link': return issueLinkCheck(check.value, before, after);
    case 'all': return allCheck(check.parts, before, after, ctx);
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

// Text an agent leaves instead of content: "(Add release notes here)", "[Insert timeline details here]", "TBD".
const PLACEHOLDER = /\b(insert|add|enter|fill in|put|write|describe)\b[^.]{0,40}\bhere\b|\b(tbd|todo|to do|to be (added|determined|confirmed|completed)|lorem ipsum|placeholder|coming soon)\b|^\W*(n\/?a|none|-+|\.+)\W*$/i;

/** Why a section's text doesn't count as content, or null when it does. */
export function emptySectionReason(text) {
  const value = (text || '').replace(/\s+/g, ' ').trim();
  if (!value) return 'is empty';
  if (value.length <= 160 && PLACEHOLDER.test(value)) return `holds only a placeholder: "${value.slice(0, 80)}"`;
  return null;
}

function sectionCheck(title, before, after) {
  // Whole words only: "Non-goals" is not a "Goals" section.
  const target = norm(title).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(^|[^a-z0-9-])${target}($|[^a-z0-9-])`);
  const find = (state) => state.headings.find((h) => pattern.test(norm(h)));
  const found = find(after);
  if (!found) return { result: RESULT.NOT_DONE, evidence: `No "${title}" section in the description.` };
  // Older snapshots have no section text; then only the heading can be checked.
  const section = (after.sections || []).find((s) => s.heading === found);
  if (section) {
    const reason = emptySectionReason(section.text);
    if (reason) return { result: RESULT.NOT_DONE, evidence: `Section "${found}" ${reason}.` };
  }
  const was = find(before) ? 'was already present' : 'added to the description';
  const preview = section?.text ? `: "${section.text.slice(0, 90)}${section.text.length > 90 ? '…' : ''}"` : '.';
  return { result: RESULT.VERIFIED, evidence: `Section "${found}" ${was}${preview}` };
}

function mentionsCheck(phrase, before, after, ctx) {
  const target = norm(phrase);
  const body = after.bodyText ?? after.descriptionText;
  if (norm(body).includes(target)) {
    const was = norm(before.bodyText ?? '').includes(target);
    return { result: RESULT.VERIFIED, evidence: was ? `The description already mentioned "${phrase}".` : `The description now mentions "${phrase}".` };
  }
  // A "done" message that repeats the criterion is a claim, not the work.
  const comment = workComments(after, ctx).find((c) => norm(c.text).includes(target));
  if (comment) return { result: RESULT.VERIFIED, evidence: `An agent comment mentions "${phrase}".` };
  return { result: RESULT.NOT_DONE, evidence: `"${phrase}" is not in the description (outside the acceptance criteria) or in the agent's comments.` };
}

function attachmentCheck(target, before, after) {
  const had = new Set(before.attachments.map((a) => String(a.id)));
  const added = after.attachments.filter((a) => !had.has(String(a.id)));
  if (!added.length) return { result: RESULT.NOT_DONE, evidence: 'No new attachment since the agent started.' };
  const names = added.map((a) => a.filename);
  if (target) {
    const hit = names.find((n) => norm(n).includes(norm(target)));
    if (hit) return { result: RESULT.VERIFIED, evidence: `Attached "${hit}".` };
    return { result: RESULT.NOT_DONE, evidence: `New attachment ${quoteList(names)} does not match "${target}".` };
  }
  return { result: RESULT.VERIFIED, evidence: `Attached ${quoteList(names)}. The criterion doesn't name the file, so check it is the right one.` };
}

const quoteList = (names) => names.slice(0, 3).map((n) => `"${n}"`).join(', ');

function linkCheck(before, after) {
  // Snapshots taken before this field existed have no link list; fall back to counting.
  const hadLinks = new Set(before.links || []);
  const newLinks = before.links ? (after.links || []).filter((l) => !hadLinks.has(l)) : [];
  if (newLinks.length) return { result: RESULT.VERIFIED, evidence: `Linked ${quoteList(newLinks)}.` };
  const formal = countCheck('link', before.linkCount, after.linkCount);
  if (formal.result === RESULT.VERIFIED) return formal;
  const had = new Set(before.descriptionLinks || []);
  const added = (after.descriptionLinks || []).filter((url) => !had.has(url));
  if (added.length) {
    return { result: RESULT.VERIFIED, evidence: `Link added in the description: ${added[0]}` };
  }
  return { result: RESULT.NOT_DONE, evidence: 'No new link on the ticket or in its description since the agent started.' };
}

function issueLinkCheck(key, before, after) {
  const linked = (state) => (state.links || []).some((l) => String(l).toUpperCase() === key.toUpperCase());
  if (linked(after)) return { result: RESULT.VERIFIED, evidence: linked(before) ? `${key} was already linked.` : `Linked to ${key}.` };
  return { result: RESULT.NOT_DONE, evidence: `The ticket is not linked to ${key}.` };
}

/** Several requirements in one criterion: all must pass. */
function allCheck(parts, before, after, ctx) {
  const results = (parts || []).map((p) => (p.type === 'unknown'
    ? { result: RESULT.CANT_VERIFY, evidence: `Claimcheck can't tell which ${p.about || 'value'} were meant.` }
    : evaluate(p, before, after, ctx)));
  const evidence = results.map((r) => r.evidence).join(' ');
  if (results.some((r) => r.result === RESULT.NOT_DONE)) return { result: RESULT.NOT_DONE, evidence };
  if (results.some((r) => r.result === RESULT.CANT_VERIFY)) return { result: RESULT.CANT_VERIFY, evidence };
  return { result: RESULT.VERIFIED, evidence };
}

function countCheck(kind, beforeCount, afterCount) {
  if (afterCount > beforeCount) {
    const added = afterCount - beforeCount;
    return { result: RESULT.VERIFIED, evidence: `${added} ${kind}${added > 1 ? 's' : ''} added.` };
  }
  return { result: RESULT.NOT_DONE, evidence: `No new ${kind} since the agent started.` };
}

function commentCheck(phrase, after, ctx, needsPerson = false) {
  const comments = workComments(after, ctx);
  const hit = phrase ? comments.find((c) => norm(c.text).includes(norm(phrase))) : comments[0];
  if (hit && needsPerson) {
    return { result: RESULT.CANT_VERIFY, evidence: `Agent posted a comment: "${hit.text.slice(0, 160)}". A person should check it says what was asked.` };
  }
  if (hit) return { result: RESULT.VERIFIED, evidence: 'Agent posted the requested comment.' };
  return { result: RESULT.NOT_DONE, evidence: 'Agent did not post the requested comment.' };
}

/** The agent's comments, minus its "done" messages. */
function workComments(state, ctx) {
  return agentComments(state, ctx).filter((c) => !isCompletionClaim(c.text));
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
  if (dev.hasMergedPr === true) return { result: RESULT.VERIFIED, evidence: 'A connected pull request is merged.' };
  if (dev.hasMergedPr === false) return { result: RESULT.NOT_DONE, evidence: 'The connected pull request was closed without being merged.' };
  return { result: RESULT.CANT_VERIFY, evidence: 'No pull request is open, but Jira did not say whether one was merged. A person should check.' };
}

function buildCheck(dev) {
  if (!dev) return { result: RESULT.CANT_VERIFY, evidence: NO_DEV };
  if (!dev.hasBuilds) return { result: RESULT.NOT_DONE, evidence: 'No build is connected to this ticket.' };
  if (dev.hasFailingBuild) return { result: RESULT.NOT_DONE, evidence: 'A connected build is failing.' };
  if (dev.hasPassingBuild === true) return { result: RESULT.VERIFIED, evidence: 'A connected build passed and none are failing.' };
  if (dev.hasPassingBuild === false) return { result: RESULT.NOT_DONE, evidence: 'No connected build has passed yet.' };
  return { result: RESULT.CANT_VERIFY, evidence: 'No build is failing, but Jira did not report a passing one. A person should check.' };
}
