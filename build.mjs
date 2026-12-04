#!/usr/bin/env node
// Builds the static site into _site/ from content/.
//
//   content/site.json                 name, description, site URL, contact page bio and links
//   content/albums/<slug>/index.json  one album: title, year, order, cover, photos, notes, layout
//   content/albums/<slug>/*.jpg       that album's photos (Decap CMS uploads them here)
//
// Output:
//   _site/index.html                  the sphere (cover + a few photos from every album)
//   _site/albums/<slug>/index.html    one page per album, grid arranged from its layout settings
//   _site/contact/index.html          bio, email and links, with a strip of album covers
//   _site/photos/<slug>/<file>.jpg    web-sized copies of every photo (1600 px)
//   _site/photos/<slug>/sm/<file>.jpg small copies (800 px) for the sphere and album grids
//   _site/admin/                      Decap CMS
//
// Usage: node build.mjs            (env: DECAP_OAUTH_URL, SITE_REPO, SITE_BRANCH)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(ROOT, '_site');
const CACHE = path.join(ROOT, '.cache', 'photos');
const ALBUMS = path.join(ROOT, 'content', 'albums');
const MAX_EDGE = 1600;          // longest side of the large web copies, in pixels
const SMALL_EDGE = 800;         // longest side of the small copies used in the sphere and album grids
const SPHERE_PER_ALBUM = 6;     // photos per album in the sphere, besides the cover, when none are chosen in the editor
const SPHERE_MAX = 100;         // default for "Maximum photos in sphere" (site settings)
const IMG_EXT = /\.(jpe?g|png|webp|avif|tiff?)$/i;

let sharp = null;
try { sharp = (await import('sharp')).default; } catch {
  console.warn('! sharp is not installed: photos are copied at full size. Run `npm install` to resize them.');
}

const read = f => fs.readFileSync(f, 'utf8');
// web-safe file name for a published copy: "IMG 2041.JPG" becomes "img-2041.jpg", so it works in URLs and srcset
const webName = f => path.basename(f).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+(?=\.)/g, '') || 'photo';
const taken = new Map();   // published path -> source file, so two names that clean up the same never overwrite each other
function webPath(dir, src) {
  let rel = `${dir}/${webName(src)}`, n = 2;
  while (taken.has(rel) && taken.get(rel) !== src) rel = `${dir}/${webName(src).replace(/(\.[^.]+)?$/, `-${n++}$1`)}`;
  taken.set(rel, src);
  return rel;
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const json = v => JSON.stringify(v).replace(/</g, '\\u003c');   // safe inside <script>
const fill = (tpl, vars) => tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));

// ---------- photos: resize once, remember the result by content hash ----------
fs.rmSync(OUT, { recursive: true, force: true });   // start clean so deleted albums disappear
fs.mkdirSync(CACHE, { recursive: true });
const DIMS_FILE = path.join(CACHE, 'dims.json');
const dims = fs.existsSync(DIMS_FILE) ? JSON.parse(read(DIMS_FILE)) : {};

async function resized(buf, src, edge, quality) {
  const hash = crypto.createHash('sha1').update(buf).digest('hex') + (sharp ? `-${edge}` : '-orig');
  const cached = path.join(CACHE, hash + (sharp ? '.jpg' : path.extname(src).toLowerCase()));
  if (!fs.existsSync(cached) || !dims[hash]) {
    if (sharp) {
      const info = await sharp(buf).rotate()   // honour camera orientation
        .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality, mozjpeg: true, progressive: true })
        .toFile(cached);
      dims[hash] = [info.width, info.height];
    } else {
      fs.copyFileSync(src, cached);
      dims[hash] = headerSize(buf) || [3, 2];
    }
  }
  return { cached, dims: dims[hash] };
}

// every photo gets two copies: a large one for viewing and a small one for the sphere and the album grid
async function webPhoto(src, destRel) {
  const buf = fs.readFileSync(src);
  const big = await resized(buf, src, MAX_EDGE, 82);
  const small = sharp ? await resized(buf, src, SMALL_EDGE, 76) : big;
  const ext = sharp ? '.jpg' : path.extname(src).toLowerCase();
  const rel = destRel.replace(/\.[^.]+$/, ext);
  const smRel = path.posix.join(path.posix.dirname(rel), 'sm', path.posix.basename(rel));
  for (const [from, to] of [[big.cached, rel], [small.cached, smRel]]) {
    fs.mkdirSync(path.dirname(path.join(OUT, to)), { recursive: true });
    fs.copyFileSync(from, path.join(OUT, to));
  }
  return { src: rel, sm: smRel, w: big.dims[0], h: big.dims[1], sw: small.dims[0] };
}

// width/height from a JPEG or PNG header, for builds without sharp
function headerSize(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1], len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + len;
    }
  }
  return null;
}

// ---------- grid layout: every album gets its own arrangement ----------
// Shape numbers refer to the row shapes in src/album.html (T). These pools are the ones the
// original nine albums used; a new album without its own layout gets one picked from its name.
const POOLS = [[15, 18, 14, 16, 9], [14, 19, 21, 17, 15], [17, 20, 15, 14, 4], [18, 16, 3, 15], [15, 18, 16],
  [20, 19, 16, 14], [16, 21, 15, 9, 13], [17, 15, 18, 7], [14, 4, 19, 21]];
const TITLES = [[1, 5, 1], [8, 12, 1], [1, 6, 1], [7, 12, 1], [1, 7, 1], [9, 12, 1]];
const strHash = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const num = (v, d) => (v === '' || v == null || isNaN(+v) ? d : +v);

function recipe(slug, L = {}) {
  const h = strHash(slug), pick = (arr, k) => arr[(h >>> k) % arr.length];
  const dt = pick(TITLES, 3);
  let t = [num(L.title_from, dt[0]), num(L.title_to, dt[1]), num(L.title_rows, dt[2])].map(Math.round);
  t[0] = Math.min(Math.max(t[0], 1), 12); t[1] = Math.min(Math.max(t[1], t[0]), 12); t[2] = Math.max(1, t[2]);
  if (t[0] > 1 && t[1] < 12) t[1] = 12;   // the title block must touch one edge so photos can sit beside it
  const shapes = (Array.isArray(L.shapes) ? L.shapes : []).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 21);
  return {
    t,
    seed: Math.max(1, Math.round(num(L.seed, (h % 97) + 1))),
    pool: shapes.length ? shapes : pick(POOLS, 7),
    gap: Math.max(0, num(L.spacing, pick([10, 12, 14, 16, 18, 20, 22, 28], 11))),
    jit: Math.max(0, num(L.jitter, pick([0, 4, 6, 8, 10, 12, 16], 13))),
  };
}

// ---------- read content ----------
const site = JSON.parse(read(path.join(ROOT, 'content', 'site.json')));
const name = site.name || 'Alexei Chachkov';
const repo = process.env.SITE_REPO || process.env.GITHUB_REPOSITORY || 'OWNER/REPO';
// without a site address in the settings, use the GitHub Pages address of this repository
const pagesUrl = (() => { const [o, r] = repo.toLowerCase().split('/');
  return o === 'owner' ? '' : r === `${o}.github.io` ? `https://${o}.github.io` : `https://${o}.github.io/${r}`; })();
const siteUrl = (site.site_url || pagesUrl).replace(/\/+$/, '');

const albums = [];
for (const slug of fs.readdirSync(ALBUMS).sort()) {
  const dir = path.join(ALBUMS, slug), file = path.join(dir, 'index.json');
  if (!fs.existsSync(file)) continue;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) { console.warn(`! skipped album folder "${slug}": use lowercase letters, digits and dashes`); continue; }
  const a = JSON.parse(read(file));
  if (a.hidden) { console.log(`- ${slug} (hidden)`); continue; }
  // photos: the ordered list from the CMS; if it is empty, every image in the folder by file name
  let list = (a.photos || []).map(p => (typeof p === 'string' ? { image: p } : p)).filter(p => p && p.image);
  if (!list.length) list = fs.readdirSync(dir).filter(f => IMG_EXT.test(f) && f !== path.basename(a.cover || ''))
    .sort((x, y) => x.localeCompare(y, undefined, { numeric: true })).map(image => ({ image }));
  const photos = [];
  for (const p of list) {
    const f = path.join(dir, path.basename(p.image));
    if (!fs.existsSync(f)) { console.warn(`! ${slug}: missing photo ${p.image}`); continue; }
    // one unreadable photo (an iPhone HEIC, a half-finished upload) must not stop the whole site from updating
    try { photos.push({ ...(await webPhoto(f, webPath(`photos/${slug}`, f))), alt: p.alt || '', sphere: !!p.sphere, isCover: !!p.cover, file: path.basename(p.image) }); }
    catch (e) { console.warn(`! ${slug}: could not read ${p.image}, left out (${e.message.split('\n')[0]}). Upload it as a JPEG or PNG.`); }
  }
  if (!photos.length) { console.warn(`! ${slug}: no photos yet, left out`); continue; }
  // the cover: the photo marked "Album cover" in the editor; else the album's older separate cover image; else the first photo
  const marked = photos.find(p => p.isCover);
  const coverFile = !marked && a.cover && path.join(dir, path.basename(a.cover));
  let cover = marked || photos[0];
  if (coverFile && fs.existsSync(coverFile)) {
    try { cover = await webPhoto(coverFile, webPath(`photos/${slug}`, '_cover-' + path.basename(a.cover))); }
    catch (e) { console.warn(`! ${slug}: could not read cover ${a.cover}, using the first photo instead`); }
  }
  albums.push({ slug, title: a.title || slug, year: String(a.year ?? ''), order: num(a.order, 0),
    coverName: marked ? marked.file : path.basename(a.cover || ''), sphereSet: list.some(p => 'sphere' in p), notes: (a.notes || '').trim(), notesHeading: a.notes_heading || 'Notes', photos, cover, recipe: recipe(slug, a.layout) });
}
albums.sort((x, y) => x.order - y.order || (+y.year || 0) - (+x.year || 0) || x.title.localeCompare(y.title));
if (!albums.length) throw new Error('No albums with photos in content/albums');

// ---------- write pages ----------
fs.mkdirSync(OUT, { recursive: true });
const head = (title, desc, img, rel) => [
  `<title>${esc(title)}</title>`,
  `<meta name="description" content="${esc(desc)}">`,
  `<meta property="og:title" content="${esc(title)}">`,
  `<meta property="og:description" content="${esc(desc)}">`,
  siteUrl ? `<meta property="og:image" content="${esc(siteUrl + '/' + img)}">` : '',
  `<meta name="twitter:card" content="summary_large_image">`,
  `<link rel="icon" href="${rel}favicon.svg" type="image/svg+xml">`,
].filter(Boolean).join('\n');

// sphere: each album's cover plus its sphere photos. Those are the photos ticked "On the sphere" in the editor,
// or, in an album where no switch has ever been touched, a few spread evenly through it. Over the maximum, every album keeps its cover
// and the remaining places are dealt out one per album in turn, so no album crowds out the others.
const spread = (list, k) => [...Array(Math.min(k, list.length))].map((_, j) => list[Math.floor((j + 0.5) * list.length / Math.min(k, list.length))]);
const sphereMax = Math.max(1, Math.round(num(site.sphere_max, SPHERE_MAX)));
const picks = albums.map(a => {
  const rest = a.photos.filter(p => p !== a.cover && p.file !== a.coverName);   // the cover is already on
  // once any photo in the album has been switched on or off in the editor, the switches decide exactly
  // (all off = only the cover); an album nobody has touched gets a few photos spread through it
  return a.sphereSet ? rest.filter(p => p.sphere) : spread(rest, SPHERE_PER_ALBUM);
});
const covers = Math.min(albums.length, sphereMax), quota = albums.map(() => 0);
for (let left = sphereMax - covers, more = true; left > 0 && more;) {
  more = false;
  for (let i = 0; i < covers && left > 0; i++) if (quota[i] < picks[i].length) { quota[i]++; left--; more = true; }
}
const PH = [];
albums.slice(0, covers).forEach((a, i) => {
  PH.push([a.slug, a.cover.sm, a.cover.w, a.cover.h, a.cover.src]);
  for (const p of spread(picks[i], quota[i])) PH.push([a.slug, p.sm, p.w, p.h, p.src]);
});
console.log(`sphere: ${PH.length} photos (maximum ${sphereMax})`);
const S = Object.fromEntries(albums.map(a => [a.slug, [a.title, a.year]]));
const ALBUM = Object.fromEntries(albums.map(a => [a.slug, `albums/${a.slug}/`]));
const LOADER = fill(read(path.join(ROOT, 'src', 'loader.html')), { NAME: esc(name) });
fs.writeFileSync(path.join(OUT, 'index.html'), fill(read(path.join(ROOT, 'src', 'home.html')), {
  LOADER,
  HEAD: head(name, site.description || `Photographs by ${name}`, albums[0].cover.src, ''),
  NAME: esc(name),
  FIRST_TITLE: esc(albums[0].title), FIRST_YEAR: esc(albums[0].year),
  INDEX: albums.map(a => `<li><a href="albums/${a.slug}/">${esc(a.title)}</a> ${esc(a.year)}</li>`).join(''),
  DATA: json({ ALBUM, S, PH }),
}));

const albumTpl = read(path.join(ROOT, 'src', 'album.html'));
albums.forEach((a, i) => {
  const prev = albums[(i - 1 + albums.length) % albums.length], next = albums[(i + 1) % albums.length];
  const links = albums.length > 1
    ? `<a href="../${prev.slug}/">&larr; ${esc(prev.title)}</a><a href="../${next.slug}/">${esc(next.title)} &rarr;</a>` : '';
  const notes = a.notes ? `<details class="thanks"><summary>${esc(a.notesHeading)}</summary>${
    a.notes.split(/\n\s*\n/).map(p => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('')}</details>` : '';
  const dir = path.join(OUT, 'albums', a.slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), fill(albumTpl, {
    LOADER,
    HEAD: head(`${a.title} · ${name}`, `${a.title}${a.year ? ', ' + a.year : ''}. Photographs by ${name}.`, a.cover.src, '../../'),
    NAME: esc(name),
    TITLE: esc(a.title), YEAR: esc(a.year), COUNT: String(a.photos.length).padStart(2, '0'),
    NOTE: notes, LINKS: links,
    DATA: json({ TITLE: a.title, R: a.recipe, P: a.photos.map(p => ['../../' + p.src, p.w, p.h, p.alt, '../../' + p.sm, p.sw]) }),
  }));
  console.log(`✓ ${a.slug}: ${a.photos.length} photos`);
});

// contact page
const linkRows = list => (list || []).filter(l => l && l.label && l.url).map(l =>
  `    <li><a class="row" href="${esc(l.url)}" target="_blank" rel="noopener"><span class="l">${esc(l.label)}</span>` +
  `<span class="h">${esc(l.handle || '')}</span><span class="ar" aria-hidden="true">&#8599;</span></a></li>`).join('\n');
const email = (site.email || '').trim();
const mainRows = (email ? `    <li><div class="row mail"><a class="l" href="mailto:${esc(email)}" style="text-decoration:none">Email</a>` +
  `<span class="h">${esc(email)}</span><button class="copy" id="copy" type="button">Copy</button></div></li>\n` : '') + linkRows(site.links);
const support = linkRows(site.support_links);
fs.mkdirSync(path.join(OUT, 'contact'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'contact', 'index.html'), fill(read(path.join(ROOT, 'src', 'contact.html')), {
  HEAD: head(`Contact · ${name}`, site.bio || `Contact ${name}`, albums[0].cover.src, '../'),
  NAME: esc(name),
  BIO: site.bio ? `<p class="bio">${esc(site.bio)}</p>` : '',
  LINKS: (mainRows ? `  <ul class="links">\n${mainRows}\n  </ul>\n` : '') +
    (support ? `  <p class="sub">${esc(site.support_heading || 'Support the work')}</p>\n  <ul class="links small" style="margin-top:0">\n${support}\n  </ul>\n` : ''),
  FOOTER: esc(site.contact_footer || `© ${name}`),
  DATA: json({ EMAIL: email, ALBUMS: albums.map(a => [`../albums/${a.slug}/`, '../' + a.cover.sm, a.title]) }),
}));

// static files, then the CMS config with this repository filled in
fs.cpSync(path.join(ROOT, 'static'), OUT, { recursive: true });
// the not-found page can be served at any depth, so its home link is absolute
fs.writeFileSync(path.join(OUT, '404.html'), fill(read(path.join(ROOT, 'static', '404.html')),
  { HOME: siteUrl ? new URL(siteUrl + '/').pathname : '/' }));
const cfg = fill(read(path.join(ROOT, 'static', 'admin', 'config.yml')), {
  REPO: repo, BRANCH: process.env.SITE_BRANCH || 'main',
  OAUTH_URL: (process.env.DECAP_OAUTH_URL || 'https://YOUR-WORKER.workers.dev').replace(/\/+$/, ''),
  SITE_URL: siteUrl || 'https://example.com',
});
fs.writeFileSync(path.join(OUT, 'admin', 'config.yml'), cfg);
const ver = t => crypto.createHash('sha1').update(t).digest('hex').slice(0, 10);
// the editor's photo cards show the site's own small copies: album folder + file name -> published small copy
const thumbs = {};
for (const a of albums) {
  for (const p of a.photos) thumbs[`${a.slug}/${p.file}`] = '../' + p.sm;
  if (a.coverName) thumbs[`${a.slug}/${a.coverName}`] = '../' + a.cover.sm;
  thumbs[`cover:${a.slug}`] = '../' + a.cover.sm;   // the album's picture in the editor's album list
}
fs.writeFileSync(path.join(OUT, 'admin', 'thumbs.json'), JSON.stringify(thumbs));
fs.writeFileSync(path.join(OUT, 'admin', 'index.html'), fill(read(path.join(ROOT, 'static', 'admin', 'index.html')),
  { CONFIG_V: ver(cfg), CSS_V: ver(read(path.join(ROOT, 'static', 'admin', 'admin.css'))) }));
fs.writeFileSync(DIMS_FILE, JSON.stringify(dims));
console.log(`Built ${albums.length} albums, ${albums.reduce((n, a) => n + a.photos.length, 0)} photos → _site/  (CMS repo: ${repo})`);
