/**
 * Settings form and Done-gate steps, shared by the admin page and the project page.
 */
import React, { useState } from 'react';
import {
  Button, Heading, Inline, Label, List, ListItem, SectionMessage, Stack, Strong, Text, Textfield, Toggle,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const asText = (list) => (Array.isArray(list) ? list.join(', ') : list || '');

export function GateSteps({ number }) {
  return (
    <Stack space="space.100">
      <Heading size="small">{number ? `${number}. ` : ''}Turn on the Done gate</Heading>
      <Text>Jira asks a person to add workflow rules, so this step is manual (about a minute):</Text>
      <List type="ordered">
        <ListItem><Text>Open the workflow. In a team-managed space: <Strong>Space settings → Work types → Task → Edit workflow</Strong>. In a company-managed project: <Strong>Project settings → Workflows → edit</Strong>.</Text></ListItem>
        <ListItem><Text>Click the arrow into <Strong>Done</Strong> (shown as "Any" in a team-managed space), then the <Strong>+</Strong> next to <Strong>Validate details</Strong> (or <Strong>Add rule</Strong>).</Text></ListItem>
        <ListItem><Text>Pick <Strong>Claimcheck verified work gate</Strong>, choose <Strong>Add</Strong>, then <Strong>Update workflow</Strong> (or save). Add it to every transition into Done.</Text></ListItem>
      </List>
    </Stack>
  );
}

export function SettingsForm({ initial, canEdit = true, number }) {
  const [settings, setSettings] = useState({
    ...initial,
    extraAgentIds: asText(initial?.extraAgentIds),
    verifyStatuses: asText(initial?.verifyStatuses),
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const save = async () => {
    setBusy(true);
    const r = await invoke('saveSettings', settings);
    setBusy(false);
    setMessage(r?.ok ? { appearance: 'success', text: 'Settings saved.' } : { appearance: 'error', text: r?.error });
  };

  return (
    <Stack space="space.100">
      <Heading size="small">{number ? `${number}. ` : ''}Settings</Heading>
      {!canEdit && <Text size="small">Only Jira admins can change these.</Text>}
      {message && <SectionMessage appearance={message.appearance}><Text>{message.text}</Text></SectionMessage>}
      <Inline space="space.100" alignBlock="center">
        <Toggle id="autoCorrect" isDisabled={!canEdit} isChecked={settings.autoCorrect} onChange={() => setSettings((s) => ({ ...s, autoCorrect: !s.autoCorrect }))} />
        <Label labelFor="autoCorrect">Send unfinished work back automatically (agents with their own account). For Rovo agents, Claimcheck asks a person to press Send back, because Rovo agents only respond to people.</Label>
      </Inline>
      <Label labelFor="maxAttempts">Attempts before a person takes over</Label>
      <Textfield id="maxAttempts" type="number" isDisabled={!canEdit} defaultValue={String(settings.maxAttempts)} onChange={(e) => { const v = e.target.value; setSettings((s) => ({ ...s, maxAttempts: v })); }} />
      <Label labelFor="verifyStatuses">Check the work when a ticket enters these statuses (comma separated)</Label>
      <Textfield id="verifyStatuses" isDisabled={!canEdit} defaultValue={settings.verifyStatuses} onChange={(e) => { const v = e.target.value; setSettings((s) => ({ ...s, verifyStatuses: v })); }} />
      <Label labelFor="extraAgentIds">Other agent account ids (optional, comma separated)</Label>
      <Textfield id="extraAgentIds" isDisabled={!canEdit} defaultValue={settings.extraAgentIds} onChange={(e) => { const v = e.target.value; setSettings((s) => ({ ...s, extraAgentIds: v })); }} />
      <Text size="small">Use this for an agent whose Jira account isn't marked as an app account.</Text>
      {canEdit && (
        <Inline>
          <Button isDisabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save settings'}</Button>
        </Inline>
      )}
    </Stack>
  );
}
