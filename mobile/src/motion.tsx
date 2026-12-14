import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { zinc } from './theme/zinc';

/* Motion: every state says it is alive. Entering, loading, sending, waiting
   on the computer, settling, leaving. The prototype's CSS, in Animated.
   Someone who asked the system for less motion gets the end states at once
   and no loops. */

export const native = Platform.OS !== 'web';
export const ease = Easing.bezier(0.2, 0.8, 0.2, 1);
export const springy = Easing.bezier(0.2, 0.9, 0.2, 1.1);

let reduced = false;
const reducedListeners = new Set<(on: boolean) => void>();
void AccessibilityInfo.isReduceMotionEnabled().then((on) => {
  reduced = on;
  for (const cb of reducedListeners) cb(on);
}, () => undefined);
AccessibilityInfo.addEventListener('reduceMotionChanged', (on) => {
  reduced = on;
  for (const cb of reducedListeners) cb(on);
});

export function reduceMotion(): boolean {
  return reduced;
}

export function useReducedMotion(): boolean {
  const [on, setOn] = useState(reduced);
  useEffect(() => {
    reducedListeners.add(setOn);
    return () => {
      reducedListeners.delete(setOn);
    };
  }, []);
  return on;
}

export function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 0 to 1 and round again, for as long as it is mounted and motion is on.
export function useLoop(ms: number, on = true, mode: 'restart' | 'bounce' = 'restart'): Animated.Value {
  const value = useRef(new Animated.Value(0)).current;
  const still = useReducedMotion();
  useEffect(() => {
    if (!on || still) {
      value.setValue(0);
      return undefined;
    }
    const run = mode === 'bounce'
      ? Animated.sequence([
          Animated.timing(value, { toValue: 1, duration: ms / 2, easing: Easing.inOut(Easing.ease), useNativeDriver: native }),
          Animated.timing(value, { toValue: 0, duration: ms / 2, easing: Easing.inOut(Easing.ease), useNativeDriver: native }),
        ])
      : Animated.timing(value, { toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: native });
    const loop = Animated.loop(run);
    loop.start();
    return () => loop.stop();
  }, [ms, on, still, mode, value]);
  return value;
}

// Enters by rising 10px and fading in; `delay` staggers a list.
export function Rise({
  delay = 0,
  children,
  style,
}: {
  delay?: number;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const still = useReducedMotion();
  const t = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => {
    if (still) {
      t.setValue(1);
      return;
    }
    Animated.timing(t, { toValue: 1, duration: 320, delay, easing: ease, useNativeDriver: native }).start();
  }, [t, delay, still]);
  return (
    <Animated.View
      style={[style, { opacity: t, transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] }]}
    >
      {children}
    </Animated.View>
  );
}

// The stagger the prototype gives a screen's children: 40ms apart, capped.
export function stagger(index: number): number {
  return Math.min(index, 5) * 40;
}

type PressProps = Omit<PressableProps, 'style' | 'children'> & {
  style?: StyleProp<ViewStyle>;
  pressedStyle?: StyleProp<ViewStyle>;
  scale?: number;
  children: ReactNode;
};

// A button that gives under the finger: it shrinks a little while held.
export function Press({ style, pressedStyle, scale = 0.97, children, onPressIn, onPressOut, ...rest }: PressProps) {
  const s = useRef(new Animated.Value(1)).current;
  const [down, setDown] = useState(false);
  const to = (v: number) => Animated.timing(s, { toValue: v, duration: 120, easing: ease, useNativeDriver: native }).start();
  return (
    <Pressable
      {...rest}
      onPressIn={(e) => {
        setDown(true);
        to(scale);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        setDown(false);
        to(1);
        onPressOut?.(e);
      }}
    >
      <Animated.View style={[style, down && pressedStyle, { transform: [{ scale: s }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

// A ring with a gap that turns: the computer is taking it.
export function Spinner({ size = 16, color, width = 2 }: { size?: number; color?: string; width?: number }) {
  const t = useLoop(700);
  const still = useReducedMotion();
  const hue = color ?? zinc.fg2;
  return (
    <Animated.View
      accessibilityLabel="Working"
      style={{
        width: size,
        height: size,
        borderRadius: size,
        borderWidth: width,
        borderColor: hue,
        borderTopColor: 'transparent',
        opacity: still ? 0.6 : 1,
        transform: [{ rotate: t.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }],
      }}
    />
  );
}

// Bones in the shape of what is coming: a block with light sweeping over it.
export function Skeleton({ height, width, radius = 18, style }: {
  height: number;
  width?: number | `${number}%`;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useLoop(1300);
  const [w, setW] = useState(300);
  return (
    <View
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      style={[{ height, width, borderRadius: radius, backgroundColor: zinc.sheet, overflow: 'hidden' }, style]}
    >
      <Animated.View
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          width: w * 0.5,
          backgroundColor: zinc.raisedFill,
          opacity: 0.9,
          transform: [{ translateX: t.interpolate({ inputRange: [0, 1], outputRange: [-w * 0.5, w] }) }],
        }}
      />
    </View>
  );
}

// Grows from small, overshoots and settles, each time `token` changes.
export function Pop({ token, children, style, onMount = false }: {
  token: string | number;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onMount?: boolean;
}) {
  const s = useRef(new Animated.Value(1)).current;
  const first = useRef(!onMount);
  const still = useReducedMotion();
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (still) return;
    s.setValue(0.4);
    Animated.sequence([
      Animated.timing(s, { toValue: 1.25, duration: 210, easing: Easing.out(Easing.ease), useNativeDriver: native }),
      Animated.timing(s, { toValue: 1, duration: 140, easing: Easing.out(Easing.ease), useNativeDriver: native }),
    ]).start();
  }, [token, s, still]);
  return <Animated.View style={[style, { transform: [{ scale: s }] }]}>{children}</Animated.View>;
}

// Fades between dim and full, for a dot or a cursor that is live.
export function Breathe({ children, ms = 1000, on = true, style }: {
  children: ReactNode;
  ms?: number;
  on?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useLoop(ms, on, 'bounce');
  return (
    <Animated.View style={[style, { opacity: t.interpolate({ inputRange: [0, 1], outputRange: [1, 0.35] }) }]}>
      {children}
    </Animated.View>
  );
}

// Three dots blinking in turn: the agent is thinking.
export function Typing() {
  const t = useLoop(1200);
  return (
    <View style={styles.typing} accessibilityLabel="Thinking">
      {[0, 1, 2].map((i) => {
        const at = i * 0.125;
        return (
          <Animated.View
            key={i}
            style={[
              styles.typingDot,
              {
                opacity: t.interpolate({
                  inputRange: [0, at, at + 0.25, at + 0.5, 1],
                  outputRange: [0.3, 0.3, 1, 0.3, 0.3],
                }),
              },
            ]}
          />
        );
      })}
    </View>
  );
}

const AnimatedPath = Animated.createAnimatedComponent(Path);

// A tick that draws itself in: settled.
export function Check({ size = 16, color, width = 2.4, draw = true }: {
  size?: number;
  color?: string;
  width?: number;
  draw?: boolean;
}) {
  const still = useReducedMotion();
  const t = useRef(new Animated.Value(draw && !still ? 24 : 0)).current;
  useEffect(() => {
    if (!draw || still) return;
    Animated.timing(t, { toValue: 0, duration: 350, delay: 50, easing: Easing.out(Easing.ease), useNativeDriver: false }).start();
  }, [t, draw, still]);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <AnimatedPath
        d="m5 12 5 5 9-10"
        stroke={color ?? zinc.working}
        strokeWidth={width}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="24"
        strokeDashoffset={t}
      />
    </Svg>
  );
}

// 0 when closed, 1 when open, eased between: drives a slide or a sheet.
export function useOpen(open: boolean, ms = 280, curve = ease): Animated.Value {
  const t = useRef(new Animated.Value(open ? 1 : 0)).current;
  const still = useReducedMotion();
  useEffect(() => {
    if (still) {
      t.setValue(open ? 1 : 0);
      return;
    }
    Animated.timing(t, { toValue: open ? 1 : 0, duration: ms, easing: curve, useNativeDriver: native }).start();
  }, [open, ms, curve, t, still]);
  return t;
}

// Keeps a closing panel drawn until its slide out has finished.
export function useLinger<T>(value: T | null, ms = 300): T | null {
  const [kept, setKept] = useState<T | null>(value);
  useEffect(() => {
    if (value !== null) {
      setKept(value);
      return undefined;
    }
    const t = setTimeout(() => setKept(null), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return value ?? kept;
}

const styles = StyleSheet.create({
  typing: {
    flexDirection: 'row',
    gap: 4,
    alignItems: 'center',
    height: 20,
  },
  typingDot: {
    width: 6,
    height: 6,
    borderRadius: 9,
    backgroundColor: '#6E6E73',
  },
});
