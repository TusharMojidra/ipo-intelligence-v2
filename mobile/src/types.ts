export interface UserProfile {
  id: number;
  email: string;
  full_name?: string | null;
  avatar_url?: string | null;
  auth_provider?: string;
  role: string;
  is_active: boolean;
  is_verified?: boolean;
  created_at: string;
}

export interface MarketRegime {
  nifty_30d_return: number;
  nifty_volatility: number;
  nifty_5d_return?: number;
  trailing_5_gain: number;
  as_of_date?: string;
}

export interface UpcomingIPO {
  id: string;
  company_name: string;
  symbol: string;
  issue_size: number;
  offer_price: number;
  price_band: string;
  category: string;
  exchange: string;
  open_date: string;
  close_date: string;
  listing_date: string;
  status: string;
  sector?: string;
  gmp?: string;
  gmp_percent?: number;
  lot_size?: number;
  logo_url?: string;
  fresh_issue?: number;
  ofs?: number;
  qib_quota?: string | number;
  qib?: number;
  hni?: number;
  rii?: number;
  total?: number;
  predicted_gain?: number;
  predicted_range?: string;
  pred_lower?: number;
  pred_upper?: number;
  hot_probability?: number;
  is_phase2_available?: boolean;
}

export interface PredictionResult {
  company_name?: string;
  direction?: string;
  hot_probability: number;
  expected_gain?: number;
  range_lower?: number;
  range_upper?: number;
  predicted_range?: string;
  verdict?: string;
  verdict_badge: string;
  verdict_color: 'emerald' | 'cyan' | 'rose';
  action_advice: string;
  key_drivers: string[];
  market_regime?: string;
  is_phase2_available?: boolean;
  phase2_notice?: string;
}

export interface HistoricalItem {
  Date: string;
  IPO_Name: string;
  Actual_Gain: number;
  Pred_Lower: number;
  Pred_Median: number;
  Pred_Upper: number;
  Predicted_Range: string;
  In_Bucket_80: boolean;
  logo_url?: string;
}

export interface WatchlistItem {
  id: number;
  company_name: string;
  symbol?: string | null;
  created_at: string;
}

export type ReminderScope = 'all' | 'mainboard' | 'watchlist';

export type NotificationPermissionState = 'granted' | 'denied' | 'undetermined' | 'web';

export interface ReminderPrefs {
  notifyOpen: boolean;
  notifyGain: boolean;
  notifyClosing: boolean;
  notifyListing: boolean;
  scope: ReminderScope;
  closingHour: 10 | 13 | 15;
}
