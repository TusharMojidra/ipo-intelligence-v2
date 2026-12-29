import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { api } from '../api';
import { DuotoneIcon } from '../components/DuotoneIcon';
import { LegalDisclaimerModal } from '../components/LegalDisclaimerModal';
import { ProfitRangeBar, RollingPercent, SpringPressable } from '../components/Motion';
import { NumBox } from '../components/NumBox';
import { evaluateIpoSafety } from '../safetyAudit';
import { AppColors } from '../theme';
import { PredictionResult, UpcomingIPO } from '../types';

interface Props {
  colors: AppColors;
  prefillIpo: UpcomingIPO | null;
}

const DEMO_IPOS = [
  {
    name: 'Bajaj Housing Finance',
    size: 6560,
    fresh: 3560,
    ofs: 3000,
    price: 70,
    qib: 222,
    hni: 43.5,
    rii: 7.4,
    total: 67.4,
  },
  {
    name: 'Premier Energies',
    size: 2830,
    fresh: 1291,
    ofs: 1539,
    price: 450,
    qib: 216,
    hni: 50,
    rii: 7.7,
    total: 75,
  },
  {
    name: 'Bombay Coated & Special Steel',
    size: 183.05,
    fresh: 183.05,
    ofs: 0,
    price: 82,
    qib: 2.82,
    hni: 1.91,
    rii: 3.23,
    total: 2.82,
  },
];

const DEMAND_CHIPS = [
  { label: 'Low (2x)', qib: 1.8, hni: 2.4, rii: 3.1, total: 2.3 },
  { label: 'Moderate (15x)', qib: 18, hni: 14.5, rii: 9.2, total: 15 },
  { label: 'High (50x+)', qib: 85, hni: 52, rii: 16.5, total: 54 },
];

type EntryMode = 'demo' | 'manual';

export const PredictScreen: React.FC<Props> = ({ colors, prefillIpo }) => {
  const [mode, setMode] = useState<EntryMode>('demo');
  const [companyName, setCompanyName] = useState('Bajaj Housing Finance');
  const [issueSize, setIssueSize] = useState(6560);
  const [freshIssue, setFreshIssue] = useState(3560);
  const [ofs, setOfs] = useState(3000);
  const [offerPrice, setOfferPrice] = useState(70);
  const [nifty30, setNifty30] = useState(2.8);
  const [niftyVol, setNiftyVol] = useState(12.5);

  const [qib, setQib] = useState(222);
  const [hni, setHni] = useState(43.5);
  const [rii, setRii] = useState(7.4);
  const [total, setTotal] = useState(67.4);

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<PredictionResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showLegal, setShowLegal] = useState(false);

  useEffect(() => {
    if (!prefillIpo) return;
    setMode('manual');
    setCompanyName(prefillIpo.company_name);
    setIssueSize(prefillIpo.issue_size || 500);
    setFreshIssue(prefillIpo.fresh_issue ?? (prefillIpo.issue_size || 500) * 0.6);
    setOfs(prefillIpo.ofs ?? (prefillIpo.issue_size || 500) * 0.4);
    setOfferPrice(prefillIpo.offer_price || 100);
    if (prefillIpo.total && prefillIpo.total > 0) {
      setQib(prefillIpo.qib ?? 0);
      setHni(prefillIpo.hni ?? 0);
      setRii(prefillIpo.rii ?? 0);
      setTotal(prefillIpo.total);
    } else {
      setQib(0);
      setHni(0);
      setRii(0);
      setTotal(0);
    }
    setResult(null);
    setErr(null);
  }, [prefillIpo]);

  const loadDemo = (d: (typeof DEMO_IPOS)[number]) => {
    setMode('demo');
    setCompanyName(d.name);
    setIssueSize(d.size);
    setFreshIssue(d.fresh);
    setOfs(d.ofs);
    setOfferPrice(d.price);
    setQib(d.qib);
    setHni(d.hni);
    setRii(d.rii);
    setTotal(d.total);
    setResult(null);
    setErr(null);
  };

  const startManualEntry = () => {
    setMode('manual');
    setCompanyName('');
    setIssueSize(0);
    setFreshIssue(0);
    setOfs(0);
    setOfferPrice(0);
    setQib(0);
    setHni(0);
    setRii(0);
    setTotal(0);
    setResult(null);
    setErr(null);
  };

  const runPredict = async () => {
    setErr(null);
    if (issueSize <= 0 || offerPrice <= 0) {
      setErr('Please enter Issue Size (Cr) and Offer Price (₹).');
      return;
    }
    const hasDemand = total > 0 || qib > 0;
    setLoading(true);
    try {
      const safeSize = Math.max(1, issueSize);
      const safePrice = Math.max(1, offerPrice);
      const out = hasDemand
        ? await api.predictPhase2({
            company_name: companyName.trim() || 'Custom IPO',
            issue_size: safeSize,
            offer_price: safePrice,
            qib,
            hni,
            rii,
            total,
            nifty_30d_return: nifty30,
            nifty_volatility: niftyVol,
          })
        : await api.predictPhase1({
            company_name: companyName.trim() || 'Custom IPO',
            issue_size: safeSize,
            offer_price: safePrice,
            nifty_30d_return: nifty30,
            nifty_volatility: niftyVol,
          });
      setResult(out);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (e: any) {
      setErr(e?.message || 'Prediction error');
    } finally {
      setLoading(false);
    }
  };

  const safety = evaluateIpoSafety({
    issueSize,
    freshIssue,
    ofs,
    nifty30dReturn: nifty30,
    niftyVolatility: niftyVol,
  });

  const isPhase2Result = result?.expected_gain !== undefined;
  const pillStyle = !isPhase2Result
    ? { label: 'Pre-Demand Score', bg: colors.infoSoft, fg: colors.info }
    : result?.verdict_color === 'emerald'
    ? { label: 'Strong Outlook', bg: colors.positiveSoft, fg: colors.positive }
    : result?.verdict_color === 'rose'
    ? { label: 'Cautious Outlook', bg: colors.negativeSoft, fg: colors.negative }
    : { label: 'Moderate Outlook', bg: colors.warningSoft, fg: colors.warning };

  const safetyTone =
    safety.tone === 'positive'
      ? colors.positive
      : safety.tone === 'negative'
      ? colors.negative
      : colors.warning;

  return (
    <ScrollView
      ref={scrollRef}
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={styles.scroll}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={[styles.title, { color: colors.text }]}>IPO Profit Calculator</Text>
      <Text style={[styles.sub, { color: colors.textMuted }]}>
        Enter any IPO&apos;s details to check safety and expected profit
      </Text>

      {/* Mode Toggle: Try Demo IPO vs Enter Manually */}
      <View style={[styles.modeBar, { backgroundColor: colors.cardSubtle, borderColor: colors.border }]}>
        <Pressable
          onPress={() => loadDemo(DEMO_IPOS[0])}
          style={[
            styles.modeBtn,
            mode === 'demo' && { backgroundColor: colors.card },
          ]}
        >
          <Text style={[styles.modeTxt, { color: mode === 'demo' ? colors.accent : colors.textMuted }]}>
            Try Demo IPO
          </Text>
        </Pressable>
        <Pressable
          onPress={startManualEntry}
          style={[
            styles.modeBtn,
            mode === 'manual' && { backgroundColor: colors.card },
          ]}
        >
          <Text style={[styles.modeTxt, { color: mode === 'manual' ? colors.accent : colors.textMuted }]}>
            Enter Manually
          </Text>
        </Pressable>
      </View>

      {mode === 'demo' ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.demoRow}>
          {DEMO_IPOS.map((d) => (
            <Pressable
              key={d.name}
              onPress={() => loadDemo(d)}
              style={[
                styles.chip,
                {
                  backgroundColor: companyName === d.name ? colors.accentSoft : colors.card,
                  borderColor: companyName === d.name ? colors.accent : colors.border,
                },
              ]}
            >
              <Text
                style={{
                  color: companyName === d.name ? colors.accent : colors.text,
                  fontSize: 12,
                  fontWeight: '700',
                }}
              >
                {d.name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : (
        <View style={[styles.manualHint, { backgroundColor: colors.infoSoft, borderColor: colors.border }]}>
          <Text style={{ color: colors.info, fontSize: 12, fontWeight: '600', lineHeight: 17 }}>
            Est. Gain showing Pending? Type the IPO details and demand numbers you have below to run your own prediction.
          </Text>
        </View>
      )}

      {/* Phase 1 Inputs */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={[styles.cardTitle, { color: colors.text }]}>1. Basic IPO details</Text>

        <View style={{ marginBottom: 10 }}>
          <Text style={[styles.lbl, { color: colors.textMuted }]}>Company Name</Text>
          <TextInput
            value={companyName}
            onChangeText={setCompanyName}
            placeholder="Company Name"
            placeholderTextColor={colors.textMuted}
            style={[
              styles.textBox,
              { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text },
            ]}
          />
        </View>

        <View style={styles.row}>
          <NumBox label="Issue Size" value={issueSize} onChange={setIssueSize} colors={colors} suffix="Cr" />
          <NumBox label="Offer Price" value={offerPrice} onChange={setOfferPrice} colors={colors} suffix="₹" />
        </View>
        <View style={styles.row}>
          <NumBox label="Fresh Issue" value={freshIssue} onChange={setFreshIssue} colors={colors} suffix="Cr" />
          <NumBox label="Owners Selling" value={ofs} onChange={setOfs} colors={colors} suffix="Cr" />
        </View>
        <View style={styles.row}>
          <NumBox
            label="Market 1M %"
            value={nifty30}
            onChange={setNifty30}
            colors={colors}
            suffix="%"
            allowNegative
          />
          <NumBox label="Market Risk %" value={niftyVol} onChange={setNiftyVol} colors={colors} suffix="%" />
        </View>
      </View>

      {/* Phase 2 Demand Inputs + 1-Tap Presets */}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={[styles.cardTitle, { color: colors.text }]}>2. Demand so far (Optional)</Text>

        <View style={styles.chipRow}>
          {DEMAND_CHIPS.map((c) => (
            <SpringPressable
              key={c.label}
              onPress={() => {
                setQib(c.qib);
                setHni(c.hni);
                setRii(c.rii);
                setTotal(c.total);
              }}
              style={[styles.chip, { backgroundColor: colors.cardSubtle, borderColor: colors.border }]}
            >
              <Text style={{ color: colors.text, fontSize: 12, fontWeight: '700' }}>{c.label}</Text>
            </SpringPressable>
          ))}
        </View>

        <View style={styles.row}>
          <NumBox label="Big funds (QIB)" value={qib} onChange={setQib} colors={colors} suffix="x" />
          <NumBox label="Wealthy (HNI)" value={hni} onChange={setHni} colors={colors} suffix="x" />
        </View>
        <View style={styles.row}>
          <NumBox label="Retail (You)" value={rii} onChange={setRii} colors={colors} suffix="x" />
          <NumBox label="Total" value={total} onChange={setTotal} colors={colors} suffix="x" />
        </View>
      </View>

      {/* Single Action Button */}
      <SpringPressable
        onPress={runPredict}
        disabled={loading}
        style={[styles.priBtn, { backgroundColor: colors.accent }]}
      >
        {loading ? (
          <ActivityIndicator color="#FFF" />
        ) : (
          <View style={styles.priBtnInner}>
            <DuotoneIcon name="trendUp" size={18} color="#FFFFFF" />
            <Text style={styles.priBtnTxt}>Estimate profit</Text>
          </View>
        )}
      </SpringPressable>

      {err ? (
        <View style={[styles.errBox, { backgroundColor: colors.negativeSoft }]}>
          <Text style={{ color: colors.negative, fontSize: 12, fontWeight: '700' }}>{err}</Text>
        </View>
      ) : null}

      {/* Redesigned Result Card */}
      {loading ? (
        <View style={[styles.resultCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={{ color: colors.textMuted, fontSize: 13, fontWeight: '600' }}>
            Estimating listing profit...
          </Text>
        </View>
      ) : result ? (
        <View style={[styles.resultCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.resHeader}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.resName, { color: colors.text }]} numberOfLines={1}>
                {result.company_name}
              </Text>
              <Text style={[styles.resSub, { color: colors.textMuted }]}>
                {isPhase2Result ? result.market_regime || 'Based on demand' : 'Demand not entered yet'}
              </Text>
            </View>
            <View style={[styles.resPill, { backgroundColor: pillStyle.bg }]}>
              <Text style={[styles.resPillTxt, { color: pillStyle.fg }]}>{pillStyle.label}</Text>
            </View>
          </View>

          {/* Hero Moment Box */}
          <View
            style={[
              styles.heroBox,
              { backgroundColor: colors.cardSubtle, borderColor: colors.border },
            ]}
          >
            {isPhase2Result && result.expected_gain !== undefined ? (
              <View style={styles.heroRow}>
                <View style={styles.heroLeft}>
                  <Text style={[styles.heroLbl, { color: colors.textMuted }]}>Expected profit</Text>
                  <RollingPercent
                    value={result.expected_gain}
                    style={[
                      styles.heroVal,
                      { color: result.expected_gain >= 0 ? colors.positive : colors.negative },
                    ]}
                  />
                </View>
                <View style={[styles.heroDivider, { backgroundColor: colors.border }]} />
                <View style={styles.heroRight}>
                  <Text style={[styles.heroLbl, { color: colors.textMuted }]}>Likely range (±20%)</Text>
                  <Text style={[styles.rangeVal, { color: colors.text }]}>
                    {result.predicted_range}
                  </Text>
                  <ProfitRangeBar expectedGain={result.expected_gain} colors={colors} />
                </View>
              </View>
            ) : (
              <View style={styles.heroRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.heroLbl, { color: colors.textMuted }]}>
                    Profit chance (Pre-demand)
                  </Text>
                  <Text
                    style={[
                      styles.heroVal,
                      { color: result.hot_probability >= 50 ? colors.positive : colors.negative },
                    ]}
                  >
                    {result.hot_probability}%
                  </Text>
                </View>
                <Text style={[styles.p1Hint, { color: colors.textMuted }]}>
                  Enter QIB or Total demand above for ±20% range
                </Text>
              </View>
            )}
          </View>

          {/* 3-Tile Stat Strip */}
          <View style={styles.statStrip}>
            <View
              style={[
                styles.statTile,
                { backgroundColor: colors.cardSubtle, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.statLbl, { color: colors.textMuted }]}>Chance</Text>
              <Text style={[styles.statVal, { color: colors.text }]}>{result.hot_probability}%</Text>
            </View>
            <View
              style={[
                styles.statTile,
                { backgroundColor: colors.cardSubtle, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.statLbl, { color: colors.textMuted }]}>Safety</Text>
              <Text style={[styles.statVal, { color: safetyTone }]} numberOfLines={1}>
                {safety.score}/4 {safety.overallRating}
              </Text>
            </View>
            <View
              style={[
                styles.statTile,
                { backgroundColor: colors.cardSubtle, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.statLbl, { color: colors.textMuted }]}>Money to</Text>
              <Text style={[styles.statVal, { color: colors.text }]} numberOfLines={1}>
                {safety.freshPct}% Co.
              </Text>
            </View>
          </View>

          {/* Concise Reasons */}
          <View style={[styles.reasonsBox, { borderTopColor: colors.border }]}>
            {(result.key_drivers.length > 0 ? result.key_drivers : [result.action_advice]).map(
              (line, idx) => (
                <View key={idx} style={styles.reasonRow}>
                  <Text style={[styles.reasonDot, { color: colors.accent }]}>•</Text>
                  <Text style={[styles.reasonTxt, { color: colors.textMuted }]}>{line}</Text>
                </View>
              )
            )}
          </View>
        </View>
      ) : null}

      <Pressable onPress={() => setShowLegal(true)} style={{ alignItems: 'center', paddingVertical: 4 }}>
        <Text style={{ color: colors.textMuted, fontSize: 11, textAlign: 'center' }}>
          Educational statistical estimate only — not SEBI advice.{' '}
          <Text style={{ color: colors.accent, fontWeight: '700' }}>Legal Notice</Text>
        </Text>
      </Pressable>
      <LegalDisclaimerModal visible={showLegal} colors={colors} onClose={() => setShowLegal(false)} />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 14, paddingBottom: 32 },
  title: { fontSize: 20, fontWeight: '800' },
  sub: { fontSize: 12, marginTop: -8 },
  modeBar: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 9,
    alignItems: 'center',
  },
  modeTxt: { fontSize: 13, fontWeight: '700' },
  manualHint: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10 },
  demoRow: { gap: 8, paddingVertical: 2 },
  chipRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: 4 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, borderWidth: 1 },
  card: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 10 },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  lbl: { fontSize: 12, fontWeight: '600', marginBottom: 6 },
  textBox: {
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 46,
    fontSize: 14,
    fontWeight: '600',
  },
  row: { flexDirection: 'row', gap: 10 },
  priBtn: {
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  priBtnInner: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  priBtnTxt: { color: '#FFF', fontSize: 15, fontWeight: '800' },
  errBox: { padding: 12, borderRadius: 12 },
  resultCard: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 14 },
  resHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  resName: { fontSize: 16, fontWeight: '800' },
  resSub: { fontSize: 12, marginTop: 2 },
  resPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  resPillTxt: { fontSize: 11, fontWeight: '800' },
  heroBox: { borderWidth: 1, borderRadius: 14, padding: 12 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroLeft: { flex: 1 },
  heroDivider: { width: 1, alignSelf: 'stretch' },
  heroRight: { flex: 1.35 },
  heroLbl: { fontSize: 11, fontWeight: '600' },
  heroVal: { fontSize: 26, fontWeight: '800', marginTop: 2 },
  rangeVal: { fontSize: 13, fontWeight: '800', marginTop: 3 },
  p1Hint: { flex: 1.2, fontSize: 12, textAlign: 'right', lineHeight: 17 },
  statStrip: { flexDirection: 'row', gap: 8 },
  statTile: { flex: 1, borderWidth: 1, borderRadius: 12, padding: 10 },
  statLbl: { fontSize: 11, fontWeight: '600' },
  statVal: { fontSize: 12, fontWeight: '800', marginTop: 3 },
  reasonsBox: { borderTopWidth: 1, paddingTop: 10, gap: 6 },
  reasonRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  reasonDot: { fontSize: 14, fontWeight: '800', lineHeight: 17 },
  reasonTxt: { flex: 1, fontSize: 12, lineHeight: 17 },
});
