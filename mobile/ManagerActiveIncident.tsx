import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { createSupabaseManagerClient } from './supabaseManager.mjs';
import { canManagerMarkSafe, canManagerRecordException, groupIncidentRoster } from './manifestActions.mjs';

type Client = ReturnType<typeof createSupabaseManagerClient>;
type Roster = Awaited<ReturnType<Client['loadIncidentRoster']>>;
type Decision =
  | { kind: 'accountability'; employeeId: string; name: string; outcome: 'manager_marked_safe' | 'manager_exception' }
  | { kind: 'end'; outcome: 'resolved' | 'aborted' };

const outcomeLabels: Record<string, string> = {
  safe: 'Safe outcome recorded',
  unconfirmed: 'Follow-up needed',
  manager_marked_safe: 'Manager marked safe',
  manager_exception: 'Manager exception recorded',
  employee_reported_safe: 'Employee reported safe',
};

function RosterAction({ label, accessibilityLabel, disabled, tone = 'secondary', onPress }: {
  label: string;
  accessibilityLabel?: string;
  disabled: boolean;
  tone?: 'primary' | 'secondary' | 'danger';
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={[styles.action, tone === 'primary' && styles.primaryAction, tone === 'danger' && styles.dangerAction, disabled && styles.disabledAction]}>
      <Text style={[styles.actionText, tone === 'primary' && styles.primaryActionText, tone === 'danger' && styles.dangerActionText]}>{label}</Text>
    </Pressable>
  );
}

export function ManagerActiveIncident({ client, workplaceId, incident, expanded, onEnded }: {
  client: Client;
  workplaceId: string;
  incident: { id: string; title: string };
  expanded: boolean;
  onEnded: () => Promise<void>;
}) {
  const [roster, setRoster] = useState<Roster | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reason, setReason] = useState('');
  const [hazardCleared, setHazardCleared] = useState(false);
  const [busy, setBusy] = useState(true);
  const [status, setStatus] = useState('');
  const incidentId = incident.id;

  useEffect(() => {
    let current = true;
    void client.loadIncidentRoster(workplaceId, incidentId).then((rows) => {
      if (current) setRoster(rows);
    }).catch(() => {
      if (current) setStatus('Could not read the roster. Refresh to try again.');
    }).finally(() => {
      if (current) setBusy(false);
    });
    return () => { current = false; };
  }, [client, workplaceId, incidentId]);

  useEffect(() => {
    if (!expanded || busy || decision) return;
    let current = true;
    let pending = false;
    const timer = setInterval(async () => {
      if (pending || AppState.currentState !== 'active') return;
      pending = true;
      try {
        const rows = await client.loadIncidentRoster(workplaceId, incidentId);
        if (current) setRoster(rows);
      } catch {
        if (current) setStatus('Could not refresh the roster. The displayed records may be out of date.');
      } finally {
        pending = false;
      }
    }, 10_000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [expanded, busy, decision, client, workplaceId, incidentId]);

  async function refresh() {
    setBusy(true);
    setRoster(null);
    setStatus('');
    try {
      setRoster(await client.loadIncidentRoster(workplaceId, incidentId));
    } catch {
      setStatus('Could not read the roster. Refresh to try again.');
    } finally {
      setBusy(false);
    }
  }

  function review(next: Decision) {
    setDecision(next);
    setReason('');
    setHazardCleared(false);
    setStatus('');
  }

  async function confirm() {
    if (!decision || busy) return;
    setBusy(true);
    try {
      if (decision.kind === 'accountability') {
        await client.recordManagerAccountability({
          workplaceId, incidentId, employeeId: decision.employeeId, outcome: decision.outcome, reason,
        });
        setDecision(null);
        await refresh();
      } else {
        await client.endWorkplaceIncident({ workplaceId, incidentId, outcome: decision.outcome, reason, hazardCleared });
        await onEnded();
      }
    } catch (error) {
      setDecision(null);
      setRoster(null);
      const message = error instanceof Error ? error.message : 'Bouncer could not confirm the action.';
      setStatus(`${message} Refresh the workplace before trying again.`);
    } finally {
      setBusy(false);
    }
  }

  const resolving = decision?.kind === 'end' && decision.outcome === 'resolved';
  const canResolve = roster?.every((row) => [
    'manager_marked_safe', 'manager_exception', 'employee_reported_safe',
  ].includes(row.accountabilityStatus)) ?? false;
  const groups = roster ? groupIncidentRoster(roster) : null;
  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={styles.title}>{incident.title} roster</Text>
      {!decision && <>
        {groups && roster && <View style={styles.summary}>
          <Text style={styles.sectionTitle}>{groups.followUp.length} need follow-up</Text>
          <Text style={styles.detail}>{groups.acknowledgedCount} of {roster.length} acknowledged · {groups.recorded.length} outcomes recorded</Text>
        </View>}
        <RosterAction label="Refresh roster" disabled={busy} onPress={() => void refresh()} />
        <Text style={styles.detail}>Updates every 10 seconds while open.</Text>
        {groups && [
          { label: 'Needs follow-up', rows: groups.followUp },
          { label: 'Outcomes recorded', rows: groups.recorded },
        ].filter(({ rows }) => rows.length > 0).map(({ label, rows }) => (
          <View key={label} style={styles.group}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>{label}</Text>
            {rows.map((row) => <View key={row.employeeId} style={styles.employee}>
              <Text style={styles.name}>{row.name}</Text>
              <Text style={styles.detail}>{row.acknowledgedAt ? 'Acknowledged' : 'Awaiting acknowledgement'}</Text>
              <Text style={styles.outcome}>{outcomeLabels[row.accountabilityStatus] ?? 'Accountability unknown'}</Text>
              {canManagerMarkSafe(row) && <RosterAction label="Mark safe" accessibilityLabel={`Mark ${row.name} safe`} disabled={busy} onPress={() => review({
                kind: 'accountability', employeeId: row.employeeId, name: row.name, outcome: 'manager_marked_safe',
              })} />}
              {canManagerRecordException(row) && <RosterAction label="Record exception" accessibilityLabel={`Record exception for ${row.name}`} disabled={busy} onPress={() => review({
                kind: 'accountability', employeeId: row.employeeId, name: row.name, outcome: 'manager_exception',
              })} />}
            </View>)}
          </View>
        ))}
        <View style={styles.endSection}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>End incident</Text>
          {roster && !canResolve && <Text style={styles.detail}>Record an outcome for everyone before resolving.</Text>}
          <RosterAction label="Review resolution" tone="primary" disabled={busy || !canResolve} onPress={() => review({ kind: 'end', outcome: 'resolved' })} />
          <RosterAction label="Review abort" tone="danger" disabled={busy || !roster} onPress={() => review({ kind: 'end', outcome: 'aborted' })} />
        </View>
      </>}
      {decision && <View style={styles.review}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>{decision.kind === 'accountability' ? `${outcomeLabels[decision.outcome]} · ${decision.name}` : resolving ? 'Resolve incident' : 'Abort incident'}</Text>
        <Text style={styles.detail}>Reason required</Text>
        <TextInput accessibilityLabel="Reason" placeholder="Enter the reason" value={reason} onChangeText={setReason} maxLength={500} editable={!busy} multiline style={styles.reason} />
        {resolving && <View style={styles.hazard}>
          <Text style={styles.hazardLabel}>I confirm the hazard is clear</Text>
          <Switch accessibilityLabel="I confirm the hazard is clear" value={hazardCleared} onValueChange={setHazardCleared} disabled={busy} />
        </View>}
        <RosterAction label={decision.kind === 'accountability' ? 'Save outcome' : resolving ? 'Confirm resolution' : 'Confirm abort'} tone={decision.kind === 'end' && !resolving ? 'danger' : 'primary'} disabled={busy || reason.trim().length < 5 || (resolving && !hazardCleared)} onPress={() => void confirm()} />
        <RosterAction label="Cancel" disabled={busy} onPress={() => setDecision(null)} />
      </View>}
      {busy || status ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{busy ? 'Contacting Bouncer…' : status}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 12, paddingVertical: 14 },
  title: { color: '#14283f', fontSize: 23, fontWeight: '800' },
  sectionTitle: { color: '#14283f', fontSize: 17, fontWeight: '700' },
  summary: { backgroundColor: '#eaf3f1', borderRadius: 12, padding: 14, gap: 4 },
  detail: { color: '#52677c', fontSize: 14, lineHeight: 20 },
  group: { gap: 8 },
  employee: { borderColor: '#dbe4eb', borderWidth: 1, borderRadius: 12, padding: 12, gap: 6 },
  name: { color: '#14283f', fontSize: 16, fontWeight: '700' },
  outcome: { color: '#1e554d', fontSize: 14, fontWeight: '600' },
  endSection: { borderTopColor: '#dbe4eb', borderTopWidth: 1, paddingTop: 14, gap: 8 },
  review: { backgroundColor: '#f3f7fa', borderRadius: 12, padding: 12, gap: 8 },
  reason: { backgroundColor: '#ffffff', borderColor: '#708398', borderWidth: 1, borderRadius: 8, padding: 10, minHeight: 72, color: '#14283f' },
  hazard: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  hazardLabel: { color: '#14283f', flex: 1, fontSize: 15, fontWeight: '600' },
  action: { backgroundColor: '#e9eff4', borderRadius: 8, minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 8 },
  primaryAction: { backgroundColor: '#155b55' },
  dangerAction: { backgroundColor: '#f8e8e6' },
  disabledAction: { opacity: 0.5 },
  actionText: { color: '#173a51', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  primaryActionText: { color: '#ffffff' },
  dangerActionText: { color: '#872d24' },
});
