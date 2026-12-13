/**
 * Issue panel: the Claimcheck receipt on the ticket.
 * Shows claim vs. reality per acceptance criterion, damage with Restore,
 * who did the work, the agent's track record, and the actions.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  xcss, Box, Button, ButtonGroup, Heading, Inline, Lozenge, SectionMessage, Spinner,
  Stack, Strong, Text, TextArea, Textfield, User,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const VERDICT_UI = {
  verified: { label: 'Verified', appearance: 'success' },
  needs_review: { label: 'Needs review', appearance: 'moved' },
  failed: { label: 'Not verified', appearance: 'removed' },
  no_contract: { label: 'No acceptance criteria', appearance: 'default' },
  working: { label: 'Agent working', appearance: 'inprogress' },
};

const RESULT_UI = {
  verified: { label: 'Verified', appearance: 'success' },
  not_done: { label: 'Not done', appearance: 'removed' },
  cant_verify: { label: "Can't verify", appearance: 'moved' },
  pending: { label: 'Pending', appearance: 'default' },
};

const IDENTITY_TEXT = {
  own_account: 'Agent worked under its own account. Every change below is credited to it.',
  as_person: 'Agent worked as a person. Claimcheck checked when asked, so changes made before then were not observed.',
  test_agent: 'Built-in test agent. It cuts corners on purpose so you can see Claimcheck catch it.',
  agent_session: 'Agent worked in a Jira agent session. Jira credits its edits to the person who started it, so Claimcheck treats changes made during the session as the agent\'s.',
};

function useClaimcheck() {
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  const run = async (name, payload = {}) => {
    setBusy(name);
    setError(null);
    const response = await invoke(name, payload);
    if (response?.ok) setView(response.data);
    else setError(response?.error || 'Something went wrong.');
    setBusy(null);
  };

  useEffect(() => { run('getPanel'); }, []);
  return { view, busy, error, run };
}

const claimStyle = xcss({ backgroundColor: 'color.background.neutral', padding: 'space.150', borderRadius: 'border.radius' });
const rowStyle = xcss({ borderBottomWidth: 'border.width', borderBottomStyle: 'solid', borderBottomColor: 'color.border' });
const suggestStyle = xcss({ backgroundColor: 'color.background.discovery', borderRadius: 'border.radius' });

/** Warns when the criteria are too vague for a green receipt to mean much. */
function CriteriaQuality({ quality, compact }) {
  if (!quality || quality.level === 'none' || quality.level === 'strong') return null;
  const weak = quality.level === 'weak';
  if (compact && !weak) return null;
  return (
    <SectionMessage appearance={weak ? 'warning' : 'information'} title={weak ? 'These acceptance criteria are vague' : 'Some criteria need a person'}>
      <Text>{quality.message}</Text>
      {quality.warnings.slice(0, 5).map((w) => (
        <Text key={w.id} size="small">• {w.text}: {w.reason}</Text>
      ))}
    </SectionMessage>
  );
}

/** How Claimcheck read one criterion, with a way to correct the rule. */
function Reading({ item, help, busy, run }) {
  const [editing, setEditing] = useState(false);
  const [tag, setTag] = useState(item.tag || '');
  if (!item.key) return null;
  return (
    <Stack space="space.050">
      <Inline space="space.075" alignBlock="center">
        <Text size="small" color="color.text.subtlest">{item.ruleBy ? 'Rule set by a person:' : 'Read as:'} {item.reading}</Text>
        <Button appearance="subtle" spacing="compact" isDisabled={!!busy} onClick={() => setEditing(!editing)}>{editing ? 'Cancel' : 'Change rule'}</Button>
      </Inline>
      {item.ruleBy && item.ruleBy !== 'person' && (
        <Inline space="space.050" alignBlock="center"><Text size="small" color="color.text.subtlest">Set by</Text><User accountId={item.ruleBy} /></Inline>
      )}
      {editing && (
        <Stack space="space.050">
          <Textfield defaultValue={item.tag || ''} placeholder="e.g. label payments" onChange={(e) => setTag(e.target.value)} />
          <Text size="small" color="color.text.subtlest">{help}. Leave empty to go back to how Claimcheck reads the wording. Separate several rules with ";" (all must pass).</Text>
          <Inline space="space.100">
            <Button appearance="primary" isDisabled={!!busy} onClick={() => { run('setRule', { criterionKey: item.key, tag }); setEditing(false); }}>Save rule</Button>
            {item.ruleBy && <Button appearance="subtle" isDisabled={!!busy} onClick={() => { run('setRule', { criterionKey: item.key, tag: '' }); setEditing(false); }}>Use Claimcheck's reading</Button>}
          </Inline>
        </Stack>
      )}
    </Stack>
  );
}

/** A suggested rule for a criterion with none: nothing changes until a person accepts it. */
function Suggestion({ item, busy, run }) {
  const s = item.suggestion;
  if (!s) return null;
  return (
    <Box padding="space.075" xcss={suggestStyle}>
      <Stack space="space.050">
        <Text size="small"><Strong>{s.source === 'rovo' ? 'Rule suggested by a Rovo agent (not by Claimcheck):' : 'Suggested rule, read from the wording:'}</Strong> {s.reading}</Text>
        {s.checks && <Text size="small" color="color.text.subtle">{s.checks}</Text>}
        {s.agentReason && <Text size="small" color="color.text.subtlest">{`The agent's reason: ${s.agentReason}`}</Text>}
        <Text size="small" color="color.text.subtlest">{`Rule text: ${s.tag}`}</Text>
        <Inline space="space.100">
          <Button spacing="compact" appearance="primary" isDisabled={!!busy} onClick={() => run('acceptSuggestion', { criterionKey: item.key })}>Use this rule</Button>
          <Button spacing="compact" appearance="subtle" isDisabled={!!busy} onClick={() => run('dismissSuggestion', { criterionKey: item.key })}>Dismiss</Button>
        </Inline>
      </Stack>
    </Box>
  );
}

/** One button to accept every suggestion on the ticket, when there are several. */
function AcceptAll({ items, busy, run }) {
  const n = items.filter((c) => c.suggestion).length;
  if (n < 2) return null;
  return (
    <Inline space="space.100" alignBlock="center">
      <Text size="small" color="color.text.subtle">{`${n} criteria have a suggested rule. Each checks structure only; read them before you accept.`}</Text>
      <Button spacing="compact" isDisabled={!!busy} onClick={() => run('acceptAllSuggestions', {})}>{`Use all ${n}`}</Button>
    </Inline>
  );
}

/** Yes / No for a criterion the rules couldn't decide, and who answered. */
function Answer({ item, busy, run }) {
  if (item.confirmedBy) {
    return (
      <Inline space="space.075" alignBlock="center">
        <Text size="small" color="color.text.subtle">{item.confirmedOk ? 'Confirmed done by' : 'Marked not done by'}</Text>
        <User accountId={item.confirmedBy} />
        <Button appearance="subtle" spacing="compact" isDisabled={!!busy} onClick={() => run('confirmCriterion', { criterionKey: item.key, ok: null })}>Undo</Button>
      </Inline>
    );
  }
  if (item.result !== 'cant_verify') return null;
  return (
    <Inline space="space.100" alignBlock="center">
      <Text size="small">You decide:</Text>
      <Button spacing="compact" appearance="primary" isDisabled={!!busy} onClick={() => run('confirmCriterion', { criterionKey: item.key, ok: true })}>Done</Button>
      <Button spacing="compact" isDisabled={!!busy} onClick={() => run('confirmCriterion', { criterionKey: item.key, ok: false })}>Not done</Button>
    </Inline>
  );
}

function Criterion({ item, help, busy, run, canAnswer }) {
  const ui = item.confirmedBy
    ? (item.confirmedOk ? { label: 'Done (person)', appearance: 'success' } : { label: 'Not done (person)', appearance: 'removed' })
    : (RESULT_UI[item.result] || RESULT_UI.pending);
  return (
    <Box padding="space.100" xcss={rowStyle}>
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={ui.appearance}>{ui.label}</Lozenge>
          <Text>{item.text}</Text>
        </Inline>
        <Text size="small" color="color.text.subtle">{item.evidence}</Text>
        {item.alreadyTrue && <Text size="small" color="color.text.subtle">True before the agent started.</Text>}
        {item.ruleBy && item.result === 'verified' && !item.alreadyTrue && <Text size="small" color="color.text.subtlest">Passed by a rule a person set{item.suggestedBy ? ' from a suggestion' : ''}: it checks structure, not whether the content is right.</Text>}
        {item.falseClaim && <Text size="small" color="color.text.danger">The agent said this was done.</Text>}
        {item.admitted && item.result !== 'verified' && <Text size="small" color="color.text.subtle">The agent said it couldn't do this.</Text>}
        {canAnswer && <Answer item={item} busy={busy} run={run} />}
        <Reading item={item} help={help} busy={busy} run={run} />
        <Suggestion item={item} busy={busy} run={run} />
        {item.behaviour && item.result !== 'verified' && <Text size="small" color="color.text.subtle">{item.behaviour}</Text>}
      </Stack>
    </Box>
  );
}

function DamageItem({ item, onRestore, busy }) {
  const what = item.kind === 'attachment_removed' ? `Attachment "${item.filename}" deleted`
    : item.kind === 'label_removed' ? `Label "${item.value}" removed`
      : `Text ${item.kind === 'removed' ? 'removed' : 'overwritten'}`;
  return (
    <SectionMessage appearance={item.restored ? 'success' : 'warning'} title={item.restored ? `${what} (restored)` : what}>
      {item.beforeText && <Text>Was: "{item.beforeText.slice(0, 200)}"</Text>}
      {item.afterText && <Text>Now: "{item.afterText.slice(0, 200)}"</Text>}
      {!item.restored && item.restorable && (
        <Button appearance="warning" isDisabled={!!busy} onClick={() => onRestore(item.id)}>
          {busy === 'restore' ? 'Restoring…' : 'Restore'}
        </Button>
      )}
      {!item.restored && !item.restorable && (
        <Text size="small">{item.kind === 'attachment_removed'
          ? 'Jira deletes attachments permanently, so Claimcheck can\'t put this back. Upload the file again.'
          : 'This can\'t be put back automatically.'}</Text>
      )}
    </SectionMessage>
  );
}

function Receipt({ receipt, gate, confirm, help, busy, run }) {
  const [overriding, setOverriding] = useState(false);
  const [more, setMore] = useState(false);
  const [reason, setReason] = useState('');
  const verdict = VERDICT_UI[receipt.verdict] || VERDICT_UI.working;
  const agentDamage = receipt.damage.filter((d) => d.byAgent);
  const { counts } = receipt;
  const isTest = receipt.agent?.kind === 'test';
  const canSendBack = receipt.verdict === 'failed' && !receipt.override;
  const needsPerson = confirm ?? (receipt.verdict === 'needs_review' && !receipt.override);
  const falseClaims = receipt.criteria.filter((c) => c.falseClaim).length;

  return (
    <Stack space="space.200">
      {/* 1. The verdict, in one line */}
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={verdict.appearance} isBold>{verdict.label}</Lozenge>
        {receipt.verdict !== 'working' && counts.total > 0 && <Text><Strong>{counts.verified} of {counts.total}</Strong> criteria verified</Text>}
      </Inline>

      {/* 2. Claim vs reality */}
      {receipt.claim?.text && (
        <Box xcss={claimStyle}>
          <Stack space="space.050">
            <Text size="small" color="color.text.subtle">{receipt.claim.source === 'session' ? "Jira's record of the agent session" : 'The agent said'}</Text>
            <Text>"{receipt.claim.text.slice(0, 300)}"</Text>
            {falseClaims > 0 && (
              <Text color="color.text.danger">
                {receipt.claim.source === 'session'
                  ? `The session ended as complete, but ${falseClaims} ${falseClaims === 1 ? 'criterion is' : 'criteria are'} not done.`
                  : `${falseClaims} of those claims ${falseClaims === 1 ? 'is' : 'are'} not true.`}
              </Text>
            )}
          </Stack>
        </Box>
      )}

      {receipt.criteria.length > 0 && (
        <Stack space="space.0">
          <Heading size="xsmall">What is actually on the ticket</Heading>
          <AcceptAll items={receipt.criteria} busy={busy} run={run} />
          {receipt.criteria.map((c) => <Criterion key={c.id} item={c} help={help} busy={busy} run={run} canAnswer={!receipt.override && receipt.verdict !== 'working'} />)}
        </Stack>
      )}

      {receipt.verdict === 'no_contract' && receipt.added?.length > 0 && (
        <Stack space="space.100">
          <Heading size="xsmall">What the agent added</Heading>
          {receipt.added.map((t, i) => <SectionMessage key={`add-${i}`} appearance="information"><Text>{t}</Text></SectionMessage>)}
        </Stack>
      )}

      {receipt.unbackedSelfCheck && (
        <SectionMessage appearance="error" title="The agent says it checked its work, but no check ran">
          <Text>{`It wrote: "${receipt.unbackedSelfCheck.quote}"`}</Text>
          <Text size="small">Claimcheck records each completed Verify work check and who asked for it. None was recorded for this agent on this ticket while it was working, so nothing Claimcheck saw backs that statement.</Text>
        </SectionMessage>
      )}

      {receipt.unsupported?.length > 0 && (
        <SectionMessage appearance="warning" title="Figures that appear nowhere on the ticket">
          <Text>The agent added these specifics, but nothing on the ticket (its description before the agent, people's comments, attachment names, links) contains them. Check where they came from.</Text>
          {receipt.unsupported.some((f) => f.foundOn?.length) && <Text size="small" color="color.text.subtle">Some of them appear on other tickets in this project. The agent may have copied from the wrong ticket.</Text>}
          {receipt.unsupported.map((f, i) => (
            <Text key={`u-${i}`} size="small">• <Strong>{f.value}</Strong>: "{f.context}"{f.foundOn?.length ? ` Also appears on ${f.foundOn.join(', ')}.` : ''}</Text>
          ))}
        </SectionMessage>
      )}
      {receipt.unasked?.length > 0 && (
        <SectionMessage appearance="information" title="Fields changed that no criterion asked for">
          {receipt.unasked.map((f, i) => (
            <Text key={`f-${i}`} size="small">• {f.field}: "{f.from || 'empty'}" → "{f.to || 'empty'}"</Text>
          ))}
        </SectionMessage>
      )}

      {/* 3. Damage, each with a one-click Restore */}
      {agentDamage.length > 0 && (
        <Stack space="space.100">
          <Heading size="xsmall">{receipt.verdict === 'no_contract' ? 'What the agent replaced or removed (check it is what was asked)' : "Changes the agent shouldn't have made"}</Heading>
          {agentDamage.map((d) => <DamageItem key={d.id} item={d} busy={busy} onRestore={(id) => run('restore', { damageId: id })} />)}
        </Stack>
      )}

      <CriteriaQuality quality={receipt.quality} compact />

      {receipt.closedUnverified && (
        <SectionMessage appearance="error" title="Closed without verification">
          <Text>{`This ticket reached Done on ${new Date(receipt.closedUnverified.at).toLocaleString()} while ${receipt.closedUnverified.reason.replace(/\.$/, '')}. Nothing stopped the move, so the Done gate is probably not on for its workflow.`}</Text>
        </SectionMessage>
      )}
      {receipt.stale && (
        <SectionMessage appearance="warning" title="Changed since it was verified">
          <Text>Someone edited {receipt.stale.fields.join(', ')} after Claimcheck verified this ticket. Click Re-check before moving it to Done.</Text>
        </SectionMessage>
      )}
      {!gate.allow && !receipt.stale && <SectionMessage appearance="error" title="Done is blocked"><Text>{gate.message}</Text></SectionMessage>}
      {receipt.override && (
        <SectionMessage appearance="information" title={receipt.override.kind === 'confirmed' ? 'Confirmed by a person' : 'Accepted by a person'}>
          <Inline space="space.050"><User accountId={receipt.override.by} /><Text>: {receipt.override.reason}</Text></Inline>
        </SectionMessage>
      )}

      {/* 4. Actions */}
      <ButtonGroup>
        {canSendBack && (
          <Button appearance="primary" isDisabled={!!busy} onClick={() => run('sendBack')}>
            {busy === 'sendBack' ? 'Sending…' : 'Send back to agent'}
          </Button>
        )}
        {needsPerson && (
          <Button appearance="primary" isDisabled={!!busy} onClick={() => setOverriding(!overriding)}>I checked it, allow Done…</Button>
        )}
        <Button appearance={receipt.stale ? 'primary' : 'default'} isDisabled={!!busy} onClick={() => run('recheck')}>{busy === 'recheck' ? 'Checking…' : 'Re-check'}</Button>
        <Button appearance="subtle" onClick={() => setMore(!more)}>{more ? 'Less' : 'More'}</Button>
      </ButtonGroup>

      {more && (
        <ButtonGroup>
          {canSendBack && <Button appearance="subtle" isDisabled={!!busy} onClick={() => setOverriding(!overriding)}>Accept without verification…</Button>}
          <Button appearance="subtle" isDisabled={!!busy} onClick={() => run('runTestAgent')}>{busy === 'runTestAgent' ? 'Test agent working…' : 'Run test agent again'}</Button>
        </ButtonGroup>
      )}

      {overriding && (
        <Stack space="space.100">
          <TextArea
            placeholder={needsPerson
              ? 'What did you check? This is recorded on the ticket.'
              : 'Why is this work acceptable without full verification? This is recorded on the ticket.'}
            defaultValue=""
            onChange={(e) => setReason(e.target.value)}
          />
          <Inline space="space.100">
            <Button appearance="danger" isDisabled={!!busy || reason.trim().length < 5} onClick={() => { run('override', { reason }); setOverriding(false); }}>{needsPerson ? 'Confirm and allow Done' : 'Record override'}</Button>
            <Button appearance="subtle" onClick={() => setOverriding(false)}>Cancel</Button>
          </Inline>
        </Stack>
      )}

      {/* 5. Details */}
      <Stack space="space.050">
        <Inline space="space.075" alignBlock="center">
          <Text size="small" color="color.text.subtle">Work by</Text>
          {isTest || !receipt.agent?.id || receipt.agent.id === 'rovo'
            ? <Text size="small">{receipt.agent?.name || 'Unknown agent'}</Text>
            : <User accountId={receipt.agent.id} />}
          {receipt.tallyText && <Text size="small" color="color.text.subtle">· {receipt.tallyText}</Text>}
        </Inline>
        <Text size="small" color="color.text.subtlest">{IDENTITY_TEXT[receipt.identity] || ''}</Text>
        <Text size="small" color="color.text.subtlest">
          {[counts.total > 0 ? receipt.coverage : null, `Attempt ${receipt.attempt}`, `Checked ${new Date(receipt.checkedAt).toLocaleString()}`].filter(Boolean).join(' · ')}
        </Text>
      </Stack>
    </Stack>
  );
}

function Empty({ contract, quality, help, busy, run }) {
  const n = contract?.criteria?.length || 0;
  return (
    <Stack space="space.200">
      <Text>Claimcheck hasn't seen an AI agent work on this ticket yet. When one does, Claimcheck checks the work here before it can be marked Done.</Text>
      <Text size="small">Setup, settings and a report of agent work are on the Claimcheck page in this project's navigation.</Text>
      {n > 0
        ? (
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Lozenge appearance={quality?.percent >= 80 ? 'success' : quality?.percent >= 50 ? 'inprogress' : 'moved'} isBold>{quality?.percent ?? 0}%</Lozenge>
              <Text>{quality?.message}</Text>
            </Inline>
            <Text size="small" color="color.text.subtle">Before an agent starts, check how Claimcheck read each criterion. Change a rule if it is wrong; anything without a rule goes to a person.</Text>
            <AcceptAll items={contract.criteria} busy={busy} run={run} />
            <Stack space="space.0">
              {contract.criteria.map((c) => (
                <Box key={c.id} padding="space.100" xcss={rowStyle}>
                  <Stack space="space.050">
                    <Text>{c.text}</Text>
                    <Reading item={c} help={help} busy={busy} run={run} />
                    <Suggestion item={c} busy={busy} run={run} />
                    {c.behaviour && <Text size="small" color="color.text.subtle">{c.behaviour}</Text>}
                  </Stack>
                </Box>
              ))}
            </Stack>
            <CriteriaQuality quality={quality} />
          </Stack>
        )
        : <SectionMessage appearance="warning" title="No acceptance criteria"><Text>Add an "Acceptance criteria" heading with a list below it, so Claimcheck knows what "done" means.</Text></SectionMessage>}
      <ButtonGroup>
        <Button appearance="primary" isDisabled={!!busy} onClick={() => run('runTestAgent')}>
          {busy === 'runTestAgent' ? 'Test agent working…' : 'Try it: run the test agent'}
        </Button>
        {n > 0 && (
          <Button isDisabled={!!busy} onClick={() => run('checkNow')}>
            {busy === 'checkNow' ? 'Checking…' : 'Check this ticket now'}
          </Button>
        )}
      </ButtonGroup>
    </Stack>
  );
}

function App() {
  const { view, busy, error, run } = useClaimcheck();
  if (!view && !error) return <Spinner label="Loading Claimcheck" />;
  return (
    <Stack space="space.200">
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {view?.detection && <SectionMessage appearance="warning" title="Can't tell which edits were the agent's"><Text>{view.detection}</Text></SectionMessage>}
      {view?.receipt
        ? <Receipt receipt={view.receipt} gate={view.gate} confirm={view.confirm} help={view.ruleHelp} busy={busy} run={run} />
        : view && <Empty contract={view.contract} quality={view.quality} help={view.ruleHelp} busy={busy} run={run} />}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
