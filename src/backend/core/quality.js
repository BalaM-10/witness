/**
 * How much a ticket's acceptance criteria actually let Claimcheck check.
 * A green receipt only means something when the criteria are concrete,
 * so Claimcheck says how many it could check and flags vague ones.
 */

const VAGUE = /\b(clear(ly)?|clean(er)?|good|nice(ly)?|proper(ly)?|appropriate(ly)?|correct(ly)?|robust|better|improved?|polish(ed)?|user[- ]friendly|intuitive|as needed|where (needed|necessary)|etc|seamless(ly)?|high[- ]quality|works? (well|fine)|looks? (good|right))\b/i;

export const QUALITY = {
  NONE: 'none',       // no acceptance criteria at all
  WEAK: 'weak',       // most criteria can't be checked, or several are vague
  OK: 'ok',           // most criteria can be checked
  STRONG: 'strong',   // every criterion can be checked
};

export function assessContract(contract) {
  const criteria = contract?.criteria || [];
  const total = criteria.length;
  const warnings = [];
  for (const c of criteria) {
    const words = c.text.split(/\s+/).filter(Boolean);
    const vague = c.text.match(VAGUE);
    if (c.check.type === 'unknown' && vague) {
      warnings.push({ id: c.id, text: c.text, reason: `"${vague[0]}" can't be measured, so a person has to judge it.` });
    } else if (c.check.type === 'unknown') {
      warnings.push({ id: c.id, text: c.text, reason: 'Claimcheck has no rule for this, so a person has to confirm it.' });
    } else if (c.check.type === 'attachment' && !c.check.value) {
      warnings.push({ id: c.id, text: c.text, reason: 'Doesn\'t name the file, so any new attachment counts. Name it, for example "test-report.pdf".' });
    } else if (c.check.type === 'link') {
      warnings.push({ id: c.id, text: c.text, reason: 'Any new link counts. Claimcheck shows the link so a person can see it is the right one.' });
    } else if (words.length < 3) {
      warnings.push({ id: c.id, text: c.text, reason: 'Very short. Check it says what you mean.' });
    }
  }
  const isPartial = (check) => ['count', 'mentions_all'].includes(check?.type) && !check.tagged;
  const checkable = criteria.filter((c) => c.check.type !== 'unknown' && !isPartial(c.check)).length;
  const partly = criteria.filter((c) => isPartial(c.check)).length;
  const vagueCount = warnings.filter((w) => w.reason.includes("can't be measured")).length;

  let level = QUALITY.OK;
  if (total === 0) level = QUALITY.NONE;
  else if (checkable / total < 0.5 || vagueCount >= 2) level = QUALITY.WEAK;
  else if (checkable === total) level = QUALITY.STRONG;

  const percent = total ? Math.round((checkable / total) * 100) : 0;
  return { level, total, checkable, partly, percent, needsPerson: total - checkable, warnings, message: messageFor(level, checkable, total, partly) };
}

function messageFor(level, checkable, total, partly = 0) {
  if (level === QUALITY.NONE) return 'This ticket has no acceptance criteria, so Claimcheck has nothing to check.';
  const base = `Claimcheck can check ${checkable} of ${total} criteria automatically${partly ? ` and ${partly} in part` : ''}.`;
  if (level === QUALITY.WEAK) return `${base} The criteria are too vague for a green receipt to mean much. Make them specific, or add [check: ...] tags.`;
  if (level === QUALITY.STRONG) return base;
  return `${base} The rest go to a person.`;
}

/** One line for the receipt: how much of the verdict rests on automatic checks. */
export function coverageLine(counts) {
  if (!counts?.total) return 'No acceptance criteria to check.';
  const byPerson = counts.byPerson || 0;
  const auto = counts.total - counts.cantVerify - byPerson;
  const people = counts.cantVerify ? `, ${counts.cantVerify} need${counts.cantVerify === 1 ? 's' : ''} a person` : '';
  const confirmed = byPerson ? `, ${byPerson} answered by a person` : '';
  return `Checked automatically: ${auto} of ${counts.total}${confirmed}${people}.`;
}
