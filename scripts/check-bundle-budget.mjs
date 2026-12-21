/**
 * Post-build bundle guard for the home path.
 *
 * Fails CI when:
 * - a vendor-three chunk is part of the initial module graph
 * - the main index-*.js entry exceeds the fixed budget
 * - a project case-study body is inlined back into the entry chunk
 *
 * Run after `npm run build` from the repo root.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DIST = path.resolve(process.cwd(), 'dist');
const INDEX_HTML = path.join(DIST, 'index.html');
const MAX_ENTRY_BYTES = 285_000;
const THREE_CONTENT_MARKERS = [
  'WebGLRenderer',
  'PerspectiveCamera',
  'BufferGeometry',
  'node_modules/three',
  'node_modules/vanta',
];
const PROJECT_BODY_MARKERS = [
  { slug: 'friday', marker: 'FRIDAY is a generative immersive visualization engine' },
  { slug: 'sentinel', marker: 'Sentinel is an autonomous competitive intelligence platform' },
  { slug: 'midsphere', marker: 'MidSphere is an autonomous context circuit-breaker engine' },
];

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

function normalizeAsset(url) {
  return path.posix.normalize(url.replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '').split('?')[0]);
}

if (!fs.existsSync(INDEX_HTML)) {
  fail('dist/index.html is missing. Run npm run build before the bundle check.');
}

const html = fs.readFileSync(INDEX_HTML, 'utf8');
const initialAssets = new Set();

for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) {
  if (!/\btype="module"/i.test(tag)) continue;
  const src = tag.match(/\bsrc="([^"]+)"/i)?.[1];
  if (src) initialAssets.add(normalizeAsset(src));
}

for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
  const rel = tag.match(/\brel="([^"]+)"/i)?.[1]?.toLowerCase();
  const as = tag.match(/\bas="([^"]+)"/i)?.[1]?.toLowerCase();
  if (rel !== 'modulepreload' && !(rel === 'preload' && as === 'script')) continue;
  const href = tag.match(/\bhref="([^"]+)"/i)?.[1];
  if (href) initialAssets.add(normalizeAsset(href));
}

if (initialAssets.size === 0) {
  fail('dist/index.html has no initial module scripts or modulepreload links.');
}

const visited = new Map();
const queue = [...initialAssets];

while (queue.length > 0) {
  const asset = queue.shift();
  if (visited.has(asset)) continue;

  if (/vendor-three/i.test(asset)) {
    fail(`vendor-three is in the initial chunk graph: ${asset}`);
  }

  const file = path.join(DIST, asset);
  if (!fs.existsSync(file)) {
    fail(`initial asset is missing from dist: ${asset}`);
  }

  const source = fs.readFileSync(file, 'utf8');
  visited.set(asset, source);

  for (const match of source.matchAll(/\bfrom\s*["'](\.\/[^"']+\.js)["']/g)) {
    queue.push(path.posix.normalize(path.posix.join(path.posix.dirname(asset), match[1])));
  }
  for (const match of source.matchAll(/\bimport\s*["'](\.\/[^"']+\.js)["']/g)) {
    queue.push(path.posix.normalize(path.posix.join(path.posix.dirname(asset), match[1])));
  }
}

const entryAsset = [...initialAssets].find((asset) => /(^|\/)index-[^/]+\.js$/.test(asset));
if (!entryAsset) {
  fail('Could not identify the main index-*.js entry chunk in dist/index.html.');
}

const entrySource = visited.get(entryAsset);
const entryBytes = Buffer.byteLength(entrySource, 'utf8');
const gzipBytes = zlib.gzipSync(entrySource).length;

if (entryBytes > MAX_ENTRY_BYTES) {
  fail(
    `main entry ${entryAsset} is ${entryBytes} bytes, over the ${MAX_ENTRY_BYTES} byte budget.`,
  );
}

for (const [asset, source] of visited) {
  for (const marker of THREE_CONTENT_MARKERS) {
    if (source.includes(marker)) {
      fail(`Three/Vanta runtime code (${marker}) leaked into the initial chunk graph: ${asset}`);
    }
  }
  for (const { slug, marker } of PROJECT_BODY_MARKERS) {
    if (source.includes(marker)) {
      fail(`project case-study body (${slug}) is inlined into the initial chunk graph: ${asset}`);
    }
  }
}

console.log(
  `bundle check passed: ${entryAsset} ${(entryBytes / 1000).toFixed(2)} kB ` +
    `(gzip ${(gzipBytes / 1000).toFixed(2)} kB, budget ${(MAX_ENTRY_BYTES / 1000).toFixed(2)} kB), ` +
    `${visited.size} initial chunks, no vendor-three, project bodies lazy`,
);
