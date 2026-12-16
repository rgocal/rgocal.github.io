const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const projectsPath = path.join(repoRoot, 'projects.json');
const outputPath = path.join(repoRoot, 'play-metadata.json');

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n');
}

async function fetchText(url, { timeoutMs = 20000, fetchImpl = fetch } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9'
      },
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`Request failed: ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timeout);
  }
}

function parseJsonLd(html) {
  const ldMatches = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const match of ldMatches) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (parsed && (parsed['@type'] === 'SoftwareApplication' || parsed.aggregateRating)) {
        return parsed;
      }
    } catch (_) {
      // Ignore non-JSON-LD or malformed blocks
    }
  }
  return null;
}

function extractMetadata(html) {
  const metaValue = (property) => {
    for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
      const attributes = {};
      for (const attribute of match[0].matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
        attributes[attribute[1].toLowerCase()] = attribute[2] ?? attribute[3] ?? attribute[4] ?? '';
      }
      const names = [attributes.property, attributes.name];
      if (names.some((name) => name && name.toLowerCase() === property.toLowerCase())) {
        return (attributes.content || '').replace(/\s+/g, ' ').trim();
      }
    }
    return '';
  };

  const jsonLd = parseJsonLd(html);

  const description = (jsonLd && jsonLd.description) || metaValue('og:description') || metaValue('description') || '';
  const image = normalizeImage((jsonLd && jsonLd.image) || metaValue('og:image'));
  const title = metaValue('og:title') || (jsonLd && jsonLd.name) || '';

  // Extract screenshots (excluding tiny UI badges like w48-h16)
  const screenshots = [];
  const imageMatches = html.match(/https?:\/\/play-lh\.googleusercontent\.com\/[^\s"'<>]+(?:=w(\d+)-h(\d+)(?:-rw)?)/gi) || [];
  imageMatches.forEach((raw) => {
    const normalized = raw.replace(/&amp;/g, '&');
    const dimMatch = normalized.match(/=w(\d+)-h(\d+)/i);
    const width = dimMatch ? parseInt(dimMatch[1], 10) : 0;
    if (width >= 200 && !screenshots.includes(normalized)) {
      screenshots.push(normalized);
    }
  });

  // Extract downloads:
  // 1) Play Store AF_initDataCallback tuple: ["10,000+",10000,38418,"10K+"]
  let downloads = '';
  let downloadsExact = '';
  const tupleMatch = html.match(/\["(\d+(?:[.,]\d+)*\s*[KMB]?\+)"\s*,\s*\d+\s*,\s*(\d+)\s*,\s*"(\d+(?:[.,]\d+)*\s*[KMB]?\+)"\]/i);
  if (tupleMatch) {
    downloads = tupleMatch[3].trim();
    downloadsExact = tupleMatch[2];
  } else {
    // 2) Visible DOM badge right before "Downloads"
    const domDownloadsMatch = html.match(/>(\d+(?:[.,]\d+)*\s*[KMB]?\+)<\/div>\s*<div[^>]*>Downloads<\/div>/i);
    if (domDownloadsMatch) {
      downloads = domDownloadsMatch[1].trim();
    }
  }

  // Extract rating & review count from structured JSON-LD
  let rating = '';
  let noOfUsersRated = '';
  if (jsonLd && jsonLd.aggregateRating) {
    const rawRating = jsonLd.aggregateRating.ratingValue;
    if ((typeof rawRating === 'string' && rawRating.trim() !== '') || typeof rawRating === 'number') {
      const numericRating = Number(rawRating);
      if (Number.isFinite(numericRating) && numericRating > 0 && numericRating <= 5) {
        rating = String(numericRating);
      }
    }
    if (jsonLd.aggregateRating.ratingCount != null) {
      noOfUsersRated = String(jsonLd.aggregateRating.ratingCount);
    }
  }

  return {
    description,
    downloads,
    downloadsExact,
    image: image || screenshots[0] || '',
    noOfUsersRated,
    rating,
    screenshots,
    title,
    url: ''
  };
}

function normalizeImage(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(normalizeImage).find(Boolean) || '';
  if (value && typeof value === 'object') {
    return normalizeImage(value.url || value.contentUrl);
  }
  return '';
}

function fallbackMetadata(entry, url, previous = {}) {
  previous = previous && typeof previous === 'object' ? previous : {};
  const projectScreenshots = Array.isArray(entry.screenshot) ? entry.screenshot : [entry.screenshot];
  const projectScreenshotList = (Array.isArray(entry.screenshots) && entry.screenshots.length)
    ? entry.screenshots
    : projectScreenshots;
  const previousScreenshots = Array.isArray(previous.screenshots) ? previous.screenshots : [];
  const screenshots = (projectScreenshotList.length ? projectScreenshotList : previousScreenshots)
    .filter((screenshot) => typeof screenshot === 'string' && screenshot);
  const image = normalizeImage(entry.image) || normalizeImage(entry.screenshot) || normalizeImage(previous.image) || screenshots[0] || '';

  return {
    description: entry.description || previous.description || '',
    downloads: entry.downloads || previous.downloads || '',
    downloadsExact: entry.downloadsExact ?? (entry.downloads ? '' : previous.downloadsExact ?? ''),
    image,
    noOfUsersRated: entry.noOfUsersRated ?? previous.noOfUsersRated ?? '',
    rating: entry.rating || previous.rating || '',
    screenshots,
    title: entry.label || previous.title || '',
    url
  };
}

function mergeMetadata(details, fallback, url) {
  return {
    description: details.description || fallback.description,
    downloads: details.downloads || fallback.downloads,
    downloadsExact: details.downloads ? details.downloadsExact : fallback.downloadsExact,
    image: normalizeImage(details.image) || fallback.image,
    noOfUsersRated: details.noOfUsersRated || fallback.noOfUsersRated,
    rating: details.rating || fallback.rating,
    screenshots: details.screenshots.length ? details.screenshots : fallback.screenshots,
    title: details.title || fallback.title,
    url
  };
}

async function main() {
  const projects = readJson(projectsPath);
  let existingMetadata = {};
  try {
    existingMetadata = readJson(outputPath) || {};
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const sections = Object.values(projects || {});
  const published = sections.find((section) => Array.isArray(section));
  const appEntries = (published || []).filter((item) => item && item.packageName);

  const metadata = {};
  for (const entry of appEntries) {
    const packageName = entry.packageName;
    const url = `https://play.google.com/store/apps/details?id=${encodeURIComponent(packageName)}&hl=en&gl=US`;
    const fallback = fallbackMetadata(entry, url, existingMetadata[packageName]);
    try {
      const html = await fetchText(url);
      const details = extractMetadata(html);
      metadata[packageName] = mergeMetadata(details, fallback, url);
    } catch (error) {
      console.warn(`Failed to fetch Play metadata for ${packageName}: ${error.message}`);
      metadata[packageName] = fallback;
    }
  }

  writeJson(outputPath, metadata);
  console.log(`Wrote ${Object.keys(metadata).length} Play metadata entries to ${path.relative(repoRoot, outputPath)}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { extractMetadata, fallbackMetadata, fetchText, mergeMetadata };
