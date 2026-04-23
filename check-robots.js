// check-robots.js — monitors robots.txt files for changes
// Fetches each file, diffs against the last saved snapshot, alerts on any change.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'robots-config.json'), 'utf-8'));
const SNAPSHOT_DIR = path.join(__dirname, 'robots-snapshots');
const SLACK_WEBHOOK = process.env.SLACK_WEBHOOK_URL;
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const ALERT_EMAIL = process.env.ALERT_EMAIL;

if (!fs.existsSync(SNAPSHOT_DIR)) fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });

const results = [];

// Turn a URL into a safe filename
function filenameFor(url) {
  return crypto.createHash('md5').update(url).digest('hex').slice(0, 10) + '.txt';
}

// Normalize robots.txt for diffing: trim whitespace, remove blank lines, lowercase directives
function normalize(text) {
  return text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .join('\n');
}

// Produce a simple unified diff between two multiline strings
function diffLines(oldText, newText) {
  const oldLines = oldText.split('\n');
  const newLines = newText.split('\n');
  const oldSet = new Set(oldLines);
  const newSet = new Set(newLines);

  const removed = oldLines.filter(l => !newSet.has(l));
  const added = newLines.filter(l => !oldSet.has(l));

  return { removed, added };
}

async function checkRobotsTxt(item) {
  const result = {
    name: item.name,
    url: item.url,
    status: 'unknown',
    httpStatus: null,
    message: '',
    changes: null,
    timestamp: new Date().toISOString()
  };

  let fetchedText;
  try {
    const res = await fetch(item.url, {
      headers: { 'User-Agent': 'SEO-Monitor/1.0 (GitHub Actions)' },
      redirect: 'follow'
    });
    result.httpStatus = res.status;

    if (!res.ok) {
      result.status = 'fail';
      result.message = `HTTP ${res.status} — robots.txt fetch failed`;
      return result;
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text')) {
      result.status = 'warn';
      result.message = `Unexpected content-type: ${contentType}`;
    }

    fetchedText = await res.text();

    // Sanity check: is it plausibly a robots.txt?
    if (fetchedText.length === 0) {
      result.status = 'fail';
      result.message = 'robots.txt is empty';
      return result;
    }
    if (fetchedText.length > 500000) {
      result.status = 'fail';
      result.message = `Unusually large (${fetchedText.length} bytes) — possibly not robots.txt`;
      return result;
    }
    if (!/user-agent|disallow|allow|sitemap/i.test(fetchedText)) {
      result.status = 'fail';
      result.message = 'Response does not look like a robots.txt (no directives found)';
      return result;
    }
  } catch (err) {
    result.status = 'fail';
    result.message = `Fetch error: ${err.message}`;
    return result;
  }

  // Compare against snapshot
  const snapshotPath = path.join(SNAPSHOT_DIR, filenameFor(item.url));
  const normalized = normalize(fetchedText);

  if (!fs.existsSync(snapshotPath)) {
    // First run — save baseline
    fs.writeFileSync(snapshotPath, fetchedText);
    result.status = 'baseline';
    result.message = `First snapshot saved (${normalized.split('\n').length} directives)`;
    return result;
  }

  const previousText = fs.readFileSync(snapshotPath, 'utf-8');
  const normalizedPrev = normalize(previousText);

  if (normalized === normalizedPrev) {
    result.status = 'pass';
    result.message = 'No changes';
    return result;
  }

  // Changes detected
  const { removed, added } = diffLines(normalizedPrev, normalized);
  result.status = 'change';
  result.message = `${added.length} line(s) added, ${removed.length} line(s) removed`;
  result.changes = { added, removed };

  // Update snapshot with new version
  fs.writeFileSync(snapshotPath, fetchedText);

  return result;
}

async function sendSlackAlert(alerts) {
  if (!SLACK_WEBHOOK || alerts.length === 0) return;

  const blocks = [
    {
      type: 'header',
      text: { type: 'plain_text', text: `⚠️ robots.txt change detected on ${alerts.length} domain(s)` }
    }
  ];

  alerts.forEach(r => {
    let text = `*${r.name}*\n<${r.url}|${r.url}>\n${r.message}`;

    if (r.changes) {
      if (r.changes.added.length > 0) {
        const shown = r.changes.added.slice(0, 10);
        text += `\n\n*Added:*\n\`\`\`${shown.join('\n')}${r.changes.added.length > 10 ? '\n… +' + (r.changes.added.length - 10) + ' more' : ''}\`\`\``;
      }
      if (r.changes.removed.length > 0) {
        const shown = r.changes.removed.slice(0, 10);
        text += `\n\n*Removed:*\n\`\`\`${shown.join('\n')}${r.changes.removed.length > 10 ? '\n… +' + (r.changes.removed.length - 10) + ' more' : ''}\`\`\``;
      }
    }

    blocks.push({
      type: 'section',
      text: { type: 'mrkdwn', text }
    });
    blocks.push({ type: 'divider' });
  });

  blocks.push({
    type: 'context',
    elements: [{ type: 'mrkdwn', text: `Checked at ${new Date().toISOString()} · GitHub Actions` }]
  });

  try {
    const res = await fetch(SLACK_WEBHOOK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: `⚠️ robots.txt change on ${alerts.length} domain(s)`, blocks })
    });
    if (!res.ok) console.error('Slack webhook failed:', res.status);
  } catch (err) {
    console.error('Slack error:', err.message);
  }
}

async function sendEmailAlert(alerts) {
  if (!RESEND_API_KEY || !ALERT_EMAIL || alerts.length === 0) return;

  const html = `
    <h2 style="color:#b45309">⚠️ robots.txt change detected</h2>
    <p>${alerts.length} domain(s) had changes detected at ${new Date().toISOString()}</p>
    ${alerts.map(r => `
      <div style="border-left:4px solid #b45309;padding:12px 16px;margin:16px 0;background:#fffbeb">
        <h3 style="margin:0 0 8px">${r.name}</h3>
        <p style="margin:4px 0;font-family:monospace;font-size:12px"><a href="${r.url}">${r.url}</a></p>
        <p style="margin:8px 0"><strong>${r.message}</strong></p>
        ${r.changes && r.changes.added.length > 0 ? `
          <p style="margin:8px 0 4px;font-weight:600;color:#059669">+ Added:</p>
          <pre style="background:#f0fdf4;padding:8px;font-size:12px;overflow-x:auto">${r.changes.added.map(l => '+ ' + l).join('\n')}</pre>
        ` : ''}
        ${r.changes && r.changes.removed.length > 0 ? `
          <p style="margin:8px 0 4px;font-weight:600;color:#dc2626">− Removed:</p>
          <pre style="background:#fef2f2;padding:8px;font-size:12px;overflow-x:auto">${r.changes.removed.map(l => '- ' + l).join('\n')}</pre>
        ` : ''}
      </div>
    `).join('')}
    <p style="color:#64748b;font-size:12px">Sent by your robots.txt monitor (GitHub Actions)</p>
  `;

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: 'SEO Monitor <onboarding@resend.dev>',
        to: ALERT_EMAIL,
        subject: `⚠️ robots.txt change on ${alerts.length} domain(s)`,
        html
      })
    });
    if (!res.ok) console.error('Email send failed:', res.status);
  } catch (err) {
    console.error('Email error:', err.message);
  }
}

async function main() {
  console.log(`Checking ${config.length} robots.txt files...`);

  for (const item of config) {
    console.log(`\n→ ${item.name}`);
    const result = await checkRobotsTxt(item);
    results.push(result);
    const icon = { pass: '✓', change: '⚠', fail: '✗', warn: '⚠', baseline: '●' }[result.status] || '?';
    console.log(`  ${icon} [${result.status}] ${result.message}`);

    if (result.changes) {
      if (result.changes.added.length > 0) {
        console.log('  Added:');
        result.changes.added.slice(0, 5).forEach(l => console.log(`    + ${l}`));
      }
      if (result.changes.removed.length > 0) {
        console.log('  Removed:');
        result.changes.removed.slice(0, 5).forEach(l => console.log(`    - ${l}`));
      }
    }
  }

  const changes = results.filter(r => r.status === 'change');
  const failures = results.filter(r => r.status === 'fail');
  const alerts = [...changes, ...failures];

  console.log(`\nSummary: ${results.length} checked, ${changes.length} changed, ${failures.length} failed`);

  // Save results
  fs.writeFileSync(
    path.join(__dirname, 'robots-results.json'),
    JSON.stringify({ runAt: new Date().toISOString(), results }, null, 2)
  );

  if (alerts.length > 0) {
    await sendSlackAlert(alerts);
    await sendEmailAlert(alerts);
  }

  // Don't exit non-zero on changes — changes are normal alerts, not failures
  // Only exit non-zero if there were actual fetch failures
  if (failures.length > 0) process.exit(1);
}

main().catch(err => {
  console.error('Fatal:', err);
  process.exit(1);
});
