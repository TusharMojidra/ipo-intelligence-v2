import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DuotoneIcon, DuotoneIconName } from '../components/DuotoneIcon';
import { BreathingDot, SkeletonIpoCard, SpringPressable } from '../components/Motion';
import { AppColors } from '../theme';
import { MarketRegime, UpcomingIPO } from '../types';

interface Props {
  colors: AppColors;
  ipos: UpcomingIPO[];
  marketRegime?: MarketRegime;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  watchlistNames: Set<string>;
  onRefresh: () => void;
  onSelectIpo: (ipo: UpcomingIPO) => void;
  onToggleWatchlist?: (ipo: UpcomingIPO) => void;
}

type FilterKey = 'all' | 'open' | 'mainboard' | 'sme' | 'upcoming' | 'watchlist';

const sectorIcon = (sector?: string): keyof typeof Ionicons.glyphMap => {
  const s = (sector ?? '').toLowerCase();
  if (s.includes('energy') || s.includes('solar') || s.includes('fuel')) return 'sunny-outline';
  if (s.includes('health') || s.includes('pharma') || s.includes('lab')) return 'medkit-outline';
  if (s.includes('fintech') || s.includes('nbfc') || s.includes('bank')) return 'wallet-outline';
  if (s.includes('infra') || s.includes('build') || s.includes('water')) return 'construct-outline';
  if (s.includes('holiday') || s.includes('travel')) return 'airplane-outline';
  return 'business-outline';
};

const CompanyLogo: React.FC<{ logoUrl?: string; sector?: string; colors: AppColors }> = ({
  logoUrl,
  sector,
  colors,
}) => {
  const [failed, setFailed] = useState(false);

  React.useEffect(() => {
    setFailed(false);
  }, [logoUrl]);

  return (
    <View style={[styles.logoBox, { borderColor: colors.border }]}>
      {logoUrl && !failed ? (
        <Image
          source={{ uri: logoUrl }}
          style={styles.logoImg}
          resizeMode="contain"
          onError={() => setFailed(true)}
        />
      ) : (
        <Ionicons name={sectorIcon(sector)} size={22} color={colors.info} />
      )}
    </View>
  );
};

function getDemandBadge(total: number | undefined, colors: AppColors): {
  label: string;
  icon: DuotoneIconName;
  bg: string;
  text: string;
} {
  const t = total ?? 0;
  if (t >= 20) {
    return { label: 'HIGH', icon: 'fire', bg: colors.positive, text: '#FFFFFF' };
  }
  if (t >= 5) {
    return { label: 'MEDIUM', icon: 'minus', bg: colors.warning, text: '#FFFFFF' };
  }
  if (t > 0) {
    return { label: 'LOW', icon: 'trendDown', bg: colors.negative, text: '#FFFFFF' };
  }
  return {
    label: 'PENDING',
    icon: 'clock',
    bg: colors.cardSubtle,
    text: colors.textMuted,
  };
}

export const IposScreen: React.FC<Props> = ({
  colors,
  ipos,
  marketRegime,
  loading,
  refreshing,
  error,
  watchlistNames,
  onRefresh,
  onSelectIpo,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ipos.filter((item) => {
      if (filter === 'open' && !item.status.toLowerCase().includes('open')) return false;
      if (filter === 'mainboard' && !item.category.toLowerCase().includes('mainboard')) return false;
      if (filter === 'sme' && !item.category.toLowerCase().includes('sme')) return false;
      if (filter === 'upcoming' && !item.status.toLowerCase().includes('upcoming')) return false;
      if (filter === 'watchlist' && !watchlistNames.has(item.company_name)) return false;
      if (!q) return true;
      return (
        item.company_name.toLowerCase().includes(q) ||
        (item.sector ?? '').toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [ipos, filter, search, watchlistNames]);

  const niftyRet = marketRegime?.nifty_30d_return ?? 2.5;

  const renderCard = ({ item }: { item: UpcomingIPO }) => {
    const isOpen = item.status.toLowerCase().includes('open');
    const isClosed =
      item.status.toLowerCase().includes('closed') ||
      item.status.toLowerCase().includes('allotment');
    const statusStyle = isOpen
      ? { label: 'OPEN', bg: colors.positiveSoft, fg: colors.positive, dot: true }
      : isClosed
      ? { label: 'CLOSED', bg: colors.warningSoft, fg: colors.warning, dot: false }
      : { label: 'UPCOMING', bg: colors.infoSoft, fg: colors.info, dot: false };

    const hasGain = Boolean(item.is_phase2_available) && item.predicted_gain !== undefined;
    const leftLabel = 'Est. Gain';
    const leftValue = hasGain
      ? item.predicted_gain! >= 0
        ? `+${item.predicted_gain}%`
        : `${item.predicted_gain}%`
      : 'Pending';
    const leftPositive = hasGain ? item.predicted_gain! >= 0 : false;
    const heroBg = hasGain
      ? leftPositive
        ? colors.positiveSoft
        : colors.negativeSoft
      : colors.cardSubtle;
    const pendingHint =
      item.status === 'Bidding Open'
        ? 'Needs closing demand'
        : isClosed
        ? 'Awaiting QIB/HNI/RII'
        : 'Opens soon';

    const demand = getDemandBadge(item.total, colors);
    const dateNote =
      item.close_date && item.close_date !== 'TBA'
        ? `Closes ${item.close_date}`
        : `Opens ${item.open_date || 'TBA'}`;

    return (
      <SpringPressable
        onPress={() => onSelectIpo(item)}
        style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
      >
        {/* Top Row: Company Logo + Title + Status */}
        <View style={styles.cardTop}>
          <CompanyLogo logoUrl={item.logo_url} sector={item.sector} colors={colors} />
          <View style={styles.titleBlock}>
            <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
              {item.company_name}
            </Text>
            <View style={styles.subRow}>
              <DuotoneIcon name="calendar" size={13} color={colors.textMuted} />
              <Text style={[styles.meta, { color: colors.textMuted }]} numberOfLines={1}>
                {item.category} • {dateNote}
              </Text>
            </View>
          </View>
          <View style={[styles.statusPill, { backgroundColor: statusStyle.bg }]}>
            {statusStyle.dot ? (
              <BreathingDot color={statusStyle.fg} size={6} />
            ) : (
              <DuotoneIcon name="clock" size={12} color={statusStyle.fg} />
            )}
            <Text style={[styles.statusTxt, { color: statusStyle.fg }]}>{statusStyle.label}</Text>
          </View>
        </View>

        {/* Center Highlight Box: Est. Gain & Demand */}
        <View
          style={[
            styles.heroBox,
            { backgroundColor: heroBg, borderColor: colors.border },
          ]}
        >
          <View style={styles.heroCol}>
            <View style={styles.heroLabelRow}>
              <DuotoneIcon
                name={hasGain ? (leftPositive ? 'trendUp' : 'trendDown') : 'clock'}
                size={16}
                color={
                  hasGain
                    ? leftPositive
                      ? colors.positive
                      : colors.negative
                    : colors.textMuted
                }
              />
              <Text style={[styles.heroLabel, { color: colors.textMuted }]}>{leftLabel}</Text>
            </View>
            <Text
              style={[
                styles.heroValue,
                !hasGain && { fontSize: 18 },
                {
                  color: hasGain
                    ? leftPositive
                      ? colors.positive
                      : colors.negative
                    : colors.textMuted,
                },
              ]}
            >
              {leftValue}
            </Text>
            {!hasGain ? (
              <Text style={{ color: colors.textMuted, fontSize: 10, fontWeight: '600' }} numberOfLines={1}>
                {pendingHint}
              </Text>
            ) : null}
          </View>

          <View style={[styles.heroDivider, { backgroundColor: colors.border }]} />

          <View style={styles.heroCol}>
            <View style={styles.heroLabelRow}>
              <DuotoneIcon name="demandBars" size={16} color={colors.info} />
              <Text style={[styles.heroLabel, { color: colors.textMuted }]}>Demand</Text>
            </View>
            <View style={[styles.demandPill, { backgroundColor: demand.bg }]}>
              <DuotoneIcon name={demand.icon} size={14} color={demand.text} />
              <Text style={[styles.demandTxt, { color: demand.text }]}>{demand.label}</Text>
            </View>
          </View>
        </View>

        {/* Bottom Row: Price Band | Issue Size | View Details */}
        <View style={styles.bottomRow}>
          <View style={styles.statCol}>
            <Text style={[styles.statLbl, { color: colors.textMuted }]}>Price Band</Text>
            <Text style={[styles.statVal, { color: colors.text }]} numberOfLines={1}>
              {item.price_band}
            </Text>
          </View>

          <View style={[styles.statDivider, { backgroundColor: colors.border }]} />

          <View style={styles.statCol}>
            <Text style={[styles.statLbl, { color: colors.textMuted }]}>Issue Size</Text>
            <Text style={[styles.statVal, { color: colors.text }]} numberOfLines={1}>
              ₹{Math.round(item.issue_size).toLocaleString('en-IN')} Cr
            </Text>
          </View>

          <SpringPressable
            onPress={() => onSelectIpo(item)}
            style={[
              styles.viewBtn,
              colors.isDark
                ? { backgroundColor: colors.info, borderColor: colors.info }
                : { backgroundColor: colors.card, borderColor: colors.info },
            ]}
          >
            <Text
              style={[
                styles.viewBtnTxt,
                { color: colors.isDark ? '#FFFFFF' : colors.info },
              ]}
            >
              View Details
            </Text>
            <DuotoneIcon
              name="arrowRight"
              size={13}
              color={colors.isDark ? '#FFFFFF' : colors.info}
            />
          </SpringPressable>
        </View>
      </SpringPressable>
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <View style={[styles.topArea, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <View style={styles.titleRow}>
          <View style={styles.headerTextWrap}>
            <Text style={[styles.screenTitle, { color: colors.text }]}>Live & Upcoming IPOs</Text>
            <Text style={[styles.screenSub, { color: colors.textMuted }]}>
              Tap any IPO to check safety and expected profit
            </Text>
          </View>
          <View
            style={[
              styles.niftyPill,
              { backgroundColor: niftyRet >= 0 ? colors.positiveSoft : colors.negativeSoft },
            ]}
          >
            <Text
              style={{
                color: niftyRet >= 0 ? colors.positive : colors.negative,
                fontSize: 11,
                fontWeight: '700',
              }}
            >
              Market (1M): {niftyRet >= 0 ? `+${niftyRet.toFixed(1)}%` : `${niftyRet.toFixed(1)}%`}
            </Text>
          </View>
        </View>

        <View
          style={[
            styles.searchBox,
            { backgroundColor: colors.cardSubtle, borderColor: colors.border },
          ]}
        >
          <DuotoneIcon name="search" size={16} color={colors.textMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search IPOs"
            placeholderTextColor={colors.textMuted}
            style={[styles.searchInput, { color: colors.text }]}
          />
          {search ? (
            <Pressable onPress={() => setSearch('')} hitSlop={8}>
              <Ionicons name="close-circle" size={16} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.filterRow}
        >
          {(
            [
              ['all', 'All'],
              ['open', 'Open now'],
              ['mainboard', 'Mainboard'],
              ['sme', 'SME'],
              ['upcoming', 'Upcoming'],
              ['watchlist', 'Watchlist'],
            ] as const
          ).map(([key, label]) => {
            const active = filter === key;
            return (
              <Pressable
                key={key}
                onPress={() => setFilter(key)}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active ? colors.accent : colors.cardSubtle,
                    borderColor: active ? colors.accent : colors.border,
                  },
                ]}
              >
                <Text
                  style={{
                    color: active ? '#FFF' : colors.textMuted,
                    fontSize: 12,
                    fontWeight: '700',
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {loading && ipos.length === 0 ? (
        <View style={styles.listContent}>
          <SkeletonIpoCard colors={colors} />
          <SkeletonIpoCard colors={colors} />
          <SkeletonIpoCard colors={colors} />
        </View>
      ) : error && ipos.length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="cloud-offline-outline" size={36} color={colors.negative} />
          <Text style={[styles.centerTxt, { color: colors.text }]}>{error}</Text>
          <Pressable onPress={onRefresh} style={[styles.retryBtn, { backgroundColor: colors.accent }]}>
            <Text style={{ color: '#FFF', fontWeight: '700' }}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item, idx) => `${item.id || item.company_name}-${idx}`}
          renderItem={renderCard}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.accent}
            />
          }
          ListFooterComponent={
            filtered.length > 0 ? (
              <Text style={{ color: colors.textMuted, fontSize: 11, textAlign: 'center', marginTop: 4 }}>
                Statistical estimates for educational use only — not SEBI-registered advice.
              </Text>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={{ color: colors.textMuted, fontSize: 14 }}>
                No IPOs match this filter right now.
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  topArea: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12, borderBottomWidth: 1, gap: 10 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  headerTextWrap: { flex: 1, minWidth: 0 },
  screenTitle: { fontSize: 20, fontWeight: '800' },
  screenSub: { fontSize: 12, marginTop: 2 },
  niftyPill: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, flexShrink: 0 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 42,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 13, paddingVertical: 0 },
  filterRow: { flexDirection: 'row', gap: 8 },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
  },
  listContent: { padding: 16, gap: 16, paddingBottom: 28 },
  card: { borderWidth: 1, borderRadius: 18, paddingVertical: 18, paddingHorizontal: 16, gap: 14 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  logoBox: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    padding: 6,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  logoImg: { width: '100%', height: '100%' },
  titleBlock: { flex: 1, minWidth: 0 },
  name: { fontSize: 17, fontWeight: '700' },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
  meta: { fontSize: 12, flexShrink: 1 },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
  },
  statusTxt: { fontSize: 11, fontWeight: '800' },
  heroBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 10,
    marginHorizontal: 8,
  },
  heroCol: { flex: 1, alignItems: 'center', gap: 5 },
  heroLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  heroLabel: { fontSize: 12, fontWeight: '600' },
  heroValue: { fontSize: 24, fontWeight: '800' },
  heroDivider: { width: 1, height: 38 },
  demandPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
  },
  demandTxt: { fontSize: 12, fontWeight: '800' },
  bottomRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 4 },
  statCol: { flex: 1, minWidth: 0 },
  statDivider: { width: 1, height: 34 },
  statLbl: { fontSize: 11, fontWeight: '600' },
  statVal: { fontSize: 14, fontWeight: '800', marginTop: 3 },
  viewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
  },
  viewBtnTxt: { fontSize: 11, fontWeight: '700' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 12 },
  centerTxt: { fontSize: 13, textAlign: 'center' },
  retryBtn: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
});
