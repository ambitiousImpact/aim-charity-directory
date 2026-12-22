#!/usr/bin/env node
// Warn the team in Slack before GitHub switches the nightly update off for lack of activity. Used by
// .github/workflows/build.yml.
//
//   node scripts/warn-before-switch-off.mjs [--dry-run]
//
// It only warns: a person decides whether the directory is still wanted. Don't replace this with a job that keeps
// itself on (dummy commits, or re-enabling the workflow through the API). GitHub took down a popular action that did
// that, for getting round its inactivity rule, and the live directory is served from this repository.
//
// Environment:
//   SLACK_WEBHOOK_URL   incoming webhook of the channel (without it nothing is posted)
//   LAST_CHANGE         date of the last change, instead of the last commit's (for testing)

import { execFileSync } from 'node:child_process';
import { formatWarning, switchOffStatus } from './lib/switch-off.mjs';

const REPO_URL = `https://github.com/${process.env.GITHUB_REPOSITORY || 'ambitiousImpact/aim-charity-directory'}`;
const dryRun = process.argv.includes('--dry-run');

const lastChange = process.env.LAST_CHANGE || execFileSync('git', ['log', '-1', '--format=%cI'], { encoding: 'utf8' }).trim();
const status = switchOffStatus(lastChange);
console.log(`Last change ${status.idleDays} days ago. GitHub's limit falls on ${status.switchOff.toISOString().slice(0, 10)}.`);

const webhook = (process.env.SLACK_WEBHOOK_URL || '').trim();
if (!status.warn) {
  console.log('No warning due today.');
} else if (dryRun) {
  console.log(`\n${formatWarning(status, REPO_URL)}`);
} else if (!webhook) {
  console.log('A warning is due, but SLACK_WEBHOOK_URL is not set.');
  process.exitCode = 1;
} else {
  const res = await fetch(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: formatWarning(status, REPO_URL), unfurl_links: false, unfurl_media: false }),
  });
  if (!res.ok) throw new Error(`Slack webhook responded ${res.status}`);
  console.log('Warning posted to Slack.');
}
