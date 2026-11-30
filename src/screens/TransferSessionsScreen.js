import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, KeyboardAvoidingView, Platform, ActivityIndicator } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import api from '../services/api';
import { Screen, Card, PrimaryButton, GhostButton, Input } from '../components/UI';
import { colors, typography } from '../theme/theme';
import { formatDate } from '../utils/moment-lite';
import { isBiometricAvailable, getBiometricLabel, promptBiometricAuth } from '../services/biometrics';

// Steps: form -> confirm -> done
export default function TransferSessionsScreen({ navigation }) {
  const [info, setInfo] = useState(null); // { enabled, memberId, bundles, remainingThisMonth }
  const [history, setHistory] = useState([]);
  const [loadError, setLoadError] = useState(null);

  const [step, setStep] = useState('form');
  const [bundleId, setBundleId] = useState(null);
  const [count, setCount] = useState(1);
  const [memberId, setMemberId] = useState('');
  const [name, setName] = useState('');
  const [recipient, setRecipient] = useState(null);
  const [busy, setBusy] = useState(false);

  const [bioLabel, setBioLabel] = useState(null); // null = no Face ID / fingerprint on this phone
  const [needPassword, setNeedPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [result, setResult] = useState(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [{ data }, hist] = await Promise.all([api.get('/transfers'), api.get('/transfers/history').catch(() => ({ data: { transfers: [] } }))]);
      setInfo(data);
      setHistory(hist.data.transfers || []);
      if (data.bundles.length) {
        setBundleId((cur) => (data.bundles.some((b) => b.subscription_id === cur) ? cur : data.bundles[0].subscription_id));
      }
    } catch (err) {
      setLoadError(err.response?.data?.error || 'Could not load your bundles. Please try again.');
    }
  }, []);

  useFocusEffect(useCallback(() => {
    load();
    (async () => {
      if (await isBiometricAvailable()) setBioLabel(await getBiometricLabel());
      else setBioLabel(null);
    })();
  }, [load]));

  const bundle = info?.bundles.find((b) => b.subscription_id === bundleId);
  const maxCount = bundle
    ? Math.max(Math.min(bundle.sessions_left, info.remainingThisMonth ?? bundle.sessions_left), 0)
    : 0;
  const safeCount = Math.min(Math.max(count, 1), Math.max(maxCount, 1));

  const reset = () => {
    setStep('form'); setCount(1); setMemberId(''); setName(''); setRecipient(null);
    setPassword(''); setNeedPassword(false); setResult(null);
  };

  const checkRecipient = async () => {
    if (!memberId.trim() || !name.trim()) {
      Alert.alert('Who are you sending to?', 'Enter their Member ID and name. They can find their Member ID in Profile.');
      return;
    }
    setBusy(true);
    try {
      const { data } = await api.post('/transfers/check', { memberId: memberId.trim(), name: name.trim() });
      setRecipient(data.recipient);
      setNeedPassword(!bioLabel);
      setStep('confirm');
    } catch (err) {
      Alert.alert("Couldn't find this member", err.response?.data?.error || 'Please check the Member ID and name.');
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    let body = { subscriptionId: bundleId, memberId: memberId.trim(), name: name.trim(), sessions: safeCount };
    if (needPassword) {
      if (!password) { Alert.alert('Enter your password', 'Your password confirms it is really you.'); return; }
      body.password = password;
    } else {
      const ok = await promptBiometricAuth(`Send ${safeCount} session${safeCount === 1 ? '' : 's'} to ${recipient.displayName}`);
      if (!ok) { setNeedPassword(true); return; } // cancelled or failed: fall back to the password
    }
    setBusy(true);
    try {
      const { data } = await api.post('/transfers', body);
      setResult(data);
      setStep('done');
      load();
    } catch (err) {
      Alert.alert('Transfer not sent', err.response?.data?.error || 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  // ---- done ---------------------------------------------------------------------
  if (step === 'done' && result) {
    return (
      <Screen>
        <View style={styles.resultWrap}>
          <Text style={styles.resultIcon}>✅</Text>
          <Text style={styles.resultTitle}>Sessions sent</Text>
          <Text style={styles.resultText}>
            {result.transfer.sessions} session{result.transfer.sessions === 1 ? '' : 's'} sent to {result.recipient.displayName}.
            {'\n'}You have {result.sessionsLeft} left in this bundle.
          </Text>
          <PrimaryButton title="Done" onPress={() => navigation.goBack()} style={{ marginTop: 24, alignSelf: 'stretch' }} />
          <GhostButton title="Send more" onPress={reset} style={{ marginTop: 12, alignSelf: 'stretch' }} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 60, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          <TouchableOpacity onPress={() => (step === 'confirm' ? setStep('form') : navigation.goBack())} hitSlop={12}>
            <Text style={styles.back}>‹ Back</Text>
          </TouchableOpacity>
          <Text style={styles.title}>Transfer sessions</Text>
          <Text style={styles.subtitle}>Share sessions from your bundle with another Carbon member.</Text>

          {!info && !loadError ? <ActivityIndicator color={colors.red} style={{ marginTop: 40 }} /> : null}
          {loadError ? (
            <Card><Text style={styles.muted}>{loadError}</Text><GhostButton title="Try again" onPress={load} style={{ marginTop: 12 }} /></Card>
          ) : null}

          {info && step === 'form' ? (
            !info.enabled ? (
              <Card><Text style={styles.muted}>Session transfers aren't available right now.</Text></Card>
            ) : info.bundles.length === 0 ? (
              <Card>
                <Text style={styles.cardTitle}>No sessions to share</Text>
                <Text style={styles.muted}>
                  You can share sessions from an active session bundle (like 12 or 20 sessions). Monthly packages, Drop In,
                  Personal Training, corporate packages and sessions you received from someone else can't be transferred.
                </Text>
              </Card>
            ) : (
              <>
                <Text style={styles.label}>From bundle</Text>
                {info.bundles.map((b) => {
                  const on = b.subscription_id === bundleId;
                  return (
                    <TouchableOpacity key={b.subscription_id} onPress={() => { setBundleId(b.subscription_id); setCount(1); }} activeOpacity={0.8}>
                      <Card style={[styles.bundle, on && styles.bundleOn]}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.bundleName}>{b.name}</Text>
                          <Text style={styles.muted}>{b.branch_name} · expires {formatDate(b.end_date)}</Text>
                        </View>
                        <Text style={styles.bundleLeft}>{b.sessions_left}<Text style={styles.bundleLeftSmall}> left</Text></Text>
                      </Card>
                    </TouchableOpacity>
                  );
                })}

                <Text style={[styles.label, { marginTop: 8 }]}>Sessions to send</Text>
                {maxCount > 0 ? (
                  <View style={styles.stepper}>
                    <TouchableOpacity style={styles.stepBtn} onPress={() => setCount(Math.max(safeCount - 1, 1))} disabled={safeCount <= 1}>
                      <Text style={[styles.stepBtnText, safeCount <= 1 && { opacity: 0.3 }]}>−</Text>
                    </TouchableOpacity>
                    <Text style={styles.stepValue}>{safeCount}</Text>
                    <TouchableOpacity style={styles.stepBtn} onPress={() => setCount(Math.min(safeCount + 1, maxCount))} disabled={safeCount >= maxCount}>
                      <Text style={[styles.stepBtnText, safeCount >= maxCount && { opacity: 0.3 }]}>+</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <Text style={styles.muted}>You've reached this month's transfer limit.</Text>
                )}
                {info.remainingThisMonth != null && maxCount > 0 ? (
                  <Text style={styles.hint}>You can send up to {info.remainingThisMonth} more this month.</Text>
                ) : null}

                <Text style={[styles.label, { marginTop: 20 }]}>Send to</Text>
                <Input label="Their Member ID" value={memberId} onChangeText={setMemberId} keyboardType="number-pad" placeholder="e.g. 1234" />
                <Input label="Their name" value={name} onChangeText={setName} autoCapitalize="words" placeholder="First name, as on their account" />
                <Text style={styles.hint}>They can find their Member ID at the top of their Profile page. Both must match their account.</Text>

                <PrimaryButton title="Continue" onPress={checkRecipient} loading={busy} disabled={maxCount < 1} style={{ marginTop: 16 }} />
              </>
            )
          ) : null}

          {info && step === 'confirm' && recipient && bundle ? (
            <>
              <Card style={{ marginTop: 4 }}>
                <Text style={styles.confirmBig}>{safeCount} session{safeCount === 1 ? '' : 's'}</Text>
                <Text style={styles.confirmTo}>to {recipient.displayName} <Text style={styles.muted}>· ID {recipient.id}</Text></Text>
                <View style={styles.divider} />
                <Row label="From" value={bundle.name} />
                <Row label="Branch" value={bundle.branch_name} />
                <Row label="Valid until" value={formatDate(bundle.end_date)} />
                <Row label="You'll have left" value={String(bundle.sessions_left - safeCount)} last />
              </Card>
              <Text style={styles.hint}>Transfers are instant. Please check the name before you send.</Text>

              {needPassword ? (
                <View style={{ marginTop: 16 }}>
                  <Input label="Your password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" />
                </View>
              ) : null}

              <PrimaryButton
                title={needPassword || !bioLabel ? 'Send sessions' : `Confirm with ${bioLabel}`}
                onPress={send}
                loading={busy}
                style={{ marginTop: 16 }}
              />
              <GhostButton title="Cancel" onPress={() => setStep('form')} style={{ marginTop: 12 }} />
            </>
          ) : null}

          {step === 'form' && history.length ? (
            <>
              <Text style={[styles.label, { marginTop: 32 }]}>Recent transfers</Text>
              <Card>
                {history.slice(0, 10).map((t, i) => (
                  <View key={t.id} style={[styles.histRow, i < Math.min(history.length, 10) - 1 && styles.rowBorder]}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.histTitle}>
                        {t.direction === 'sent' ? `To ${t.otherName}` : `From ${t.otherName}`}
                      </Text>
                      <Text style={styles.muted}>{t.packageName} · {formatDate(t.createdAt)}{t.status === 'reversed' ? ' · undone by staff' : ''}</Text>
                    </View>
                    <Text style={[styles.histCount, { color: t.direction === 'sent' ? colors.gray : colors.success }]}>
                      {t.direction === 'sent' ? '−' : '+'}{t.sessions}
                    </Text>
                  </View>
                ))}
              </Card>
            </>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

function Row({ label, value, last }) {
  return (
    <View style={[styles.row, !last && styles.rowBorder]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  back: { color: colors.gray, fontSize: 16, marginBottom: 12 },
  title: { color: colors.white, fontSize: 26, fontFamily: typography.fontFamily.display, textTransform: 'uppercase', letterSpacing: 0.5 },
  subtitle: { color: colors.gray, fontSize: 14, marginTop: 6, marginBottom: 20, lineHeight: 20 },
  label: { color: colors.gray, fontSize: 12, fontWeight: '700', letterSpacing: 0.6, marginBottom: 10, textTransform: 'uppercase' },
  muted: { color: colors.gray, fontSize: 13, lineHeight: 19 },
  hint: { color: colors.gray, fontSize: 12, lineHeight: 17, marginTop: 8 },
  cardTitle: { color: colors.white, fontSize: 16, fontWeight: '700', marginBottom: 6 },
  bundle: { flexDirection: 'row', alignItems: 'center', marginBottom: 10, gap: 12 },
  bundleOn: { borderColor: colors.red },
  bundleName: { color: colors.white, fontSize: 15, fontWeight: '700', marginBottom: 2 },
  bundleLeft: { color: colors.white, fontSize: 22, fontWeight: '800' },
  bundleLeftSmall: { color: colors.gray, fontSize: 12, fontWeight: '600' },
  stepper: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', borderWidth: 1, borderColor: colors.border, borderRadius: 999 },
  stepBtn: { width: 52, height: 48, alignItems: 'center', justifyContent: 'center' },
  stepBtnText: { color: colors.white, fontSize: 24, fontWeight: '600' },
  stepValue: { color: colors.white, fontSize: 20, fontWeight: '800', minWidth: 44, textAlign: 'center' },
  confirmBig: { color: colors.white, fontSize: 28, fontWeight: '800' },
  confirmTo: { color: colors.white, fontSize: 17, fontWeight: '600', marginTop: 4 },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: 14 },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10, gap: 12 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  rowLabel: { color: colors.gray, fontSize: 14 },
  rowValue: { color: colors.white, fontSize: 14, fontWeight: '700', flexShrink: 1, textAlign: 'right' },
  histRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  histTitle: { color: colors.white, fontSize: 15, fontWeight: '600', marginBottom: 2 },
  histCount: { fontSize: 18, fontWeight: '800' },
  resultWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  resultIcon: { fontSize: 56 },
  resultTitle: { color: colors.white, fontSize: 24, fontWeight: '800', marginTop: 14, textAlign: 'center' },
  resultText: { color: colors.gray, fontSize: 15, lineHeight: 22, marginTop: 8, textAlign: 'center' },
});
