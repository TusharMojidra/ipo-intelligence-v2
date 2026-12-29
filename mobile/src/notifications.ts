import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { api } from './api';
import { NotificationPermissionState, ReminderPrefs, UpcomingIPO } from './types';

const PREFS_KEY = 'ipo_reminder_prefs_v1';
const TOKEN_KEY = 'ipo_expo_push_token';

export const DEFAULT_REMINDER_PREFS: ReminderPrefs = {
  notifyOpen: true,
  notifyGain: true,
  notifyClosing: true,
  notifyListing: false,
  scope: 'all',
  closingHour: 10,
};

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

let handlerConfigured = false;

export async function setupForegroundNotifications(): Promise<void> {
  if (Platform.OS === 'web') return;
  if (!handlerConfigured) {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
    handlerConfigured = true;
  }
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('ipo-alerts', {
      name: 'IPO Alerts & Reminders',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 200, 150, 200],
      lightColor: '#00B386',
    }).catch(() => {});
  }
}

async function readStore(key: string): Promise<string | null> {
  try {
    if (Platform.OS === 'web') {
      return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
    }
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

async function writeStore(key: string, val: string | null): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined') return;
      if (val === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, val);
    } else if (val === null) {
      await SecureStore.deleteItemAsync(key);
    } else {
      await SecureStore.setItemAsync(key, val);
    }
  } catch {
    // Ignore storage write failures
  }
}

export async function loadReminderPrefs(): Promise<ReminderPrefs> {
  const raw = await readStore(PREFS_KEY);
  if (!raw) return { ...DEFAULT_REMINDER_PREFS };
  try {
    const parsed = JSON.parse(raw);
    return {
      notifyOpen: parsed.notifyOpen ?? true,
      notifyGain: parsed.notifyGain ?? true,
      notifyClosing: parsed.notifyClosing ?? true,
      notifyListing: parsed.notifyListing ?? false,
      scope:
        parsed.scope === 'mainboard' || parsed.scope === 'watchlist' ? parsed.scope : 'all',
      closingHour:
        parsed.closingHour === 13 || parsed.closingHour === 15 ? parsed.closingHour : 10,
    };
  } catch {
    return { ...DEFAULT_REMINDER_PREFS };
  }
}

export async function saveReminderPrefs(prefs: ReminderPrefs): Promise<void> {
  await writeStore(PREFS_KEY, JSON.stringify(prefs));
}

export async function getNotificationPermissionStatus(): Promise<NotificationPermissionState> {
  if (Platform.OS === 'web') return 'web';
  try {
    const res = await Notifications.getPermissionsAsync();
    if (res.granted) return 'granted';
    return res.canAskAgain === false ? 'denied' : 'undetermined';
  } catch {
    return 'undetermined';
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (Platform.OS === 'web') return 'web';
  try {
    await setupForegroundNotifications();
    const existing = await Notifications.getPermissionsAsync();
    if (existing.granted) return 'granted';
    const asked = await Notifications.requestPermissionsAsync();
    if (asked.granted) return 'granted';
    return asked.canAskAgain === false ? 'denied' : 'undetermined';
  } catch {
    return 'denied';
  }
}

export interface PushSyncResult {
  ok: boolean;
  error?: string;
}

export async function syncPushTokenWithBackend(prefs: ReminderPrefs): Promise<PushSyncResult> {
  if (Platform.OS === 'web' || !Device.isDevice) return { ok: true };
  try {
    const status = await getNotificationPermissionStatus();
    if (status !== 'granted') return { ok: false, error: 'Notification permission not granted' };
    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const res = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    const token = res?.data;
    if (!token) return { ok: false, error: 'Empty Expo push token returned' };
    await writeStore(TOKEN_KEY, token);
    const plat = Platform.OS === 'ios' ? 'ios' : 'android';
    await api.savePushDevice(token, plat, prefs);
    return { ok: true };
  } catch (err: any) {
    const msg = err?.message || 'Push registration failed';
    console.warn('[notifications] syncPushTokenWithBackend:', msg);
    return { ok: false, error: msg };
  }
}

export async function unregisterPushToken(): Promise<void> {
  const token = await readStore(TOKEN_KEY);
  if (!token) return;
  try {
    await api.deletePushDevice(token);
  } catch {
    // Ignore cleanup network failures on sign out
  } finally {
    await writeStore(TOKEN_KEY, null);
  }
}

export function parseIpoCloseDate(dateStr?: string): Date | null {
  if (!dateStr || dateStr === 'TBA') return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (iso) {
    const dt = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const m = /(\d{1,2})-([A-Za-z]{3})(?:-(\d{2,4}))?/.exec(dateStr);
  if (!m) return null;
  const mon = MONTHS[m[2].toLowerCase()];
  if (mon === undefined) return null;
  const now = new Date();
  let year = m[3] ? Number(m[3]) : now.getFullYear();
  if (year < 100) year += 2000;
  if (!m[3]) {
    const curMon = now.getMonth();
    if (curMon >= 10 && mon <= 1) year += 1;
    else if (curMon <= 1 && mon >= 10) year -= 1;
  }
  const dt = new Date(year, mon, Number(m[1]));
  return Number.isNaN(dt.getTime()) ? null : dt;
}

// Serialize local closing syncs so overlapping state updates never schedule duplicate alarms.
let closingSyncChain: Promise<number> = Promise.resolve(0);

export function syncLocalClosingReminders(
  ipos: UpcomingIPO[],
  prefs: ReminderPrefs,
  watchlistNames: Set<string>
): Promise<number> {
  if (Platform.OS === 'web') return Promise.resolve(0);
  const run = async (): Promise<number> => {
    try {
      const existing = await Notifications.getAllScheduledNotificationsAsync();
      for (const item of existing) {
        if (item.content?.data?.kind === 'closing_reminder') {
          await Notifications.cancelScheduledNotificationAsync(item.identifier).catch(() => {});
        }
      }

      const perm = await getNotificationPermissionStatus();
      if (perm !== 'granted' || !prefs.notifyClosing) return 0;

      const now = Date.now();
      let scheduled = 0;
      for (const ipo of ipos) {
        const st = (ipo.status || '').toLowerCase();
        if (!st.includes('open') && !st.includes('upcoming')) continue;
        if (prefs.scope === 'mainboard' && ipo.category.toLowerCase().includes('sme')) continue;
        if (prefs.scope === 'watchlist' && !watchlistNames.has(ipo.company_name)) continue;

        const closeDt = parseIpoCloseDate(ipo.close_date);
        if (!closeDt) continue;
        const fireAt = new Date(
          closeDt.getFullYear(),
          closeDt.getMonth(),
          closeDt.getDate(),
          prefs.closingHour,
          0,
          0
        );
        if (fireAt.getTime() <= now + 60_000) continue;

        await Notifications.scheduleNotificationAsync({
          content: {
            title: `Last Day: ${ipo.company_name}`,
            body: `${ipo.category} • Closes today (${ipo.close_date}). Check demand & safety before 5 PM.`,
            sound: 'default',
            data: { kind: 'closing_reminder', company_name: ipo.company_name },
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: fireAt,
            ...(Platform.OS === 'android' ? { channelId: 'ipo-alerts' } : {}),
          },
        });
        scheduled += 1;
      }
      return scheduled;
    } catch (err: any) {
      console.warn('[notifications] syncLocalClosingReminders:', err?.message || err);
      return 0;
    }
  };
  closingSyncChain = closingSyncChain.then(run, run);
  return closingSyncChain;
}
