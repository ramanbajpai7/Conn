import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Clipboard from 'expo-clipboard';
import { useRef, useState, type ReactElement } from 'react';
import { Animated, KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../components/icons';
import { Btn } from '../components/ui';
import { Press, Rise, stagger, useLoop, useReducedMotion } from '../motion';
import { haptic } from '../prefs';
import { mono, themed, type as typeRamp, zinc } from '../theme/zinc';

/* Pairing: a viewfinder with a scan line sweeping it, three steps, and a
   pasted code for when the camera cannot be used. */

type ScanProps = {
  onText: (raw: string) => Promise<boolean>;
  onCancel?: () => void;
};

const BAD = 'That is not a Conn pairing code. Scan or paste the code from Settings › Phone in Conn on your computer.';

function Corners() {
  const arm = 34;
  const w = 3;
  const corner = (pos: object, edges: object) => (
    <View style={[styles.corner, { width: arm, height: arm, borderColor: zinc.brand }, pos, edges]} />
  );
  return (
    <View pointerEvents="none" style={styles.corners}>
      {corner({ top: 0, left: 0 }, { borderTopWidth: w, borderLeftWidth: w, borderTopLeftRadius: 22 })}
      {corner({ top: 0, right: 0 }, { borderTopWidth: w, borderRightWidth: w, borderTopRightRadius: 22 })}
      {corner({ bottom: 0, left: 0 }, { borderBottomWidth: w, borderLeftWidth: w, borderBottomLeftRadius: 22 })}
      {corner({ bottom: 0, right: 0 }, { borderBottomWidth: w, borderRightWidth: w, borderBottomRightRadius: 22 })}
    </View>
  );
}

function ScanLine() {
  const t = useLoop(2000, true, 'bounce');
  const still = useReducedMotion();
  if (still) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.scanline,
        { backgroundColor: zinc.brand, boxShadow: `0 0 12px ${zinc.brand}`, transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [34, 194] }) }] },
      ]}
    />
  );
}

export function Scan({ onText, onCancel }: ScanProps): ReactElement {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Frames arrive continuously; hold the last refused payload so one bad QR
  // in view does not run adoptTicket on every frame.
  const busyRef = useRef(false);
  const rejectedRef = useRef('');

  async function submit(raw: string, fromCamera: boolean): Promise<void> {
    if (busyRef.current) return;
    if (fromCamera && raw === rejectedRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const ok = await onText(raw);
      if (ok) haptic.settle();
      else {
        if (fromCamera) rejectedRef.current = raw;
        setError(BAD);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function scan(): Promise<void> {
    haptic.tap();
    if (permission?.granted) {
      setScanning(true);
      return;
    }
    const next = await requestPermission();
    if (next.granted) setScanning(true);
    else setError('Conn needs the camera to scan the code. You can paste the code instead.');
  }

  async function paste(): Promise<void> {
    try {
      const text = await Clipboard.getStringAsync();
      if (text) setDraft(text.trim());
    } catch {
      return;
    }
  }

  const steps = ['Open Conn on your computer', 'Settings › Phone', 'Point this at the code'];

  return (
    <KeyboardAvoidingView style={styles.screen} behavior="padding">
      <ScrollView
        contentContainerStyle={[styles.body, { paddingTop: insets.top + 50, paddingBottom: insets.bottom + 40 }]}
        keyboardShouldPersistTaps="handled"
      >
        {onCancel ? (
          <Press onPress={onCancel} accessibilityRole="button" accessibilityLabel="Back" style={[styles.back, { top: insets.top + 8 }]} scale={0.9}>
            <Icon name="back" size={19} width={2.2} />
          </Press>
        ) : null}
        <Rise>
          <Text style={[typeRamp.h1, styles.center]} accessibilityRole="header">
            Pair with your computer
          </Text>
        </Rise>
        <Rise delay={40}>
          <View style={styles.finder}>
            {scanning && permission?.granted ? (
              <CameraView
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={({ data }) => {
                  if (typeof data === 'string' && data !== '') void submit(data, true);
                }}
                style={styles.camera}
              />
            ) : (
              <Icon name="qr" size={64} color={zinc.fg3} width={1.5} />
            )}
            <Corners />
            <ScanLine />
          </View>
        </Rise>
        <View style={styles.stepper}>
          {steps.map((step, i) => (
            <Rise key={step} delay={stagger(i + 2)}>
              <View style={styles.step}>
                <View style={styles.num}>
                  <Text style={styles.numText}>{i + 1}</Text>
                </View>
                <Text style={styles.stepText}>{step}</Text>
              </View>
            </Rise>
          ))}
        </View>
        <View style={styles.spacer} />
        {pasting ? (
          <Rise style={styles.pasteBox}>
            <View style={styles.pasteRow}>
              <TextInput
                value={draft}
                onChangeText={(next) => {
                  setDraft(next);
                  if (error !== '') setError('');
                }}
                onSubmitEditing={() => {
                  if (draft.trim() !== '') void submit(draft, false);
                }}
                placeholder="conn://gate?…"
                placeholderTextColor={zinc.fg3}
                accessibilityLabel="Pairing code"
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                returnKeyType="go"
                style={[styles.input, error !== '' && { borderColor: zinc.failed }]}
              />
              <Btn label="Paste" small onPress={() => void paste()} />
            </View>
            <Btn label="Connect" kind="primary" wide busy={busy} locked={draft.trim() === ''} onPress={() => void submit(draft, false)} />
          </Rise>
        ) : (
          <View style={styles.full}>
            <Btn label={scanning ? 'Looking for the code…' : 'Scan the code'} kind="primary" wide busy={scanning && busy} locked={scanning} onPress={() => void scan()} />
          </View>
        )}
        {error !== '' ? <Text style={styles.error}>{error}</Text> : null}
        <Btn label={pasting ? 'Scan the code instead' : 'Paste a code instead'} kind="quiet" onPress={() => setPasting((v) => !v)} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: zinc.ground },
  body: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 28 },
  back: { position: 'absolute', left: 12, width: 38, height: 38, borderRadius: 99, alignItems: 'center', justifyContent: 'center' },
  center: { textAlign: 'center' },
  finder: {
    width: 230,
    height: 230,
    borderRadius: 34,
    marginVertical: 34,
    backgroundColor: zinc.sheet,
    borderWidth: 1,
    borderColor: zinc.line,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  camera: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  corners: { position: 'absolute', top: 22, left: 22, right: 22, bottom: 22 },
  corner: { position: 'absolute' },
  scanline: { position: 'absolute', top: 0, left: 30, right: 30, height: 2, borderRadius: 9 },
  stepper: { alignSelf: 'stretch', gap: 10, paddingHorizontal: 20 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  num: { width: 24, height: 24, borderRadius: 99, backgroundColor: zinc.raisedFill, alignItems: 'center', justifyContent: 'center' },
  numText: { color: zinc.fg, fontSize: 12, fontWeight: '600' },
  stepText: { color: zinc.fg2, fontSize: 14 },
  spacer: { flexGrow: 1, minHeight: 32 },
  full: { alignSelf: 'stretch', flexDirection: 'row', minHeight: 50 },
  pasteBox: { alignSelf: 'stretch', gap: 10 },
  pasteRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: {
    flex: 1,
    minHeight: 44,
    color: zinc.fg,
    backgroundColor: zinc.sheet,
    borderWidth: 1,
    borderColor: zinc.line2,
    borderRadius: 12,
    paddingHorizontal: 12,
    fontSize: 14,
    fontFamily: mono,
  },
  error: { color: zinc.failed, fontSize: 13.5, textAlign: 'center', marginTop: 10 },
}));
