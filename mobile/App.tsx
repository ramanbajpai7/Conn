import { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { AppState, Linking, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { adoptTicket, connectLive, resumeLive } from './src/conn-live';
import { startLinkExtras } from './src/link-extras';
import { Shell } from './src/screens/Shell';
import { useScheme, zinc } from './src/theme/zinc';

// Dev only, on web, with ?fixtures=1: the prototype's sample data instead
// of a computer (src/fixtures.ts). A release build never takes this path.
const FIXTURES = __DEV__
  && Platform.OS === 'web'
  && typeof location !== 'undefined'
  && new URLSearchParams(location.search).has('fixtures');

if (FIXTURES) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  (require('./src/fixtures') as typeof import('./src/fixtures')).startFixtures();
} else {
  startLinkExtras();
}

export default function App() {
  // Style sheets rebuild per scheme, so the tree renders again when it flips.
  const scheme = useScheme();
  useEffect(() => {
    if (FIXTURES) return undefined;
    connectLive();
    void Linking.getInitialURL().then((url) => {
      if (url) void adoptTicket(url);
    });
    const links = Linking.addEventListener('url', ({ url }) => {
      void adoptTicket(url);
    });
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') resumeLive();
    });
    return () => {
      links.remove();
      sub.remove();
    };
  }, []);
  return (
    <SafeAreaProvider>
      <StatusBar style={scheme === 'light' ? 'dark' : 'light'} />
      <View style={{ flex: 1, backgroundColor: zinc.ground }}>
        <Shell />
      </View>
    </SafeAreaProvider>
  );
}
