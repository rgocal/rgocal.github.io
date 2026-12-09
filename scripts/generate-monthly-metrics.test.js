const assert = require('node:assert/strict');
const test = require('node:test');

const { calculateAppMetrics, calculateMetricsData, parseCount } = require('./generate-monthly-metrics');

test('calculates the portfolio rating weighted by each app review count', () => {
  const metrics = calculateAppMetrics({
    appA: { rating: '4.9', noOfUsersRated: '500' },
    appB: { rating: '4.5', noOfUsersRated: '50' }
  });

  assert.equal(metrics.overallRating, 4.9);
  assert.equal(metrics.totalReviews, 550);
});

test('uses a weight of one for missing review counts and ignores null ratings', () => {
  const metrics = calculateAppMetrics({
    appA: { rating: '4', noOfUsersRated: null },
    appB: { rating: '5', noOfUsersRated: '1' },
    appC: { rating: null, noOfUsersRated: '300' },
    appD: null
  });

  assert.equal(metrics.overallRating, 4.5);
  assert.equal(metrics.totalReviews, 301);
});

test('clamps a calculated rating and leaves it at zero when no rating is available', () => {
  assert.equal(calculateAppMetrics({ app: { rating: '0.5' } }).overallRating, 1);
  assert.equal(calculateAppMetrics({ app: { rating: null } }).overallRating, 0);
});

test('does not report a rating change when the current rating is missing', () => {
  const metrics = calculateMetricsData({
    app: { rating: null, noOfUsersRated: null }
  }, {
    targetMilestone: 100000,
    metrics: [{ month: '2026-02', totalDownloadsExact: 100, overallRating: 4 }]
  }, new Date('2026-03-01T00:00:00.000Z'));

  assert.equal(metrics.metrics.at(-1).overallRating, 0);
  assert.equal(metrics.metrics.at(-1).monthOverMonthRatingChange, null);
});

test('ignores null history entries and compares against the previous calendar month', () => {
  const monthlyMetrics = calculateMetricsData({
    app: { downloads: '10+', rating: '4.5', noOfUsersRated: null }
  }, {
    targetMilestone: 100000,
    metrics: [
      null,
      { month: '2025-12', totalDownloadsExact: 10, overallRating: 3 },
      { month: '2026-02', totalDownloadsExact: 100, overallRating: 4 },
      { month: 'invalid-month', totalDownloadsExact: 10, overallRating: 3 }
    ]
  }, new Date('2026-03-01T00:00:00.000Z'));

  const currentMetric = monthlyMetrics.metrics.find(metric => metric.month === '2026-03');
  assert.equal(currentMetric.totalDownloadsExact, 10);
  assert.equal(currentMetric.monthOverMonthDownloadChange, '-90.00');
  assert.equal(currentMetric.monthOverMonthRatingChange, '0.50');
  assert.equal(currentMetric.totalReviews, 0);
  assert.equal(monthlyMetrics.metrics.at(-1), currentMetric);
});

test('rejects malformed counts instead of partially parsing them', () => {
  assert.equal(parseCount(null), null);
  assert.equal(parseCount('12 reviews'), null);
  assert.equal(parseCount('1.2K+'), 1200);
  assert.equal(parseCount('1,234'), 1234);
  assert.equal(parseCount('50,000,000+'), 50000000);
  assert.equal(parseCount(92847425), 92847425);
  assert.equal(parseCount('6,378,805'), 6378805);
  assert.equal(parseCount('6,37,8805'), null);
});

test('does not give a zero-review app the missing-count fallback weight', () => {
  const metrics = calculateAppMetrics({
    zeroReviews: { rating: '1', noOfUsersRated: 0 },
    rated: { rating: '5', noOfUsersRated: 1 }
  });
  assert.equal(metrics.overallRating, 5);
});
