/**
 * Turns a Jira issue into the plain "state" the verification engine reads.
 */
import { jira } from './jira.js';
import { normalizeDoc, docText, headingTexts, sectionTexts, linkUrls } from '../core/adf.js';
import { textOutsideCriteria, itemsOutsideCriteria } from '../core/contract.js';
import { fieldMap } from '../core/fields.js';

export async function loadIssueState(issueKey, { dev = false } = {}) {
  const [issue, remoteLinks, devInfo] = await Promise.all([
    jira.getIssue(issueKey),
    jira.getRemoteLinks(issueKey).catch(() => []),
    dev ? loadDevInfo(issueKey) : null,
  ]);
  return { issue, state: { ...toState(issue, remoteLinks || []), dev: devInfo } };
}

/**
 * Pull request and build status from Jira's development panel; null when unavailable.
 * The merged and passing questions answer null when this Jira site can't answer
 * them, so the check says "a person should check" instead of guessing.
 */
export async function loadDevInfo(issueKey) {
  const ask = (clause) => jira.issueMatches(issueKey, clause).catch((error) => {
    console.warn(`[claimcheck] ${clause} unavailable: ${error.message}`);
    return null;
  });
  const [hasPr, hasOpenPr, hasMergedPr, hasBuilds, hasFailingBuild, hasPassingBuild] = await Promise.all([
    ask('development[pullrequests].all > 0'),
    ask('development[pullrequests].open > 0'),
    ask('development[pullrequests].merged > 0'),
    ask('development[builds].all > 0'),
    ask('development[builds].failing > 0'),
    ask('development[builds].passing > 0'),
  ]);
  if (hasPr === null && hasBuilds === null) return null;
  if (!hasPr && !hasBuilds) return null;
  return { hasPr, hasOpenPr, hasMergedPr, hasBuilds, hasFailingBuild, hasPassingBuild };
}

export function toState(issue, remoteLinks = []) {
  const f = issue.fields || {};
  const description = normalizeDoc(f.description);
  return {
    description,
    descriptionText: docText(description),
    bodyText: textOutsideCriteria(description),
    headings: headingTexts(description),
    sections: sectionTexts(description),
    descriptionLinks: linkUrls(description),
    labels: f.labels || [],
    priority: f.priority?.name || null,
    status: f.status?.name || null,
    statusCategory: f.status?.statusCategory?.key || null,
    attachments: (f.attachment || []).map((a) => ({ id: a.id, filename: a.filename })),
    linkCount: (f.issuelinks || []).length + remoteLinks.length,
    links: [
      ...(f.issuelinks || []).map((l) => (l.outwardIssue || l.inwardIssue)?.key).filter(Boolean),
      ...(f.parent?.key ? [f.parent.key] : []),
      ...remoteLinks.map((r) => r.object?.url).filter(Boolean),
    ],
    comments: (f.comment?.comments || []).map((c) => ({
      id: c.id,
      authorId: c.author?.accountId,
      text: docText(c.body),
      created: c.created,
    })),
    assigneeId: f.assignee?.accountId || null,
    assigneeName: f.assignee?.displayName || null,
    projectKey: f.project?.key || null,
    bodyItems: itemsOutsideCriteria(description),
    fields: fieldMap(issue).values,
    fieldNames: fieldMap(issue).names,
  };
}

/** The parts of the state kept as the "before" snapshot. */
export function snapshotOf(state) {
  return {
    description: state.description,
    descriptionText: state.descriptionText,
    bodyText: state.bodyText,
    headings: state.headings,
    sections: state.sections || [],
    descriptionLinks: state.descriptionLinks || [],
    labels: state.labels,
    priority: state.priority,
    status: state.status,
    attachments: state.attachments,
    linkCount: state.linkCount,
    links: state.links || [],
    bodyItems: state.bodyItems || 0,
    fields: state.fields || {},
    fieldNames: state.fieldNames || [],
    comments: [],
  };
}

/** Who edited the description since a point in time (from the changelog). */
export async function descriptionAuthorsSince(issueKey, sinceIso) {
  const since = Date.parse(sinceIso);
  const entries = await jira.getRecentChangelog(issueKey).catch(() => []);
  const authors = new Set();
  for (const entry of entries) {
    if (Date.parse(entry.created) < since) continue;
    if ((entry.items || []).some((item) => item.field === 'description' || item.fieldId === 'description')) {
      if (entry.author?.accountId) authors.add(entry.author.accountId);
    }
  }
  return [...authors];
}
