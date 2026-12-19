# Daily Skillet — the real website

This is the real, working Daily Skillet website: recipes with step-by-step
Cook Mode, food photos, reels, likes, comments, saves, follows, search,
categories, budget-meal and kid-friendly filters, Recipe of the Day pop-up,
profiles with profile pictures, notifications, messages, 24-hour stories,
cooking challenges, grocery list, star ratings, weekly meal planner, and a
Go Live page with chat and hearts.

It also installs as an **app on your phone for free** — no Play Store, no fee
(see "Get it on your phone like an app" below).

It starts completely empty: no fake users, no fake posts. The first account
and first recipe will be yours.

---

## Run it on your laptop (step by step)

You only need **Node.js** (free). Nothing else to install — this website has
zero extra packages to download.

1. Go to **nodejs.org** and install the **LTS** version (22 or newer).
   Just click through the installer.
2. Put this `daily-skillet-website` folder somewhere easy, like your Desktop.
3. Open a terminal in that folder:
   - **Windows:** open the folder, click in the address bar, type `cmd`, press Enter.
   - **Mac:** right-click the folder → Services → New Terminal at Folder
     (or open Terminal and type `cd ` then drag the folder in, press Enter).
4. Type this and press Enter:

   ```
   node server.js
   ```

5. You'll see: `Daily Skillet is running at http://localhost:3000`
6. Open your browser and go to **http://localhost:3000**
7. Create your account and post the first recipe!
8. To stop it, go back to the terminal and press **Ctrl + C**.

Your data (accounts, posts, photos) saves automatically in the `data` and
`uploads` folders inside this folder. Back those two folders up and you've
backed up the whole site.

> On your laptop, only you can see it. To let everybody use it, it needs to
> go online — that's the deploy step below, whenever you're ready.

---

## Get it on your phone like an app (free, no Play Store)

Daily Skillet is built as a **PWA** (a website that installs like an app).
Once the website is online, anybody can install it straight from the site:

- **Android (Chrome):** open the website → tap the **"Install app / Add to
  home screen"** button on the home page (or the ⋮ menu → **Install app**) →
  Install. It gets its own Daily Skillet icon on the home screen and opens
  full-screen like a regular app.
- **iPhone (Safari):** open the website → tap the **Share** button (square
  with an arrow) → **Add to Home Screen** → Add.

This costs nothing and needs no app-store approval. The app stores are later
options if you ever want them: **Google Play is a one-time $25** developer
fee, and **Apple is $99/year**. You do not need either one to launch.

---

## Put it online later (free / cheap hosting)

When you're ready for the world to use it, pick a host that runs Node.js.
Good starter options (check current pricing before you commit — free tiers
change):

- **Render** (render.com) — easy for beginners, has a free tier to start;
  note free services sleep when idle and the disk is temporary, so for real
  users you'd move to a small paid plan or attach persistent storage.
- **Railway** (railway.app) — simple, usage-based pricing, persistent volumes.
- **Fly.io** (fly.io) — cheap small machines with persistent volumes.
- **A small VPS** (Hetzner, DigitalOcean, ~$4–6/month) — most control; you
  run `node server.js` behind a reverse proxy. Walt can handle this one.

Important whichever host you pick: this app stores its database and uploaded
photos **on disk** (`data/` + `uploads/`), so the host must give you
**persistent storage** or your posts will vanish on restart. Most hosts call
this a "volume" or "persistent disk" — attach one and point it at this folder.

The server reads the port from the `PORT` environment variable, which every
host sets for you automatically. Start command is just:

```
node server.js
```

### The domain (later, when you want it)

As of Dec 18, 2026, **getdailyskillet.com** and **dailyskillet.app** looked
available (dailyskillet.com and thedailyskillet.com were taken). A domain is
usually about **$12–20/year** from a registrar like Namecheap or Cloudflare.
Buy it when you're ready, then point it at your host — every host has a
"custom domain" walkthrough. HTTPS comes free with the host, and HTTPS is
also what makes the phone install button work.

---

## What's real vs. placeholder

**Real and working now:**
- Accounts with email + password (passwords are hashed, never stored plain)
- Recipe / photo / reel posts with photo & video upload (up to 8 MB per file)
- Cook Mode step-by-step, ingredients, categories, search by dish/ingredient
- Budget meals + kid-friendly filters with per-serving price caps
- Recipe of the Day yellow pop-up once a day after login
- Likes, comments, saves, star ratings, follow cooks + Following feed
- Profile with profile-picture upload, notifications, messages
- Stories that disappear after 24 hours
- Cooking challenges with entries and a most-liked leader
- Grocery list (including "send recipe ingredients" and from the meal planner)
- Weekly meal planner (add, mark cooked, copy last week)
- Go Live page: start a live, live chat, hearts, camera preview
- Installable phone app (PWA) with your logo icon, offline shell

**Placeholder / later:**
- **Facebook and phone login** buttons are shown but marked "coming soon" —
  they need developer accounts with Meta / an SMS service. Email login works.
- **Live video broadcasting** to viewers needs a streaming service
  (e.g. LiveKit, Mux, or WebRTC). Chat, hearts, and your camera preview work;
  viewers can't see your video yet.
- **Password reset emails** aren't wired up (needs an email service).
- **Moderation tools** (report/block, admin page) should be added before a
  big public push.
- Big video files: uploads cap at 8 MB; a real launch would move media to
  object storage (e.g. Cloudflare R2) so the server disk doesn't fill up.

---

## Files

- `server.js` — the whole server (Node built-ins only, no npm install)
- `public/` — the website itself (`index.html`, `styles.css`, `app.js`,
  `logo.webp`, `manifest.webmanifest`, `sw.js`, `icons/`)
- `data/` — the database lives here once you run it
- `uploads/` — photos and videos people post land here
