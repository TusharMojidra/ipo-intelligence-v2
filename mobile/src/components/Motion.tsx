import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  PressableProps,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { AppColors } from '../theme';

interface SpringPressableProps extends PressableProps {
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

export const SpringPressable: React.FC<SpringPressableProps> = ({
  style,
  children,
  onPressIn,
  onPressOut,
  ...rest
}) => {
  const scale = useRef(new Animated.Value(1)).current;

  const animateTo = (toValue: number) => {
    Animated.spring(scale, {
      toValue,
      useNativeDriver: true,
      speed: 40,
      bounciness: 4,
    }).start();
  };

  return (
    <Pressable
      {...rest}
      onPressIn={(e) => {
        animateTo(0.975);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        animateTo(1);
        onPressOut?.(e);
      }}
    >
      <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
};

export const BreathingDot: React.FC<{ color: string; size?: number }> = ({ color, size = 7 }) => {
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1000,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 1000,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const ringScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.85] });
  const ringOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.75, 0] });

  return (
    <View style={{ width: size + 4, height: size + 4, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View
        style={{
          position: 'absolute',
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
          transform: [{ scale: ringScale }],
          opacity: ringOpacity,
        }}
      />
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
    </View>
  );
};

export const AnimatedBar: React.FC<{
  percent: number;
  color: string;
  height?: number;
}> = ({ percent, color, height = 8 }) => {
  const widthAnim = useRef(new Animated.Value(0)).current;
  const clamped = Math.max(0, Math.min(100, percent));

  useEffect(() => {
    widthAnim.setValue(0);
    Animated.timing(widthAnim, {
      toValue: clamped,
      duration: 520,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [clamped, widthAnim]);

  const width = widthAnim.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'] });

  return <Animated.View style={{ width, height, backgroundColor: color }} />;
};

export const RollingPercent: React.FC<{ value: number; style?: StyleProp<TextStyle> }> = ({
  value,
  style,
}) => {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const start = prevRef.current;
    const end = value;
    if (start === end) {
      setDisplay(end);
      return;
    }
    let raf = 0;
    const t0 = Date.now();
    const duration = 400;

    const tick = () => {
      const elapsed = Math.min(1, (Date.now() - t0) / duration);
      const eased = 1 - Math.pow(1 - elapsed, 3);
      setDisplay(start + (end - start) * eased);
      if (elapsed < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        prevRef.current = end;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  const formatted = `${display >= 0 ? '+' : ''}${display.toFixed(1)}%`;
  return <Text style={style}>{formatted}</Text>;
};

export const ProfitRangeBar: React.FC<{
  expectedGain: number;
  colors: AppColors;
}> = ({ expectedGain, colors }) => {
  // Visual window spans -20% to +80% (100 percentage points wide)
  const toScale = (v: number) => Math.max(0, Math.min(100, v + 20));
  const leftTarget = toScale(expectedGain - 20);
  const rightTarget = toScale(expectedGain + 20);
  const widthTarget = Math.max(4, rightTarget - leftTarget);
  const dotTarget = toScale(expectedGain);

  const leftAnim = useRef(new Animated.Value(leftTarget)).current;
  const widthAnim = useRef(new Animated.Value(widthTarget)).current;
  const dotAnim = useRef(new Animated.Value(dotTarget)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(leftAnim, {
        toValue: leftTarget,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
      Animated.timing(widthAnim, {
        toValue: widthTarget,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
      Animated.timing(dotAnim, {
        toValue: dotTarget,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
    ]).start();
  }, [leftTarget, widthTarget, dotTarget, leftAnim, widthAnim, dotAnim]);

  const barColor = expectedGain >= 0 ? colors.positive : colors.negative;

  return (
    <View style={{ marginTop: 8, gap: 4 }}>
      <View
        style={[
          styles.rangeTrack,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <Animated.View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            borderRadius: 6,
            backgroundColor: barColor,
            opacity: 0.3,
            left: leftAnim.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'] }),
            width: widthAnim.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'] }),
          }}
        />
        <Animated.View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            width: 5,
            marginLeft: -2,
            borderRadius: 3,
            backgroundColor: barColor,
            left: dotAnim.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'] }),
          }}
        />
      </View>
      <View style={styles.axisRow}>
        <Text style={[styles.axisTxt, { color: colors.textMuted }]}>-20%</Text>
        <Text style={[styles.axisTxt, { color: colors.textMuted }]}>0%</Text>
        <Text style={[styles.axisTxt, { color: colors.textMuted }]}>+30%</Text>
        <Text style={[styles.axisTxt, { color: colors.textMuted }]}>+80%</Text>
      </View>
    </View>
  );
};

export const SkeletonIpoCard: React.FC<{ colors: AppColors }> = ({ colors }) => {
  const opacity = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.9,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0.4,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return (
    <Animated.View
      style={[
        styles.skelCard,
        { backgroundColor: colors.card, borderColor: colors.border, opacity },
      ]}
    >
      <View style={styles.skelTop}>
        <View style={[styles.skelLogo, { backgroundColor: colors.cardSubtle }]} />
        <View style={{ flex: 1, gap: 8 }}>
          <View style={[styles.skelBar, { width: '70%', backgroundColor: colors.cardSubtle }]} />
          <View style={[styles.skelBar, { width: '45%', height: 10, backgroundColor: colors.cardSubtle }]} />
        </View>
        <View style={[styles.skelPill, { backgroundColor: colors.cardSubtle }]} />
      </View>
      <View style={[styles.skelHero, { backgroundColor: colors.cardSubtle }]} />
      <View style={styles.skelBot}>
        <View style={[styles.skelBar, { width: '26%', height: 26, backgroundColor: colors.cardSubtle }]} />
        <View style={[styles.skelBar, { width: '26%', height: 26, backgroundColor: colors.cardSubtle }]} />
        <View style={[styles.skelPill, { width: '32%', height: 34, backgroundColor: colors.cardSubtle }]} />
      </View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  rangeTrack: {
    height: 11,
    borderRadius: 6,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  axisRow: { flexDirection: 'row', justifyContent: 'space-between' },
  axisTxt: { fontSize: 10, fontWeight: '600' },
  skelCard: { borderWidth: 1, borderRadius: 20, paddingVertical: 22, paddingHorizontal: 18, gap: 20 },
  skelTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  skelLogo: { width: 52, height: 52, borderRadius: 14 },
  skelBar: { height: 14, borderRadius: 7 },
  skelPill: { width: 66, height: 26, borderRadius: 16 },
  skelHero: { height: 84, borderRadius: 16 },
  skelBot: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
