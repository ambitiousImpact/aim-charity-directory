// Unit tests for the "what changed on the live page" Slack report (no network). Run with `npm test`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareLive, describeRemoval, formatLiveChanges, hasLiveChanges, textDiff } from './lib/live-changes.mjs';

const founder = (name, extra = {}) => ({ name, role: 'Co-founder', photo: { src: `img/${name}-1.webp` }, linkedin: null, ...extra });
const charity = (name, extra = {}) => ({
  id: name.toLowerCase().replace(/\s+/g, '-'),
  name,
  blurb: 'Helps people in many places live better lives every day.',
  url: `https://${name.toLowerCase().replace(/\s+/g, '')}.org/`,
  causes: ['Policy'],
  labels: [],
  countries: ['India', 'Kenya'],
  cohort: '2024 H1',
  status: 'Active',
  logo: { src: 'img/logo-1.webp' },
  founders: [founder(`${name} Founder`)],
  ...extra,
});
const site = (charities, stealth = 8) => ({ charities, stealth: { total: stealth, byCause: {} } });
const links = { directoryUrl: 'https://d.example', airtableUrl: 'https://a.example', when: new Date('2026-12-17T03:30:00Z') };
const conditions = {
  requireChecked: ['Website ready?'],
  requireUnchecked: ['Exclude from website'],
  selectIn: { 'AIM affiliation': ['AIM-promoted', 'AIM-listed'] },
  statusField: 'Status',
  statusIn: ['Active', 'Shutdown', 'Merged'],
};

test('nothing changed: no message, and the order of countries or cards is not a change', () => {
  const a = site([charity('One'), charity('Two')]);
  const b = site([charity('Two', { countries: ['Kenya', 'India'] }), charity('One')]);
  assert.ok(!hasLiveChanges(compareLive(a, b)));
});

test('a misclick: a charity drops off, with the reason and the new total', () => {
  const c = compareLive(site([charity('One'), charity('Charity Two')]), site([charity('One')]));
  assert.ok(hasLiveChanges(c));
  const why = describeRemoval({ 'Website ready?': true, 'AIM affiliation': 'AIM-promoted', 'Exclude from website': true, Status: 'Active' }, conditions);
  const [text] = formatLiveChanges(c, { ...links, reasons: { 'Charity Two': why } });
  assert.match(text, /No longer on the page\*\n• \*Charity Two\*: “Exclude from website” is ticked in Airtable/);
  assert.match(text, /1 charities shown \(was 2\)/);
});

test('a charity comes back', () => {
  const [text] = formatLiveChanges(compareLive(site([charity('One')]), site([charity('One'), charity('Charity Two')])), links);
  assert.match(text, /Now on the page\*\n• \*Charity Two\* \(2024 H1; India and Kenya\)/);
  assert.doesNotMatch(text, /No longer/);
});

test('every published field of a charity is compared', () => {
  const before = charity('One');
  const edits = {
    blurb: ['Helps people in some places live better lives every day.', /Blurb/],
    url: ['https://new.org/', /Website: one\.org → new\.org/],
    causes: [['Research'], /Cause areas: added Research; removed Policy$/],
    labels: [['AIM-accelerated'], /Labels: added AIM-accelerated$/],
    countries: [[], /Countries: removed India and Kenya; now none$/],
    cohort: ['2025 H1', /Cohort: 2024 H1 → 2025 H1/],
    status: ['Shutdown', /Status: Active → Shutdown/],
    logo: [{ src: 'img/logo-2.webp' }, /Logo changed/],
    founders: [[founder('Someone Else')], /Founder added: Someone Else/],
  };
  for (const [key, [value, expected]] of Object.entries(edits)) {
    const c = compareLive(site([before]), site([{ ...before, [key]: value }]));
    assert.equal(c.changed.length, 1, key);
    assert.match(c.changed[0].details.join('\n'), expected);
  }
  // A field added to the published file later must be added to the comparison too.
  assert.deepEqual(Object.keys(before).filter((k) => !(k in edits)).sort(), ['id', 'name']);
});

test('a long list shows only what was added or removed', () => {
  const many = ['Ecuador', 'Argentina', 'Brazil', 'Mexico', 'Peru'];
  const c = compareLive(site([charity('One', { countries: [...many, 'Guatamala'] })]), site([charity('One', { countries: [...many, 'Guatemala'] })]));
  assert.deepEqual(c.changed[0].details, ['Countries: added Guatemala; removed Guatamala']);
});

test('founder edits: role, LinkedIn, photo and removal', () => {
  const before = charity('One', { founders: [founder('Ana'), founder('Ben')] });
  const after = charity('One', { founders: [founder('Ana', { role: 'CEO', linkedin: 'https://www.linkedin.com/in/ana/', photo: { src: 'img/new.webp' } })] });
  const text = compareLive(site([before]), site([after])).changed[0].details.join('\n');
  for (const r of [/Founder removed: Ben/, /Ana's role: Co-founder → CEO/, /Ana's LinkedIn: blank → linkedin\.com\/in\/ana/, /Ana's photo changed/]) assert.match(text, r);
});

test('a rename is one change, not a removal and an addition', () => {
  const before = charity('Samara Health', { url: null });
  const after = { ...before, id: 'samara', name: 'Samara' };
  const c = compareLive(site([before]), site([after]));
  assert.deepEqual([c.added.length, c.removed.length], [0, 0]);
  assert.deepEqual(c.changed, [{ name: 'Samara', details: ['Name: Samara Health → Samara'] }]);
});

test('many images changing at once is reported as a count', () => {
  const many = Array.from({ length: 12 }, (_, i) => charity(`C${i}`));
  const c = compareLive(site(many), site(many.map((x) => ({ ...x, logo: { src: 'img/logo-2.webp' } }))));
  assert.equal(c.changed.length, 0);
  assert.equal(c.reencoded, 12);
  assert.match(formatLiveChanges(c, links)[0], /changed on 12 charities at once/);
});

test('a change in the stealth count alone is reported', () => {
  const c = compareLive(site([charity('One')], 8), site([charity('One')], 7));
  assert.ok(hasLiveChanges(c));
  assert.match(formatLiveChanges(c, links)[0], /7 counted as in stealth mode \(was 8\)/);
});

test('removal reasons', () => {
  assert.match(describeRemoval({ 'AIM affiliation': 'AIM-listed', Status: 'Pre-launch' }, conditions), /“Website ready\?” is unticked and Status is “Pre-launch”/);
  assert.match(describeRemoval(undefined, conditions), /no row with this name/);
  assert.match(describeRemoval({ 'Website ready?': true, 'AIM affiliation': 'AIM-black', Status: 'Active' }, conditions), /^AIM affiliation is “AIM-black” in Airtable$/);
  assert.match(describeRemoval({ 'Website ready?': true, 'AIM affiliation': 'AIM-listed', Status: 'Active' }, conditions), /needs a look/);
});

test('blurb changes show only the part that changed', () => {
  const d = textDiff('one two three four five six seven eight nine ten', 'one two three four five six SEVEN eight nine ten', { context: 2 });
  assert.deepEqual(d, { before: '…five six seven eight nine…', after: '…five six SEVEN eight nine…' });
});

test('special characters are escaped and long reports are split', () => {
  const before = Array.from({ length: 60 }, (_, i) => charity(`Food & Water <${i}>`));
  const after = before.map((x) => ({ ...x, blurb: 'A completely different sentence about what the charity does for people.' }));
  const messages = formatLiveChanges(compareLive(site(before), site(after)), links);
  assert.ok(messages.length > 1);
  for (const m of messages) assert.ok(m.length <= 3500);
  assert.match(messages[0], /Food &amp; Water &lt;0&gt;/);
});
