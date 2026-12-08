const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const playMetadataPath = path.join(repoRoot, 'play-metadata.json');
const monthlyMetricsPath = path.join(repoRoot, 'monthly-metrics.json');

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    console.warn(`Warning: Could not read ${filePath}`, error.message);
    return null;
  }
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n');
}

function parseDownloadCount(downloadStr) {
  if (!downloadStr) return 0;
  if (typeof downloadStr === 'number') return downloadStr;

  const str = downloadStr.toString().trim().toUpperCase();
  const multipliers = { 'K': 1000, 'M': 1000000, 'B': 1000000000 };

  // Extract number and suffix
  const match = str.match(/^([\d.]+)\s*([KMB])\+?$/);
  if (match) {
    const num = parseFloat(match[1]);
    const suffix = match[2];
    return Math.floor(num * multipliers[suffix]);
  }

  // Try parsing as plain number
  const plainNum = parseInt(str.replace(/[.,]/g, ''), 10);
  return isNaN(plainNum) ? 0 : plainNum;
}

function calculateMetrics() {
  const playMetadata = readJson(playMetadataPath);
  const monthlyMetrics = readJson(monthlyMetricsPath);

  if (!playMetadata || !monthlyMetrics) {
    throw new Error('Missing required data files');
  }

  // Calculate totals
  let totalDownloads = 0;
  let totalRating = 0;
  let appCount = 0;
  let totalReviews = 0;

  Object.values(playMetadata).forEach(app => {
    if (!app) return;

    // Parse downloads
    const downloads = app.downloadsExact ? parseInt(app.downloadsExact, 10) : parseDownloadCount(app.downloads);
    totalDownloads += isNaN(downloads) ? 0 : downloads;

    // Calculate simple average rating (all ratings equally weighted)
    if (app.rating) {
      const rating = parseFloat(app.rating);
      if (!isNaN(rating)) {
        totalRating += rating;
      }
    }

    totalReviews += (app.noOfUsersRated ? parseDownloadCount(app.noOfUsersRated) : 0);
    appCount++;
  });

  const overallRating = appCount > 0 ? (totalRating / appCount).toFixed(1) : 0;

  // Get current month
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  // Check if this month already exists
  let currentMetric = monthlyMetrics.metrics.find(m => m.month === currentMonth);

  if (!currentMetric) {
    // Calculate month-over-month changes
    let monthOverMonthDownloadChange = null;
    let monthOverMonthRatingChange = null;

    if (monthlyMetrics.metrics.length > 0) {
      const lastMetric = monthlyMetrics.metrics[monthlyMetrics.metrics.length - 1];

      if (lastMetric.totalDownloadsExact > 0) {
        const downloadDiff = totalDownloads - lastMetric.totalDownloadsExact;
        monthOverMonthDownloadChange = ((downloadDiff / lastMetric.totalDownloadsExact) * 100).toFixed(2);
      }

      if (lastMetric.overallRating > 0) {
        const ratingDiff = parseFloat(overallRating) - lastMetric.overallRating;
        monthOverMonthRatingChange = (ratingDiff).toFixed(2);
      }
    }

    currentMetric = {
      month: currentMonth,
      timestamp: now.toISOString(),
      totalDownloads: totalDownloads.toLocaleString(),
      totalDownloadsExact: totalDownloads,
      overallRating: parseFloat(overallRating),
      numberOfApps: appCount,
      totalReviews: totalReviews,
      monthOverMonthDownloadChange: monthOverMonthDownloadChange,
      monthOverMonthRatingChange: monthOverMonthRatingChange
    };

    monthlyMetrics.metrics.push(currentMetric);
  } else {
    // Update existing month
    currentMetric.totalDownloads = totalDownloads.toLocaleString();
    currentMetric.totalDownloadsExact = totalDownloads;
    currentMetric.overallRating = parseFloat(overallRating);
    currentMetric.numberOfApps = appCount;
    currentMetric.totalReviews = totalReviews;
    currentMetric.timestamp = now.toISOString();
  }

  // Check if milestone was reached and bump it
  if (totalDownloads >= monthlyMetrics.targetMilestone) {
    monthlyMetrics.targetMilestone += 100000;
    console.log(`🎉 Milestone reached! New target: ${monthlyMetrics.targetMilestone.toLocaleString()} downloads`);
  }

  monthlyMetrics.lastUpdated = now.toISOString();

  return monthlyMetrics;
}

async function main() {
  try {
    const updatedMetrics = calculateMetrics();
    writeJson(monthlyMetricsPath, updatedMetrics);

    const latestMetric = updatedMetrics.metrics[updatedMetrics.metrics.length - 1];
    console.log(`✅ Monthly metrics updated for ${latestMetric.month}`);
    console.log(`   Total Downloads: ${latestMetric.totalDownloads}`);
    console.log(`   Overall Rating: ${latestMetric.overallRating}/5.0`);
    console.log(`   Apps: ${latestMetric.numberOfApps}`);
    console.log(`   Reviews: ${latestMetric.totalReviews}`);
    if (latestMetric.monthOverMonthDownloadChange !== null) {
      console.log(`   Monthly Download Change: ${latestMetric.monthOverMonthDownloadChange}%`);
    }
    if (latestMetric.monthOverMonthRatingChange !== null) {
      console.log(`   Monthly Rating Change: ${latestMetric.monthOverMonthRatingChange}`);
    }
  } catch (error) {
    console.error('Error updating monthly metrics:', error.message);
    process.exit(1);
  }
}

main();
