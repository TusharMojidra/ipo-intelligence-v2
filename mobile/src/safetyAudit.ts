export interface SafetyCheckItem {
  id: string;
  title: string;
  status: 'safe' | 'caution' | 'neutral';
  headline: string;
  explanation: string;
  metricValue: string;
}

export interface SafetyAuditResult {
  score: number;
  maxScore: number;
  overallRating: 'Safe' | 'Okay' | 'Risky';
  tone: 'positive' | 'warning' | 'negative';
  summaryAdvice: string;
  freshPct: number;
  ofsPct: number;
  checks: SafetyCheckItem[];
}

export function evaluateIpoSafety(input: {
  issueSize: number;
  freshIssue?: number;
  ofs?: number;
  qibQuota?: string | number;
  nifty30dReturn?: number;
  niftyVolatility?: number;
}): SafetyAuditResult {
  const checks: SafetyCheckItem[] = [];
  let score = 0;

  const issueSize = Math.max(1, input.issueSize);
  let freshRatio = 0.5;
  let ofsRatio = 0.5;

  if (
    input.freshIssue !== undefined &&
    input.ofs !== undefined &&
    input.freshIssue + input.ofs > 0
  ) {
    const total = input.freshIssue + input.ofs;
    freshRatio = input.freshIssue / total;
    ofsRatio = input.ofs / total;
  }

  const freshPct = Math.round(freshRatio * 100);
  const ofsPct = Math.round(ofsRatio * 100);

  if (ofsRatio >= 0.7) {
    checks.push({
      id: 'ofs',
      title: 'Where money goes',
      status: 'caution',
      headline: `Owners selling out (${ofsPct}%)`,
      explanation: 'Most of your money goes to old owners cashing out, not to grow the company.',
      metricValue: `${ofsPct}% OFS`,
    });
  } else if (freshRatio >= 0.6) {
    score += 1;
    checks.push({
      id: 'fresh',
      title: 'Where money goes',
      status: 'safe',
      headline: `Goes to company growth (${freshPct}%)`,
      explanation: 'Most of the money stays in the company to build the business or pay loans.',
      metricValue: `${freshPct}% Fresh`,
    });
  } else {
    score += 0.5;
    checks.push({
      id: 'balanced',
      title: 'Where money goes',
      status: 'neutral',
      headline: 'Balanced money split',
      explanation: 'Split between growing the company and paying existing shareholders.',
      metricValue: `${freshPct}% / ${ofsPct}%`,
    });
  }

  let qibNum = 50;
  if (typeof input.qibQuota === 'string') {
    const parsed = parseFloat(input.qibQuota.replace('%', ''));
    if (!Number.isNaN(parsed)) qibNum = parsed;
  } else if (typeof input.qibQuota === 'number') {
    qibNum = input.qibQuota;
  }

  if (qibNum >= 70) {
    score += 1;
    checks.push({
      id: 'qib',
      title: 'Big investor backing',
      status: 'safe',
      headline: `High big-fund share (${qibNum}%)`,
      explanation: 'Big mutual funds hold most shares, so there is less panic selling on day 1.',
      metricValue: `${qibNum}% QIB`,
    });
  } else if (qibNum < 50) {
    checks.push({
      id: 'qib',
      title: 'Big investor backing',
      status: 'caution',
      headline: `Low big-fund share (${qibNum}%)`,
      explanation: 'More retail buyers means prices can swing sharply on listing day.',
      metricValue: `${qibNum}% QIB`,
    });
  } else {
    score += 0.5;
    checks.push({
      id: 'qib',
      title: 'Big investor backing',
      status: 'neutral',
      headline: 'Standard big-fund share (50%)',
      explanation: 'Normal mix of big funds and individual investors.',
      metricValue: `${qibNum}% QIB`,
    });
  }

  if (issueSize >= 5000) {
    checks.push({
      id: 'scale',
      title: 'IPO size',
      status: 'caution',
      headline: 'Very big IPO (₹5,000+ Cr)',
      explanation: 'Very large IPOs rarely jump sharply on day 1 because too many shares are sold.',
      metricValue: `₹${Math.round(issueSize).toLocaleString('en-IN')} Cr`,
    });
  } else {
    score += 1;
    checks.push({
      id: 'scale',
      title: 'IPO size',
      status: 'safe',
      headline: issueSize < 500 ? 'Small & easy size (< ₹500 Cr)' : 'Healthy IPO size',
      explanation: 'Good issue size that the market can easily buy and trade.',
      metricValue: `₹${Math.round(issueSize).toLocaleString('en-IN')} Cr`,
    });
  }

  const niftyReturn = input.nifty30dReturn ?? 2.5;
  const niftyVol = input.niftyVolatility ?? 13.5;

  if (niftyReturn >= 1.5 && niftyVol <= 16.0) {
    score += 1;
    checks.push({
      id: 'macro',
      title: 'Market mood',
      status: 'safe',
      headline: 'Strong market mood',
      explanation: 'The stock market has been rising steadily, which helps new IPOs list higher.',
      metricValue: `+${niftyReturn.toFixed(1)}%`,
    });
  } else if (niftyReturn < -1.5 || niftyVol >= 18.0) {
    checks.push({
      id: 'macro',
      title: 'Market mood',
      status: 'caution',
      headline: 'Weak market mood',
      explanation: 'Market ups and downs can hold back listing day profits.',
      metricValue: `${niftyReturn.toFixed(1)}%`,
    });
  } else {
    score += 0.5;
    checks.push({
      id: 'macro',
      title: 'Market mood',
      status: 'neutral',
      headline: 'Calm market mood',
      explanation: 'Normal market conditions for a fair listing price.',
      metricValue: `${niftyReturn >= 0 ? '+' : ''}${niftyReturn.toFixed(1)}%`,
    });
  }

  const rounded = Math.round(score * 10) / 10;
  if (rounded >= 3) {
    return {
      score: rounded,
      maxScore: 4,
      overallRating: 'Safe',
      tone: 'positive',
      summaryAdvice: 'Good IPO basics with strong backing and steady market mood.',
      freshPct,
      ofsPct,
      checks,
    };
  }
  if (rounded >= 2) {
    return {
      score: rounded,
      maxScore: 4,
      overallRating: 'Okay',
      tone: 'warning',
      summaryAdvice: 'Mixed signs. Watch how many big funds apply before deciding.',
      freshPct,
      ofsPct,
      checks,
    };
  }
  return {
    score: rounded,
    maxScore: 4,
    overallRating: 'Risky',
    tone: 'negative',
    summaryAdvice: 'Several warning signs found (owners selling out or weak market). Be careful.',
    freshPct,
    ofsPct,
    checks,
  };
}
