import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { DuotoneIcon } from '../components/DuotoneIcon';
import { SkeletonIpoCard, SpringPressable } from '../components/Motion';
import { AppColors } from '../theme';
import { HistoricalItem } from '../types';

interface Props {
  colors: AppColors;
  history: HistoricalItem[];
  loading: boolean;
  error?: string | null;
  onRefresh: () => void;
}

type TrackFilter = 'all' | 'hit' | 'miss' | 'profit';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'IP';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

function formatShortDate(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return dateStr;
  const monthIdx = Number(m[2]) - 1;
  const monthName = MONTHS[monthIdx];
  return monthName ? `${Number(m[3])} ${monthName} ${m[1]}` : dateStr;
}

function fmtPct(v: number): string {
  return `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;
}

function bandMetrics(actual: number, low: number, high: number) {
  const safeLow = Number.isFinite(low) ? low : -20;
  const safeHigh = Number.isFinite(high) && high > safeLow ? high : safeLow + 40;
  const half = (safeHigh - safeLow) / 2;
  const spanMin = safeLow - half;
  const spanMax = safeHigh + half;
  const rawPct = ((actual - spanMin) / (spanMax - spanMin)) * 100;
  const dotPct = Math.max(4, Math.min(96, rawPct));
  const missBy = actual < safeLow ? safeLow - actual : actual > safeHigh ? actual - safeHigh : 0;
  return { dotPct, missBy };
}

const HistoryLogo: React.FC<{ logoUrl?: string; name: string; colors: AppColors }> = ({
  logoUrl,
  name,
  colors,
}) => {
  const [failed, setFailed] = useState(false);

  React.useEffect(() => {
    setFailed(false);
  }, [logoUrl]);
  if (logoUrl && !failed) {
    return (
      <View style={[styles.logoFrame, { borderColor: colors.border }]}>
        <Image
          source={{ uri: logoUrl }}
          style={styles.logoImg}
          resizeMode="contain"
          onError={() => setFailed(true)}
        />
      </View>
    );
  }
  return (
    <View style={[styles.avatar, { backgroundColor: colors.infoSoft }]}>
      <Text style={[styles.avatarTxt, { color: colors.info }]}>{getInitials(name)}</Text>
    </View>
  );
};

export const TrackRecordScreen: React.FC<Props> = ({ colors, history, loading, error, onRefresh }) => {
  const [filter, setFilter] = useState<TrackFilter>('all');

  const stats = useMemo(() => {
    const total = history.length;
    if (!total) return { hitRate: 0, positiveRate: 0, hits: 0, misses: 0, profitable: 0, count: 0 };
    const hits = history.filter((h) => h.In_Bucket_80).length;
    const profitable = history.filter((h) => h.Actual_Gain > 0).length;
    return {
      hitRate: Math.round((hits / total) * 1000) / 10,
      positiveRate: Math.round((profitable / total) * 1000) / 10,
      hits,
      misses: total - hits,
      profitable,
      count: total,
    };
  }, [history]);

  const filtered = useMemo(() => {
    if (filter === 'hit') return history.filter((h) => h.In_Bucket_80);
    if (filter === 'miss') return history.filter((h) => !h.In_Bucket_80);
    if (filter === 'profit') return history.filter((h) => h.Actual_Gain > 0);
    return history;
  }, [history, filter]);

  const filterChips: { key: TrackFilter; label: string }[] = [
    { key: 'all', label: `All (${stats.count})` },
    { key: 'hit', label: `Accurate (${stats.hits})` },
    { key: 'miss', label: `Missed (${stats.misses})` },
    { key: 'profit', label: `Profit (${stats.profitable})` },
  ];

  const renderItem = ({ item }: { item: HistoricalItem }) => {
    const pos = item.Actual_Gain >= 0;
    const isHit = Boolean(item.In_Bucket_80);
    const statusColor = isHit ? colors.positive : colors.negative;
    const statusBg = isHit ? colors.positiveSoft : colors.negativeSoft;
    const { dotPct, missBy } = bandMetrics(item.Actual_Gain, item.Pred_Lower, item.Pred_Upper);

    return (
      <SpringPressable
        style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
      >
        {/* Top Row: Initials + Company Name + Date + Accurate/Missed Pill */}
        <View style={styles.topRow}>
          <View style={styles.titleWrap}>
            <HistoryLogo logoUrl={item.logo_url} name={item.IPO_Name} colors={colors} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.name, { color: colors.text }]} numberOfLines={2}>
                {item.IPO_Name}
              </Text>
              <Text style={[styles.date, { color: colors.textMuted }]}>
                Listed {formatShortDate(item.Date)}
              </Text>
            </View>
          </View>

          <View style={[styles.hitBadge, { backgroundColor: statusBg }]}>
            <DuotoneIcon
              name={isHit ? 'checkCircle' : 'xCircle'}
              size={14}
              color={statusColor}
            />
            <Text style={[styles.hitTxt, { color: statusColor }]}>
              {isHit ? 'Accurate' : 'Missed'}
            </Text>
          </View>
        </View>

        {/* Center Highlight Box: Actual Profit vs ±20% Predicted Range */}
        <View
          style={[
            styles.heroBox,
            { backgroundColor: colors.cardSubtle, borderColor: colors.border },
          ]}
        >
          <View style={styles.heroLeft}>
            <Text style={[styles.lbl, { color: colors.textMuted }]}>Actual Profit</Text>
            <Text
              style={[
                styles.actualVal,
                { color: pos ? colors.positive : colors.negative },
              ]}
            >
              {fmtPct(item.Actual_Gain)}
            </Text>
          </View>

          <View style={[styles.heroDivider, { backgroundColor: colors.border }]} />

          <View style={styles.heroRight}>
            <Text style={[styles.lbl, { color: colors.textMuted }]}>Our ±20% Range</Text>
            <Text style={[styles.rangeVal, { color: colors.text }]}>{item.Predicted_Range}</Text>
            <Text style={[styles.estSub, { color: colors.textMuted }]}>
              Est. {fmtPct(item.Pred_Median)}
            </Text>
          </View>
        </View>

        {/* Visual Accuracy Track */}
        <View style={styles.trackWrap}>
          <View style={styles.trackLblRow}>
            <Text style={[styles.trackLbl, { color: colors.textMuted }]}>Where it landed</Text>
            <Text style={[styles.trackStatus, { color: statusColor }]}>
              {isHit ? 'Within ±20% band' : `Missed band by ${missBy.toFixed(1)}%`}
            </Text>
          </View>
          <View style={[styles.trackBar, { backgroundColor: colors.border }]}>
            <View
              style={[
                styles.bandZone,
                {
                  backgroundColor: colors.isDark
                    ? 'rgba(16,185,129,0.28)'
                    : 'rgba(5,150,105,0.20)',
                },
              ]}
            />
            <View style={[styles.centerTick, { backgroundColor: colors.textMuted }]} />
            <View
              style={[
                styles.actualDot,
                {
                  left: `${dotPct}%`,
                  backgroundColor: statusColor,
                  borderColor: colors.card,
                },
              ]}
            />
          </View>
        </View>
      </SpringPressable>
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <View style={styles.headerTop}>
          <View>
            <Text style={[styles.title, { color: colors.text }]}>Past Results</Text>
            <Text style={[styles.sub, { color: colors.textMuted }]}>
              All past 2 months IPOs (±20% honest check)
            </Text>
          </View>
          <View style={[styles.honestPill, { backgroundColor: colors.positiveSoft }]}>
            <Text style={[styles.honestTxt, { color: colors.positive }]}>
              {stats.hitRate}% Honest
            </Text>
          </View>
        </View>

        <View style={styles.kpiRow}>
          <View style={[styles.kpiBox, { backgroundColor: colors.cardSubtle }]}>
            <Text style={[styles.kpiLbl, { color: colors.textMuted }]}>Accuracy</Text>
            <Text style={[styles.kpiVal, { color: colors.positive }]}>{stats.hitRate}%</Text>
          </View>
          <View style={[styles.kpiBox, { backgroundColor: colors.cardSubtle }]}>
            <Text style={[styles.kpiLbl, { color: colors.textMuted }]}>Profitable</Text>
            <Text style={[styles.kpiVal, { color: colors.text }]}>{stats.positiveRate}%</Text>
          </View>
          <View style={[styles.kpiBox, { backgroundColor: colors.cardSubtle }]}>
            <Text style={[styles.kpiLbl, { color: colors.textMuted }]}>Checked</Text>
            <Text style={[styles.kpiVal, { color: colors.text }]}>{stats.count}</Text>
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          {filterChips.map((chip) => {
            const active = filter === chip.key;
            return (
              <Pressable
                key={chip.key}
                onPress={() => setFilter(chip.key)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.accent : colors.cardSubtle,
                    borderColor: active ? colors.accent : colors.border,
                  },
                ]}
              >
                <Text style={[styles.chipTxt, { color: active ? '#FFFFFF' : colors.text }]}>
                  {chip.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {loading && history.length === 0 ? (
        <View style={styles.list}>
          <SkeletonIpoCard colors={colors} />
          <SkeletonIpoCard colors={colors} />
        </View>
      ) : error && history.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={{ color: colors.negative, fontSize: 13, textAlign: 'center', marginBottom: 12 }}>
            {error}
          </Text>
          <Pressable
            onPress={onRefresh}
            style={{ backgroundColor: colors.accent, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 10 }}
          >
            <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item, idx) => `${item.IPO_Name}-${item.Date}-${idx}`}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={{ color: colors.textMuted, fontSize: 13 }}>
                No IPO results match this filter yet.
              </Text>
            </View>
          }
          refreshControl={
            <RefreshControl refreshing={loading} onRefresh={onRefresh} tintColor={colors.accent} />
          }
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { padding: 16, paddingBottom: 12, borderBottomWidth: 1, gap: 10 },
  headerTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  title: { fontSize: 20, fontWeight: '800' },
  sub: { fontSize: 12, marginTop: 2 },
  honestPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  honestTxt: { fontSize: 12, fontWeight: '800' },
  kpiRow: { flexDirection: 'row', gap: 8 },
  kpiBox: { flex: 1, borderRadius: 12, padding: 10 },
  kpiLbl: { fontSize: 11, fontWeight: '600' },
  kpiVal: { fontSize: 18, fontWeight: '800', marginTop: 2 },
  filterRow: { flexDirection: 'row', gap: 8, paddingTop: 2 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipTxt: { fontSize: 12, fontWeight: '700' },
  list: { padding: 16, gap: 12, paddingBottom: 32 },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 12 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  titleWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoFrame: {
    width: 42,
    height: 42,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 4,
    overflow: 'hidden',
  },
  logoImg: { width: '100%', height: '100%' },
  avatarTxt: { fontSize: 13, fontWeight: '800' },
  name: { fontSize: 15, fontWeight: '700' },
  date: { fontSize: 12, marginTop: 2 },
  hitBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
  },
  hitTxt: { fontSize: 11, fontWeight: '800' },
  heroBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 12,
  },
  heroLeft: { flex: 1 },
  heroDivider: { width: 1, alignSelf: 'stretch' },
  heroRight: { flex: 1.4 },
  lbl: { fontSize: 11, fontWeight: '600' },
  actualVal: { fontSize: 22, fontWeight: '800', marginTop: 2 },
  rangeVal: { fontSize: 13, fontWeight: '800', marginTop: 3 },
  estSub: { fontSize: 11, fontWeight: '600', marginTop: 2 },
  trackWrap: { gap: 6 },
  trackLblRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  trackLbl: { fontSize: 11, fontWeight: '600' },
  trackStatus: { fontSize: 11, fontWeight: '800' },
  trackBar: { height: 8, borderRadius: 999, justifyContent: 'center', position: 'relative' },
  bandZone: { position: 'absolute', left: '25%', width: '50%', top: 0, bottom: 0, borderRadius: 999 },
  centerTick: {
    position: 'absolute',
    left: '50%',
    width: 2,
    top: -2,
    bottom: -2,
    opacity: 0.45,
    borderRadius: 1,
  },
  actualDot: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    marginLeft: -7,
  },
  emptyBox: { padding: 32, alignItems: 'center' },
});
