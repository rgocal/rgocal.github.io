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

async function fetchText(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9'
    },
    signal: controller.signal
  });
  clearTimeout(timeout);
  if (!response.ok) throw new Error(`Request failed: ${response.status}`);
  return response.text();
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
    const match = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']*)["']`, 'i'));
    return match ? match[1].replace(/\s+/g, ' ').trim() : '';
  };

  const jsonLd = parseJsonLd(html);

  const description = (jsonLd && jsonLd.description) || metaValue('og:description') || metaValue('description') || '';
  const image = (jsonLd && jsonLd.image) || metaValue('og:image') || '';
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
  // 1) Play Store AF_initDataCallback tuple: ["100+",100,142,"100+"]
  let downloads = '';
  let downloadsExact = '';
  const tupleMatch = html.match(/\["(\d+(?:[.,]\d+)*\s*[KMB]?\+)"\s*,\s*\d+\s*,\s*(\d+)\s*,\s*"\1"\]/i);
  if (tupleMatch) {
    downloads = tupleMatch[1].trim();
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
    if (jsonLd.aggregateRating.ratingValue != null) {
      rating = String(parseFloat(Number(jsonLd.aggregateRating.ratingValue).toFixed(2)));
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

async function main() {
  const projects = readJson(projectsPath);
  const sections = Object.values(projects || {});
  const published = sections.find((section) => Array.isArray(section));
  const appEntries = (published || []).filter((item) => item && item.packageName);

  const metadata = {};
  for (const entry of appEntries) {
    const packageName = entry.packageName;
    const url = `https://play.google.com/store/apps/details?id=${encodeURIComponent(packageName)}&hl=en&gl=US`;
    try {
      const html = await fetchText(url);
      const details = extractMetadata(html);
      metadata[packageName] = {
        ...details,
        url
      };
    } catch (error) {
      metadata[packageName] = {
        description: entry.description || '',
        downloads: entry.downloads || '',
        downloadsExact: entry.downloadsExact || '',
        image: entry.screenshot || entry.image || '',
        noOfUsersRated: entry.noOfUsersRated || '',
        rating: entry.rating || '',
        screenshots: entry.screenshots || [],
        title: entry.label || '',
        url
      };
    }
  }

  writeJson(outputPath, metadata);
  console.log(`Wrote ${Object.keys(metadata).length} Play metadata entries to ${path.relative(repoRoot, outputPath)}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});