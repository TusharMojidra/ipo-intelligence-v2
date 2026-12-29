import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as AuthSession from 'expo-auth-session';
import { useSignIn, useSignUp } from '@clerk/expo';
import { useSSO } from '@clerk/expo/experimental';
import { Ionicons } from '@expo/vector-icons';
import { getApiUrl, resetApiUrl, setApiUrl } from '../api';
import { LegalDisclaimerModal } from '../components/LegalDisclaimerModal';
import { AppColors } from '../theme';

interface Props {
  colors: AppColors;
}

type Mode = 'login' | 'register' | 'forgot';
type VerifyStep = 'none' | 'signup_code' | 'client_trust' | 'reset_code' | 'reset_new_pw';

function formatClerkError(err: any, fallback: string): string {
  const first = err?.errors?.[0];
  return first?.longMessage || first?.message || err?.message || fallback;
}

export const AuthScreen: React.FC<Props> = ({ colors }) => {
  const { signIn, errors: signInErrors, fetchStatus: signInFetchStatus } = useSignIn();
  const { signUp, errors: signUpErrors, fetchStatus: signUpFetchStatus } = useSignUp();
  const { startSSOFlow } = useSSO();

  const [mode, setMode] = useState<Mode>('login');
  const [verifyStep, setVerifyStep] = useState<VerifyStep>('none');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [ssoBusy, setSsoBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverInput, setServerInput] = useState('');
  const [showLegal, setShowLegal] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  const busy = ssoBusy || signInFetchStatus === 'fetching' || signUpFetchStatus === 'fetching';

  useEffect(() => {
    getApiUrl().then(setServerInput);
  }, []);

  const resetFormState = (nextMode: Mode) => {
    setMode(nextMode);
    setVerifyStep('none');
    setCode('');
    setError(null);
    setInfoMsg(null);
    setAcceptedTerms(false);
    signIn.reset().catch(() => {});
    signUp.reset().catch(() => {});
  };

  const handleSubmit = async () => {
    setError(null);
    setInfoMsg(null);

    if (verifyStep === 'signup_code') {
      if (!code.trim()) {
        setError('Enter the verification code sent to your email.');
        return;
      }
      const { error: vErr } = await signUp.verifications.verifyEmailCode({ code: code.trim() });
      if (vErr) {
        setError(formatClerkError(vErr, 'Invalid verification code.'));
        return;
      }
      if (signUp.status === 'complete') {
        const { error: finErr } = await signUp.finalize();
        if (finErr) setError(formatClerkError(finErr, 'Could not complete sign-up.'));
      } else {
        setError('More steps are required to complete sign-up.');
      }
      return;
    }

    if (verifyStep === 'client_trust') {
      if (!code.trim()) {
        setError('Enter the verification code sent to your email.');
        return;
      }
      const { error: mfaErr } = await signIn.mfa.verifyEmailCode({ code: code.trim() });
      if (mfaErr) {
        setError(formatClerkError(mfaErr, 'Invalid verification code.'));
        return;
      }
      if (signIn.status === 'complete') {
        const { error: finErr } = await signIn.finalize();
        if (finErr) setError(formatClerkError(finErr, 'Could not complete sign-in.'));
      }
      return;
    }

    if (verifyStep === 'reset_code') {
      if (!code.trim()) {
        setError('Enter the reset code from your email.');
        return;
      }
      const { error: rErr } = await signIn.resetPasswordEmailCode.verifyCode({ code: code.trim() });
      if (rErr) {
        setError(formatClerkError(rErr, 'Invalid or expired reset code.'));
        return;
      }
      setPassword('');
      setVerifyStep('reset_new_pw');
      setInfoMsg('Code verified. Enter your new password.');
      return;
    }

    if (verifyStep === 'reset_new_pw') {
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      const { error: pErr } = await signIn.resetPasswordEmailCode.submitPassword({ password });
      if (pErr) {
        setError(formatClerkError(pErr, 'Could not update password.'));
        return;
      }
      if (signIn.status === 'complete') {
        await signIn.finalize();
      }
      return;
    }

    if (!email.trim() || !email.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }

    if (mode === 'forgot') {
      const { error: createErr } = await signIn.create({ identifier: email.trim() });
      if (createErr) {
        setError(formatClerkError(createErr, 'Could not find that email address.'));
        return;
      }
      const { error: sendErr } = await signIn.resetPasswordEmailCode.sendCode();
      if (sendErr) {
        setError(formatClerkError(sendErr, 'Could not send password reset code.'));
        return;
      }
      setVerifyStep('reset_code');
      setInfoMsg('We sent a 6-digit password reset code to your email.');
      return;
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    if (mode === 'login') {
      const { error: sErr } = await signIn.password({
        emailAddress: email.trim(),
        password,
      });
      if (sErr) {
        setError(formatClerkError(sErr, 'Invalid email or password.'));
        return;
      }
      if (signIn.status === 'complete') {
        const { error: finErr } = await signIn.finalize();
        if (finErr) setError(formatClerkError(finErr, 'Could not start session.'));
      } else if (signIn.status === 'needs_client_trust' || signIn.status === 'needs_second_factor') {
        const emailFactor = signIn.supportedSecondFactors?.find((f) => f.strategy === 'email_code');
        if (emailFactor) {
          await signIn.mfa.sendEmailCode();
          setVerifyStep('client_trust');
          setInfoMsg('New device check: enter the code sent to your email.');
        } else {
          setError('Additional account verification is required.');
        }
      }
      return;
    }

    // Register via Clerk
    if (!acceptedTerms) {
      setError('Please check the box to accept the Legal Notice, Privacy & Disclaimer.');
      return;
    }

    const nameParts = fullName.trim().split(/\s+/).filter(Boolean);
    const firstName = nameParts[0] || undefined;
    const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : undefined;

    const { error: upErr } = await signUp.password({
      emailAddress: email.trim(),
      password,
      firstName,
      lastName,
    });
    if (upErr) {
      setError(formatClerkError(upErr, 'Could not create account.'));
      return;
    }
    if (signUp.status === 'complete') {
      await signUp.finalize();
      return;
    }
    const { error: sendErr } = await signUp.verifications.sendEmailCode();
    if (sendErr) {
      setError(formatClerkError(sendErr, 'Account created, but verification email failed.'));
      return;
    }
    setVerifyStep('signup_code');
    setInfoMsg('Enter the verification code sent to your email.');
  };

  const handleSSO = async (strategy: 'oauth_google' | 'oauth_apple') => {
    setError(null);
    setInfoMsg(null);
    if (mode === 'register' && !acceptedTerms) {
      setError('Please check the box to accept the Legal Notice, Privacy & Disclaimer.');
      return;
    }
    setSsoBusy(true);
    try {
      const redirectUrl = AuthSession.makeRedirectUri({ path: 'sso-callback' });
      const { createdSessionId, signUp: ssoSignUp, authSessionResult } = await startSSOFlow({
        strategy,
        redirectUrl,
      });
      if (authSessionResult && authSessionResult.type !== 'success' && !createdSessionId) {
        return;
      }
      if (!createdSessionId && ssoSignUp?.status === 'missing_requirements') {
        setError('Please finish required profile details to complete sign-up.');
      }
    } catch (e: any) {
      setError(formatClerkError(e, 'Social sign-in failed. Please try again.'));
    } finally {
      setSsoBusy(false);
    }
  };

  const handleSaveServerUrl = async () => {
    try {
      const saved = await setApiUrl(serverInput);
      setServerInput(saved);
      setInfoMsg(`Server set to ${saved}`);
    } catch (e: any) {
      setError(e?.message || 'Invalid server URL');
    }
  };

  const fieldError =
    signInErrors.fields.identifier?.message ||
    signInErrors.fields.password?.message ||
    signUpErrors.fields.emailAddress?.message ||
    signUpErrors.fields.password?.message ||
    null;

  const isCodeStep = verifyStep === 'signup_code' || verifyStep === 'client_trust' || verifyStep === 'reset_code';

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.bg }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {/* Brand Header */}
          <View style={styles.brandBox}>
            <Image
              source={require('../../assets/icon.png')}
              style={styles.logoBadge}
              resizeMode="cover"
            />
            <Text style={[styles.title, { color: colors.text }]}>IPO Predictor</Text>
            <Text style={[styles.subtitle, { color: colors.textMuted }]}>
              Check IPO demand, safety score, and expected profit before you apply
            </Text>
          </View>

          {/* Auth Card */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            {mode !== 'forgot' && !isCodeStep ? (
              <View style={[styles.modeSwitch, { backgroundColor: colors.cardSubtle }]}>
                {(['login', 'register'] as const).map((m) => (
                  <Pressable
                    key={m}
                    onPress={() => resetFormState(m)}
                    style={[
                      styles.modeBtn,
                      mode === m && { backgroundColor: colors.card },
                    ]}
                  >
                    <Text
                      style={{
                        color: mode === m ? colors.text : colors.textMuted,
                        fontWeight: '700',
                        fontSize: 13,
                      }}
                    >
                      {m === 'login' ? 'Sign In' : 'Create Account'}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : (
              <View style={styles.forgotHeader}>
                <Text style={[styles.forgotTitle, { color: colors.text }]}>
                  {verifyStep === 'signup_code' || verifyStep === 'client_trust'
                    ? 'Verify Email'
                    : 'Reset Password'}
                </Text>
                <Pressable onPress={() => resetFormState('login')}>
                  <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 13 }}>
                    Back to Sign In
                  </Text>
                </Pressable>
              </View>
            )}

            {isCodeStep ? (
              <View style={styles.field}>
                <Text style={[styles.label, { color: colors.textMuted }]}>Verification Code</Text>
                <TextInput
                  value={code}
                  onChangeText={setCode}
                  keyboardType="number-pad"
                  placeholder="Enter 6-digit code"
                  placeholderTextColor={colors.textMuted}
                  style={[
                    styles.input,
                    { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text },
                  ]}
                />
              </View>
            ) : verifyStep === 'reset_new_pw' ? (
              <View style={styles.field}>
                <Text style={[styles.label, { color: colors.textMuted }]}>New Password</Text>
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  placeholder="Min 8 characters"
                  placeholderTextColor={colors.textMuted}
                  style={[
                    styles.input,
                    { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text },
                  ]}
                />
              </View>
            ) : (
              <>
                {mode === 'register' ? (
                  <View style={styles.field}>
                    <Text style={[styles.label, { color: colors.textMuted }]}>Full Name</Text>
                    <TextInput
                      value={fullName}
                      onChangeText={setFullName}
                      placeholder="e.g. Aarav Sharma"
                      placeholderTextColor={colors.textMuted}
                      style={[
                        styles.input,
                        { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text },
                      ]}
                    />
                  </View>
                ) : null}

                <View style={styles.field}>
                  <Text style={[styles.label, { color: colors.textMuted }]}>Email Address</Text>
                  <TextInput
                    value={email}
                    onChangeText={setEmail}
                    autoCapitalize="none"
                    keyboardType="email-address"
                    placeholder="investor@example.com"
                    placeholderTextColor={colors.textMuted}
                    style={[
                      styles.input,
                      { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text },
                    ]}
                  />
                </View>

                {mode !== 'forgot' ? (
                  <View style={styles.field}>
                    <Text style={[styles.label, { color: colors.textMuted }]}>Password</Text>
                    <TextInput
                      value={password}
                      onChangeText={setPassword}
                      secureTextEntry
                      placeholder={mode === 'register' ? 'Min 8 characters' : 'Enter password'}
                      placeholderTextColor={colors.textMuted}
                      style={[
                        styles.input,
                        { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text },
                      ]}
                    />
                  </View>
                ) : null}

                {mode === 'register' ? (
                  <View style={styles.termsRow}>
                    <Pressable
                      onPress={() => {
                        setAcceptedTerms((v) => !v);
                        if (error) setError(null);
                      }}
                      hitSlop={8}
                      accessibilityRole="checkbox"
                      accessibilityLabel="Accept Legal Notice, Privacy and Disclaimer"
                      accessibilityState={{ checked: acceptedTerms }}
                      style={[
                        styles.checkbox,
                        {
                          backgroundColor: acceptedTerms ? colors.accent : colors.inputBg,
                          borderColor: acceptedTerms ? colors.accent : colors.border,
                        },
                      ]}
                    >
                      {acceptedTerms ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : null}
                    </Pressable>
                    <Text style={[styles.termsTxt, { color: colors.textMuted }]}>
                      I agree to the{' '}
                      <Text
                        onPress={() => setShowLegal(true)}
                        style={{ color: colors.accent, fontWeight: '700', textDecorationLine: 'underline' }}
                      >
                        Legal Notice, Privacy & Disclaimer
                      </Text>{' '}
                      (educational analytics only, not SEBI advice).
                    </Text>
                  </View>
                ) : null}
              </>
            )}

            {error || fieldError ? (
              <View style={[styles.banner, { backgroundColor: colors.negativeSoft }]}>
                <Text style={{ color: colors.negative, fontSize: 12, fontWeight: '600' }}>
                  {error || fieldError}
                </Text>
              </View>
            ) : null}

            {infoMsg ? (
              <View style={[styles.banner, { backgroundColor: colors.positiveSoft }]}>
                <Text style={{ color: colors.positive, fontSize: 12, fontWeight: '600' }}>{infoMsg}</Text>
              </View>
            ) : null}

            <Pressable
              onPress={handleSubmit}
              disabled={busy}
              style={[styles.primaryBtn, { backgroundColor: colors.accent, opacity: busy ? 0.6 : 1 }]}
            >
              {busy ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.primaryBtnText}>
                  {verifyStep === 'signup_code' || verifyStep === 'client_trust'
                    ? 'Verify Code'
                    : verifyStep === 'reset_code'
                    ? 'Verify Reset Code'
                    : verifyStep === 'reset_new_pw'
                    ? 'Update Password'
                    : mode === 'login'
                    ? 'Sign In'
                    : mode === 'register'
                    ? 'Create Account'
                    : 'Send Reset Code'}
                </Text>
              )}
            </Pressable>

            {mode === 'login' && verifyStep === 'none' ? (
              <Pressable onPress={() => resetFormState('forgot')} style={styles.forgotLink}>
                <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: '600' }}>
                  Forgot password?
                </Text>
              </Pressable>
            ) : null}

            {mode !== 'forgot' && verifyStep === 'none' ? (
              <>
                <View style={styles.dividerRow}>
                  <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
                  <Text style={{ color: colors.textMuted, fontSize: 11, marginHorizontal: 10 }}>OR</Text>
                  <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
                </View>

                <Pressable
                  onPress={() => handleSSO('oauth_google')}
                  disabled={busy}
                  style={[
                    styles.googleBtn,
                    { borderColor: colors.border, backgroundColor: colors.cardSubtle },
                  ]}
                >
                  <Ionicons name="logo-google" size={18} color={colors.text} />
                  <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
                    Continue with Google
                  </Text>
                </Pressable>

                {Platform.OS === 'ios' ? (
                  <Pressable
                    onPress={() => handleSSO('oauth_apple')}
                    disabled={busy}
                    style={[
                      styles.appleBtn,
                      { backgroundColor: colors.isDark ? '#FFFFFF' : '#000000' },
                    ]}
                  >
                    <Ionicons name="logo-apple" size={19} color={colors.isDark ? '#000000' : '#FFFFFF'} />
                    <Text
                      style={{
                        color: colors.isDark ? '#000000' : '#FFFFFF',
                        fontWeight: '700',
                        fontSize: 14,
                      }}
                    >
                      Continue with Apple
                    </Text>
                  </Pressable>
                ) : null}
              </>
            ) : null}

            {/* Required mount point for Clerk bot protection on custom sign-up */}
            <View nativeID="clerk-captcha" />
          </View>

          {/* Collapsible Backend URL config (Dev only) */}
          {typeof __DEV__ !== 'undefined' && __DEV__ ? (
            <>
              <Pressable
                onPress={() => setShowServerConfig(!showServerConfig)}
                style={styles.serverToggle}
              >
                <Text style={{ color: colors.textMuted, fontSize: 12 }}>
                  {showServerConfig ? 'Hide Server Connection ▲' : 'Configure Backend Server URL ▼'}
                </Text>
              </Pressable>

              {showServerConfig ? (
                <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
                  <Text style={[styles.label, { color: colors.textMuted }]}>API Server URL</Text>
                  <TextInput
                    value={serverInput}
                    onChangeText={setServerInput}
                    autoCapitalize="none"
                    style={[
                      styles.input,
                      { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text },
                    ]}
                  />
                  <View style={styles.serverBtnRow}>
                    <Pressable
                      onPress={handleSaveServerUrl}
                      style={[styles.smallBtn, { backgroundColor: colors.accent }]}
                    >
                      <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 12 }}>Save URL</Text>
                    </Pressable>
                    <Pressable
                      onPress={async () => {
                        const def = await resetApiUrl();
                        setServerInput(def);
                        setInfoMsg(`Reset to ${def}`);
                      }}
                      style={[styles.smallBtn, { backgroundColor: colors.cardSubtle }]}
                    >
                      <Text style={{ color: colors.text, fontWeight: '700', fontSize: 12 }}>Auto Detect</Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </>
          ) : null}

          {/* Store Compliance: Legal Notice, Privacy Policy & Non-Advisory Notice */}
          <View style={{ alignItems: 'center', gap: 6, marginTop: 4 }}>
            <Pressable onPress={() => setShowLegal(true)}>
              <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '700' }}>
                Legal Notice, Privacy & Disclaimer
              </Text>
            </Pressable>
            <Text style={{ color: colors.textMuted, fontSize: 11, textAlign: 'center', maxWidth: 300 }}>
              Educational analytics only — not SEBI-registered investment advice.
            </Text>
          </View>
          <LegalDisclaimerModal visible={showLegal} colors={colors} onClose={() => setShowLegal(false)} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { padding: 20, justifyContent: 'center', flexGrow: 1, gap: 16 },
  brandBox: { alignItems: 'center', marginBottom: 8 },
  logoBadge: {
    width: 64,
    height: 64,
    borderRadius: 18,
    marginBottom: 12,
  },
  title: { fontSize: 24, fontWeight: '800' },
  subtitle: { fontSize: 13, textAlign: 'center', marginTop: 6, lineHeight: 19, maxWidth: 300 },
  card: { borderWidth: 1, borderRadius: 18, padding: 18, gap: 12 },
  modeSwitch: { flexDirection: 'row', borderRadius: 12, padding: 4 },
  modeBtn: { flex: 1, paddingVertical: 9, borderRadius: 9, alignItems: 'center' },
  forgotHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  forgotTitle: { fontSize: 16, fontWeight: '700' },
  field: { gap: 6 },
  label: { fontSize: 12, fontWeight: '600' },
  input: {
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 46,
    fontSize: 14,
  },
  banner: { padding: 10, borderRadius: 10 },
  termsRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 2 },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  termsTxt: { flex: 1, fontSize: 12, lineHeight: 17 },
  primaryBtn: {
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  primaryBtnText: { color: '#FFF', fontWeight: '700', fontSize: 15 },
  forgotLink: { alignSelf: 'center', paddingVertical: 4 },
  dividerRow: { flexDirection: 'row', alignItems: 'center', marginVertical: 4 },
  dividerLine: { flex: 1, height: 1 },
  googleBtn: {
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  appleBtn: {
    height: 46,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  serverToggle: { alignSelf: 'center', paddingVertical: 6 },
  serverBtnRow: { flexDirection: 'row', gap: 10 },
  smallBtn: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
