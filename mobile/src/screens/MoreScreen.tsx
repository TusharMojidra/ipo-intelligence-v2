import React, { useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api, getApiUrl, resetApiUrl, setApiUrl } from '../api';
import { DuotoneIcon, DuotoneIconName } from '../components/DuotoneIcon';
import { LegalDisclaimerModal } from '../components/LegalDisclaimerModal';
import { SpringPressable } from '../components/Motion';
import { AppColors } from '../theme';
import {
  NotificationPermissionState,
  ReminderPrefs,
  ReminderScope,
  UserProfile,
} from '../types';

interface Props {
  colors: AppColors;
  user: UserProfile;
  onLogout: () => void;
  onDeleteAccount: () => Promise<void>;
  onOpenSettings?: () => void;
  reminderPrefs: ReminderPrefs;
  permissionStatus: NotificationPermissionState;
  scheduledCount: number;
  pushSyncError?: string | null;
  onUpdateReminderPrefs: (next: ReminderPrefs) => void;
  onEnableNotifications: () => Promise<void>;
}

const GUIDE_STEPS: {
  title: string;
  tag: string;
  icon: DuotoneIconName;
  tone: 'info' | 'positive' | 'warning';
  body: string;
}[] = [
  {
    title: 'Before bidding check',
    tag: 'Pre-IPO',
    icon: 'calendar',
    tone: 'info',
    body: 'Checks if an IPO looks good or risky before bidding opens using its size, price, and Nifty market mood.',
  },
  {
    title: 'Listing profit range',
    tag: '±20% Honest',
    icon: 'trendUp',
    tone: 'positive',
    body: 'Uses real demand from big funds and retail buyers to give a practical ±20% debut range instead of rumors.',
  },
  {
    title: 'Where your money goes',
    tag: '>70% OFS Flag',
    icon: 'demandBars',
    tone: 'warning',
    body: 'Fresh Issue grows the business. OFS goes to old owners cashing out — high OFS (>70%) triggers a warning.',
  },
  {
    title: '4-Point safety score',
    tag: '0–4 Score',
    icon: 'checkCircle',
    tone: 'positive',
    body: 'Grades every IPO from 0 to 4 across money flow, fund backing, issue size, and current market mood.',
  },
];

export const MoreScreen: React.FC<Props> = ({
  colors,
  user,
  onLogout,
  onDeleteAccount,
  onOpenSettings,
  reminderPrefs,
  permissionStatus,
  scheduledCount,
  pushSyncError,
  onUpdateReminderPrefs,
  onEnableNotifications,
}) => {
  const [openStep, setOpenStep] = useState<number>(0);
  const [deleting, setDeleting] = useState(false);
  const [showLegal, setShowLegal] = useState(false);
  const [serverInput, setServerInput] = useState('');
  const [serverStatus, setServerStatus] = useState<string | null>(null);

  const runDeleteAccount = async () => {
    setDeleting(true);
    try {
      await onDeleteAccount();
    } catch (e: any) {
      const msg = e?.message || 'Could not delete account';
      if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(msg);
      else Alert.alert('Error', msg);
    } finally {
      setDeleting(false);
    }
  };

  const confirmDelete = () => {
    const prompt =
      'This permanently deletes your account, saved watchlist, and active sessions. This cannot be undone.';
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm(`Delete Account?\n\n${prompt}`)) {
        void runDeleteAccount();
      }
      return;
    }
    Alert.alert('Delete Account', prompt, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete Forever', style: 'destructive', onPress: () => void runDeleteAccount() },
    ]);
  };

  useEffect(() => {
    getApiUrl().then(setServerInput);
  }, []);

  const openMailApp = async () => {
    const url = `mailto:ipo.intelligence.app@gmail.com?subject=${encodeURIComponent(
      'IPO Intelligence App – Feedback & Query'
    )}`;
    const supported = await Linking.canOpenURL(url);
    if (supported) await Linking.openURL(url);
    else Alert.alert('Email', 'Please email us at ipo.intelligence.app@gmail.com');
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={styles.scroll}
      keyboardShouldPersistTaps="handled"
    >
      {/* Account Card */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={styles.profileRow}>
          <View style={[styles.avatar, { backgroundColor: colors.accentSoft }]}>
            <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 18 }}>
              {(user.full_name || user.email)[0].toUpperCase()}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.name, { color: colors.text }]}>
              {user.full_name || 'IPO Investor'}
            </Text>
            <Text style={{ color: colors.textMuted, fontSize: 12 }}>{user.email}</Text>
          </View>
          <Pressable
            onPress={onLogout}
            style={[styles.logoutBtn, { borderColor: colors.border }]}
          >
            <Ionicons name="log-out-outline" size={16} color={colors.negative} />
            <Text style={{ color: colors.negative, fontSize: 12, fontWeight: '700' }}>Sign Out</Text>
          </Pressable>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          {onOpenSettings ? (
            <Pressable
              onPress={onOpenSettings}
              style={[styles.logoutBtn, { borderColor: colors.border }]}
            >
              <Ionicons name="settings-outline" size={15} color={colors.accent} />
              <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '700' }}>
                Profile & Theme Settings
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={confirmDelete}
            disabled={deleting}
            style={{ paddingVertical: 2 }}
          >
            <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: '600' }}>
              {deleting ? 'Deleting account...' : 'Delete Account'}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Legal Notice & SEBI Disclaimer */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="document-text-outline" size={18} color={colors.warning} />
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Legal Notice & Disclaimer</Text>
        </View>
        <Text style={{ color: colors.textMuted, fontSize: 12, lineHeight: 18 }}>
          Not SEBI-registered investment advice. Est. Gain and safety checks are statistical estimates
          for educational research only. Always verify official NSE/BSE & RHP filings before investing.
        </Text>
        <Pressable
          onPress={() => setShowLegal(true)}
          style={[styles.logoutBtn, { borderColor: colors.border, alignSelf: 'flex-start' }]}
        >
          <Ionicons name="shield-checkmark-outline" size={15} color={colors.accent} />
          <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '700' }}>
            Read Full Legal Notice & Privacy
          </Text>
        </Pressable>
      </View>

      {/* Contact & Feedback (Simple Mail App Redirect) */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>Contact & Support</Text>
        <Text style={{ color: colors.textMuted, fontSize: 12 }}>
          Official Email: <Text style={{ color: colors.text, fontWeight: '700' }}>ipo.intelligence.app@gmail.com</Text>
        </Text>
        <Pressable
          onPress={openMailApp}
          style={[styles.mailBtn, { backgroundColor: colors.accent }]}
        >
          <Ionicons name="mail" size={16} color="#FFF" />
          <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>
            Send Message via Email App
          </Text>
        </Pressable>
      </View>

      <LegalDisclaimerModal visible={showLegal} colors={colors} onClose={() => setShowLegal(false)} />

      {/* IPO Reminders & Permissions */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={styles.guideHeader}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name="notifications-outline" size={18} color={colors.accent} />
            <Text style={[styles.sectionTitle, { color: colors.text }]}>IPO Reminders</Text>
          </View>
          {permissionStatus === 'granted' ? (
            <View style={[styles.noGmpPill, { backgroundColor: colors.positiveSoft }]}>
              <Text style={[styles.noGmpTxt, { color: colors.positive }]}>Alerts On</Text>
            </View>
          ) : permissionStatus === 'web' ? (
            <View style={[styles.noGmpPill, { backgroundColor: colors.cardSubtle }]}>
              <Text style={[styles.noGmpTxt, { color: colors.textMuted }]}>Mobile Only</Text>
            </View>
          ) : (
            <Pressable
              onPress={() =>
                permissionStatus === 'denied' ? Linking.openSettings() : void onEnableNotifications()
              }
              style={[styles.noGmpPill, { backgroundColor: colors.accentSoft }]}
            >
              <Text style={[styles.noGmpTxt, { color: colors.accent }]}>
                {permissionStatus === 'denied' ? 'Open Settings' : 'Allow Alerts'}
              </Text>
            </Pressable>
          )}
        </View>

        <Text style={{ color: colors.textMuted, fontSize: 12 }}>
          Customize which IPO alerts you receive and your closing-day reminder time
        </Text>

        {(
          [
            ['notifyOpen', 'IPO Opens Today', 'Push when an IPO opens for bidding'],
            ['notifyGain', 'Est. Gain Ready', 'Push when closed IPO unlocks full prediction'],
            ['notifyClosing', 'Last Day Reminder', 'Local phone alert on closing morning'],
            ['notifyListing', 'Listing Day Result', 'Push when closed IPO debuts in Track Record'],
          ] as const
        ).map(([key, title, desc]) => (
          <View key={key} style={[styles.prefRow, { borderTopColor: colors.border }]}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={{ color: colors.text, fontSize: 13, fontWeight: '700' }}>{title}</Text>
              <Text style={{ color: colors.textMuted, fontSize: 11 }}>{desc}</Text>
            </View>
            <Switch
              value={reminderPrefs[key]}
              onValueChange={async (val) => {
                if (val && permissionStatus !== 'granted' && permissionStatus !== 'web') {
                  await onEnableNotifications();
                }
                onUpdateReminderPrefs({ ...reminderPrefs, [key]: val });
              }}
              trackColor={{ false: colors.border, true: colors.accent }}
              thumbColor="#FFFFFF"
            />
          </View>
        ))}

        <View style={{ gap: 6, marginTop: 2 }}>
          <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: '700' }}>Notify For</Text>
          <View style={styles.chipRow}>
            {(
              [
                ['all', 'All IPOs'],
                ['mainboard', 'Mainboard'],
                ['watchlist', 'Watchlist Only'],
              ] as [ReminderScope, string][]
            ).map(([val, label]) => {
              const active = reminderPrefs.scope === val;
              return (
                <Pressable
                  key={val}
                  onPress={() => onUpdateReminderPrefs({ ...reminderPrefs, scope: val })}
                  style={[
                    styles.choiceChip,
                    {
                      backgroundColor: active ? colors.accentSoft : colors.cardSubtle,
                      borderColor: active ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: active ? colors.accent : colors.textMuted,
                      fontSize: 11,
                      fontWeight: '700',
                    }}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {reminderPrefs.notifyClosing ? (
          <View style={{ gap: 6 }}>
            <Text style={{ color: colors.textMuted, fontSize: 11, fontWeight: '700' }}>
              Last Day Reminder Time
            </Text>
            <View style={styles.chipRow}>
              {(
                [
                  [10, '10:00 AM'],
                  [13, '1:00 PM'],
                  [15, '3:00 PM'],
                ] as const
              ).map(([hr, label]) => {
                const active = reminderPrefs.closingHour === hr;
                return (
                  <Pressable
                    key={hr}
                    onPress={() => onUpdateReminderPrefs({ ...reminderPrefs, closingHour: hr })}
                    style={[
                      styles.choiceChip,
                      {
                        backgroundColor: active ? colors.accentSoft : colors.cardSubtle,
                        borderColor: active ? colors.accent : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: active ? colors.accent : colors.textMuted,
                        fontSize: 11,
                        fontWeight: '700',
                      }}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {permissionStatus === 'granted' ? (
              <Text style={{ color: colors.positive, fontSize: 11, fontWeight: '600' }}>
                {scheduledCount} closing reminder{scheduledCount === 1 ? '' : 's'} scheduled on this phone
              </Text>
            ) : null}
          </View>
        ) : null}
        {pushSyncError ? (
          <Text style={{ color: colors.negative, fontSize: 11, fontWeight: '600' }}>
            Remote push sync issue: {pushSyncError}
          </Text>
        ) : null}
      </View>

      {/* Quick User Guide */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={styles.guideHeader}>
          <View>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>How It Works</Text>
            <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 1 }}>
              4 simple checks before you apply
            </Text>
          </View>
          <View style={[styles.noGmpPill, { backgroundColor: colors.positiveSoft }]}>
            <Text style={[styles.noGmpTxt, { color: colors.positive }]}>No Fake GMP</Text>
          </View>
        </View>

        <View style={{ gap: 8 }}>
          {GUIDE_STEPS.map((step, idx) => {
            const isOpen = openStep === idx;
            const toneColors =
              step.tone === 'info'
                ? { bg: colors.infoSoft, fg: colors.info }
                : step.tone === 'warning'
                ? { bg: colors.warningSoft, fg: colors.warning }
                : { bg: colors.positiveSoft, fg: colors.positive };

            return (
              <SpringPressable
                key={step.title}
                onPress={() => setOpenStep(isOpen ? -1 : idx)}
                style={[
                  styles.stepCard,
                  { backgroundColor: colors.cardSubtle, borderColor: colors.border },
                ]}
              >
                <View style={styles.stepTop}>
                  <View style={[styles.stepIconBox, { backgroundColor: toneColors.bg }]}>
                    <DuotoneIcon name={step.icon} size={17} color={toneColors.fg} />
                  </View>
                  <Text style={[styles.stepTitle, { color: colors.text }]} numberOfLines={1}>
                    {idx + 1}. {step.title}
                  </Text>
                  <View style={[styles.stepTag, { backgroundColor: toneColors.bg }]}>
                    <Text style={[styles.stepTagTxt, { color: toneColors.fg }]}>{step.tag}</Text>
                  </View>
                  <Ionicons
                    name={isOpen ? 'chevron-up' : 'chevron-down'}
                    size={14}
                    color={colors.textMuted}
                  />
                </View>
                {isOpen ? (
                  <View style={[styles.stepBodyWrap, { borderTopColor: colors.border }]}>
                    <Text style={[styles.stepBody, { color: colors.textMuted }]}>{step.body}</Text>
                  </View>
                ) : null}
              </SpringPressable>
            );
          })}
        </View>
      </View>

      {/* Backend Server URL (Dev builds only) */}
      {typeof __DEV__ !== 'undefined' && __DEV__ ? (
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Backend Connection</Text>
          <TextInput
            value={serverInput}
            onChangeText={setServerInput}
            autoCapitalize="none"
            style={[
              styles.input,
              { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text },
            ]}
          />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable
              onPress={async () => {
                try {
                  const s = await setApiUrl(serverInput);
                  setServerInput(s);
                  setServerStatus(`Connected to ${s}`);
                } catch (e: any) {
                  Alert.alert('URL Error', e?.message || 'Invalid URL');
                }
              }}
              style={[styles.smallBtn, { backgroundColor: colors.accent }]}
            >
              <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 12 }}>Save URL</Text>
            </Pressable>
            <Pressable
              onPress={async () => {
                const d = await resetApiUrl();
                setServerInput(d);
                setServerStatus(`Auto-detected ${d}`);
              }}
              style={[styles.smallBtn, { backgroundColor: colors.cardSubtle }]}
            >
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 12 }}>Auto Detect</Text>
            </Pressable>
          </View>
          {serverStatus ? (
            <Text style={{ color: colors.positive, fontSize: 12, fontWeight: '600' }}>{serverStatus}</Text>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 14, paddingBottom: 32 },
  card: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 10 },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 16, fontWeight: '700' },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  verifyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 10,
  },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  input: {
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 13,
  },
  mailBtn: {
    height: 44,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  guideHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  noGmpPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  noGmpTxt: { fontSize: 11, fontWeight: '800' },
  stepCard: { borderWidth: 1, borderRadius: 12, padding: 10, gap: 8 },
  stepTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepIconBox: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepTitle: { flex: 1, fontSize: 13, fontWeight: '700' },
  stepTag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  stepTagTxt: { fontSize: 10, fontWeight: '800' },
  stepBodyWrap: { borderTopWidth: 1, paddingTop: 8 },
  stepBody: { fontSize: 12, lineHeight: 18 },
  prefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 10,
    borderTopWidth: 1,
  },
  chipRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  choiceChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  smallBtn: { flex: 1, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
});
