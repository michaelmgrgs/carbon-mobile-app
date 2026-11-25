import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Alert, ScrollView, KeyboardAvoidingView, Platform, ActivityIndicator, AppState } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import api from '../services/api';
import { Screen, Card, PrimaryButton, GhostButton, Input } from '../components/UI';
import { colors } from '../theme/theme';
import { formatDate } from '../utils/moment-lite';

const POLL_MS = 2000;
const GIVE_UP_AFTER_CLOSE_MS = 30000; // keep checking this long after the payment window closes

export default function PackageDetailScreen({ route, navigation }) {
  const { pkg } = route.params;
  const price = `${Number(pkg.price).toLocaleString()} EGP`;

  // "Request & pay at the gym"
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState('');
  const [requested, setRequested] = useState(false);

  // Online payment. Shown only when the server says this member can pay in the app.
  const [canPay, setCanPay] = useState(false);
  const [pay, setPay] = useState({ state: 'idle' }); // idle | starting | checking | paid | failed | pending
  const pollTimer = useRef(null);
  const closedAt = useRef(null);
  const paymentId = useRef(null);

  useEffect(() => {
    api.get('/payments/config').then((res) => setCanPay(!!res.data.enabled)).catch(() => setCanPay(false));
    return () => clearTimeout(pollTimer.current);
  }, []);

  const stopPolling = () => clearTimeout(pollTimer.current);

  // Ask the server (never the payment page) whether Paymob confirmed the payment.
  const checkStatus = useCallback(async () => {
    if (!paymentId.current) return;
    try {
      const { data } = await api.get(`/payments/${paymentId.current}`);
      const p = data.payment;
      if (p.status === 'paid') {
        stopPolling();
        WebBrowser.dismissBrowser().catch(() => {}); // closes the sheet on iOS
        setPay({ state: 'paid', payment: p });
        return;
      }
      if (p.status === 'failed') {
        stopPolling();
        WebBrowser.dismissBrowser().catch(() => {});
        setPay({ state: 'failed' });
        return;
      }
    } catch (err) {
      // network blip: keep trying
    }
    if (closedAt.current && Date.now() - closedAt.current > GIVE_UP_AFTER_CLOSE_MS) {
      setPay({ state: 'pending' });
      return;
    }
    pollTimer.current = setTimeout(checkStatus, POLL_MS);
  }, []);

  // Coming back to the app (e.g. from a bank or wallet app) -> check right away.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && pay.state === 'checking') { stopPolling(); checkStatus(); }
    });
    return () => sub.remove();
  }, [pay.state, checkStatus]);

  const startPayment = async () => {
    setPay({ state: 'starting' });
    try {
      const { data } = await api.post('/payments', { packageId: pkg.package_id });
      paymentId.current = data.paymentId;
      closedAt.current = null;
      setPay({ state: 'checking' });
      stopPolling();
      pollTimer.current = setTimeout(checkStatus, POLL_MS);

      await WebBrowser.openBrowserAsync(data.checkoutUrl, {
        presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
        dismissButtonStyle: 'close',
        toolbarColor: colors.black,
        controlsColor: colors.red,
        enableBarCollapsing: false,
        showTitle: true,
      });
      // The payment window was closed (by the member or by us): give the server a
      // little longer, then show the result.
      closedAt.current = Date.now();
      stopPolling();
      checkStatus();
    } catch (err) {
      stopPolling();
      setPay({ state: 'idle' });
      Alert.alert('Could not start payment', err.response?.data?.error || 'Please try again, or request the package and pay at the gym.');
    }
  };

  const sendRequest = async () => {
    if (loading || requested) return;
    setLoading(true);
    try {
      const { data } = await api.post('/subscriptions/request', { packageId: pkg.package_id, note });
      setRequested(true);
      Alert.alert('Request sent ✅', data.message, [
        { text: 'Great', onPress: () => navigation.goBack() },
      ]);
    } catch (err) {
      Alert.alert('Could not send request', err.response?.data?.error || 'Please try again shortly.');
    } finally {
      setLoading(false);
    }
  };

  // ---- result screens -----------------------------------------------------------
  if (pay.state === 'paid') {
    const p = pay.payment;
    return (
      <Screen>
        <View style={styles.resultWrap}>
          <Text style={styles.resultIcon}>✅</Text>
          <Text style={styles.resultTitle}>Payment successful</Text>
          <Text style={styles.resultText}>Your {p.package_name} package is active.</Text>
          <Card style={{ marginTop: 24, alignSelf: 'stretch' }}>
            {p.sessions_left != null ? <Row label="Sessions" value={String(p.sessions_left)} /> : null}
            {p.end_date ? <Row label="Valid until" value={formatDate(p.end_date)} /> : null}
            <Row label="Paid" value={`${(p.amount_cents / 100).toLocaleString()} EGP`} last />
          </Card>
          <PrimaryButton title="Go to Home" onPress={() => navigation.navigate('Home', { screen: 'HomeTab' })} style={{ marginTop: 24, alignSelf: 'stretch' }} />
        </View>
      </Screen>
    );
  }
  if (pay.state === 'failed' || pay.state === 'pending') {
    const failed = pay.state === 'failed';
    return (
      <Screen>
        <View style={styles.resultWrap}>
          <Text style={styles.resultIcon}>{failed ? '⚠️' : '⏳'}</Text>
          <Text style={styles.resultTitle}>{failed ? "Payment didn't go through" : 'Payment not confirmed yet'}</Text>
          <Text style={styles.resultText}>
            {failed
              ? 'Nothing was charged. You can try again or use a different card.'
              : "If you completed the payment, we'll activate your package and notify you as soon as it's confirmed. If you closed the window without paying, nothing was charged."}
          </Text>
          <PrimaryButton title={failed ? 'Try again' : 'Back to package'} onPress={() => setPay({ state: 'idle' })} style={{ marginTop: 24, alignSelf: 'stretch' }} />
          <GhostButton title="Go to Home" onPress={() => navigation.navigate('Home', { screen: 'HomeTab' })} style={{ marginTop: 12, alignSelf: 'stretch' }} />
        </View>
      </Screen>
    );
  }

  const busy = pay.state === 'starting' || pay.state === 'checking';

  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      <View style={{ padding: 20, paddingTop: 60 }}>
        <Text style={styles.name}>{pkg.name}</Text>
        <Text style={styles.branch}>{pkg.branch_name}</Text>
        {pkg.description ? <Text style={styles.description}>{pkg.description}</Text> : null}

        <Card style={{ marginTop: 20 }}>
          <Row label="Sessions" value={String(pkg.session_count)} />
          <Row label="Validity" value={`${pkg.validity_period} days`} />
          <Row label="Price" value={price} last />
        </Card>

        {canPay ? (
          <View style={{ marginTop: 24 }}>
            {pay.state === 'checking' ? (
              <View style={styles.checking}>
                <ActivityIndicator color={colors.red} />
                <Text style={styles.checkingText}>Confirming your payment…</Text>
              </View>
            ) : (
              <PrimaryButton title={`Pay ${price}`} onPress={startPayment} loading={pay.state === 'starting'} disabled={busy} />
            )}
            <Text style={styles.payNote}>Secure payment by Paymob. Your package starts today and is activated right after payment.</Text>
            <Text style={styles.orDivider}>— or —</Text>
          </View>
        ) : null}

        <Text style={styles.helper}>
          {canPay
            ? 'Prefer to pay at the gym? Send a request and our team will confirm and activate it for you.'
            : 'Request the package below and our team will confirm and activate it for you (same as signing up at the front desk).'}
        </Text>

        <Input
          label="Note for the team (optional)"
          placeholder="e.g. I'd like to start this Saturday"
          value={note}
          onChangeText={setNote}
          multiline
          style={{ minHeight: 70, textAlignVertical: 'top' }}
        />

        {canPay ? (
          <GhostButton title={requested ? 'Request Sent' : 'Request & pay at the gym'} onPress={sendRequest} style={{ marginTop: 8 }} />
        ) : (
          <PrimaryButton
            title={requested ? 'Request Sent' : 'Request This Package'}
            onPress={sendRequest}
            loading={loading}
            disabled={requested}
            style={{ marginTop: 8 }}
          />
        )}
      </View>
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
  name: { color: colors.white, fontSize: 26, fontWeight: '800' },
  branch: { color: colors.red, fontSize: 14, fontWeight: '700', marginTop: 6 },
  description: { color: colors.white, opacity: 0.85, fontSize: 15, marginTop: 12, lineHeight: 22 },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 12 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  rowLabel: { color: colors.gray, fontSize: 14 },
  rowValue: { color: colors.white, fontSize: 14, fontWeight: '700' },
  helper: { color: colors.gray, fontSize: 12, lineHeight: 17, marginTop: 20, marginBottom: 16 },
  payNote: { color: colors.gray, fontSize: 12, lineHeight: 17, marginTop: 10, textAlign: 'center' },
  orDivider: { color: colors.gray, fontSize: 12, textAlign: 'center', marginTop: 18, letterSpacing: 0.5 },
  checking: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 16, borderRadius: 999, borderWidth: 1, borderColor: colors.border },
  checkingText: { color: colors.white, fontSize: 15, fontWeight: '600' },
  resultWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  resultIcon: { fontSize: 56 },
  resultTitle: { color: colors.white, fontSize: 24, fontWeight: '800', marginTop: 14, textAlign: 'center' },
  resultText: { color: colors.gray, fontSize: 15, lineHeight: 22, marginTop: 8, textAlign: 'center' },
});
