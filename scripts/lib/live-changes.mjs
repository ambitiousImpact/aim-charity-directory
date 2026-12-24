// Compare two versions of charities.json (what is live now, and what is about to replace it) and describe the
// difference in plain English for Slack. Pure functions: no network, no files.
//
// Both inputs are the published file, so a comparison only ever contains public information. The one thing that
// isn't public is WHY a charity dropped off the page (describeRemoval, from its Airtable row): that goes to
// the internal Slack channel and must never be logged.

import { selectRules } from './airtable.mjs';
import { humanList } from './mel-sync.mjs';

const arr = (v) => (Array.isArray(v) ? v : []);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const sameSet = (a, b) => same([...arr(a)].sort(), [...arr(b)].sort());
const textOr = (v) => v || 'blank';
const hostless = (u) => (u ? u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '') : 'blank');

/** Above this many charities with a changed logo or photo, report a count: it means the images were re-encoded. */
const MAX_IMAGE_CHARITIES = 10;

/** "added Guatemala; removed India": only the difference, because some charities list ten countries. */
function listChange(before, after) {
  const added = arr(after).filter((x) => !arr(before).includes(x));
  const removed = arr(before).filter((x) => !arr(after).includes(x));
  const parts = [];
  if (added.length) parts.push(`added ${humanList(added)}`);
  if (removed.length) parts.push(`removed ${humanList(removed)}`);
  if (!arr(after).length) parts.push('now none');
  return parts.join('; ');
}

/** Slack needs these three characters escaped in message text. */
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The part of a text that changed, with a few words of context either side. */
export function textDiff(before, after, { context = 5, max = 350 } = {}) {
  if (!before || !after) return { before: clip(before || 'blank', max), after: clip(after || 'blank', max) };
  const a = before.split(/\s+/);
  const b = after.split(/\s+/);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const from = Math.max(0, start - context);
  const cut = (words) => {
    const to = Math.min(words.length, words.length - end + context);
    return clip(`${from > 0 ? '…' : ''}${words.slice(from, to).join(' ')}${to < words.length ? '…' : ''}`, max);
  };
  return { before: cut(a), after: cut(b) };
}

function clip(s, max) {
  return s.length > max ? `${s.slice(0, max).trimEnd()}…` : s;
}

/** A renamed charity gets a new id (ids are made from names), so pair it up by website or founders instead. */
function isSameCharity(a, b) {
  if (a.url && a.url === b.url) return true;
  const names = new Set(arr(a.founders).map((f) => f.name));
  return arr(b.founders).some((f) => names.has(f.name));
}

function compareFounders(before, after) {
  const details = [];
  const images = [];
  const old = new Map(arr(before).map((f) => [f.name, f]));
  const now = new Map(arr(after).map((f) => [f.name, f]));
  const added = [...now.keys()].filter((n) => !old.has(n));
  const removed = [...old.keys()].filter((n) => !now.has(n));
  if (added.length) details.push(`Founder${added.length > 1 ? 's' : ''} added: ${humanList(added)}`);
  if (removed.length) details.push(`Founder${removed.length > 1 ? 's' : ''} removed: ${humanList(removed)}`);
  for (const [name, f] of now) {
    const o = old.get(name);
    if (!o) continue;
    if (!same(o.role, f.role)) details.push(`${name}'s role: ${textOr(o.role)} → ${textOr(f.role)}`);
    if (!same(o.linkedin, f.linkedin)) details.push(`${name}'s LinkedIn: ${hostless(o.linkedin)} → ${hostless(f.linkedin)}`);
    const image = imageChange(`${name}'s photo`, o.photo, f.photo);
    if (image) images.push(image);
  }
  return { details, images };
}

/** Published images are named after a hash of their content, so a different name means a different picture. */
function imageChange(what, before, after) {
  if (same(before?.src, after?.src)) return null;
  if (!before) return `${what} added`;
  if (!after) return `${what} removed`;
  return `${what} changed`;
}

function compareCharity(before, after) {
  const details = [];
  if (before.name !== after.name) details.push(`Name: ${before.name} → ${after.name}`);
  if (!same(before.status, after.status)) details.push(`Status: ${textOr(before.status)} → ${textOr(after.status)}`);
  if (!same(before.cohort, after.cohort)) details.push(`Cohort: ${textOr(before.cohort)} → ${textOr(after.cohort)}`);
  if (!sameSet(before.countries, after.countries)) details.push(`Countries: ${listChange(before.countries, after.countries)}`);
  if (!sameSet(before.causes, after.causes)) details.push(`Cause areas: ${listChange(before.causes, after.causes)}`);
  if (!sameSet(before.labels, after.labels)) details.push(`Labels: ${listChange(before.labels, after.labels)}`);
  if (!same(before.url, after.url)) details.push(`Website: ${hostless(before.url)} → ${hostless(after.url)}`);
  if (!same(before.blurb, after.blurb)) {
    const d = textDiff(before.blurb, after.blurb);
    details.push(`Blurb: “${d.before}” → “${d.after}”`);
  }
  const founders = compareFounders(before.founders, after.founders);
  details.push(...founders.details);
  const logo = imageChange('Logo', before.logo, after.logo);
  return { details, images: [...(logo ? [logo] : []), ...founders.images] };
}

/** @returns {{added: object[], removed: object[], changed: {name: string, details: string[]}[], reencoded: number, totals: object}} */
export function compareLive(before, after) {
  const old = new Map(arr(before.charities).map((c) => [c.id, c]));
  const now = new Map(arr(after.charities).map((c) => [c.id, c]));
  const added = [...now.values()].filter((c) => !old.has(c.id));
  const removed = [...old.values()].filter((c) => !now.has(c.id));
  const pairs = [...now.values()].filter((c) => old.has(c.id)).map((c) => [old.get(c.id), c]);
  for (const r of [...removed]) {
    const match = added.find((a) => isSameCharity(r, a));
    if (!match) continue;
    pairs.push([r, match]);
    removed.splice(removed.indexOf(r), 1);
    added.splice(added.indexOf(match), 1);
  }

  const compared = pairs.map(([b, a]) => ({ name: a.name, ...compareCharity(b, a) }));
  const withImages = compared.filter((c) => c.images.length).length;
  const reencoded = withImages > MAX_IMAGE_CHARITIES ? withImages : 0;
  const changed = compared
    .map(({ name, details, images }) => ({ name, details: reencoded ? details : [...details, ...images] }))
    .filter((c) => c.details.length)
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));

  const brief = ({ name, cohort, countries }) => ({ name, cohort: cohort || null, countries: arr(countries) });
  return {
    added: added.map(brief),
    removed: removed.map(brief),
    changed,
    reencoded,
    totals: {
      before: old.size,
      after: now.size,
      stealthBefore: before.stealth?.total ?? null,
      stealthAfter: after.stealth?.total ?? null,
    },
  };
}

export function hasLiveChanges(c) {
  return Boolean(c.added.length || c.removed.length || c.changed.length || c.reencoded || c.totals.stealthBefore !== c.totals.stealthAfter);
}

/**
 * Why a charity is no longer published, from its Airtable row's control fields (fields keyed by name).
 * Internal only: the answer can say that a charity is undercover.
 */
export function describeRemoval(fields, conditions) {
  if (!fields) return 'no row with this name in Airtable any more (deleted or renamed?)';
  const why = [];
  for (const f of conditions.requireUnchecked || []) if (fields[f] === true) why.push(`“${f}” is ticked`);
  for (const f of conditions.requireChecked || []) if (fields[f] !== true) why.push(`“${f}” is unticked`);
  for (const [f, allowed] of selectRules(conditions)) if (!allowed.includes(fields[f])) why.push(`${f} is ${fields[f] ? `“${fields[f]}”` : 'blank'}`);
  const status = fields[conditions.statusField || 'Status'];
  if (conditions.statusIn?.length && !conditions.statusIn.includes(status)) why.push(`Status is ${status ? `“${status}”` : 'blank'}`);
  return why.length ? `${humanList(why)} in Airtable` : 'its Airtable row looks publishable, so this needs a look';
}

/** The message as blocks of lines; a block is never split across two Slack messages unless it is huge. */
function blocks(c, { reasons, directoryUrl, airtableUrl, when }) {
  const out = [];
  const date = when.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  out.push(`*Changes now live in the charity directory* (${date})`);
  if (c.removed.length) {
    out.push(['\n:warning: *No longer on the page*', ...c.removed.map((r) => `• *${esc(r.name)}*${reasons[r.name] ? `: ${esc(reasons[r.name])}` : ''}`)].join('\n'));
  }
  if (c.added.length) {
    out.push(['\n*Now on the page*', ...c.added.map((a) => `• *${esc(a.name)}* (${esc([a.cohort, a.countries.length ? humanList(a.countries) : 'no countries listed'].filter(Boolean).join('; '))})`)].join('\n'));
  }
  if (c.changed.length) {
    out.push('\n*Details changed*');
    for (const x of c.changed) out.push([`• *${esc(x.name)}*`, ...x.details.map((d) => `    ◦ ${esc(d)}`)].join('\n'));
  }
  if (c.reencoded) out.push(`\nLogos or photos changed on ${c.reencoded} charities at once, which usually means they were only re-compressed.`);
  const t = c.totals;
  const totals = [];
  if (t.before !== t.after) totals.push(`${t.after} charities shown (was ${t.before})`);
  if (t.stealthBefore !== t.stealthAfter) totals.push(`${t.stealthAfter ?? 0} counted as in stealth mode (was ${t.stealthBefore ?? 0})`);
  if (totals.length) out.push(`\n${totals.join('; ')}.`);
  out.push(`\nLook wrong? Fix it in <${airtableUrl}|Airtable>; the page updates overnight. <${directoryUrl}|See the directory>`);
  return out;
}

/** One or more Slack messages (Slack truncates very long ones). */
export function formatLiveChanges(c, { reasons = {}, directoryUrl, airtableUrl, when = new Date(), maxChars = 3500 } = {}) {
  const messages = [];
  let current = '';
  for (const b of blocks(c, { reasons, directoryUrl, airtableUrl, when })) {
    if (current && current.length + b.length + 1 > maxChars) {
      messages.push(current);
      current = '';
    }
    current = current ? `${current}\n${b}` : b.trimStart();
  }
  if (current) messages.push(current);
  return messages;
}
