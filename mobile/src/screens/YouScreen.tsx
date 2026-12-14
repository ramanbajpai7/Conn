import { useEffect, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { linkInfo } from '../conn-live';
import { Icon } from '../components/icons';
import { Btn, Dot, Head, Label, Rows, Screen, Sub } from '../components/ui';
import { useLink } from '../model';
import { Press } from '../motion';
import { go } from '../nav';
import { setPref, usePrefs, type Prefs } from '../prefs';
import { setAppearance, themed, useAppearance, zinc, type Appearance } from '../theme/zinc';

const THEMES: readonly { value: Appearance; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

function Toggle({ label, note, pref }: { label: string; note?: string; pref: keyof Prefs }) {
  const prefs = usePrefs();
  return (
    <View style={styles.set}>
      <View style={styles.grow}>
        <Text style={styles.setText}>{label}</Text>
        {note ? <Text style={styles.note}>{note}</Text> : null}
      </View>
      <Switch
        value={prefs[pref]}
        onValueChange={(on) => setPref(pref, on)}
        accessibilityLabel={label}
        trackColor={{ false: zinc.line2, true: zinc.working }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
}

export function YouScreen() {
  const link = useLink();
  const appearance = useAppearance();
  const [info, setInfo] = useState(linkInfo());
  useEffect(() => setInfo(linkInfo()), [link.phase]);
  const online = link.phase === 'online';
  const detail = online
    ? `Connected${info ? ` · ${info.host}` : ''}`
    : link.reason || (link.phase === 'unpaired' ? 'Not paired' : 'Connecting…');

  return (
    <Screen>
      <Head key="head" title="You" sub={<Sub>This phone and the computer it drives</Sub>}>
        <Press onPress={() => go.you(false)} accessibilityRole="button" accessibilityLabel="Close" scale={0.94} style={styles.close}>
          <Icon name="close" size={18} />
        </Press>
      </Head>

      <View key="computer">
        <Label>Computer</Label>
        <Rows>
          <View style={styles.set}>
            <Dot tone={online ? 'working' : link.phase === 'offline' ? 'failed' : 'needs'} pulse={!online && link.phase !== 'offline'} />
            <View style={styles.grow}>
              <Text style={styles.strong}>{link.computer}</Text>
              <Text style={styles.note}>{detail}</Text>
            </View>
            <Btn label="Pair again" kind="quiet" onPress={() => go.pairing(true)} />
          </View>
          <View style={styles.set}>
            <Text style={[styles.setText, styles.grow]}>Folder on the link</Text>
            <Text style={styles.value}>{info?.folder ?? '—'}</Text>
          </View>
        </Rows>
      </View>

      <View key="look">
        <Label>Look</Label>
        <Rows>
          <View style={styles.set}>
            <Text style={[styles.setText, styles.grow]}>Theme</Text>
            <View style={styles.seg} accessibilityRole="radiogroup">
              {THEMES.map((choice) => {
                const on = appearance === choice.value;
                return (
                  <Press
                    key={choice.value}
                    onPress={() => setAppearance(choice.value)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={choice.label}
                    style={[styles.segBtn, on && styles.segOn]}
                  >
                    <Text style={[styles.segText, on && styles.segTextOn]}>{choice.label}</Text>
                  </Press>
                );
              })}
            </View>
          </View>
        </Rows>
      </View>

      <View key="notify">
        <Label>Notifications</Label>
        <Rows>
          <Toggle label="When a teammate needs you" pref="notifyNeeds" />
          <Toggle label="When a turn finishes" pref="notifyDone" />
          <Toggle label="Haptics" note="A tap when you answer or send" pref="haptics" />
        </Rows>
      </View>
    </Screen>
  );
}

const styles = themed(() => StyleSheet.create({
  close: { width: 38, height: 38, borderRadius: 99, backgroundColor: zinc.raisedFill, alignItems: 'center', justifyContent: 'center' },
  set: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, paddingHorizontal: 14, minHeight: 52 },
  grow: { flex: 1, minWidth: 0 },
  strong: { color: zinc.fg, fontWeight: '700', fontSize: 15 },
  note: { color: zinc.fg2, fontSize: 12.5, marginTop: 1 },
  setText: { color: zinc.fg, fontSize: 15 },
  value: { color: zinc.fg2, fontSize: 13.5 },
  seg: { flexDirection: 'row', backgroundColor: zinc.raisedFill, borderRadius: 99, padding: 3 },
  segBtn: { height: 30, paddingHorizontal: 12, borderRadius: 99, justifyContent: 'center' },
  segOn: { backgroundColor: zinc.sheet, boxShadow: '0 1px 3px rgba(0,0,0,0.25)' },
  segText: { fontSize: 13, color: zinc.fg2 },
  segTextOn: { color: zinc.fg },
}));
