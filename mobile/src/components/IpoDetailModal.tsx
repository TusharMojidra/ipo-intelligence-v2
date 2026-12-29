import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../api';
import { evaluateIpoSafety } from '../safetyAudit';
import { AppColors } from '../theme';
import { MarketRegime, PredictionResult, UpcomingIPO } from '../types';
import { AnimatedBar, ProfitRangeBar, RollingPercent, SpringPressable } from './Motion';
import { NumBox } from './NumBox';

interface Props {
  ipo: UpcomingIPO | null;
  marketRegime?: MarketRegime;
  colors: AppColors;
  isWatchlisted: boolean;
  onToggleWatchlist: (ipo: UpcomingIPO) => void;
  onClose: () => void;
  onOpenPredictTab?: (ipo: UpcomingIPO) => void;
}

const DEMAND_PRESETS = [
  { label: 'Low (2x)', qib: 1.8, hni: 2.4, rii: 3.1, total: 2.3 },
  { label: 'Moderate (15x)', qib: 18.0, hni: 14.5, rii: 9.2, total: 15.0 },
  { label: 'High (50x+)', qib: 85.0, hni: 52.0, rii: 16.5, total: 54.0 },
];

export const IpoDetailModal: React.FC<Props> = ({
  ipo,
  marketRegime,
  colors,
  isWatchlisted,
  onToggleWatchlist,
  onClose,
  onOpenPredictTab,
}) => {
  const [qib, setQib] = useState(18);
  const [hni, setHni] = useState(14.5);
  const [rii, setRii] = useState(9.2);
  const [total, setTotal] = useState(15);
  const [simResult, setSimResult] = useState<PredictionResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    setLogoFailed(false);
  }, [ipo?.logo_url]);

  useEffect(() => {
    if (!ipo) return;
    setErr(null);
    setSimResult(null);
    if (ipo.total && ipo.total > 0) {
      setQib(ipo.qib ?? 0);
      setHni(ipo.hni ?? 0);
      setRii(ipo.rii ?? 0);
      setTotal(ipo.total);
    } else {
      setQib(0);
      setHni(0);
      setRii(0);
      setTotal(0);
    }
  }, [ipo]);

  if (!ipo) return null;

  const safety = evaluateIpoSafety({
    issueSize: ipo.issue_size,
    freshIssue: ipo.fresh_issue,
    ofs: ipo.ofs,
    qibQuota: ipo.qib_quota,
    nifty30dReturn: marketRegime?.nifty_30d_return,
    niftyVolatility: marketRegime?.nifty_volatility,
  });

  const hotProb = ipo.hot_probability ?? 50;
  const isHot = hotProb >= 50;
  const toneColor =
    safety.tone === 'positive'
      ? colors.positive
      : safety.tone === 'warning'
      ? colors.warning
      : colors.negative;

  const runPhase2Sim = async (vals?: { qib: number; hni: number; rii: number; total: number }) => {
    const d = vals ?? { qib, hni, rii, total };
    if (d.total <= 0 && d.qib <= 0) {
      setErr('Pick a demand preset above or enter QIB / Total demand first.');
      return;
    }
    if (vals) {
      setQib(vals.qib);
      setHni(vals.hni);
      setRii(vals.rii);
      setTotal(vals.total);
    }
    setLoading(true);
    setErr(null);
    try {
      const res = await api.predictPhase2({
        company_name: ipo.company_name,
        issue_size: Math.max(1, ipo.issue_size || 500),
        offer_price: Math.max(1, ipo.offer_price || 100),
        qib: d.qib,
        hni: d.hni,
        rii: d.rii,
        total: d.total,
        nifty_30d_return: marketRegime?.nifty_30d_return ?? 2.5,
        nifty_volatility: marketRegime?.nifty_volatility ?? 13.5,
        trailing_5_gain: marketRegime?.trailing_5_gain ?? 15.0,
      });
      setSimResult(res);
    } catch (e: any) {
      setErr(e?.message || 'Prediction failed');
    } finally {
      setLoading(false);
    }
  };

  const displayGain =
    simResult?.expected_gain ??
    (ipo.is_phase2_available ? ipo.predicted_gain : undefined);
  const displayRange =
    simResult?.predicted_range ??
    (ipo.is_phase2_available ? ipo.predicted_range : undefined);

  return (
    <Modal visible={Boolean(ipo)} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={[styles.root, { backgroundColor: colors.bg }]} edges={['top', 'bottom']}>
        {/* Top Bar */}
        <View style={[styles.header, { borderBottomColor: colors.border, backgroundColor: colors.card }]}>
          <Pressable onPress={onClose} hitSlop={12} style={styles.iconBtn}>
            <Ionicons name="close" size={24} color={colors.text} />
          </Pressable>
          {ipo.logo_url && !logoFailed ? (
            <View style={[styles.headerLogoBox, { borderColor: colors.border }]}>
              <Image
                source={{ uri: ipo.logo_url }}
                style={styles.headerLogoImg}
                resizeMode="contain"
                onError={() => setLogoFailed(true)}
              />
            </View>
          ) : null}
          <View style={{ flex: 1, marginHorizontal: 10 }}>
            <Text style={[styles.headerTitle, { color: colors.text }]} numberOfLines={1}>
              {ipo.company_name}
            </Text>
            <Text style={[styles.headerSub, { color: colors.textMuted }]}>
              {ipo.category} • {ipo.exchange} • {ipo.status}
            </Text>
          </View>
          <Pressable onPress={() => onToggleWatchlist(ipo)} hitSlop={12} style={styles.iconBtn}>
            <Ionicons
              name={isWatchlisted ? 'bookmark' : 'bookmark-outline'}
              size={22}
              color={isWatchlisted ? colors.accent : colors.textMuted}
            />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.scroll}>
          {/* Key Offering Facts */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={styles.factRow}>
              <View style={styles.fact}>
                <Text style={[styles.factLbl, { color: colors.textMuted }]}>Price Band</Text>
                <Text style={[styles.factVal, { color: colors.text }]}>{ipo.price_band}</Text>
              </View>
              <View style={styles.fact}>
                <Text style={[styles.factLbl, { color: colors.textMuted }]}>Issue Size</Text>
                <Text style={[styles.factVal, { color: colors.text }]}>
                  ₹{Math.round(ipo.issue_size).toLocaleString('en-IN')} Cr
                </Text>
              </View>
              <View style={styles.fact}>
                <Text style={[styles.factLbl, { color: colors.textMuted }]}>Bidding</Text>
                <Text style={[styles.factVal, { color: colors.text }]} numberOfLines={1}>
                  {ipo.open_date || 'TBA'}
                </Text>
              </View>
            </View>
          </View>

          {/* Before Bidding Verdict + Safety Score */}
          <View style={styles.twoCol}>
            <View
              style={[
                styles.card,
                {
                  flex: 1,
                  backgroundColor: isHot ? colors.positiveSoft : colors.negativeSoft,
                  borderColor: isHot ? colors.positive : colors.negative,
                },
              ]}
            >
              <Text style={[styles.miniTitle, { color: colors.textMuted }]}>Before bidding</Text>
              <Text style={[styles.bigStat, { color: isHot ? colors.positive : colors.negative }]}>
                {isHot ? 'Good' : 'Risky'} ({hotProb}%)
              </Text>
              <Text style={[styles.miniNote, { color: colors.textMuted }]}>
                Chance of listing profit
              </Text>
            </View>

            <View
              style={[
                styles.card,
                { flex: 1, backgroundColor: colors.card, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.miniTitle, { color: colors.textMuted }]}>Safety score</Text>
              <Text style={[styles.bigStat, { color: toneColor }]}>
                {safety.score} / {safety.maxScore}
              </Text>
              <Text style={[styles.miniNote, { color: toneColor, fontWeight: '700' }]}>
                {safety.overallRating}
              </Text>
              <View style={styles.safetyMeter}>
                {[0, 1, 2, 3].map((idx) => {
                  const segPct = Math.max(0, Math.min(1, safety.score - idx)) * 100;
                  return (
                    <View key={idx} style={[styles.safetySegBg, { backgroundColor: colors.cardSubtle }]}>
                      <AnimatedBar percent={segPct} color={toneColor} height={5} />
                    </View>
                  );
                })}
              </View>
            </View>
          </View>

          {/* Capital Flow Split */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>
              Where your money goes
            </Text>
            <View style={[styles.flowBar, { backgroundColor: colors.cardSubtle }]}>
              <AnimatedBar percent={safety.freshPct} color={colors.positive} height={10} />
              <AnimatedBar percent={safety.ofsPct} color={colors.warning} height={10} />
            </View>
            <View style={styles.flowLegend}>
              <Text style={{ color: colors.positive, fontSize: 12, fontWeight: '700' }}>
                Goes to company: {safety.freshPct}%
              </Text>
              <Text style={{ color: colors.warning, fontSize: 12, fontWeight: '700' }}>
                Owners cashing out: {safety.ofsPct}%
              </Text>
            </View>
          </View>

          {/* Listing Profit Estimator */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>
              Estimate listing profit
            </Text>
            <Text style={[styles.subDesc, { color: colors.textMuted }]}>
              Pick a demand level or enter how many times each group applied
            </Text>

            <View style={styles.presetRow}>
              {DEMAND_PRESETS.map((p) => (
                <SpringPressable
                  key={p.label}
                  onPress={() => runPhase2Sim(p)}
                  style={[
                    styles.presetChip,
                    { backgroundColor: colors.cardSubtle, borderColor: colors.border },
                  ]}
                >
                  <Text style={{ color: colors.text, fontSize: 12, fontWeight: '700' }}>
                    {p.label}
                  </Text>
                </SpringPressable>
              ))}
            </View>

            <View style={styles.gridRow}>
              <NumBox label="Big funds (QIB)" value={qib} onChange={setQib} colors={colors} suffix="x" />
              <NumBox label="Wealthy (HNI)" value={hni} onChange={setHni} colors={colors} suffix="x" />
            </View>
            <View style={[styles.gridRow, { marginTop: 10 }]}>
              <NumBox label="Retail (You)" value={rii} onChange={setRii} colors={colors} suffix="x" />
              <NumBox label="Total" value={total} onChange={setTotal} colors={colors} suffix="x" />
            </View>

            <Pressable
              onPress={() => runPhase2Sim()}
              disabled={loading}
              style={[styles.primaryBtn, { backgroundColor: colors.accent, opacity: loading ? 0.6 : 1 }]}
            >
              {loading ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.primaryBtnText}>Check expected profit</Text>
              )}
            </Pressable>

            {err ? <Text style={[styles.errTxt, { color: colors.negative }]}>{err}</Text> : null}

            {displayGain !== undefined ? (
              <View
                style={[
                  styles.resultBox,
                  { backgroundColor: colors.cardSubtle, borderColor: colors.border },
                ]}
              >
                <Text style={[styles.miniTitle, { color: colors.textMuted }]}>
                  {simResult ? 'Estimated listing profit' : 'Expected listing profit'}
                </Text>
                <RollingPercent
                  value={displayGain}
                  style={[
                    styles.gainBig,
                    { color: displayGain >= 0 ? colors.positive : colors.negative },
                  ]}
                />
                {displayRange ? (
                  <Text style={[styles.corridorTxt, { color: colors.text }]}>
                    Likely profit range: {displayRange}
                  </Text>
                ) : null}
                <ProfitRangeBar expectedGain={displayGain} colors={colors} />
                {simResult?.action_advice ? (
                  <Text style={[styles.adviceTxt, { color: colors.textMuted }]}>
                    {simResult.action_advice}
                  </Text>
                ) : null}
                <Text style={[styles.miniNote, { color: colors.textMuted, marginTop: 4 }]}>
                  Educational statistical estimate only — not SEBI-registered investment advice.
                </Text>
              </View>
            ) : null}
          </View>

          {/* 4-Point Safety Checks */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>4-Point safety check</Text>
            {safety.checks.map((c) => {
              const col =
                c.status === 'safe'
                  ? colors.positive
                  : c.status === 'caution'
                  ? colors.negative
                  : colors.warning;
              return (
                <View key={c.id} style={[styles.checkItem, { borderTopColor: colors.border }]}>
                  <View style={styles.checkTop}>
                    <Text style={[styles.checkHead, { color: colors.text }]}>{c.headline}</Text>
                    <Text style={{ color: col, fontSize: 12, fontWeight: '700' }}>
                      {c.metricValue}
                    </Text>
                  </View>
                  <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 3 }}>
                    {c.explanation}
                  </Text>
                </View>
              );
            })}
          </View>

          {onOpenPredictTab ? (
            <Pressable
              onPress={() => {
                onClose();
                onOpenPredictTab(ipo);
              }}
              style={[styles.secondaryBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
            >
              <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 14 }}>
                Try custom numbers in Predict
              </Text>
            </Pressable>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  iconBtn: { padding: 4 },
  headerLogoBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    padding: 3,
    marginLeft: 8,
    overflow: 'hidden',
  },
  headerLogoImg: { width: '100%', height: '100%' },
  headerTitle: { fontSize: 17, fontWeight: '700' },
  headerSub: { fontSize: 12, marginTop: 2 },
  scroll: { padding: 16, gap: 14, paddingBottom: 32 },
  card: { borderWidth: 1, borderRadius: 16, padding: 14 },
  factRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  fact: { flex: 1 },
  factLbl: { fontSize: 11, fontWeight: '600' },
  factVal: { fontSize: 14, fontWeight: '700', marginTop: 3 },
  gmpLine: { fontSize: 12, marginTop: 10 },
  twoCol: { flexDirection: 'row', gap: 12 },
  miniTitle: { fontSize: 11, fontWeight: '600' },
  bigStat: { fontSize: 20, fontWeight: '800', marginTop: 4 },
  miniNote: { fontSize: 11, marginTop: 2 },
  safetyMeter: { flexDirection: 'row', gap: 4, marginTop: 8 },
  safetySegBg: { flex: 1, height: 5, borderRadius: 3, overflow: 'hidden' },
  sectionTitle: { fontSize: 15, fontWeight: '700', marginBottom: 8 },
  subDesc: { fontSize: 12, marginBottom: 10 },
  flowBar: { height: 10, borderRadius: 6, flexDirection: 'row', overflow: 'hidden' },
  flowLegend: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  presetRow: { flexDirection: 'row', gap: 8, marginBottom: 12, flexWrap: 'wrap' },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  gridRow: { flexDirection: 'row', gap: 10 },
  primaryBtn: {
    marginTop: 14,
    height: 46,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#FFF', fontSize: 14, fontWeight: '700' },
  errTxt: { fontSize: 12, marginTop: 8, fontWeight: '600' },
  resultBox: {
    marginTop: 14,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  gainBig: { fontSize: 26, fontWeight: '800', marginTop: 4 },
  corridorTxt: { fontSize: 13, fontWeight: '700', marginTop: 4 },
  adviceTxt: { fontSize: 12, marginTop: 6, lineHeight: 17 },
  checkItem: { paddingTop: 10, marginTop: 10, borderTopWidth: 1 },
  checkTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  checkHead: { fontSize: 13, fontWeight: '700', flex: 1 },
  secondaryBtn: {
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
