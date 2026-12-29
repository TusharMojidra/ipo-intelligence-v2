import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import {
  HistoricalItem,
  MarketRegime,
  PredictionResult,
  ReminderPrefs,
  UpcomingIPO,
  UserProfile,
  WatchlistItem,
} from './types';

const API_URL_KEY = 'ipo_mobile_api_url';
const PROD_API_URL = 'https://ipo-intelligence-terminal.onrender.com';
const FALLBACK_LAN_URL = 'http://10.57.109.119:8000';

export function getDefaultApiUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');

  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    // Reuse Expo Go's dev host IP so phone tests hit the PC automatically on port 8000
    const hostUri = Constants.expoConfig?.hostUri;
    if (hostUri) {
      const host = hostUri.split(':')[0];
      if (host && host !== 'localhost' && host !== '127.0.0.1') {
        return `http://${host}:8000`;
      }
      if (host === 'localhost' || host === '127.0.0.1') {
        return `http://${host}:8000`;
      }
    }
    if (typeof window !== 'undefined' && window.location?.hostname) {
      return `http://${window.location.hostname}:8000`;
    }
    return FALLBACK_LAN_URL;
  }
  return PROD_API_URL;
}

let cachedApiUrl: string | null = null;
let tokenProvider: (() => Promise<string | null>) | null = null;

export function setTokenProvider(fn: (() => Promise<string | null>) | null): void {
  tokenProvider = fn;
}

export async function getApiUrl(): Promise<string> {
  if (cachedApiUrl) return cachedApiUrl;
  if (Platform.OS === 'web' || typeof __DEV__ === 'undefined' || !__DEV__) {
    cachedApiUrl = getDefaultApiUrl();
    return cachedApiUrl;
  }
  const saved = await SecureStore.getItemAsync(API_URL_KEY);
  cachedApiUrl = saved ? saved.replace(/\/+$/, '') : getDefaultApiUrl();
  return cachedApiUrl;
}

export async function setApiUrl(url: string): Promise<string> {
  const cleaned = url.trim().replace(/\/+$/, '') || getDefaultApiUrl();
  if ((typeof __DEV__ === 'undefined' || !__DEV__) && !cleaned.startsWith('https://')) {
    throw new Error('Production API URL must use HTTPS.');
  }
  cachedApiUrl = cleaned;
  if (Platform.OS !== 'web') {
    await SecureStore.setItemAsync(API_URL_KEY, cleaned);
  }
  return cleaned;
}

export async function resetApiUrl(): Promise<string> {
  if (Platform.OS !== 'web') {
    await SecureStore.deleteItemAsync(API_URL_KEY);
  }
  cachedApiUrl = getDefaultApiUrl();
  return cachedApiUrl;
}

async function apiFetch<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  const baseUrl = await getApiUrl();
  const isCloud = baseUrl.startsWith('https://');
  const token = tokenProvider ? await tokenProvider() : null;
  const controller = new AbortController();
  const defaultTimeout = isCloud ? 75000 : 15000;
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? defaultTimeout);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      ...options,
      headers,
      signal: controller.signal,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;

    if (!res.ok) {
      const detail =
        (data && (typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail))) ||
        `Request failed (${res.status})`;
      throw new Error(detail);
    }
    return data as T;
  } catch (err: any) {
    const msg = String(err?.message || '').toLowerCase();
    if (err?.name === 'AbortError' || msg.includes('abort') || msg.includes('cancel')) {
      throw new Error(
        isCloud
          ? 'Server is waking up (free hosting takes up to 60s on first load). Please tap Retry.'
          : `Server timed out (${baseUrl}). Make sure backend is running on port 8000.`
      );
    }
    if (err?.message?.includes('Network request failed')) {
      throw new Error(
        isCloud
          ? 'Cannot reach server. Check your internet connection and tap Retry.'
          : `Cannot reach server (${baseUrl}). Check Wi-Fi or Server URL in More tab.`
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  getMe: () => apiFetch<UserProfile | null>('/api/auth/me'),

  deleteAccount: () => apiFetch<{ success: boolean; message: string }>('/api/auth/me', { method: 'DELETE' }),

  getUpcomingIpos: (forceLive = false) =>
    apiFetch<{ market_regime?: MarketRegime; ipos: UpcomingIPO[] }>(
      `/api/upcoming-ipos${forceLive ? '?force_live=true' : ''}`,
      { timeoutMs: 85000 }
    ),

  predictPhase1: (payload: {
    company_name: string;
    issue_size: number;
    offer_price: number;
    nifty_30d_return?: number;
    nifty_volatility?: number;
    trailing_5_gain?: number;
  }) =>
    apiFetch<PredictionResult>('/api/predict/phase1', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  predictPhase2: (payload: {
    company_name: string;
    issue_size: number;
    offer_price: number;
    qib: number;
    hni: number;
    rii: number;
    total: number;
    nifty_30d_return?: number;
    nifty_volatility?: number;
    trailing_5_gain?: number;
  }) =>
    apiFetch<PredictionResult>('/api/predict', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getHistory: (forceLive = false) =>
    apiFetch<HistoricalItem[]>(`/api/history${forceLive ? '?force_live=true' : ''}`),

  getWatchlist: () => apiFetch<WatchlistItem[]>('/api/user/watchlist'),

  addWatchlist: (company_name: string, symbol?: string) =>
    apiFetch<WatchlistItem>('/api/user/watchlist', {
      method: 'POST',
      body: JSON.stringify({ company_name, symbol }),
    }),

  removeWatchlist: (company_name: string) =>
    apiFetch<{ success: boolean }>(`/api/user/watchlist/${encodeURIComponent(company_name)}`, {
      method: 'DELETE',
    }),

  savePushDevice: (
    expo_push_token: string,
    platform: 'android' | 'ios' | 'web',
    prefs: ReminderPrefs
  ) =>
    apiFetch('/api/user/push-token', {
      method: 'POST',
      body: JSON.stringify({
        expo_push_token,
        platform,
        notify_open: prefs.notifyOpen,
        notify_gain: prefs.notifyGain,
        notify_listing: prefs.notifyListing,
        scope: prefs.scope,
      }),
    }),

  deletePushDevice: (expo_push_token: string) =>
    apiFetch<{ success: boolean }>(
      `/api/user/push-token?token=${encodeURIComponent(expo_push_token)}`,
      { method: 'DELETE' }
    ),
};
