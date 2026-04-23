# SEO Tag Monitor

Monitors GTM, GA4, and dataLayer health on your web pages. Runs automatically every 2 hours via GitHub Actions. Sends Slack and/or email alerts on failure. **100% free.**

## What it checks

For each URL in `urls.json`:

- ✅ HTTP status is 200
- ✅ GTM container loaded (not with `id=undefined` or `id=null`)
- ✅ GTM matches expected ID (if specified)
- ✅ GA4 `/collect` request fired
- ✅ `window.dataLayer` exists and is populated
- ✅ No `undefined` values in dataLayer
- ✅ All expected events fired (e.g., `page_view`, `GA4_flight_search`)

On any failure → Slack alert + email.

## Setup (first time, ~30 minutes)

### Step 1: Create a GitHub account (free)

If you don't have one: https://github.com/signup

### Step 2: Create a new repository

1. Go to https://github.com/new
2. Name: `seo-tag-monitor` (or anything)
3. Visibility: **Public** ← important! This gives you unlimited free Actions minutes
4. Create repository

### Step 3: Upload these files

Two options:

**Option A (easiest — use GitHub UI):**
1. Click "uploading an existing file" on the new repo page
2. Drag all files from this folder into the upload area
3. Make sure `.github/workflows/monitor.yml` keeps its folder structure
4. Commit

**Option B (using git CLI, if you know it):**
```bash
cd seo-tag-monitor
git init
git add .
git commit -m "Initial monitor setup"
git remote add origin https://github.com/YOUR-USERNAME/seo-tag-monitor.git
git branch -M main
git push -u origin main
```

### Step 4: Edit `urls.json` with your real URLs

Click `urls.json` in your GitHub repo → pencil icon (Edit) → replace with your actual URLs.

For each URL, set:
- `name` — a short label you'll see in alerts
- `url` — the full URL
- `device` — `"mobile"` or `"desktop"`
- `gtmId` — your real GTM container ID like `"GTM-ABC1234"` (leave empty `""` to just check that SOME valid GTM loads)
- `expectedEvents` — array of dataLayer events that MUST fire, like `["page_view", "GA4_flight_search"]`

Example:
```json
{
  "name": "Flight SRP KSA AR Mobile",
  "url": "https://www.almosafer.com/ar/flights/jed-ruh",
  "device": "mobile",
  "gtmId": "GTM-ABC1234",
  "expectedEvents": ["page_view", "content-view", "GA4_flight_search"]
}
```

Commit the change.

### Step 5: Set up alert secrets

You need at least Slack OR email configured. Both is best.

#### Option A: Slack alerts (recommended — easier)

1. In Slack, create a channel like `#seo-tracking-alerts`
2. Create an incoming webhook:
   - Go to https://api.slack.com/apps → Create New App → From scratch
   - Name it "SEO Tag Monitor" → pick your workspace
   - Click "Incoming Webhooks" → toggle on
   - Click "Add New Webhook to Workspace" → pick your channel
   - Copy the webhook URL (looks like `https://hooks.slack.com/services/T.../B.../xxx`)

3. In your GitHub repo:
   - Go to Settings → Secrets and variables → Actions
   - Click "New repository secret"
   - Name: `SLACK_WEBHOOK_URL`
   - Value: paste the webhook URL
   - Add secret

#### Option B: Email alerts (via Resend — free tier)

1. Sign up at https://resend.com (free — 3,000 emails/month)
2. Get API key from dashboard
3. In GitHub repo Settings → Secrets → Actions:
   - Add `RESEND_API_KEY` = your Resend API key
   - Add `ALERT_EMAIL` = your email address

**Note:** Resend's free tier requires you to verify a domain OR use their testing domain `onboarding@resend.dev`. The code uses the testing domain by default — fine for alerts to yourself.

### Step 6: Test it

1. Go to the "Actions" tab in your GitHub repo
2. Click "SEO Tag Monitor" in the left sidebar
3. Click "Run workflow" → "Run workflow" (green button)
4. Wait 2–3 minutes — it'll check all your URLs
5. Click the running workflow to see logs
6. Check your Slack/email — if anything failed, you'll see the alert

If all checks pass → no alert (that's correct behavior — you only hear from it when something's broken).

### Step 7: Let it run automatically

Done! It now runs every 2 hours automatically. You don't need to do anything else.

## Adjusting the schedule

In `.github/workflows/monitor.yml`, change the cron line:

```yaml
- cron: '0 */2 * * *'   # every 2 hours (default)
- cron: '0 * * * *'     # every hour
- cron: '*/30 * * * *'  # every 30 minutes
- cron: '0 */6 * * *'   # every 6 hours
```

**Trade-off:** Faster = earlier alerts, but uses more GitHub Actions minutes. On a **public** repo this doesn't matter (unlimited). On a **private** repo, keep it every 2+ hours to stay in the 2,000 min/month free tier.

## Adding/removing URLs

Edit `urls.json` directly in GitHub (click the pencil icon). Commit. Next run uses the new list. That's it.

## How to read the results

### In Slack (if configured)

You get a message like:
```
🚨 2 tracking failure(s) detected

Flight SRP KSA AR Mobile
https://www.almosafer.com/ar/flights/jed-ruh
  • GTM loaded with broken ID: gtm.js?id=undefined
  • GA4 /collect request never fired

Homepage KSA EN
https://www.almosafer.com/sa-en
  • Expected events not fired: page_view
```

### In GitHub Actions

Each run shows up in the Actions tab. Failed checks = red X. Click in to see exactly what failed in the logs.

### Full run artifact

Each run uploads `latest-results.json` as an artifact (kept for 14 days). Download from the Actions run page to see everything.

## Cost

**Public repository:** Free forever. Unlimited Actions minutes.

**Private repository:** Free tier = 2,000 Actions min/month. At every 2 hours × ~5 min per run = ~1,800 min/month. Fits, but tight. Go public if possible (none of the code is sensitive — secrets are stored separately in GitHub Secrets).

## Troubleshooting

**"Playwright browser download failed"**
- GitHub Actions sometimes hits this. Re-run the workflow (Actions tab → failed run → "Re-run all jobs").

**"Expected events not fired" but events ARE firing when I check manually**
- CSR pages need time. Current script waits 5 seconds after network idle. If your page is slow, edit `check.js` and increase `await page.waitForTimeout(5000)` to `10000`.

**"GTM container not loaded" on pages where GTM is definitely there**
- Check if your site blocks non-browser User-Agents. Playwright uses a real Chrome UA so this is rare, but some WAFs are aggressive. Ask your security team to whitelist GitHub Actions IPs if needed.

**Slack alert not arriving**
- Verify the webhook URL is correct in repo Secrets
- Check the workflow run logs — if they say "Slack webhook failed", the URL is wrong

**Checks pass locally but fail in GitHub Actions**
- Different IP, possibly different geography. If your site behaves differently for different regions, this can matter. Consider Checkly (multi-location) if this becomes a real issue.

## Running locally (for testing)

```bash
npm install
npx playwright install chromium
node check.js
```

Without secrets set, it'll run checks but skip the alerts — useful for testing `urls.json` changes.

## What this tool does NOT do

- Real-time alerts (minimum ~30-min delay by design — shorter intervals hit free tier caps)
- Multi-geography testing (runs from GitHub's US-based servers only)
- Historical trending dashboard (results are saved per-run as artifacts; no aggregated view)
- Automatic fixes (it alerts — fixing is on you or tech team)

For those, graduate to Checkly paid ($40/mo) or ask MarTech for Datadog Synthetic.

## Questions?

This tool was scaffolded for Almosafer's multi-market GCC setup. Adjust `urls.json` structure freely as your monitoring needs evolve.
