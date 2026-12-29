import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Ionicons } from '@expo/vector-icons';
import { ClerkProvider, useAuth, useClerk, useUser } from '@clerk/expo';
import { tokenCache } from '@clerk/expo/token-cache';
import { api, setTokenProvider } from './src/api';
import { DuotoneIcon, DuotoneIconName } from './src/components/DuotoneIcon';
import { IpoDetailModal } from './src/components/IpoDetailModal';
import { LegalDisclaimerModal } from './src/components/LegalDisclaimerModal';
import { SettingsModal } from './src/components/SettingsModal';
import {
  DEFAULT_REMINDER_PREFS,
  getNotificationPermissionStatus,
  loadReminderPrefs,
  requestNotificationPermission,
  saveReminderPrefs,
  setupForegroundNotifications,
  syncLocalClosingReminders,
  syncPushTokenWithBackend,
  unregisterPushToken,
} from './src/notifications';
import { AuthScreen } from './src/screens/AuthScreen';
import { IposScreen } from './src/screens/IposScreen';
import { MoreScreen } from './src/screens/MoreScreen';
import { PredictScreen } from './src/screens/PredictScreen';
import { TrackRecordScreen } from './src/screens/TrackRecordScreen';
import { ThemeProvider, useTheme } from './src/theme';
import {
  HistoricalItem,
  MarketRegime,
  NotificationPermissionState,
  ReminderPrefs,
  UpcomingIPO,
  UserProfile,
  WatchlistItem,
} from './src/types';

const CLERK_PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY || '';
const LEGAL_ACK_PREFIX = 'ipo_legal_ack_';

async function getLegalAck(userId: string): Promise<boolean> {
  try {
    const key = `${LEGAL_ACK_PREFIX}${userId}`;
    const val =
      Platform.OS === 'web'
        ? typeof window !== 'undefined'
          ? window.localStorage.getItem(key)
          : null
        : await SecureStore.getItemAsync(key);
    return val === '1';
  } catch {
    return false;
  }
}

async function setLegalAck(userId: string, acked: boolean): Promise<void> {
  try {
    const key = `${LEGAL_ACK_PREFIX}${userId}`;
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined') {
        if (acked) window.localStorage.setItem(key, '1');
        else window.localStorage.removeItem(key);
      }
    } else if (acked) {
      await SecureStore.setItemAsync(key, '1');
    } else {
      await SecureStore.deleteItemAsync(key);
    }
  } catch {
    // Ignore storage write errors
  }
}

type TabKey = 'ipos' | 'predict' | 'track' | 'more';

const TABS: { key: TabKey; label: string; icon: DuotoneIconName }[] = [
  { key: 'ipos', label: 'IPOs', icon: 'tabIpos' },
  { key: 'predict', label: 'Predict', icon: 'tabPredict' },
  { key: 'track', label: 'Track Record', icon: 'tabTrack' },
  { key: 'more', label: 'More', icon: 'tabMore' },
];

function MainApp() {
  const colors = useTheme();
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { user: clerkUser } = useUser();
  const { signOut } = useClerk();

  const [activeTab, setActiveTab] = useState<TabKey>('ipos');

  const [ipos, setIpos] = useState<UpcomingIPO[]>([]);
  const [marketRegime, setMarketRegime] = useState<MarketRegime | undefined>();
  const [iposLoading, setIposLoading] = useState(false);
  const [iposRefreshing, setIposRefreshing] = useState(false);
  const [iposError, setIposError] = useState<string | null>(null);

  const [history, setHistory] = useState<HistoricalItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const watchlistBusyRef = useRef<Set<string>>(new Set());
  const [selectedIpo, setSelectedIpo] = useState<UpcomingIPO | null>(null);
  const [prefillIpo, setPrefillIpo] = useState<UpcomingIPO | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [legalPromptOpen, setLegalPromptOpen] = useState(false);
  const [reminderPrefs, setReminderPrefs] = useState<ReminderPrefs>(DEFAULT_REMINDER_PREFS);
  const [notifPermission, setNotifPermission] = useState<NotificationPermissionState>(
    Platform.OS === 'web' ? 'web' : 'undetermined'
  );
  const [scheduledCount, setScheduledCount] = useState(0);
  const [pushSyncError, setPushSyncError] = useState<string | null>(null);
  const askedWatchlistAlertRef = useRef(false);

  useEffect(() => {
    void setupForegroundNotifications();
    loadReminderPrefs().then(setReminderPrefs);
    getNotificationPermissionStatus().then(setNotifPermission);
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const targetName = response.notification.request.content.data?.company_name;
      if (typeof targetName === 'string') {
        const match = ipos.find(
          (i) => i.company_name.toLowerCase() === targetName.toLowerCase()
        );
        if (match) {
          setActiveTab('ipos');
          setSelectedIpo(match);
        }
      }
    });
    return () => sub.remove();
  }, [ipos]);

  useEffect(() => {
    setTokenProvider(() => getToken());
    return () => setTokenProvider(null);
  }, [getToken]);

  const user: UserProfile | null = useMemo(() => {
    if (!isSignedIn || !clerkUser) return null;
    return {
      id: 0,
      email: clerkUser.primaryEmailAddress?.emailAddress || '',
      full_name: clerkUser.fullName || clerkUser.firstName || undefined,
      avatar_url: clerkUser.imageUrl || undefined,
      auth_provider: 'clerk',
      role: 'user',
      is_active: true,
      is_verified: true,
      created_at: new Date().toISOString(),
    };
  }, [isSignedIn, clerkUser]);

  const loadAppData = useCallback(async (forceLive = false) => {
    setIposError(null);
    if (forceLive) setIposRefreshing(true);
    else setIposLoading(true);

    try {
      const res = await api.getUpcomingIpos(forceLive);
      setIpos(res.ipos || []);
      setMarketRegime(res.market_regime);
    } catch (e: any) {
      setIposError(e?.message || 'Failed to load IPOs');
    } finally {
      setIposLoading(false);
      setIposRefreshing(false);
    }
  }, []);

  const loadHistory = useCallback(async (forceLive = false) => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      setHistory(await api.getHistory(forceLive));
    } catch (e: any) {
      setHistoryError(e?.message || 'Failed to load past results');
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const loadWatchlist = useCallback(async () => {
    try {
      setWatchlist(await api.getWatchlist());
    } catch {
      // Ignored if server is offline or token refreshes
    }
  }, []);

  useEffect(() => {
    if (!isSignedIn || !clerkUser?.id) {
      setLegalPromptOpen(false);
      return;
    }
    let cancelled = false;
    getLegalAck(clerkUser.id).then((acked) => {
      if (!cancelled && !acked) setLegalPromptOpen(true);
    });
    return () => {
      cancelled = true;
    };
  }, [isSignedIn, clerkUser?.id]);

  useEffect(() => {
    if (!isSignedIn) {
      setWatchlist([]);
      return;
    }
    let cancelled = false;
    (async () => {
      await loadAppData(false);
      if (!cancelled) {
        loadHistory();
        loadWatchlist();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isSignedIn, loadAppData, loadHistory, loadWatchlist]);

  const watchlistNames = useMemo(
    () => new Set(watchlist.map((w) => w.company_name)),
    [watchlist]
  );

  const handleEnableNotifications = useCallback(async () => {
    const nextPerm = await requestNotificationPermission();
    setNotifPermission(nextPerm);
    if (nextPerm === 'granted') {
      const res = await syncPushTokenWithBackend(reminderPrefs);
      setPushSyncError(res.ok ? null : res.error || 'Push registration failed');
      const count = await syncLocalClosingReminders(ipos, reminderPrefs, watchlistNames);
      setScheduledCount(count);
    }
  }, [ipos, reminderPrefs, watchlistNames]);

  const handleUpdateReminderPrefs = useCallback((next: ReminderPrefs) => {
    setReminderPrefs(next);
    void saveReminderPrefs(next);
  }, []);

  useEffect(() => {
    if (!isSignedIn || notifPermission !== 'granted') return;
    let cancelled = false;
    syncPushTokenWithBackend(reminderPrefs).then((res) => {
      if (!cancelled) setPushSyncError(res.ok ? null : res.error || 'Push registration failed');
    });
    syncLocalClosingReminders(ipos, reminderPrefs, watchlistNames).then((count) => {
      if (!cancelled) setScheduledCount(count);
    });
    return () => {
      cancelled = true;
    };
  }, [isSignedIn, ipos, reminderPrefs, watchlistNames, notifPermission]);

  const handleToggleWatchlist = async (ipo: UpcomingIPO) => {
    const key = ipo.company_name;
    if (watchlistBusyRef.current.has(key)) return;
    watchlistBusyRef.current.add(key);
    try {
      if (watchlistNames.has(key)) {
        await api.removeWatchlist(key);
        setWatchlist((prev) => prev.filter((w) => w.company_name !== key));
      } else {
        const added = await api.addWatchlist(key, ipo.symbol);
        setWatchlist((prev) =>
          prev.some((w) => w.company_name === added.company_name) ? prev : [added, ...prev]
        );
        if (
          Platform.OS !== 'web' &&
          notifPermission === 'undetermined' &&
          !askedWatchlistAlertRef.current
        ) {
          askedWatchlistAlertRef.current = true;
          Alert.alert(
            'Get IPO Alerts?',
            'Allow notifications to receive alerts when IPOs open, close, or unlock Est. Gain.',
            [
              { text: 'Not Now', style: 'cancel' },
              { text: 'Enable Alerts', onPress: () => void handleEnableNotifications() },
            ]
          );
        }
      }
    } catch (e: any) {
      Alert.alert('Watchlist', e?.message || 'Could not update watchlist');
    } finally {
      watchlistBusyRef.current.delete(key);
    }
  };

  const handleLogout = async () => {
    await unregisterPushToken();
    await signOut();
    setWatchlist([]);
    setActiveTab('ipos');
  };

  const handleDeleteAccount = async () => {
    const uid = clerkUser?.id;
    await unregisterPushToken();
    await api.deleteAccount();
    try {
      await clerkUser?.delete();
    } catch {
      // Already deleted server-side if CLERK_SECRET_KEY is configured
    }
    if (uid) await setLegalAck(uid, false);
    await signOut();
    setWatchlist([]);
    setActiveTab('ipos');
  };

  if (!isLoaded) {
    return (
      <View style={[styles.boot, { backgroundColor: colors.bg }]}>
        <ActivityIndicator size="large" color={colors.accent} />
      </View>
    );
  }

  if (!isSignedIn || !user) {
    return (
      <>
        <StatusBar style={colors.isDark ? 'light' : 'dark'} />
        <AuthScreen colors={colors} />
      </>
    );
  }

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.card }]} edges={['top', 'bottom']}>
      <StatusBar style={colors.isDark ? 'light' : 'dark'} />

      {/* Top-Centered App Brand Bar with Settings Button */}
      <View style={[styles.brandBar, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <View style={styles.brandSideBtn} />
        <View style={styles.brandCenter}>
          <Image
            source={require('./assets/icon.png')}
            style={styles.brandLogo}
            resizeMode="cover"
          />
          <Text style={[styles.brandName, { color: colors.text }]}>IPO Predictor</Text>
        </View>
        <Pressable
          onPress={() => setSettingsOpen(true)}
          hitSlop={10}
          accessibilityLabel="Open Settings"
          style={[styles.brandSideBtn, styles.settingsBtn, { backgroundColor: colors.cardSubtle, borderColor: colors.border }]}
        >
          <Ionicons name="settings-outline" size={18} color={colors.text} />
        </Pressable>
      </View>

      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {activeTab === 'ipos' ? (
          <IposScreen
            colors={colors}
            ipos={ipos}
            marketRegime={marketRegime}
            loading={iposLoading}
            refreshing={iposRefreshing}
            error={iposError}
            watchlistNames={watchlistNames}
            onRefresh={() => loadAppData(true)}
            onSelectIpo={setSelectedIpo}
            onToggleWatchlist={handleToggleWatchlist}
          />
        ) : activeTab === 'predict' ? (
          <PredictScreen colors={colors} prefillIpo={prefillIpo} />
        ) : activeTab === 'track' ? (
          <TrackRecordScreen
            colors={colors}
            history={history}
            loading={historyLoading}
            error={historyError}
            onRefresh={() => loadHistory(true)}
          />
        ) : (
          <MoreScreen
            colors={colors}
            user={user}
            onLogout={handleLogout}
            onDeleteAccount={handleDeleteAccount}
            onOpenSettings={() => setSettingsOpen(true)}
            reminderPrefs={reminderPrefs}
            permissionStatus={notifPermission}
            scheduledCount={scheduledCount}
            pushSyncError={pushSyncError}
            onUpdateReminderPrefs={handleUpdateReminderPrefs}
            onEnableNotifications={handleEnableNotifications}
          />
        )}
      </View>

      {/* 4-Tab Bottom Navigation Bar */}
      <View style={[styles.tabBar, { backgroundColor: colors.card, borderTopColor: colors.border }]}>
        {TABS.map((t) => {
          const active = activeTab === t.key;
          return (
            <Pressable key={t.key} onPress={() => setActiveTab(t.key)} style={styles.tabBtn}>
              <View style={[styles.tabIconPill, active && { backgroundColor: colors.accentSoft }]}>
                <DuotoneIcon
                  name={t.icon}
                  size={20}
                  color={active ? colors.accent : colors.textMuted}
                />
              </View>
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: active ? '800' : '600',
                  color: active ? colors.accent : colors.textMuted,
                  marginTop: 2,
                }}
              >
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <IpoDetailModal
        ipo={selectedIpo}
        marketRegime={marketRegime}
        colors={colors}
        isWatchlisted={selectedIpo ? watchlistNames.has(selectedIpo.company_name) : false}
        onToggleWatchlist={handleToggleWatchlist}
        onClose={() => setSelectedIpo(null)}
        onOpenPredictTab={(ipo) => {
          setPrefillIpo({ ...ipo });
          setActiveTab('predict');
        }}
      />

      <SettingsModal
        visible={settingsOpen}
        colors={colors}
        user={user}
        onClose={() => setSettingsOpen(false)}
        onUpdateProfile={async (fullName) => {
          if (!clerkUser) throw new Error('Not signed in');
          const parts = fullName.trim().split(/\s+/).filter(Boolean);
          await clerkUser.update({
            firstName: parts[0] || '',
            lastName: parts.length > 1 ? parts.slice(1).join(' ') : '',
          });
        }}
        onLogout={handleLogout}
        onDeleteAccount={handleDeleteAccount}
      />

      <LegalDisclaimerModal
        visible={legalPromptOpen}
        colors={colors}
        requireAck
        onClose={() => {
          setLegalPromptOpen(false);
          if (clerkUser?.id) void setLegalAck(clerkUser.id, true);
        }}
      />
    </SafeAreaView>
  );
}

export default function App() {
  if (!CLERK_PUBLISHABLE_KEY) {
    throw new Error('Missing EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY in mobile/.env');
  }

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <ClerkProvider publishableKey={CLERK_PUBLISHABLE_KEY} tokenCache={tokenCache}>
          <MainApp />
        </ClerkProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  boot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  root: { flex: 1 },
  brandBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: 1,
  },
  brandCenter: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandSideBtn: { width: 34, height: 34 },
  settingsBtn: {
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandLogo: { width: 30, height: 30, borderRadius: 8 },
  brandName: { fontSize: 16, fontWeight: '800' },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    paddingTop: 6,
    paddingBottom: 8,
  },
  tabBtn: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tabIconPill: { paddingHorizontal: 14, paddingVertical: 4, borderRadius: 14 },
});
