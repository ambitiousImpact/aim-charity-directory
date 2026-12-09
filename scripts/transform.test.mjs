// Unit tests for the pure Airtable -> charities.json transform (`npm test`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertAllowlisted, countStealth, transform } from './lib/transform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await readFile(path.join(ROOT, 'config', 'publish.json'), 'utf8'));
const continents = JSON.parse(await readFile(path.join(ROOT, 'data', 'continents.json'), 'utf8'));
const LABEL = config.labelTags.tags[0];

const publishable = (fields) => ({
  id: 'recAAAAAAAAAAAAAA',
  fields: { 'Display name': 'Example Charity', 'Website ready?': true, Status: 'Active', Countries: ['Global'], ...fields },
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
  const rec = { id: 'recBBBBBBBBBBBBBB', fields: { 'Undercover?': true, Status: 'Active', 'Cause tags': ['Animal welfare', LABEL] } };
  const counts = countStealth([rec], { conditions: config.stealthConditions, causeTags: config.causeTags });
  assert.deepEqual(counts, { total: 1, byCause: { 'Animal welfare': 1 } });
});
