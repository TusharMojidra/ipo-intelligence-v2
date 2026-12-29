import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { AppColors, ThemePreference, useThemePreference } from '../theme';
import { UserProfile } from '../types';
import { LegalDisclaimerModal } from './LegalDisclaimerModal';

interface Props {
  visible: boolean;
  colors: AppColors;
  user: UserProfile;
  onClose: () => void;
  onUpdateProfile: (fullName: string) => Promise<void>;
  onLogout: () => void;
  onDeleteAccount: () => Promise<void>;
}

const THEME_OPTIONS: { key: ThemePreference; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: 'system', label: 'System', icon: 'phone-portrait-outline' },
  { key: 'light', label: 'Light', icon: 'sunny-outline' },
  { key: 'dark', label: 'Dark', icon: 'moon-outline' },
];

export const SettingsModal: React.FC<Props> = ({
  visible,
  colors,
  user,
  onClose,
  onUpdateProfile,
  onLogout,
  onDeleteAccount,
}) => {
  const { preference, setPreference } = useThemePreference();
  const [nameInput, setNameInput] = useState(user.full_name || '');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showLegal, setShowLegal] = useState(false);

  useEffect(() => {
    if (visible) {
      setNameInput(user.full_name || '');
      setStatusMsg(null);
    }
  }, [visible, user.full_name]);

  const handleSaveName = async () => {
    const trimmed = nameInput.trim();
    if (trimmed.length < 2) {
      setStatusMsg({ text: 'Please enter at least 2 characters.', ok: false });
      return;
    }
    setSaving(true);
    setStatusMsg(null);
    try {
      await onUpdateProfile(trimmed);
      setStatusMsg({ text: 'Profile updated.', ok: true });
    } catch (e: any) {
      setStatusMsg({ text: e?.message || 'Could not update profile.', ok: false });
    } finally {
      setSaving(false);
    }
  };

  const runDelete = async () => {
    setDeleting(true);
    try {
      await onDeleteAccount();
      onClose();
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
        void runDelete();
      }
      return;
    }
    Alert.alert('Delete Account', prompt, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete Forever', style: 'destructive', onPress: () => void runDelete() },
    ]);
  };

  const initial = (user.full_name || user.email || 'U')[0].toUpperCase();

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={[styles.root, { backgroundColor: colors.bg }]} edges={['top', 'bottom']}>
        <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
          <Pressable onPress={onClose} hitSlop={12} style={styles.closeBtn}>
            <Ionicons name="close" size={24} color={colors.text} />
          </Pressable>
          <Text style={[styles.headerTitle, { color: colors.text }]}>Settings</Text>
          <View style={{ width: 32 }} />
        </View>

        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {/* Profile Section */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>Profile</Text>

            <View style={styles.profileRow}>
              <View style={[styles.avatar, { backgroundColor: colors.accentSoft }]}>
                <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 18 }}>{initial}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.emailLbl, { color: colors.textMuted }]}>Signed in email</Text>
                <Text style={[styles.emailVal, { color: colors.text }]} numberOfLines={1}>
                  {user.email || 'Authenticated Account'}
                </Text>
              </View>
            </View>

            <View style={{ gap: 6 }}>
              <Text style={[styles.inputLbl, { color: colors.textMuted }]}>Display Name</Text>
              <View style={styles.nameRow}>
                <TextInput
                  value={nameInput}
                  onChangeText={setNameInput}
                  placeholder="Your name"
                  placeholderTextColor={colors.textMuted}
                  style={[
                    styles.input,
                    { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text },
                  ]}
                />
                <Pressable
                  onPress={handleSaveName}
                  disabled={saving}
                  style={[styles.saveBtn, { backgroundColor: colors.accent, opacity: saving ? 0.6 : 1 }]}
                >
                  {saving ? (
                    <ActivityIndicator color="#FFF" size="small" />
                  ) : (
                    <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>Save</Text>
                  )}
                </Pressable>
              </View>
              {statusMsg ? (
                <Text
                  style={{
                    color: statusMsg.ok ? colors.positive : colors.negative,
                    fontSize: 12,
                    fontWeight: '600',
                  }}
                >
                  {statusMsg.text}
                </Text>
              ) : null}
            </View>
          </View>

          {/* Theme Section */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>Appearance</Text>
            <Text style={{ color: colors.textMuted, fontSize: 12 }}>
              Choose Light, Dark, or follow your device setting
            </Text>

            <View style={styles.themeRow}>
              {THEME_OPTIONS.map((opt) => {
                const active = preference === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => setPreference(opt.key)}
                    style={[
                      styles.themeOpt,
                      {
                        backgroundColor: active ? colors.accentSoft : colors.cardSubtle,
                        borderColor: active ? colors.accent : colors.border,
                      },
                    ]}
                  >
                    <Ionicons
                      name={opt.icon}
                      size={18}
                      color={active ? colors.accent : colors.textMuted}
                    />
                    <Text
                      style={{
                        color: active ? colors.accent : colors.text,
                        fontSize: 13,
                        fontWeight: active ? '800' : '600',
                      }}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Legal & Support */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>Legal & Compliance</Text>
            <Pressable
              onPress={() => setShowLegal(true)}
              style={[styles.rowBtn, { backgroundColor: colors.cardSubtle, borderColor: colors.border }]}
            >
              <Ionicons name="shield-checkmark-outline" size={18} color={colors.accent} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: 13, fontWeight: '700' }}>
                  Legal Notice & SEBI Disclaimer
                </Text>
                <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                  Educational analytics scope & privacy terms
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </Pressable>
          </View>

          {/* Account Actions */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>Account</Text>
            <Pressable
              onPress={() => {
                onClose();
                onLogout();
              }}
              style={[styles.rowBtn, { backgroundColor: colors.cardSubtle, borderColor: colors.border }]}
            >
              <Ionicons name="log-out-outline" size={18} color={colors.negative} />
              <Text style={{ color: colors.negative, fontSize: 13, fontWeight: '700', flex: 1 }}>
                Sign Out
              </Text>
            </Pressable>

            <Pressable
              onPress={confirmDelete}
              disabled={deleting}
              style={[styles.rowBtn, { backgroundColor: colors.negativeSoft, borderColor: colors.border }]}
            >
              <Ionicons name="trash-outline" size={18} color={colors.negative} />
              <Text style={{ color: colors.negative, fontSize: 13, fontWeight: '700', flex: 1 }}>
                {deleting ? 'Deleting account...' : 'Delete Account & Personal Data'}
              </Text>
            </Pressable>
          </View>
        </ScrollView>

        <LegalDisclaimerModal visible={showLegal} colors={colors} onClose={() => setShowLegal(false)} />
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  closeBtn: { padding: 4 },
  headerTitle: { fontSize: 17, fontWeight: '800' },
  scroll: { padding: 16, gap: 14, paddingBottom: 32 },
  card: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 10 },
  sectionTitle: { fontSize: 15, fontWeight: '800' },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  emailLbl: { fontSize: 11, fontWeight: '600' },
  emailVal: { fontSize: 13, fontWeight: '700', marginTop: 1 },
  inputLbl: { fontSize: 12, fontWeight: '600' },
  nameRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 42,
    fontSize: 14,
  },
  saveBtn: {
    height: 42,
    paddingHorizontal: 18,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeRow: { flexDirection: 'row', gap: 8, marginTop: 2 },
  themeOpt: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  rowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
});
