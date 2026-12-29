import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Platform, useColorScheme } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export type ThemePreference = 'system' | 'light' | 'dark';

const THEME_STORAGE_KEY = 'ipo_theme_preference';

export interface AppColors {
  isDark: boolean;
  bg: string;
  card: string;
  cardSubtle: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  positive: string;
  positiveSoft: string;
  negative: string;
  negativeSoft: string;
  warning: string;
  warningSoft: string;
  info: string;
  infoSoft: string;
  inputBg: string;
}

const LIGHT: AppColors = {
  isDark: false,
  bg: '#F5F7FA',
  card: '#FFFFFF',
  cardSubtle: '#F0F4F8',
  border: '#E2E8F0',
  text: '#0F172A',
  textMuted: '#64748B',
  accent: '#00B386',
  accentSoft: '#E6F7F2',
  positive: '#059669',
  positiveSoft: '#ECFDF5',
  negative: '#DC2626',
  negativeSoft: '#FEF2F2',
  warning: '#D97706',
  warningSoft: '#FFFBEB',
  info: '#2563EB',
  infoSoft: '#EFF6FF',
  inputBg: '#FFFFFF',
};

const DARK: AppColors = {
  isDark: true,
  bg: '#0B0F17',
  card: '#131A26',
  cardSubtle: '#1A2333',
  border: '#243044',
  text: '#F8FAFC',
  textMuted: '#94A3B8',
  accent: '#00D09C',
  accentSoft: '#063B2E',
  positive: '#10B981',
  positiveSoft: '#052E22',
  negative: '#F43F5E',
  negativeSoft: '#3B0D19',
  warning: '#F59E0B',
  warningSoft: '#3B2506',
  info: '#2563EB',
  infoSoft: '#172554',
  inputBg: '#0F1520',
};

interface ThemeContextValue {
  preference: ThemePreference;
  setPreference: (next: ThemePreference) => void;
  colors: AppColors;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

async function loadStoredTheme(): Promise<ThemePreference | null> {
  try {
    const raw =
      Platform.OS === 'web'
        ? typeof window !== 'undefined'
          ? window.localStorage.getItem(THEME_STORAGE_KEY)
          : null
        : await SecureStore.getItemAsync(THEME_STORAGE_KEY);
    if (raw === 'system' || raw === 'light' || raw === 'dark') return raw;
  } catch {
    // Ignore storage read errors and fall back to system
  }
  return null;
}

async function saveStoredTheme(val: ThemePreference): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined') window.localStorage.setItem(THEME_STORAGE_KEY, val);
    } else {
      await SecureStore.setItemAsync(THEME_STORAGE_KEY, val);
    }
  } catch {
    // Ignore storage write errors
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const systemScheme = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>('system');

  useEffect(() => {
    loadStoredTheme().then((saved) => {
      if (saved) setPreferenceState(saved);
    });
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    void saveStoredTheme(next);
  }, []);

  const isDark = preference === 'dark' || (preference === 'system' && systemScheme === 'dark');
  const colors = isDark ? DARK : LIGHT;

  return React.createElement(
    ThemeContext.Provider,
    { value: { preference, setPreference, colors } },
    children
  );
};

export function useTheme(): AppColors {
  const ctx = useContext(ThemeContext);
  const systemScheme = useColorScheme();
  if (ctx) return ctx.colors;
  return systemScheme === 'dark' ? DARK : LIGHT;
}

export function useThemePreference(): {
  preference: ThemePreference;
  setPreference: (next: ThemePreference) => void;
} {
  const ctx = useContext(ThemeContext);
  if (ctx) return { preference: ctx.preference, setPreference: ctx.setPreference };
  return { preference: 'system', setPreference: () => {} };
}
