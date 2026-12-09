const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const playMetadataPath = path.join(repoRoot, 'play-metadata.json');
const monthlyMetricsPath = path.join(repoRoot, 'monthly-metrics.json');

function readJson(filePath, { optional = false } = {}) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (optional && error.code === 'ENOENT') return undefined;
    throw new Error(`Could not read ${filePath}: ${error.message}`, { cause: error });
  }
}

function writeJson(filePath, data) {
  const tempPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tempPath, filePath);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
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

function parseDownloadCount(value) {
  return parseCount(value) ?? 0;
}

function parseRating(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;

  const rating = Number(value);
  return Number.isFinite(rating) && rating > 0 && rating <= 5 ? rating : null;
}

function calculateAppMetrics(playMetadata) {
  let totalDownloads = 0;
  let weightedRatingTotal = 0;
  let totalRatingWeight = 0;
  let appCount = 0;
  let totalReviews = 0;

  for (const app of Object.values(playMetadata)) {
    if (!isRecord(app)) continue;

    const exactDownloads = parseCount(app.downloadsExact);
    totalDownloads += exactDownloads ?? parseDownloadCount(app.downloads);

    const reviewCount = parseCount(app.noOfUsersRated);
    totalReviews += reviewCount ?? 0;

    const rating = parseRating(app.rating);
    if (rating !== null) {
      const ratingWeight = reviewCount ?? 1;
      weightedRatingTotal += rating * ratingWeight;
      totalRatingWeight += ratingWeight;
    }

    appCount++;
  }

  const overallRating = totalRatingWeight > 0
    ? Number(Math.min(5, Math.max(1, weightedRatingTotal / totalRatingWeight)).toFixed(1))
    : 0;

  return { appCount, overallRating, totalDownloads, totalReviews };
}

function calculateMetricsData(playMetadata, monthlyMetrics, now = new Date()) {
  if (!isRecord(playMetadata)) {
    throw new Error('play-metadata.json must contain an object of app metadata');
  }

  if (monthlyMetrics === undefined) {
    monthlyMetrics = {
      targetMilestone: 100000,
      lastUpdated: null,
      metrics: []
    };
  } else if (!isRecord(monthlyMetrics)) {
    throw new Error('monthly-metrics.json must contain a metrics object');
  }

  if (!Array.isArray(monthlyMetrics.metrics)) {
    throw new Error('monthly-metrics.json "metrics" must be an array');
  }

  const originalMetricCount = monthlyMetrics.metrics.length;
  monthlyMetrics.metrics = monthlyMetrics.metrics.filter(metric =>
    isRecord(metric) && /^\d{4}-(0[1-9]|1[0-2])$/.test(metric.month)
  );
  if (monthlyMetrics.metrics.length !== originalMetricCount) {
    console.warn(`Ignoring ${originalMetricCount - monthlyMetrics.metrics.length} invalid historical metric entries`);
  }
  monthlyMetrics.metrics.sort((a, b) => a.month.localeCompare(b.month));

  if (!Number.isSafeInteger(monthlyMetrics.targetMilestone) || monthlyMetrics.targetMilestone <= 0) {
    monthlyMetrics.targetMilestone = 100000;
  }

  const { appCount, overallRating, totalDownloads, totalReviews } = calculateAppMetrics(playMetadata);

  const currentMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const previousMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const previousMonth = `${previousMonthDate.getUTCFullYear()}-${String(previousMonthDate.getUTCMonth() + 1).padStart(2, '0')}`;

  const previousMetric = monthlyMetrics.metrics.find(metric => metric.month === previousMonth);
  let monthOverMonthDownloadChange = null;
  let monthOverMonthRatingChange = null;
  if (previousMetric) {
    const previousDownloads = parseCount(previousMetric.totalDownloadsExact);
    const previousRating = parseRating(previousMetric.overallRating);
    if (previousDownloads !== null && previousDownloads > 0) {
      monthOverMonthDownloadChange = (((totalDownloads - previousDownloads) / previousDownloads) * 100).toFixed(2);
    }
    if (overallRating > 0 && previousRating !== null) {
      monthOverMonthRatingChange = (overallRating - previousRating).toFixed(2);
    }
  }

  let currentMetric = monthlyMetrics.metrics.find(metric => metric.month === currentMonth);
  if (!currentMetric) {
    currentMetric = { month: currentMonth };
    monthlyMetrics.metrics.push(currentMetric);
  }

  Object.assign(currentMetric, {
    timestamp: now.toISOString(),
    totalDownloads: totalDownloads.toLocaleString('en-US'),
    totalDownloadsExact: totalDownloads,
    overallRating,
    numberOfApps: appCount,
    totalReviews,
    monthOverMonthDownloadChange,
    monthOverMonthRatingChange
  });

  if (totalDownloads >= monthlyMetrics.targetMilestone) {
    monthlyMetrics.targetMilestone += (Math.floor((totalDownloads - monthlyMetrics.targetMilestone) / 100000) + 1) * 100000;
    console.log(`🎉 Milestone reached! New target: ${monthlyMetrics.targetMilestone.toLocaleString('en-US')} downloads`);
  }

  monthlyMetrics.lastUpdated = now.toISOString();
  monthlyMetrics.metrics.sort((a, b) => a.month.localeCompare(b.month));
  return monthlyMetrics;
}

function calculateMetrics() {
  const playMetadata = readJson(playMetadataPath);
  const monthlyMetrics = readJson(monthlyMetricsPath, { optional: true });
  return calculateMetricsData(playMetadata, monthlyMetrics);
}

async function main() {
  try {
    const updatedMetrics = calculateMetrics();
    writeJson(monthlyMetricsPath, updatedMetrics);

    const latestMetric = updatedMetrics.metrics[updatedMetrics.metrics.length - 1];
    console.log(`✅ Monthly metrics updated for ${latestMetric.month}`);
    console.log(`  Total Downloads: ${latestMetric.totalDownloads}`);
    console.log(`  Overall Rating: ${latestMetric.overallRating.toFixed(1)}/5.0`);
    console.log(`  Apps: ${latestMetric.numberOfApps}`);
    console.log(`  Reviews: ${latestMetric.totalReviews}`);
    if (latestMetric.monthOverMonthDownloadChange !== null) {
      console.log(`  Monthly Download Change: ${latestMetric.monthOverMonthDownloadChange}%`);
    }
    if (latestMetric.monthOverMonthRatingChange !== null) {
      console.log(`  Monthly Rating Change: ${latestMetric.monthOverMonthRatingChange}`);
    }
  } catch (error) {
    console.error('Error updating monthly metrics:', error.message);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { calculateAppMetrics, calculateMetricsData, parseCount, parseDownloadCount };
