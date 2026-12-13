/**
 * Thin wrapper around the Jira Cloud REST API.
 * Reads and app-owned writes use the app identity; permission checks use
 * the signed-in user so people can only act on tickets they can edit.
 */
import { asApp, asUser, route } from '@forge/api';

const ISSUE_FIELDS = '*navigable,description,labels,priority,status,assignee,attachment,issuelinks,comment,project,parent';

async function call(requester, path, options = {}) {
  const response = await requester.requestJira(path, {
    ...options,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (response.status === 204) return null;
  const body = await response.text();
  if (!response.ok) {
    const error = new Error(`Jira request failed (${response.status}): ${body.slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }
  return body ? JSON.parse(body) : null;
}

export const jira = {
  getIssue: (key) => call(asApp(), route`/rest/api/3/issue/${key}?fields=${ISSUE_FIELDS}&expand=names`),

  getRemoteLinks: (key) => call(asApp(), route`/rest/api/3/issue/${key}/remotelink`),

  /**
   * The newest change-history entries, oldest first. Jira returns at most 100
   * per page, so long histories are read page by page, up to `maxEntries`.
   */
  async getRecentChangelog(key, maxEntries = 1000) {
    const first = await call(asApp(), route`/rest/api/3/issue/${key}/changelog?startAt=0&maxResults=1`);
    const total = first?.total || 0;
    const from = Math.max(0, total - maxEntries);
    const pages = [];
    for (let startAt = from; startAt < total; startAt += 100) {
      const page = await call(asApp(), route`/rest/api/3/issue/${key}/changelog?startAt=${startAt}&maxResults=100`);
      const values = page?.values || [];
      pages.push(...values);
      if (values.length < 100) break;
    }
    // Older entries were left out: whatever they held is unknown.
    pages.incomplete = from > 0;
    return pages;
  },

  /** True when the ticket matches an extra JQL condition (used for development info). */
  async issueMatches(key, clause) {
    const jql = `issue = ${key} AND ${clause}`;
    const result = await call(asApp(), route`/rest/api/3/search/jql?jql=${jql}&maxResults=1&fields=id`);
    return (result?.issues || []).length > 0;
  },

  /** Saves Claimcheck's verdict on the ticket as an issue property, for JQL search. */
  setIssueProperty: (key, propertyKey, value) => call(asApp(), route`/rest/api/3/issue/${key}/properties/${propertyKey}`, {
    method: 'PUT',
    body: JSON.stringify(value),
  }),

  /** Keys of tickets matching a JQL search, newest first. */
  async searchKeys(jql, max = 5) {
    const result = await call(asApp(), route`/rest/api/3/search/jql?jql=${jql}&maxResults=${max}&fields=summary`);
    return (result?.issues || []).map((i) => i.key);
  },

  getUser: (accountId) => call(asApp(), route`/rest/api/3/user?accountId=${accountId}`),

  getAppAccount: () => call(asApp(), route`/rest/api/3/myself`),

  updateFields: (key, fields) => call(asApp(), route`/rest/api/3/issue/${key}`, {
    method: 'PUT',
    body: JSON.stringify({ fields }),
  }),

  addLabels: (key, labels) => call(asApp(), route`/rest/api/3/issue/${key}`, {
    method: 'PUT',
    body: JSON.stringify({ update: { labels: labels.map((add) => ({ add })) } }),
  }),

  addComment: (key, adfBody) => call(asApp(), route`/rest/api/3/issue/${key}/comment`, {
    method: 'POST',
    body: JSON.stringify({ body: adfBody }),
  }),

  /** Posted as the person using the app, so an @mention of an agent wakes it up. */
  addCommentAsUser: (key, adfBody) => call(asUser(), route`/rest/api/3/issue/${key}/comment`, {
    method: 'POST',
    body: JSON.stringify({ body: adfBody }),
  }),

  addRemoteLink: (key, url, title) => call(asApp(), route`/rest/api/3/issue/${key}/remotelink`, {
    method: 'POST',
    body: JSON.stringify({ object: { url, title } }),
  }),

  createIssue: (fields) => call(asApp(), route`/rest/api/3/issue`, {
    method: 'POST',
    body: JSON.stringify({ fields }),
  }),

  getCreateMeta: (projectKey) => call(asApp(), route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`),

  searchProjects: () => call(asUser(), route`/rest/api/3/project/search?maxResults=50&orderBy=name`),

  /** True when the person calling (in Rovo or through MCP) can see the ticket. */
  async userCanView(issueKey) {
    const result = await call(asUser(), route`/rest/api/3/mypermissions?issueKey=${issueKey}&permissions=BROWSE_PROJECTS`);
    return Boolean(result?.permissions?.BROWSE_PROJECTS?.havePermission);
  },

  async userCanEdit(issueKey) {
    const result = await call(asUser(), route`/rest/api/3/mypermissions?issueKey=${issueKey}&permissions=EDIT_ISSUES`);
    return Boolean(result?.permissions?.EDIT_ISSUES?.havePermission);
  },

  async userIsAdmin() {
    const result = await call(asUser(), route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
    return Boolean(result?.permissions?.ADMINISTER?.havePermission);
  },
};
