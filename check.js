// check.js — runs Playwright-based tag audits against your monitored URLs
// Triggered by GitHub Actions every X hours
// Sends Slack alert on failure

const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');

const urls = JSON.parse(fs.readFileSync(path.join(__dirname, 'urls.json'), 'utf-8'));
const SLACK_WEBHOOK = process.env.SLACK_WEBHOOK_URL;
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const ALERT_EMAIL = process.env.ALERT_EMAIL;

const results = [];

async function checkUrl(browser, config) {
  const iPhone = devices['iPhone 14 Pro Max'];
  const context = config.device === 'mobile'
    ? await browser.newContext({ ...iPhone })
    : await browser.newContext();

  const page = await context.newPage();
  const requests = [];
  page.on('request', req => requests.push(req.url()));

  const failures = [];
  let statusCode = null;
  let events = [];

  try {
    const response = await page.goto(config.url, {
      waitUntil: 'networkidle',
      timeout: 30000
    });
    statusCode = response.status();
    await page.waitForTimeout(5000); // wait for CSR tracking

    // Check 1: HTTP 200
    if (statusCode !== 200) {
      failures.push(`HTTP status is ${statusCode}, expected 200`);
    }

    // Check 2: No broken GTM
    const brokenGtm = requests.find(u =>
      u.includes('gtm.js') && (u.includes('id=undefined') || u.includes('id=null'))
    );
    if (brokenGtm) {
      failures.push(`GTM loaded with broken ID: ${brokenGtm}`);
    }

    // Check 3: GTM loaded with expected or valid ID
    if (config.gtmId) {
      const expectedGtm = requests.find(u => u.includes(`gtm.js?id=${config.gtmId}`));
      if (!expectedGtm) {
        failures.push(`Expected GTM ID ${config.gtmId} not loaded`);
      }
    } else {
      const validGtm = requests.find(u => /googletagmanager\.com\/gtm\.js\?id=GTM-[A-Z0-9]+/.test(u));
      if (!validGtm) {
        failures.push('No valid GTM container loaded');
      }
    }

    // Check 4: GA4 /collect fired
    const ga4Requests = requests.filter(u =>
      u.includes('google-analytics.com/g/collect') ||
      u.includes('analytics.google.com/g/collect')
    );
    if (ga4Requests.length === 0) {
      failures.push('GA4 /collect request never fired');
    }

    // Check 5 + 6 + 7: dataLayer checks
    const dl = await page.evaluate(() => {
      if (!Array.isArray(window.dataLayer)) return { ok: false, reason: 'dataLayer is not an array' };
      if (window.dataLayer.length === 0) return { ok: false, reason: 'dataLayer is empty' };

      const events = window.dataLayer.filter(e => e.event).map(e => e.event);
      const undefinedKeys = [];
      window.dataLayer.forEach((entry, i) => {
        if (typeof entry === 'object' && entry !== null) {
          Object.entries(entry).forEach(([k, v]) => {
            // Skip gtm.elementClasses — it can legitimately contain 'undefined' as a CSS class name
            if (k === 'gtm.elementClasses' || k === 'gtm.element') return;
            if (v === 'undefined' || v === undefined) {
              undefinedKeys.push(`dataLayer[${i}].${k}`);
            }
          });
        }
      });

      return { ok: true, events, undefinedKeys, length: window.dataLayer.length };
    });

    if (!dl.ok) {
      failures.push(`dataLayer issue: ${dl.reason}`);
    } else {
      events = dl.events;
      if (dl.undefinedKeys.length > 0) {
        failures.push(`dataLayer has undefined values: ${dl.undefinedKeys.slice(0, 3).join(', ')}`);
      }

      // Check 7: expected events present
      if (config.expectedEvents && config.expectedEvents.length > 0) {
        const missing = config.expectedEvents.filter(e => !dl.events.includes(e));
        if (missing.length > 0) {
          failures.push(`Expected events not fired: ${missing.join(', ')}`);
        }
      }
    }
  } catch (err) {
    failures.push(`Exception during check: ${err.message}`);
  } finally {
    await context.close();
  }

  return {
    name: config.name,
    url: config.url,
    status: failures.length === 0 ? 'pass' : 'fail',
    httpStatus: statusCode,
    failures,
    events,
    timestamp: new Date().toISOString()
  };
}

async function sendSlackAlert(failures) {
  if (!SLACK_WEBHOOK || failures.length === 0) return;

  const lines = failures.map(r => {
    const failList = r.failures.map(f => `  • ${f}`).join('\n');
    return `*${r.name}*\n<${r.url}|${r.url}>\n${failList}`;
  }).join('\n\n');

  const message = {
    text: `🚨 SEO Tag Monitor: ${failures.length} failure(s)`,
    blocks: [
      {
        type: 'header',
        text: { type: 'plain_text', text: `🚨 ${failures.length} tracking failure(s) detected` }
      },
      {
        type: 'section',
        text: { type: 'mrkdwn', text: lines }
      },
      {
        type: 'context',
        elements: [
          { type: 'mrkdwn', text: `Checked at ${new Date().toISOString()} · GitHub Actions` }
        ]
      }
    ]
  };

  try {
    const res = await fetch(SLACK_WEBHOOK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(message)
    });
    if (!res.ok) console.error('Slack webhook failed:', res.status, await res.text());
  } catch (err) {
    console.error('Slack webhook error:', err.message);
  }
}

async function sendEmailAlert(failures) {
  if (!RESEND_API_KEY || !ALERT_EMAIL || failures.length === 0) return;

  const html = `
    <h2 style="color:#dc2626">🚨 ${failures.length} tracking failure(s) detected</h2>
    <p>Checked at ${new Date().toISOString()}</p>
    ${failures.map(r => `
      <div style="border-left:4px solid #dc2626;padding:12px 16px;margin:12px 0;background:#fef2f2">
        <h3 style="margin:0 0 8px">${r.name}</h3>
        <p style="margin:4px 0;font-family:monospace;font-size:12px"><a href="${r.url}">${r.url}</a></p>
        <ul>${r.failures.map(f => `<li>${f}</li>`).join('')}</ul>
      </div>
    `).join('')}
    <p style="color:#64748b;font-size:12px">Sent by your SEO Tag Monitor (GitHub Actions)</p>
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
        subject: `🚨 SEO Monitor: ${failures.length} tracking failure(s)`,
        html
      })
    });
    if (!res.ok) console.error('Email send failed:', res.status, await res.text());
  } catch (err) {
    console.error('Email send error:', err.message);
  }
}

async function main() {
  console.log(`Starting monitor — ${urls.length} URLs to check`);
  const browser = await chromium.launch();

  for (const config of urls) {
    console.log(`Checking ${config.name}...`);
    const result = await checkUrl(browser, config);
    results.push(result);
    console.log(`  ${result.status === 'pass' ? '✓' : '✗'} ${result.name}${result.failures.length ? ' — ' + result.failures.join('; ') : ''}`);
  }

  await browser.close();

  const failures = results.filter(r => r.status === 'fail');
  console.log(`\nSummary: ${results.length - failures.length} pass, ${failures.length} fail`);

  // Save results for history (committed back to repo)
  const history = {
    runAt: new Date().toISOString(),
    totalChecks: results.length,
    passed: results.length - failures.length,
    failed: failures.length,
    results
  };
  fs.writeFileSync(path.join(__dirname, 'latest-results.json'), JSON.stringify(history, null, 2));

  // Send alerts
  if (failures.length > 0) {
    await sendSlackAlert(failures);
    await sendEmailAlert(failures);
    process.exit(1); // Fail the GitHub Action run — shows up as red X in Actions tab
  } else {
    console.log('All checks passed.');
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
