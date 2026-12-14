/**
 * How Claimcheck read a criterion, in plain words, and the same rule as a
 * [check: ...] tag a person can edit. Shown before the agent starts, so a
 * misread is fixed before it can count.
 */

const q = (v) => `"${v}"`;

export function describeCheck(check) {
  if (!check) return 'No rule. A person decides.';
  switch (check.type) {
    case 'label': return `Label ${q(check.value)} is on the ticket.`;
    case 'label_absent': return `Label ${q(check.value)} is not on the ticket.`;
    case 'priority': return `Priority is ${q(check.value)}.`;
    case 'status': return `Status is ${q(check.value)}.`;
    case 'section': return `A ${q(check.value)} section with real text under it.`;
    case 'mentions': return `The description (outside the criteria) or an agent comment mentions ${q(check.value)}.`;
    case 'link': return 'A new link on the ticket or in its description.';
    case 'issue_link': return `The ticket is linked to ${check.value}.`;
    case 'attachment': return check.value ? `A new attachment matching ${q(check.value)}.` : 'Any new attachment.';
    case 'comment': return check.needsPerson ? 'The agent posts a comment; a person checks what it says.' : 'The agent posts a comment.';
    case 'pr_merged': return 'A connected pull request is merged.';
    case 'build_passing': return 'The latest connected build passed.';
    case 'field': return `${cap(check.field)} is ${q(check.value)}.`;
    case 'unchanged': return `${cap(check.field)} is not changed.`;
    case 'count': return check.tagged
      ? `At least ${check.min} list items${check.section ? ` under ${q(check.section)}` : ''}.`
      : `At least ${check.min} ${check.noun}${check.section ? ` under ${q(check.section)}` : ''} as list items; a person checks they are right.`;
    case 'mentions_all': return check.tagged
      ? `The description mentions each of ${check.values.map(q).join(', ')}.`
      : `The description mentions each of ${check.values.map(q).join(', ')}; a person checks each is covered.`;
    case 'all': return (check.parts || []).map(describeCheck).join(' ');
    case 'not_mentions': return `${q(check.value)} does not appear in the description or the agent's comments.`;
    case 'section_absent': return `No ${q(check.value)} section in the description.`;
    default:
      if (check.about === 'negation') return 'Says what not to do, or only under a condition. A person decides.';
      if (check.about === 'change') return 'Asks to change an existing section, not just to have it. A person decides.';
      if (check.about === 'alternatives') return 'Allows more than one answer ("High or Critical"). A person decides.';
      if (check.about === 'priority') return 'A priority range ("at least High"). A person decides.';
      return check.about ? `Can't tell which ${check.about} are meant. A person decides.` : 'No rule. A person decides.';
  }
}

/** The rule as tag text ("label payments"), or "" when there is no rule. */
export function tagFor(check) {
  if (!check) return '';
  switch (check.type) {
    case 'label': return `label ${check.value}`;
    case 'label_absent': return `no-label ${check.value}`;
    case 'priority': return `priority ${check.value}`;
    case 'status': return `status ${check.value}`;
    case 'section': return `section ${check.value}`;
    case 'mentions': return `mentions ${check.value}`;
    case 'link': return 'link';
    case 'issue_link': return `link ${check.value}`;
    case 'attachment': return check.value ? `attachment ${check.value}` : 'attachment';
    case 'comment': return 'comment';
    case 'pr_merged': return 'pr';
    case 'build_passing': return 'build';
    case 'field': return `field ${check.field} = ${check.value}`;
    case 'unchanged': return `unchanged ${check.field}`;
    case 'count': return `count ${check.min}${check.section ? ` in ${check.section}` : ''}`;
    case 'mentions_all': return `each ${check.values.join(', ')}`;
    case 'not_mentions': return `no-mention ${check.value}`;
    case 'section_absent': return `no-section ${check.value}`;
    case 'all': return (check.parts || []).map(tagFor).join(' ; ');
    default: return '';
  }
}

/** Rule kinds a person can write, for the help text. */
export const RULE_HELP = 'label X · no-label X · no-mention X · no-section X · priority High · status In Review · section Rollback plan · mentions X · '
  + 'field Due date = Dec 20 · unchanged assignee · count 3 in Risks · each A, B, C · attachment report.pdf · link KEY-12 · comment · pr · build · person';

const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
