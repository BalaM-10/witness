/**
 * Turns a Jira issue into the plain "state" the verification engine reads.
 */
import { jira } from './jira.js';
import { normalizeDoc, docText, headingTexts } from '../core/adf.js';

export async function loadIssueState(issueKey) {
  const [issue, remoteLinks] = await Promise.all([
    jira.getIssue(issueKey),
    jira.getRemoteLinks(issueKey).catch(() => []),
  ]);
  return { issue, state: toState(issue, remoteLinks || []) };
}

export function toState(issue, remoteLinks = []) {
  const f = issue.fields || {};
  const description = normalizeDoc(f.description);
  return {
    description,
    descriptionText: docText(description),
    headings: headingTexts(description),
    labels: f.labels || [],
    priority: f.priority?.name || null,
    status: f.status?.name || null,
    statusCategory: f.status?.statusCategory?.key || null,
    attachments: (f.attachment || []).map((a) => ({ id: a.id, filename: a.filename })),
    linkCount: (f.issuelinks || []).length + remoteLinks.length,
    comments: (f.comment?.comments || []).map((c) => ({
      id: c.id,
      authorId: c.author?.accountId,
      text: docText(c.body),
      created: c.created,
    })),
    assigneeId: f.assignee?.accountId || null,
    assigneeName: f.assignee?.displayName || null,
    projectKey: f.project?.key || null,
  };
}

/** The parts of the state kept as the "before" snapshot. */
export function snapshotOf(state) {
  return {
    description: state.description,
    descriptionText: state.descriptionText,
    headings: state.headings,
    labels: state.labels,
    priority: state.priority,
    status: state.status,
    attachments: state.attachments,
    linkCount: state.linkCount,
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
