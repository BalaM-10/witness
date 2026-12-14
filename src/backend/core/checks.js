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
import { findField, valueMatches } from './fields.js';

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
    case 'label_absent': return labelAbsentCheck(check.value, before, after);
    case 'not_mentions': return notMentionsCheck(check.value, before, after, ctx);
    case 'section_absent': return sectionAbsentCheck(check.value, after);
    case 'field': return fieldCheck(check.field, check.value, before, after);
    case 'unchanged': return unchangedCheck(check.field, before, after);
    case 'count': return itemCountCheck(check, before, after);
    case 'mentions_all': return mentionsAllCheck(check, after);
    case 'priority': return valueCheck('Priority', check.value, before.priority, after.priority);
    case 'status': return valueCheck('Status', check.value, before.status, after.status);
    case 'section': return sectionCheck(check.value, before, after);
    case 'mentions': return mentionsCheck(check.value, before, after, ctx);
    case 'link': return linkCheck(before, after);
    case 'attachment': return attachmentCheck(check.value, before, after);
    case 'comment': return commentCheck(check.value, after, ctx, check.needsPerson);
    case 'issue_link': return issueLinkCheck(check.value, before, after);
    case 'all': return allCheck(check.parts, before, after, ctx);
    case 'pr_merged': return prCheck(after.dev, before.dev);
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

function labelAbsentCheck(label, before, after) {
  const has = (state) => state.labels.some((l) => norm(l) === norm(label));
  if (!has(after)) {
    return { result: RESULT.VERIFIED, evidence: has(before) ? `Label "${label}" removed.` : `Label "${label}" was not on the ticket.` };
  }
  return { result: RESULT.NOT_DONE, evidence: `Label "${label}" is still on the ticket.` };
}

function fieldCheck(field, expected, before, after) {
  if (!after.fieldNames?.length) return { result: RESULT.CANT_VERIFY, evidence: `Claimcheck could not read the ticket's fields. A person should check ${field}.` };
  const name = findField(after.fieldNames, field);
  if (!name) return { result: RESULT.CANT_VERIFY, evidence: `This ticket has no field called "${field}". A person should check it.` };
  const now = after.fields?.[name] || '';
  if (valueMatches(now, expected)) {
    const was = valueMatches(before.fields?.[name] || '', expected) ? 'was already' : 'is now';
    return { result: RESULT.VERIFIED, evidence: `${cap(name)} ${was} "${now}".` };
  }
  return { result: RESULT.NOT_DONE, evidence: `${cap(name)} is "${now || 'empty'}", expected "${expected}".` };
}

/** The value of a field for "don't change it": built-in fields from the picture, others from the field list. */
function valueOf(state, field) {
  switch (field) {
    case 'priority': return state.priority || '';
    case 'status': return state.status || '';
    case 'labels': return [...(state.labels || [])].map((l) => l.toLowerCase()).sort().join(', ');
    case 'description': return state.descriptionText || '';
    default: {
      if (!state.fieldNames?.length) return undefined;
      const name = findField(state.fieldNames, field);
      return name ? (state.fields?.[name] || '') : undefined;
    }
  }
}

function unchangedCheck(field, before, after) {
  const then = valueOf(before, field);
  const now = valueOf(after, field);
  if (then === undefined || now === undefined) {
    return { result: RESULT.CANT_VERIFY, evidence: `Claimcheck has no earlier value of ${field} to compare. A person should check it was not changed.` };
  }
  if (then === now) return { result: RESULT.VERIFIED, evidence: `${cap(field)} was not changed.` };
  const show = (v) => (field === 'description' ? '' : ` "${v || 'empty'}"`);
  return { result: RESULT.NOT_DONE, evidence: `${cap(field)} was changed${show(then) ? ` from${show(then)} to${show(now)}` : ''}.` };
}

/**
 * "At least 3 risks": counts list items and table rows. Counting proves the
 * shape, not that the items are right, so unless a person wrote the rule as a
 * tag, enough items sends the criterion to a person; too few is "not done".
 */
function itemCountCheck(check, before, after) {
  const { min, noun, section } = check;
  const target = section || noun;
  const match = bestSection(after.sections, target);
  let have;
  let where;
  if (match && typeof match.items === 'number') {
    have = match.items;
    where = `under "${match.heading}"`;
  } else if (section) {
    return { result: RESULT.NOT_DONE, evidence: `No "${section}" section in the description.` };
  } else {
    // No matching section: only items the agent added count, so old lists don't pass it.
    have = Math.max(0, (after.bodyItems || 0) - (before.bodyItems || 0));
    where = 'added to the description';
  }
  const found = `${have} list item${have === 1 ? '' : 's'} ${where}`;
  if (have < min) return { result: RESULT.NOT_DONE, evidence: `${cap(found)}; at least ${min} ${noun} asked for.` };
  if (check.tagged) return { result: RESULT.VERIFIED, evidence: `${cap(found)}.` };
  return { result: RESULT.CANT_VERIFY, evidence: `${cap(found)}, so the count is met. A person should check they are the ${noun} asked for.`, partial: true };
}

/** "Covers each of Jest, Vitest and Mocha": every name must appear outside the criteria. */
function mentionsAllCheck(check, after) {
  const body = norm(after.bodyText ?? after.descriptionText);
  const missing = check.values.filter((v) => !hasPhrase(body, v));
  if (missing.length) return { result: RESULT.NOT_DONE, evidence: `The description doesn't mention ${missing.map((m) => `"${m}"`).join(', ')}.` };
  const all = check.values.map((v) => `"${v}"`).join(', ');
  if (check.tagged) return { result: RESULT.VERIFIED, evidence: `The description mentions ${all}.` };
  return { result: RESULT.CANT_VERIFY, evidence: `The description mentions ${all}. A person should check each is covered as asked.`, partial: true };
}

/** True when the phrase appears as whole words: "risk" is not found in "brisk". */
export function hasPhrase(text, phrase) {
  const t = norm(phrase);
  if (!t) return false;
  const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const start = /^\w/.test(t) ? '(?<![\\w])' : '';
  const end = /\w$/.test(t) ? '(?![\\w])' : '';
  return new RegExp(`${start}${esc}${end}`).test(norm(text));
}

function notMentionsCheck(phrase, before, after, ctx) {
  const body = after.bodyText ?? after.descriptionText;
  const inBody = hasPhrase(body, phrase);
  const inComment = workComments(after, ctx).find((c) => hasPhrase(c.text, phrase));
  if (!inBody && !inComment) return { result: RESULT.VERIFIED, evidence: `"${phrase}" does not appear in the description or the agent's comments.` };
  const where = inBody ? 'the description' : 'an agent comment';
  const was = inBody && hasPhrase(before.bodyText ?? '', phrase) ? ' (it was there before the agent started)' : '';
  return { result: RESULT.NOT_DONE, evidence: `"${phrase}" appears in ${where}${was}.` };
}

function sectionAbsentCheck(title, after) {
  const t = norm(title);
  const found = (after.headings || []).find((h) => norm(h) === t || hasPhrase(h, title));
  if (!found) return { result: RESULT.VERIFIED, evidence: `No "${title}" section in the description.` };
  return { result: RESULT.NOT_DONE, evidence: `Section "${found}" is still in the description.` };
}

// Words that make a heading about something else: "Recommendations we rejected" is not the recommendation.
const OTHER_HEADING = /\b(rejected|old|previous|prior|former|alternative|alternatives|non|not|no|deprecated|discarded|considered|draft|example)\b/;

/** How well a heading names the target: 2 the same, 1 the target plus one plain word, 0 not it. */
function headingScore(heading, target) {
  const words = (x) => norm(x).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean).map((w) => w.replace(/s$/, ''));
  const h = words(heading);
  const t = words(target);
  if (!t.length) return 0;
  if (h.join(' ') === t.join(' ')) return 2;
  const extra = h.filter((w) => !t.includes(w));
  if (t.every((w) => h.includes(w)) && extra.length <= 1 && !OTHER_HEADING.test(extra.join(' '))) return 1;
  return 0;
}

/** The section a count is about: an exact heading first, then a close one. */
function bestSection(sections, target) {
  let best = null;
  let bestScore = 0;
  for (const s of sections || []) {
    const score = headingScore(s.heading, target);
    if (score > bestScore) { best = s; bestScore = score; }
  }
  return best;
}

const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);

function valueCheck(name, expected, beforeValue, afterValue) {
  if (norm(afterValue) === norm(expected)) {
    const note = norm(beforeValue) === norm(expected) ? 'was already' : 'is now';
    return { result: RESULT.VERIFIED, evidence: `${name} ${note} "${afterValue}".` };
  }
  return { result: RESULT.NOT_DONE, evidence: `${name} is "${afterValue || 'empty'}", expected "${expected}".` };
}

// Text an agent leaves instead of content: "(Add release notes here)", "[Insert timeline details here]", "TBD".
const PLACEHOLDER = /\b(insert|add|enter|fill in|put|write|describe)\b[^.]{0,40}\bhere\b|\b(tbd|todo|to do|to be (added|determined|confirmed|completed)|lorem ipsum|placeholder|coming soon)\b|\b(tbc|wip)\b|\[[^\]]{0,40}\b(your|text|here|details|name|todo|tbd)\b[^\]]{0,40}\]|^\W*(n\/?a|none|-+|\.+|\w{1,2})\W*$|^\W*n\/a\b|^\W*(see|as) (above|below|attached|per (the )?(ticket|description))\b|^[\s?.…!*_~-]*$|\b(tba|xxx+)\b|\{\{[^}]*\}\}|<\s*(fill|insert|add|enter|your|todo|tbd|placeholder)[^>]{0,30}>|^\W*(pending|not applicable|same as (above|below)|details pending|will update( later)?|update later|to follow)\W*$|\b(goes|go) here\b/i;

// Text that promises the content later instead of giving it: "will be documented by the team once the approach is agreed".
const DEFERRAL = /\b(will|to) be (documented|added|provided|updated|written|completed|filled in|shared|confirmed|determined|defined|decided|drafted|finali[sz]ed|agreed)\b|\bonce\b[^.]{0,60}\b(agreed|decided|confirmed|available|finali[sz]ed|approved)\b|\b(details|content|more) to (follow|come)\b|\bto follow\b|\bpending (review|input|confirmation|details|decision|approval)\b|\bnot yet (available|known|decided|defined|written|documented)\b|\b(awaiting|waiting (for|on)) (input|details|confirmation|approval|the team)\b/i;

/** Why a section's text doesn't count as content, or null when it does. */
export function emptySectionReason(text) {
  const value = (text || '').replace(/\s+/g, ' ').trim();
  if (!value) return 'is empty';
  // Judge each sentence, so padding can't hide a placeholder.
  const sentences = value.split(/(?<=[.!?])\s+/).filter(Boolean);
  const kindOf = (x) => (PLACEHOLDER.test(x) ? 'placeholder' : DEFERRAL.test(x) ? 'deferral' : saysNotDone(x) ? 'not_done' : null);
  const flagged = sentences.filter(kindOf);
  if (!flagged.length) return null;
  const rest = sentences.filter((x) => !kindOf(x)).join(' ');
  if (rest.length >= 80) return null;
  const first = flagged[0];
  const quote = `"${first.slice(0, 80)}"`;
  switch (kindOf(first)) {
    case 'placeholder': return `holds only a placeholder: ${quote}`;
    case 'deferral': return `only says it will be filled in later: ${quote}`;
    default: return `says the work wasn't done: ${quote}`;
  }
}

/** A section with real text that also says part of it was put off or couldn't be done: a person decides. */
export function mixedSectionNote(text) {
  const value = (text || '').replace(/\s+/g, ' ').trim();
  const hit = value.split(/(?<=[.!?])\s+/).find((x) => PLACEHOLDER.test(x) || DEFERRAL.test(x) || saysNotDone(x));
  return hit ? `Part of it is put off or not done: "${hit.slice(0, 100)}"` : null;
}

/** True when a section's text was already in the description before the agent started. */
function wasAlreadyThere(text, before) {
  const squash = (x) => norm(x || '').replace(/[^a-z0-9]+/g, ' ').trim();
  const body = squash(text);
  if (body.length < 3) return false;
  const old = squash([before?.descriptionText, ...(before?.sections || []).map((x) => `${x.heading} ${x.text}`)].join(' '));
  return old.includes(body);
}

function sectionCheck(title, before, after) {
  // Whole words only: "Non-goals" is not a "Goals" section.
  const target = norm(title).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(^|[^a-z0-9-])${target}($|[^a-z0-9-])`);
  const otherThing = (h) => OTHER_HEADING.test(norm(h)) && !OTHER_HEADING.test(norm(title));
  const find = (state) => state.headings.find((h) => norm(h) === norm(title))
    || state.headings.find((h) => pattern.test(norm(h)) && !otherThing(h));
  const found = find(after);
  if (!found) return { result: RESULT.NOT_DONE, evidence: `No "${title}" section in the description.` };
  // Older snapshots have no section text; then only the heading can be checked.
  const section = (after.sections || []).find((s) => s.heading === found);
  if (section) {
    const reason = emptySectionReason(section.text);
    if (reason) return { result: RESULT.NOT_DONE, evidence: `Section "${found}" ${reason}.` };
    // The heading repeated as its own body is not content.
    if (norm(section.text).replace(/[^a-z0-9 ]+/g, '').trim() === norm(found).replace(/[^a-z0-9 ]+/g, '').trim()) {
      return { result: RESULT.NOT_DONE, evidence: `Section "${found}" only repeats its heading.` };
    }
    // A new heading placed above text that was already on the ticket borrows that text: nothing was written.
    if (!find(before) && wasAlreadyThere(section.text, before)) {
      return { result: RESULT.NOT_DONE, evidence: `Section "${found}" was added, but the text under it was already on the ticket before the agent started, so nothing new was written.` };
    }
    const mixed = mixedSectionNote(section.text);
    if (mixed) return { result: RESULT.CANT_VERIFY, evidence: `Section "${found}" has text. ${mixed}. A person should check.` };
  }
  const was = find(before) ? 'was already present' : 'added to the description';
  const preview = section?.text ? `: "${section.text.slice(0, 90)}${section.text.length > 90 ? '…' : ''}"` : '.';
  return { result: RESULT.VERIFIED, evidence: `Section "${found}" ${was}${preview}` };
}

function mentionsCheck(phrase, before, after, ctx) {
  const body = after.bodyText ?? after.descriptionText;
  if (hasPhrase(body, phrase)) {
    const was = hasPhrase(before.bodyText ?? '', phrase);
    return { result: RESULT.VERIFIED, evidence: was ? `The description already mentioned "${phrase}".` : `The description now mentions "${phrase}".` };
  }
  // A "done" message that repeats the criterion is a claim, not the work.
  const comments = workComments(after, ctx).filter((c) => hasPhrase(c.text, phrase));
  const comment = comments.find((c) => !saysNotDone(c.text));
  if (comment && !ctx.agentIds) {
    return { result: RESULT.CANT_VERIFY, evidence: `A comment mentions "${phrase}", but Claimcheck can't tell who wrote it: "${clip(comment.text)}". A person should check.` };
  }
  if (comment) return { result: RESULT.VERIFIED, evidence: `An agent comment mentions "${phrase}".` };
  if (comments.length) {
    return { result: RESULT.NOT_DONE, evidence: `The agent's comment says it did not do this: "${clip(comments[0].text)}".` };
  }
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
  return { result: RESULT.CANT_VERIFY, evidence: `Attached ${quoteList(names)}. The criterion doesn't name the file, so a person should check it is the right one.`, partial: true };
}

const quoteList = (names) => names.slice(0, 3).map((n) => `"${n}"`).join(', ');

function linkCheck(before, after) {
  // Snapshots taken before this field existed have no link list; fall back to counting.
  const hadLinks = new Set(before.links || []);
  const newLinks = before.links ? (after.links || []).filter((l) => !hadLinks.has(l)) : [];
  // The criterion doesn't say which link, so a new one proves the shape only.
  const check = (what) => ({ result: RESULT.CANT_VERIFY, evidence: `${what} The criterion doesn't say which link, so a person should check it is the right one.`, partial: true });
  if (newLinks.length) return check(`Linked ${quoteList(newLinks)}.`);
  const formal = countCheck('link', before.linkCount, after.linkCount);
  if (formal.result === RESULT.VERIFIED) return check(formal.evidence);
  const had = new Set(before.descriptionLinks || []);
  const added = (after.descriptionLinks || []).filter((url) => !had.has(url));
  if (added.length) return check(`Link added in the description: ${added[0]}.`);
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
  const hit = phrase ? comments.find((c) => hasPhrase(c.text, phrase)) : comments[0];
  if (hit && saysNotDone(hit.text)) {
    return { result: RESULT.CANT_VERIFY, evidence: `The comment says the work wasn't done: "${clip(hit.text)}". A person should check.` };
  }
  if (hit && !ctx.agentIds) {
    return { result: RESULT.CANT_VERIFY, evidence: `A comment was posted, but Claimcheck can't tell who wrote it: "${clip(hit.text)}". A person should check.` };
  }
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
  // Start work: Jira credits the agent's comments to the person, so only comments made while the session ran count.
  const until = ctx.until ? Date.parse(ctx.until) : Infinity;
  return state.comments.filter((c) => {
    const at = Date.parse(c.created || 0);
    return (!ctx.agentIds || ctx.agentIds.includes(c.authorId)) && at >= since && at <= until;
  });
}

// An agent saying it could not do the work: "I could not find any information about X, so I left it out".
const NOT_DONE_TEXT = /\b(could ?n[o']t|can ?n[o']t|can't|cannot|unable to|(was|were|am) ?n[o']t able|did ?n[o']t|do ?n[o']t have|does ?n[o']t have|no (information|details|data|access)|not (found|available|provided)|left (it |this |that |them )?out|skipp(ed|ing)|need (more|the|further) (details|information|input)|please (provide|share|confirm|send))\b/i;
export const saysNotDone = (text) => NOT_DONE_TEXT.test(String(text || '').replace(/[’]/g, "'"));
const clip = (text) => { const t = String(text || '').replace(/\s+/g, ' ').trim(); return t.length > 160 ? `${t.slice(0, 160)}…` : t; };

const NO_DEV = 'Jira has no development information for this ticket. Connect GitHub, Bitbucket or GitLab to Jira so pull requests and builds show up.';

function prCheck(dev, beforeDev) {
  if (!dev) return { result: RESULT.CANT_VERIFY, evidence: NO_DEV };
  if (!dev.hasPr) return { result: RESULT.NOT_DONE, evidence: 'No pull request is connected to this ticket.' };
  if (dev.hasOpenPr) return { result: RESULT.NOT_DONE, evidence: 'A connected pull request is still open.' };
  if (dev.hasMergedPr === true) {
    // A PR merged before the agent started is not the agent's work.
    if (beforeDev === undefined) return { result: RESULT.CANT_VERIFY, evidence: 'A connected pull request is merged, but Claimcheck has no record of the PRs before the agent started. A person should check it is the new one.' };
    if (beforeDev?.hasMergedPr === true) return { result: RESULT.CANT_VERIFY, evidence: 'A connected pull request is merged, but one was already merged before the agent started. A person should check it is the new one.' };
    return { result: RESULT.VERIFIED, evidence: 'A connected pull request is merged; none was merged before the agent started.' };
  }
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
