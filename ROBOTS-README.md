# Robots.txt Change Monitor

Second workflow in this repo: monitors robots.txt files across all your domains and alerts you the moment anything changes — a line added, a line removed, or any syntax change.

## What it catches

- ✅ Any directive added (e.g., someone added `Disallow: /hotels/`)
- ✅ Any directive removed (e.g., `Allow: /search/` was deleted)
- ✅ Sitemap URLs added or removed
- ✅ User-agent blocks changed
- ✅ HTTP failures (robots.txt returns 404/500)
- ✅ Empty or malformed robots.txt
- ✅ robots.txt replaced with non-robots content (e.g., HTML page)

**Not just "was it changed" — you get the exact diff** showing what was added and what was removed.

## What's different from the tag monitor

| | Tag Monitor | Robots Monitor |
|---|---|---|
| Runs | Every 2 hours | Every 4 hours |
| Uses | Playwright browser | Simple fetch |
| Speed | ~5 min per run | ~10 seconds per run |
| Cost of Actions minutes | Higher | Negligible |
| What it checks | GTM/GA4/dataLayer | robots.txt content |
| Stores state | No (stateless) | Yes (snapshots committed to repo) |

## How the state works (important to understand)

The first time a domain is checked, the script saves the robots.txt as a "baseline" snapshot in `/robots-snapshots/`. On every subsequent run, it fetches the current robots.txt, compares against the stored snapshot, and:

- **If identical:** does nothing (no alert, no commit)
- **If different:** sends alert with diff, updates the snapshot, commits the new baseline back to the repo

This means the repo "remembers" the last known state. You can also view snapshot history in GitHub's commit history — every change is a commit, so you have a complete audit trail of every robots.txt change across your 6 domains forever.

## Setup

Assumes you've already set up the main tag monitor (Slack webhook secret configured). If not, do that first.

### Step 1: Add the two new files

Files included in this zip:
- `check-robots.js` — the monitoring script
- `robots-config.json` — your list of robots.txt URLs to monitor
- `.github/workflows/robots-monitor.yml` — the GitHub Actions schedule

Upload these alongside the existing monitor files in your `seo-tag-monitor` repo.

### Step 2: Edit `robots-config.json`

Replace my sample list with your actual domains. Format:

```json
[
  { "name": "Main site", "url": "https://www.example.com/robots.txt" },
  { "name": "Staging", "url": "https://staging.example.com/robots.txt" }
]
```

For Almosafer, I've pre-populated 7 domains (global + 6 GCC markets). Edit to match your actual domain list — some markets may use subdomains like `sa.almosafer.com` instead of country TLDs.

### Step 3: Verify workflow permissions

The workflow needs write permission to commit updated snapshots back to the repo. The `monitor.yml` file already includes:

```yaml
permissions:
  contents: write
```

You may also need to enable this in repo Settings:
- Repo → Settings → Actions → General
- Scroll to "Workflow permissions"
- Select "Read and write permissions"
- Check "Allow GitHub Actions to create and approve pull requests" (optional)
- Save

### Step 4: Run it the first time

Go to Actions tab → "Robots.txt Monitor" → "Run workflow" → Run.

First run:
- Fetches each robots.txt
- Saves baseline snapshots (marked as "baseline" status — no alerts)
- Commits snapshots to `/robots-snapshots/`

From the second run onward:
- Compares against baseline
- Alerts on any change
- Auto-updates snapshot

### Step 5: Test the alert

To confirm alerts work end-to-end, do one of:

**Option A — safe test:** Manually edit one of the snapshot files in `/robots-snapshots/` in GitHub (add a garbage line). Commit. Run the workflow. You should get a Slack alert showing a "removed" line (the garbage line you added, since it's not in the real robots.txt).

**Option B — real-world validation:** Wait for a real robots.txt change. Alternatively ask tech team to push a test change to staging.

## Example alert

When someone adds `Disallow: /hotels/` to your main robots.txt:

**Slack message:**
```
⚠️ robots.txt change detected on 1 domain(s)

Almosafer Global
https://www.almosafer.com/robots.txt
1 line(s) added, 0 line(s) removed

Added:
Disallow: /hotels/

Checked at 2026-04-22T14:03:00.000Z · GitHub Actions
```

**Email:** Same info, nicely formatted HTML with green/red diff coloring.

## Schedule tuning

In `.github/workflows/robots-monitor.yml`:

```yaml
- cron: '15 */4 * * *'   # Every 4 hours (default) — offset by 15 min to not overlap with tag monitor
- cron: '0 */2 * * *'    # Every 2 hours (more frequent)
- cron: '0 */1 * * *'    # Every hour (probably overkill)
- cron: '0 0 * * *'      # Once a day at midnight UTC
```

Most robots.txt changes are deliberate deploys, so daily or every few hours is plenty. Every 4 hours is a good default — catches changes within half a business day without wasting resources.

## Why the snapshots are committed to the repo

Committing snapshots means:
1. **Persistent state** — GitHub Actions runners are ephemeral, so state must be stored somewhere. The repo itself is the simplest storage.
2. **Audit trail** — every robots.txt change becomes a commit. You can view `git log` to see every change across all domains, forever.
3. **Portable** — clone the repo anywhere and you have full history.
4. **Free** — no external database needed.

Downside: your repo gets small commits every time robots.txt changes. Usually fine. If it bothers you, you can squash periodically.

## Troubleshooting

**"Permission denied" when committing snapshots**
- Enable write permissions: Settings → Actions → General → Workflow permissions → "Read and write"

**Getting a "change" alert on first run for every domain**
- Normal. First run has no baseline — after the first commit, snapshots exist and future runs compare correctly.

**Alerts firing for minor formatting (extra whitespace, etc.)**
- The script already normalizes: trims whitespace, removes blank lines, skips empty lines. Legitimate directive changes always trigger alerts.

**Want to monitor a robots.txt behind authentication**
- Current script doesn't support auth. Add custom headers in `check-robots.js` fetch call if needed.

**Alerts too noisy during a migration period**
- Temporarily disable the workflow: Actions tab → Robots.txt Monitor → "..." menu → "Disable workflow"

## Extending this pattern

The same approach works for monitoring anything text-based for changes. Future candidates:

- `sitemap.xml` — alert if sitemap URLs change unexpectedly
- `/ads.txt` — alert if ad.txt changes (relevant for publishers)
- Key HTML meta tags — fetch HTML, extract `<meta>` tags, diff
- Structured data — fetch HTML, extract JSON-LD, diff

Duplicate `check-robots.js` as a starting point — 95% of the logic is the same.
