const assert = require('node:assert/strict');
const test = require('node:test');

const { extractMetadata, fallbackMetadata, fetchText, mergeMetadata } = require('./generate-play-metadata');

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
