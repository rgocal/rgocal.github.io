const assert = require('node:assert/strict');
const test = require('node:test');

const { extractMetadata, fallbackMetadata, fetchText, mergeMetadata } = require('./generate-play-metadata');
const { calculateAppMetrics, calculateMetricsData } = require('./generate-monthly-metrics');

test('extracts large Play values and calculates portfolio metrics from them', () => {
  const html = `<script type="application/ld+json">
    {"@type":"SoftwareApplication","aggregateRating":{"ratingValue":"4.7","ratingCount":"6,378,805"}}
    </script><script>["50,000,000+",50000000,92847425,"50,000,000+"]</script>`;
  const app = extractMetadata(html);

  assert.equal(app.downloads, '50,000,000+');
  assert.equal(app.downloadsExact, '92847425');
  assert.equal(app.rating, '4.7');
  assert.equal(app.noOfUsersRated, '6,378,805');
  assert.deepEqual(calculateAppMetrics({ app: { ...app, downloadsExact: 92847425 } }), {
    appCount: 1,
    overallRating: 4.7,
    totalDownloads: 92847425,
    totalReviews: 6378805
  });

  const metrics = calculateMetricsData({
    app,
    other: { downloadsExact: 100, rating: '1.0', noOfUsersRated: '6,000,000' }
  }, undefined, new Date('2026-03-01T00:00:00.000Z'));
  const current = metrics.metrics[0];
  assert.equal(current.totalDownloads, '92,847,525');
  assert.equal(current.totalDownloadsExact, 92847525);
  assert.equal(current.totalReviews, 12378805);
  assert.equal(current.overallRating, 2.9);
  assert.equal(metrics.targetMilestone, 92900000);
});

test('extracts exact downloads when Play Store tuple abbreviates the fourth element', () => {
  const html = `<script>["10,000+",10000,38418,"10K+"]</script>`;
  const app = extractMetadata(html);
  assert.equal(app.downloads, '10K+');
  assert.equal(app.downloadsExact, '38418');
});

test('does not pair a newly scraped badge with an old exact download count', () => {
  const fallback = fallbackMetadata({}, '', { downloads: '10K+', downloadsExact: '12000' });
  const details = extractMetadata('<div>50,000,000+</div><div>Downloads</div>');
  const merged = mergeMetadata(details, fallback, '');

  assert.equal(merged.downloads, '50,000,000+');
  assert.equal(merged.downloadsExact, '');
  const metric = calculateMetricsData({ app: merged }, undefined, new Date('2026-03-01T00:00:00.000Z')).metrics[0];
  assert.equal(metric.totalDownloadsExact, 50000000);
  assert.equal(fallbackMetadata({ downloads: '50,000,000+' }, '', {
    downloads: '10K+', downloadsExact: '12000'
  }).downloadsExact, '');
  assert.equal(mergeMetadata(extractMetadata('<html></html>'), fallback, '').downloadsExact, '12000');
});

test('preserves rating precision and rejects malformed numeric ratings', () => {
  const html = (rating) => `<script type="application/ld+json">${JSON.stringify({
    '@type': 'SoftwareApplication',
    aggregateRating: { ratingValue: rating }
  })}</script>`;
  assert.equal(extractMetadata(html('4.744')).rating, '4.744');
  assert.equal(extractMetadata(html('not a rating')).rating, '');
});

test('extracts meta content regardless of attribute order', () => {
  const metadata = extractMetadata(
    '<meta content="Example title" property="og:title"><meta content="Example description" name="description">'
  );

  assert.equal(metadata.title, 'Example title');
  assert.equal(metadata.description, 'Example description');
});

test('normalizes project screenshot arrays into image and screenshots fields', () => {
  const screenshot = 'https://example.com/screenshot.png';
  const fallback = fallbackMetadata({ label: 'Example app', screenshot: [screenshot] }, 'https://example.com/app');

  assert.equal(fallback.image, screenshot);
  assert.deepEqual(fallback.screenshots, [screenshot]);
});

test('uses project fallback values when a successful response has no recognized metadata', () => {
  const url = 'https://example.com/app';
  const fallback = fallbackMetadata({
    description: 'Project description',
    label: 'Example app',
    screenshot: ['https://example.com/screenshot.png']
  }, url, {
    downloads: '1K+',
    rating: '4.5',
    noOfUsersRated: '42'
  });
  const metadata = mergeMetadata(extractMetadata('<html></html>'), fallback, url);

  assert.equal(metadata.description, 'Project description');
  assert.equal(metadata.title, 'Example app');
  assert.equal(metadata.image, 'https://example.com/screenshot.png');
  assert.equal(metadata.downloads, '1K+');
  assert.equal(metadata.rating, '4.5');
  assert.equal(metadata.noOfUsersRated, '42');
  assert.deepEqual(metadata.screenshots, ['https://example.com/screenshot.png']);
});

test('keeps the timeout active while reading the response body', async () => {
  const fetchImpl = async (_url, { signal }) => ({
    ok: true,
    text: () => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('body read aborted')), { once: true });
    })
  });

  await assert.rejects(
    fetchText('https://example.com/app', { timeoutMs: 10, fetchImpl }),
    /body read aborted/
  );
});
