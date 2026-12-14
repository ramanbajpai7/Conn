import { Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { alpha, mix, providerHue, providerName, zinc } from '../theme/zinc';

/* The prototype's line icons, drawn once here. 24 by 24, stroked in the
   colour they are given. */

export type IconName =
  | 'home' | 'team' | 'schedule' | 'you' | 'search' | 'plus' | 'back' | 'folder' | 'branch'
  | 'more' | 'camera' | 'photos' | 'clipboard' | 'hand' | 'up' | 'stop' | 'changes' | 'down'
  | 'close' | 'qr' | 'chevron' | 'bolt' | 'sun' | 'bell' | 'phone';

export function Icon({ name, size = 20, color, width = 2 }: {
  name: IconName;
  size?: number;
  color?: string;
  width?: number;
}) {
  const c = color ?? zinc.fg;
  const line = { stroke: c, strokeWidth: width, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {draw(name, c, line)}
    </Svg>
  );
}

type Line = {
  stroke: string;
  strokeWidth: number;
  strokeLinecap: 'round';
  strokeLinejoin: 'round';
  fill: string;
};

function draw(name: IconName, c: string, line: Line) {
  switch (name) {
    case 'home':
      return <Path {...line} d="M3 11 12 4l9 7v8a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1Z" />;
    case 'team':
      return (
        <>
          <Circle {...line} cx="9" cy="8" r="3.5" />
          <Path {...line} d="M2.5 20c.7-3.5 3-5.5 6.5-5.5s5.8 2 6.5 5.5M16 4.8a3.5 3.5 0 0 1 0 6.4M18.5 14.8c1.7.8 2.7 2.5 3 5.2" />
        </>
      );
    case 'schedule':
      return (
        <>
          <Rect {...line} x="3.5" y="5" width="17" height="15" rx="3" />
          <Path {...line} d="M8 3v4M16 3v4M3.5 10.5h17" />
        </>
      );
    case 'you':
      return (
        <>
          <Circle {...line} cx="12" cy="8" r="4" />
          <Path {...line} d="M4 21c1-4 4-6 8-6s7 2 8 6" />
        </>
      );
    case 'search':
      return (
        <>
          <Circle {...line} cx="11" cy="11" r="7" />
          <Path {...line} d="m20 20-3.5-3.5" />
        </>
      );
    case 'plus':
      return <Path {...line} d="M12 5v14M5 12h14" />;
    case 'back':
      return <Path {...line} d="m15 5-7 7 7 7" />;
    case 'chevron':
      return <Path {...line} d="m9 5 7 7-7 7" />;
    case 'down':
      return <Path {...line} d="M12 5v14m-6-6 6 6 6-6" />;
    case 'folder':
      return <Path {...line} d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />;
    case 'branch':
      return (
        <>
          <Circle {...line} cx="7" cy="6" r="2.5" />
          <Circle {...line} cx="7" cy="18" r="2.5" />
          <Circle {...line} cx="17" cy="9" r="2.5" />
          <Path {...line} d="M7 8.5v7M17 11.5c0 3-4 3-7 4" />
        </>
      );
    case 'more':
      return (
        <>
          <Circle cx="5" cy="12" r="1.8" fill={c} />
          <Circle cx="12" cy="12" r="1.8" fill={c} />
          <Circle cx="19" cy="12" r="1.8" fill={c} />
        </>
      );
    case 'camera':
      return (
        <>
          <Path {...line} d="M4 8h3l2-3h6l2 3h3v11H4Z" />
          <Circle {...line} cx="12" cy="13" r="3.5" />
        </>
      );
    case 'photos':
      return (
        <>
          <Rect {...line} x="3.5" y="4.5" width="17" height="15" rx="3" />
          <Path {...line} d="m4 16 5-5 4 4 3-3 4 4" />
          <Circle {...line} cx="15.5" cy="9" r="1.5" />
        </>
      );
    case 'clipboard':
      return (
        <>
          <Rect {...line} x="6" y="5" width="12" height="16" rx="2.5" />
          <Path {...line} d="M9 5a3 3 0 0 1 6 0" />
        </>
      );
    case 'hand':
      return <Path {...line} d="M7 11V6a2 2 0 0 1 4 0v5m0-6a2 2 0 0 1 4 0v6m0-4a2 2 0 0 1 4 0v7a7 7 0 0 1-13 3.5L4 14a1.8 1.8 0 0 1 3-2" />;
    case 'up':
      return <Path {...line} d="M12 19V5m-6 6 6-6 6 6" />;
    case 'stop':
      return <Rect x="7" y="7" width="10" height="10" rx="2" fill={c} />;
    case 'changes':
      return <Path {...line} d="M6 3v12a3 3 0 0 0 3 3h6M18 21V9a3 3 0 0 0-3-3H9" />;
    case 'close':
      return <Path {...line} d="M6 6l12 12M18 6 6 18" />;
    case 'qr':
      return (
        <>
          <Rect {...line} x="3" y="3" width="7" height="7" rx="1.5" />
          <Rect {...line} x="14" y="3" width="7" height="7" rx="1.5" />
          <Rect {...line} x="3" y="14" width="7" height="7" rx="1.5" />
          <Path {...line} d="M14 14h3v3h-3zM19 19h2v2h-2zM19 14h2M14 19v2" />
        </>
      );
    case 'bolt':
      return <Path {...line} d="M13 3 5 14h6l-1 7 8-11h-6Z" />;
    case 'sun':
      return (
        <>
          <Circle {...line} cx="12" cy="12" r="4" />
          <Path {...line} d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </>
      );
    case 'bell':
      return <Path {...line} d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4Zm4 4a2 2 0 0 0 4 0" />;
    case 'phone':
      return <Rect {...line} x="7" y="3" width="10" height="18" rx="2.5" />;
    default: {
      const never: never = name;
      return never;
    }
  }
}

const GLYPHS: Record<string, string> = { claude: '✳', codex: '◎', opencode: '▣' };

// A plain chat's badge: the agent it runs on, in that agent's hue.
export function AgentBadge({ provider, size = 40 }: { provider: string; size?: number }) {
  const hue = providerHue(provider || 'claude');
  const glyph = GLYPHS[provider] ?? (providerName(provider || 'claude').charAt(0) || '?');
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.3,
        backgroundColor: mix(hue, zinc.raisedFill, 0.16),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: hue, fontWeight: '700', fontSize: size * 0.38 }}>{glyph}</Text>
    </View>
  );
}

// A round tile with a line icon in it: a project, a header button.
export function RoundIcon({ name, size = 38, fill, color }: { name: IconName; size?: number; fill?: string; color?: string }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size,
        backgroundColor: fill ?? zinc.raisedFill,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={name} size={size / 2} color={color} />
    </View>
  );
}

export function tintOf(hex: string, a = 0.16): string {
  return alpha(hex, a);
}
