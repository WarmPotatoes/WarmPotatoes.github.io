# Putting the portfolio online

This takes about 20 minutes, once. Do it signed in to **Alexei's** GitHub account, since the site and
the editor will live there. Nothing here costs money: GitHub Pages and Cloudflare Workers are free at this size.

You will end up with:

| What | Where |
|---|---|
| The public site | `https://<github-username>.github.io/<repo>/` |
| The editor (Decap CMS) | `https://<github-username>.github.io/<repo>/admin/` |
| A tiny sign-in service | `https://portfolio-cms-auth.<something>.workers.dev` (Cloudflare) |

Throughout, replace `alexei` with the real GitHub username and `portfolio` with the repository name you choose.

---

## 1. Create the repository and upload the site

1. On github.com, click **+ → New repository**. Name it `portfolio` (or `alexei.github.io` if you want the
   site at the root address, `https://alexei.github.io/`). Make it **Public**. Don't add a README.
2. Upload everything in this folder **except** `node_modules/`, `_site/` and `.cache/`
   (they are rebuilt automatically and are listed in `.gitignore`).
   - Easiest with a terminal:
     ```sh
     cd portfolio-site
     git init -b main
     git add .
     git commit -m "Portfolio site"
     git remote add origin https://github.com/alexei/portfolio.git
     git push -u origin main
     ```
   - Or with [GitHub Desktop](https://desktop.github.com/): *File → Add local repository*, pick this
     folder, publish it to the repository you just made.

   The web uploader is not a good fit: it skips the hidden `.github` folder that holds the publish workflow.

## 2. Turn on GitHub Pages

1. In the repository, open **Settings → Pages**.
2. Under **Build and deployment → Source**, pick **GitHub Actions**.
3. Open the **Actions** tab. The *Build and publish* run starts on every push; if nothing has run yet,
   click *Build and publish → Run workflow*. After a minute or two the run shows the site's address.

The site is now public. The editor exists too, but nobody can sign in to it until steps 3–5 are done.

## 3. Create the sign-in service (Cloudflare Worker)

Decap signs in with GitHub, and GitHub Pages can't do the secret half of that handshake, so a tiny
service does it. The code is in `oauth-worker/worker.js` (about 80 lines, no dependencies).

1. Sign up or sign in at [dash.cloudflare.com](https://dash.cloudflare.com).
2. Go to **Compute (Workers) → Workers & Pages → Create → Create Worker** (the "Hello World" start is fine).
   Name it `portfolio-cms-auth` and click **Deploy**.
3. Click **Edit code**, replace everything with the contents of `oauth-worker/worker.js`, click **Deploy**.
4. Note the worker's address, for example `https://portfolio-cms-auth.alexei.workers.dev`.

(If you prefer the command line: `cd oauth-worker && npx wrangler deploy`, using `wrangler.toml`.)

## 4. Create the GitHub OAuth App

1. On GitHub: **Settings (your profile) → Developer settings → OAuth Apps → New OAuth App**.
2. Fill in:
   - **Application name:** `Portfolio editor`
   - **Homepage URL:** the site address, e.g. `https://alexei.github.io/portfolio/`
   - **Authorization callback URL:** the worker address + `/callback`,
     e.g. `https://portfolio-cms-auth.alexei.workers.dev/callback`
3. Click **Register application**, then **Generate a new client secret**. Keep the page open.

## 5. Connect the pieces

**On the worker** (Cloudflare → the worker → **Settings → Variables and Secrets → Add**):

| Name | Type | Value |
|---|---|---|
| `GITHUB_CLIENT_ID` | Text | the Client ID from step 4 |
| `GITHUB_CLIENT_SECRET` | Secret | the client secret from step 4 |
| `ALLOWED_ORIGINS` | Text | `https://alexei.github.io` (just the origin, no path; add `,http://localhost:8080` if you also test locally) |

Click **Deploy** after adding them.

**On the repository** (GitHub → the repository → **Settings → Secrets and variables → Actions → Variables tab → New repository variable**):

| Name | Value |
|---|---|
| `DECAP_OAUTH_URL` | the worker address, e.g. `https://portfolio-cms-auth.alexei.workers.dev` |

Then **Actions → Build and publish → Run workflow** once, so the editor picks up the address.
(The repository name and branch are filled in automatically.)

## 6. Sign in

Open `https://alexei.github.io/portfolio/admin/`, click **Login with GitHub**, approve.
Only GitHub accounts with write access to the repository can save; to let someone else edit, add them under
**Settings → Collaborators**.

Optional: in the editor open **Site settings** and fill in **Site address** with the public URL, so links
shared on social media show a cover photo.

---

## How Alexei adds an album

1. **Albums → New Album.** Give it a title and a year.
2. Under **Photos**, click **Add photo** for each picture, then **Choose an image → Upload**. Drag the
   handles to change the order. Add a cover if the first photo isn't the right one.
3. **Publish → Publish now.**

About two minutes later the album has its own page, it appears in the sphere on the home page and in the
strip on the contact page, and the previous/next links update. Each save is a commit, so every change can be
undone from the repository's history.

Tips:
- Export JPEGs at about 2500 px on the long side. Bigger files work but make the repository heavy;
  the site makes its own 1600 px and 800 px copies either way (the small ones keep the sphere and album grids fast).
- **Many photos at once:** upload them straight into the album's folder on GitHub
  (`content/albums/<album>/` → *Add file → Upload files*) and leave the album's **Photos** list empty;
  the site then shows every image in that folder in file-name order.
- **Position** sets the order on the sphere. New albums start at 0, so they come first.
- **Grid layout** is optional: every album already gets its own arrangement. Change the
  **Shuffle number** to try another one.
- **Hide this album** takes it off the site without deleting it.

## Custom domain (optional)

Add the domain under **Settings → Pages → Custom domain** and follow GitHub's DNS instructions. Then
update the OAuth App's homepage URL, the worker's `ALLOWED_ORIGINS` (e.g. `https://alexeichachkov.com`),
and the **Site address** in Site settings.

## If something goes wrong

| Symptom | Fix |
|---|---|
| Editor shows "Config Errors" mentioning `OWNER/REPO` | The site was built outside GitHub Actions. Run the workflow from the Actions tab. |
| Login pop-up says "GITHUB_CLIENT_ID is not set" | Add the variables in step 5 and redeploy the worker. |
| Login pop-up opens and closes, nothing happens | `ALLOWED_ORIGINS` doesn't match the site's origin exactly (`https://alexei.github.io`, no trailing slash or path). |
| GitHub says "redirect_uri is not associated" | The OAuth App's callback URL must be the worker address + `/callback`. |
| Saved, but the site didn't change | Check the Actions tab: the build lists any missing photo by name. |
