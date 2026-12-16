const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const playMetadataPath = path.join(repoRoot, 'play-metadata.json');
const biweeklyMetricsPath = path.join(repoRoot, 'biweekly-metrics.json');

const TIME_ZONE = 'America/New_York';

function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n');
}

function parseCount(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value !== 'string') return null;

  const str = value.trim().toUpperCase();
  if (!str) return null;
  const multipliers = { K: 1000, M: 1000000, B: 1000000000 };

  const match = str.match(/^((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([KMB])\+?$/);
  if (match) {
    const count = Math.floor(Number(match[1].replace(/,/g, '')) * multipliers[match[2]]);
    return Number.isSafeInteger(count) ? count : null;
  }

  const plainMatch = str.match(/^(\d{1,3}(?:,\d{3})+|\d+)\+?$/);
  if (!plainMatch) return null;
  const count = Number(plainMatch[1].replace(/,/g, ''));
  return Number.isSafeInteger(count) ? count : null;
}

function parseDownloadCount(downloadStr) {
  return parseCount(downloadStr) ?? 0;
}

function summarizePlayMetadata(playMetadata) {
  let totalDownloadsExact = 0;
  let weightedRatingTotal = 0;
  let totalRatingWeight = 0;
  let numberOfApps = 0;
  let totalReviews = 0;

  Object.values(playMetadata || {}).forEach(app => {
    if (!app || typeof app !== 'object') return;

    const exactDownloads = parseCount(app.downloadsExact);
    totalDownloadsExact += exactDownloads ?? parseDownloadCount(app.downloads);

    const reviewCount = parseCount(app.noOfUsersRated);
    totalReviews += reviewCount ?? 0;

    if (app.rating !== undefined && app.rating !== null && app.rating !== '') {
      const rating = Number(app.rating);
      if (Number.isFinite(rating) && rating > 0 && rating <= 5) {
        const ratingWeight = reviewCount ?? 1;
        weightedRatingTotal += rating * ratingWeight;
        totalRatingWeight += ratingWeight;
      }
    }

    numberOfApps++;
  });

  const overallRating = totalRatingWeight > 0
    ? Number(Math.min(5, Math.max(1, weightedRatingTotal / totalRatingWeight)).toFixed(1))
    : 0;

  return {
    totalDownloadsExact,
    overallRating,
    numberOfApps,
    totalReviews
  };
}

function getDatePartsInTimeZone(date, timeZone) {
  const formatted = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);

  const [yearStr, monthStr, dayStr] = formatted.split('-');
  return {
    dateStr: formatted,
    monthStr: `${yearStr}-${monthStr}`,
    year: parseInt(yearStr, 10),
    month: parseInt(monthStr, 10),
    day: parseInt(dayStr, 10)
  };
}

function formatDateYmd(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getPreviousDateStr(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

function getMonthShortName(year, month) {
  return new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, 1)));
}

function buildPeriodSummary({ label, year, month, startDay, endDay, monthDays, snapshotMap }) {
  const monthShort = getMonthShortName(year, month);
  const rangeLabel = `${monthShort} ${startDay} – ${monthShort} ${endDay}`;
  const days = monthDays.slice(startDay - 1, endDay);

  const collectedDays = days.filter(d => d.hasData).length;
  const expectedDays = days.filter(d => d.status !== 'upcoming').length;
  const missingDays = days.filter(d => d.status === 'missing').length;
  const gainDays = days.filter(d => d.downloadsGained !== null);

  let high = null;
  let low = null;
  if (gainDays.length > 0) {
    let maxDay = gainDays[0];
    let minDay = gainDays[0];
    for (const dayEntry of gainDays) {
      if (dayEntry.downloadsGained > maxDay.downloadsGained) maxDay = dayEntry;
      if (dayEntry.downloadsGained < minDay.downloadsGained) minDay = dayEntry;
    }
    high = { amount: maxDay.downloadsGained, date: maxDay.date };
    low = { amount: minDay.downloadsGained, date: minDay.date };
  }

  // Real period gain: difference from the immediately preceding day boundary (if collected)
  // or from the first collected snapshot inside the period to the last collected snapshot inside the period.
  let downloadsGained = null;
  const collectedEntries = days.filter(d => d.hasData);
  if (collectedEntries.length > 0) {
    const firstPeriodDate = formatDateYmd(year, month, startDay);
    const boundarySnap = snapshotMap.get(getPreviousDateStr(firstPeriodDate));
    const lastInPeriod = collectedEntries[collectedEntries.length - 1];
    if (boundarySnap) {
      downloadsGained = lastInPeriod.totalDownloadsExact - boundarySnap.totalDownloadsExact;
    } else if (collectedEntries.length >= 2) {
      downloadsGained = lastInPeriod.totalDownloadsExact - collectedEntries[0].totalDownloadsExact;
    } else {
      downloadsGained = 0;
    }
  }

  let status = 'upcoming';
  let statusLabel = 'Upcoming';
  if (expectedDays > 0) {
    if (collectedDays === 0) {
      status = 'loss';
      statusLabel = 'Missing Data (Loss)';
    } else if (gainDays.length === 0 && downloadsGained === 0) {
      status = 'collecting';
      statusLabel = missingDays > 0 ? 'Collecting (Partial)' : 'Baseline Recorded';
    } else if (missingDays > 0) {
      status = 'partial';
      statusLabel = 'Partial Data';
    } else {
      status = 'complete';
      statusLabel = 'Complete';
    }
  }

  return {
    label,
    rangeLabel,
    startDay,
    endDay,
    status,
    statusLabel,
    downloadsGained,
    high,
    low,
    collectedDays,
    expectedDays,
    missingDays,
    days
  };
}

function calculateBiweeklyMetrics() {
  const playMetadata = readJsonSafe(playMetadataPath);
  if (!playMetadata) {
    throw new Error('Missing play-metadata.json');
  }

  const existing = readJsonSafe(biweeklyMetricsPath, {}) || {};
  const snapshots = Array.isArray(existing.dailySnapshots) ? [...existing.dailySnapshots] : [];

  const now = new Date();
  const { dateStr: todayStr, monthStr: currentMonth, year, month } = getDatePartsInTimeZone(now, TIME_ZONE);
  const summary = summarizePlayMetadata(playMetadata);

  const todaySnapshot = {
    date: todayStr,
    totalDownloadsExact: summary.totalDownloadsExact,
    overallRating: summary.overallRating,
    totalReviews: summary.totalReviews,
    numberOfApps: summary.numberOfApps,
    timestamp: now.toISOString()
  };

  const existingSnapIndex = snapshots.findIndex(s => s && s.date === todayStr);
  if (existingSnapIndex === -1) {
    snapshots.push(todaySnapshot);
  } else {
    snapshots[existingSnapIndex] = todaySnapshot;
  }

  snapshots.sort((a, b) => a.date.localeCompare(b.date));

  const snapshotMap = new Map();
  snapshots.forEach(s => {
    if (s && s.date) snapshotMap.set(s.date, s);
  });

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthDays = [];

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = formatDateYmd(year, month, d);
    if (dateStr > todayStr) {
      monthDays.push({
        date: dateStr,
        day: d,
        hasData: false,
        status: 'upcoming',
        totalDownloadsExact: null,
        downloadsGained: null
      });
      continue;
    }

    const snap = snapshotMap.get(dateStr);
    if (!snap) {
      monthDays.push({
        date: dateStr,
        day: d,
        hasData: false,
        status: 'missing',
        totalDownloadsExact: null,
        downloadsGained: null
      });
      continue;
    }

    const prevSnap = snapshotMap.get(getPreviousDateStr(dateStr));
    if (prevSnap) {
      monthDays.push({
        date: dateStr,
        day: d,
        hasData: true,
        status: 'collected',
        totalDownloadsExact: snap.totalDownloadsExact,
        downloadsGained: snap.totalDownloadsExact - prevSnap.totalDownloadsExact
      });
    } else {
      monthDays.push({
        date: dateStr,
        day: d,
        hasData: true,
        status: 'baseline',
        totalDownloadsExact: snap.totalDownloadsExact,
        downloadsGained: null
      });
    }
  }

  const firstHalf = buildPeriodSummary({
    label: 'First 2 Weeks',
    year,
    month,
    startDay: 1,
    endDay: 14,
    monthDays,
    snapshotMap
  });

  const secondHalf = buildPeriodSummary({
    label: 'Last 2 Weeks',
    year,
    month,
    startDay: 15,
    endDay: daysInMonth,
    monthDays,
    snapshotMap
  });

  // Current month total downloads gained from real collected snapshots only (no guessing)
  const collectedInMonth = monthDays.filter(d => d.hasData);
  const missingDaysSoFar = monthDays.filter(d => d.status === 'missing').length;
  const monthStartPrevDate = getPreviousDateStr(formatDateYmd(year, month, 1));
  const prevMonthEndSnap = snapshotMap.get(monthStartPrevDate) || null;

  let monthBaseline = null;
  let monthLatest = null;
  let monthDownloadsGained = 0;

  if (collectedInMonth.length > 0) {
    monthLatest = collectedInMonth[collectedInMonth.length - 1];
    monthBaseline = prevMonthEndSnap
      ? { date: prevMonthEndSnap.date, totalDownloadsExact: prevMonthEndSnap.totalDownloadsExact }
      : { date: collectedInMonth[0].date, totalDownloadsExact: collectedInMonth[0].totalDownloadsExact };
    monthDownloadsGained = monthLatest.totalDownloadsExact - monthBaseline.totalDownloadsExact;
  }

  const currentMonthGain = {
    month: currentMonth,
    downloadsGained: monthDownloadsGained,
    baselineDownloads: monthBaseline ? monthBaseline.totalDownloadsExact : null,
    baselineDate: monthBaseline ? monthBaseline.date : null,
    latestDownloads: monthLatest ? monthLatest.totalDownloadsExact : null,
    latestDate: monthLatest ? monthLatest.date : null,
    collectedDays: collectedInMonth.length,
    missingDaysSoFar
  };

  let recordHighMonthlyGain = existing.recordHighMonthlyGain && typeof existing.recordHighMonthlyGain === 'object'
    ? { ...existing.recordHighMonthlyGain }
    : { amount: 0, month: currentMonth, timestamp: now.toISOString() };

  if (
    recordHighMonthlyGain.amount === null ||
    recordHighMonthlyGain.amount === undefined ||
    monthDownloadsGained > recordHighMonthlyGain.amount ||
    !recordHighMonthlyGain.month
  ) {
    recordHighMonthlyGain = {
      amount: monthDownloadsGained,
      month: currentMonth,
      timestamp: now.toISOString()
    };
  }

  let recordHighDailyGain = existing.recordHighDailyGain && typeof existing.recordHighDailyGain === 'object'
    ? { ...existing.recordHighDailyGain }
    : { amount: 0, date: null, timestamp: null };

  for (const dayEntry of monthDays) {
    if (
      dayEntry.downloadsGained !== null &&
      (recordHighDailyGain.date === null || dayEntry.downloadsGained > recordHighDailyGain.amount)
    ) {
      recordHighDailyGain = {
        amount: dayEntry.downloadsGained,
        date: dayEntry.date,
        timestamp: now.toISOString()
      };
    }
  }

  return {
    currentMonth,
    lastUpdated: now.toISOString(),
    recordHighMonthlyGain,
    recordHighDailyGain,
    currentMonthGain,
    periods: {
      firstHalf,
      secondHalf
    },
    dailySnapshots: snapshots
  };
}

function main() {
  try {
    const result = calculateBiweeklyMetrics();
    writeJson(biweeklyMetricsPath, result);
    console.log(`✅ Bi-weekly metrics updated for ${result.currentMonth}`);
    console.log(`   Current Month Gained: ${result.currentMonthGain.downloadsGained.toLocaleString()}`);
    console.log(`   Record High Monthly Gain: ${result.recordHighMonthlyGain.amount.toLocaleString()} (${result.recordHighMonthlyGain.month})`);
    console.log(`   First 2 Weeks (${result.periods.firstHalf.rangeLabel}): ${result.periods.firstHalf.statusLabel}`);
    console.log(`   Last 2 Weeks (${result.periods.secondHalf.rangeLabel}): ${result.periods.secondHalf.statusLabel}`);
  } catch (error) {
    console.error('Error updating bi-weekly metrics:', error.message);
    process.exit(1);
  }
}

main();
