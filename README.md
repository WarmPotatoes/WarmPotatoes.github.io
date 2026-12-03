# Alexei Chachkov — photo portfolio

A static site with a rotating photo sphere on the home page, one page per album with its own grid,
and a contact page. Albums, photos and links are edited in [Decap CMS](https://decapcms.org) at `/admin/`;
every save rebuilds the site on GitHub Pages.

**To put it online, follow [SETUP.md](SETUP.md).**

## How it fits together

```
content/
  site.json                    name, description, contact bio, email, links
  albums/<slug>/index.json     title, year, position, cover, ordered photos, notes, grid layout
  albums/<slug>/*.jpg          the album's photos (Decap uploads them here)
src/
  home.html                    the sphere
  album.html                   album page template
  contact.html                 contact page template
static/
  admin/                       Decap CMS (index.html + config.yml)
  favicon.svg, 404.html
build.mjs                      reads content/, writes _site/
oauth-worker/                  Cloudflare Worker for the Decap GitHub sign-in
.github/workflows/deploy.yml   builds and publishes on every push to main
```

`build.mjs` is plain Node with one dependency, [sharp](https://sharp.pixelplumbing.com), which makes
1600 px web copies of the photos (cached in `.cache/` so only new photos are processed). Without sharp it
copies the originals as they are.

- **Sphere:** every album's cover plus six photos spread evenly through it (all of them for small albums).
  Album order follows each album's *Position*.
- **Album pages:** the grid code from the original nine pages. Each album's *Grid layout* settings
  (shuffle number, spacing, uneven edges, title block, row shapes) drive it; anything left empty is picked
  from the album's name, so a new album gets its own arrangement without any settings.
- **Contact page:** bio, email and links from Site settings; the strip of frames is built from the album covers.

## Working on it locally

```sh
npm install
npm run build      # → _site/
npm run serve      # → http://localhost:8080/
```

To try the editor against your local files, run `npm run cms` in a second terminal and open
http://localhost:8080/admin/ (rebuild after saving to see the change).

## Row shapes

The grid has 12 columns. A *Row shapes* list picks which of these patterns (`[from, to]` columns per print)
an album's rows are drawn from. Portrait prints shrink inside their slot; on phones the grid has 6 columns.

| # | Prints | # | Prints |
|---|---|---|---|
| 0 | 1–8 | 11 | 1–12 |
| 1 | 5–12 | 12 | 6–9 |
| 2 | 3–10 | 13 | 1–7, 9–10 |
| 3 | 1–5, 7–11 | 14 | 1–3, 4–6, 7–9, 10–12 |
| 4 | 2–5, 6–9, 10–12 | 15 | 1–4, 5–8, 9–12 |
| 5 | 1–6, 8–12 | 16 | 1–5, 6–9, 10–12 |
| 6 | 4–7 | 17 | 1–2, 3–6, 7–8, 9–12 |
| 7 | 1–3, 9–12 | 18 | 1–6, 7–12 |
| 8 | 7–12 | 19 | 2–4, 5–7, 8–10, 11–12 |
| 9 | 1–4, 6–12 | 20 | 1–3, 4–8, 9–10, 11–12 |
| 10 | 2–7, 9–11 | 21 | 1–4, 5–6, 7–9, 10–12 |

## Notes

- Decap is loaded from unpkg at a pinned version (`static/admin/index.html`); update it deliberately.
- Fonts come from Google Fonts (Archivo).
- All links are relative, so the site works at `user.github.io/repo/`, at a root domain, or locally.
