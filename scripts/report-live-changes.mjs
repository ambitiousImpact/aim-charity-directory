#!/usr/bin/env node
// Tell Slack what changed on the live charity directory. Used by .github/workflows/build.yml in two steps:
//
//   node scripts/report-live-changes.mjs save-live --out FILE [--url URL]
//       before the deploy: download the charities.json that is live right now
//   node scripts/report-live-changes.mjs post --before FILE --after FILE [--dry-run]
//       after a successful deploy: compare the two and post to Slack, only when something changed
//
// Environment for `post`:
//   SLACK_WEBHOOK_URL   incoming webhook of the channel (optional: without it nothing is posted)
//   AIRTABLE_TOKEN      the build's read-only token, used to say why a charity dropped off the page (optional)
//
// The repository is public, so its job logs are too: the log gets the counts only. The reason for a removal (it can
// be that the charity is undercover) goes to Slack and nowhere else. --dry-run prints the message: local use only.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listAllRecords, sleep } from './lib/airtable.mjs';
import { compareLive, describeRemoval, formatLiveChanges, hasLiveChanges } from './lib/live-changes.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIRECTORY_URL = 'https://www.ambitiousimpact.com/our-charities#directory';

function parseArgs(argv) {
  const args = { command: argv[0], out: null, url: null, before: null, after: null, dryRun: false };
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (['--out', '--url', '--before', '--after'].includes(a)) args[a.slice(2)] = argv[++i];
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

async function withRetries(fn, tries = 3) {
  for (let i = 1; ; i += 1) {
    try {
      return await fn();
    } catch (err) {
      if (i >= tries) throw err;
      await sleep(3_000 * i);
    }
  }
}

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

async function saveLive({ out, url: address }, config) {
  if (!out) throw new Error('save-live needs --out FILE');
  // A fresh query string, because GitHub Pages serves cached copies for up to ten minutes after a deploy.
  const url = `${address || new URL('charities.json', config.pagesBaseUrl)}?t=${Date.now()}`;
  const live = await withRetries(async () => {
    const res = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
    if (!res.ok) throw new Error(`The live charities.json responded ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data.charities) || !data.charities.length) throw new Error('The live charities.json has no charities');
    return data;
  });
  await mkdir(path.dirname(path.resolve(out)), { recursive: true });
  await writeFile(out, JSON.stringify(live));
  console.log(`Saved the live version: ${live.charities.length} charities, built ${live.generatedAt}`);
}

/** { charity name: why it isn't published } for the charities that dropped off. Never log the result. */
async function removalReasons(removed, config) {
  const token = (process.env.AIRTABLE_TOKEN || '').trim();
  if (!token || !removed.length) return {};
  const conditions = config.publishConditions;
  const quoted = (s) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const rows = await listAllRecords({
    token,
    baseId: config.airtable.baseId,
    tableId: config.airtable.tables.website.id,
    fields: ['Display name', ...config.controlFields.website],
    filterByFormula: `OR(${removed.map((r) => `TRIM({Display name})=${quoted(r.name)}`).join(',')})`,
  });
  return Object.fromEntries(
    removed.map((r) => [r.name, describeRemoval(rows.find((x) => String(x.fields['Display name']).trim() === r.name)?.fields, conditions)]),
  );
}

async function postSlack(webhook, text) {
  await withRetries(async () => {
    const res = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, unfurl_links: false, unfurl_media: false }),
    });
    if (!res.ok) throw new Error(`Slack webhook responded ${res.status}`);
  });
}

async function post({ before, after, dryRun }, config) {
  if (!before || !after) throw new Error('post needs --before FILE and --after FILE');
  const changes = compareLive(await readJson(before), await readJson(after));
  console.log(`Live changes: ${changes.added.length} added, ${changes.removed.length} removed, ${changes.changed.length} with changed details`);
  if (!hasLiveChanges(changes)) {
    console.log('Nothing changed; not posting.');
    return;
  }
  const webhook = (process.env.SLACK_WEBHOOK_URL || '').trim();
  if (!webhook && !dryRun) {
    console.log('SLACK_WEBHOOK_URL is not set; not posting.');
    return;
  }
  // A failed lookup must not swallow the message: the removal itself matters more than the reason for it.
  const reasons = await removalReasons(changes.removed, config).catch(() => {
    console.log('Could not look up why charities dropped off; posting without the reason.');
    return {};
  });
  const { baseId, tables } = config.airtable;
  const messages = formatLiveChanges(changes, { reasons, directoryUrl: DIRECTORY_URL, airtableUrl: `https://airtable.com/${baseId}/${tables.website.id}` });
  if (dryRun) {
    console.log(`\n${messages.join('\n\n--- next message ---\n\n')}`);
    return;
  }
  for (const m of messages) await postSlack(webhook, m);
  console.log(`Posted to Slack (${messages.length} message${messages.length > 1 ? 's' : ''}).`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = await readJson(path.join(ROOT, 'config', 'publish.json'));
  if (args.command === 'save-live') await saveLive(args, config);
  else if (args.command === 'post') await post(args, config);
  else throw new Error('Usage: node scripts/report-live-changes.mjs (save-live --out FILE [--url URL] | post --before FILE --after FILE [--dry-run])');
}

main().catch(async (err) => {
  console.error(`Reporting live changes failed: ${err.message}`);
  // Silence must mean "nothing changed", so say it in the channel when the check itself didn't work.
  const webhook = (process.env.SLACK_WEBHOOK_URL || '').trim();
  if (process.argv[2] === 'post' && webhook && !process.argv.includes('--dry-run')) {
    await postSlack(webhook, ':warning: The charity directory was rebuilt, but I couldn\'t work out or report everything that changed this time. The details are in the latest run on GitHub.').catch(() => {});
  }
  process.exit(1);
});
