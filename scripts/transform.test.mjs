// Unit tests for the pure Airtable -> charities.json transform (`npm test`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPublishFormula } from './lib/airtable.mjs';
import { assertAllowlisted, countStealth, transform } from './lib/transform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await readFile(path.join(ROOT, 'config', 'publish.json'), 'utf8'));
const continents = JSON.parse(await readFile(path.join(ROOT, 'data', 'continents.json'), 'utf8'));
const LABEL = config.labelTags.tags[0];

const publishable = (fields) => ({
  id: 'recAAAAAAAAAAAAAA',
  fields: { 'Display name': 'Example Charity', 'Website ready?': true, 'AIM affiliation': 'AIM-promoted', Status: 'Active', Countries: ['Global'], ...fields },
});

test('a label tag is published as a card label, not as a cause', () => {
  const { data, warnings } = transform(
    { website: [publishable({ 'Cause tags': ['Global health', LABEL] })], founders: [] },
    { config, continents },
  );
  const [c] = data.charities;
  assert.deepEqual(c.causes, ['Global health']);
  assert.deepEqual(c.labels, [LABEL]);
  assert.ok(!data.causes.includes(LABEL), 'label must not become a cause filter');
  assert.ok(!warnings.some((w) => w.includes(LABEL)), 'label must not be reported as an unknown tag');
  assertAllowlisted(data);
});

test('charities without a label get an empty list, and unknown tags are still dropped', () => {
  const { data, warnings } = transform(
    { website: [publishable({ 'Cause tags': ['Policy', 'Not a real tag'] })], founders: [] },
    { config, continents },
  );
  assert.deepEqual(data.charities[0].labels, []);
  assert.deepEqual(data.charities[0].causes, ['Policy']);
  assert.ok(warnings.some((w) => w.includes('Not a real tag')));
});

test('stealth counts ignore label tags', () => {
  const rec = { id: 'recBBBBBBBBBBBBBB', fields: { 'AIM affiliation': 'AIM-black', Status: 'Active', 'Cause tags': ['Animal welfare', LABEL] } };
  const counts = countStealth([rec], { conditions: config.stealthConditions, causeTags: config.causeTags });
  assert.deepEqual(counts, { total: 1, byCause: { 'Animal welfare': 1 } });
});

test('AIM affiliation decides who can be on the page, and "Exclude from website" overrides it', () => {
  const published = (fields) => transform({ website: [publishable(fields)], founders: [] }, { config, continents }).data.charities.length === 1;
  for (const value of ['AIM-promoted', 'AIM-listed', 'Unique']) {
    assert.ok(published({ 'AIM affiliation': value }), value);
    assert.ok(!published({ 'AIM affiliation': value, 'Exclude from website': true }), `${value}, excluded`);
    assert.ok(!published({ 'AIM affiliation': value, 'Website ready?': undefined }), `${value}, not ready`);
  }
  for (const value of ['AIM-black', 'TBD', 'Something new', '', undefined]) assert.ok(!published({ 'AIM affiliation': value }), String(value));
});

test('only AIM-black charities are counted as in stealth mode', () => {
  const rec = (fields) => ({ id: 'rec', fields: { Status: 'Active', 'Cause tags': ['Animal welfare'], ...fields } });
  const records = [rec({ 'AIM affiliation': 'AIM-black' }), rec({ 'AIM affiliation': 'AIM-promoted' }), rec({}), rec({ 'AIM affiliation': 'AIM-black', 'Exclude from website': true })];
  assert.equal(countStealth(records, { conditions: config.stealthConditions, causeTags: config.causeTags }).total, 1);
});

test('the Airtable filter carries the same rule', () => {
  const formula = buildPublishFormula(config.publishConditions);
  assert.match(formula, /OR\(\{AIM affiliation\}="AIM-promoted",\{AIM affiliation\}="AIM-listed",\{AIM affiliation\}="Unique"\)/);
  assert.doesNotMatch(formula, /comment|Undercover/);
  assert.throws(() => buildPublishFormula({ selectIn: { 'AIM affiliation': [] } }), /lists no values/);
});
