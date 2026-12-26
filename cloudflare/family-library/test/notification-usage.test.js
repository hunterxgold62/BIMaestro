import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { summarizeAccountUsage } from '../account-usage.js';
import { renewQuota } from '../quota-renewal.js';

const readConfig = 'GetBucketNotificationConfiguration';
const readSippy = 'GetBucketSippyConfiguration';
const now = new Date('2026-12-26T09:20:53.351Z');
const current = '2027-01-27T00:00:00.000Z';
const metrics = (...actions) => summarizeAccountUsage({
  r2OperationsAdaptiveGroups: actions.map(([actionType, requests]) => ({
    dimensions: { actionType }, sum: { requests },
  })),
  r2StorageAdaptiveGroups: [],
  workersInvocationsAdaptive: [],
  d1AnalyticsAdaptiveGroups: [],
});

test('counts notification reads against both budgets and leaves object bytes unchanged', () => {
  const base = metrics(['PutObject', 2], ['GetObject', 3], ['DeleteObject', 1]);
  assert.deepEqual(metrics(['PutObject', 2], ['GetObject', 3], ['DeleteObject', 1], [readConfig, 4]),
    { ...base, r2_a: 6, r2_b: 7 });
});

test('Sippy reads and notification reads in the same interval use both budgets', () => {
  const base = metrics();
  assert.deepEqual(metrics([readSippy, 2]), { ...base, r2_a: 2, r2_b: 2 });
  assert.deepEqual(metrics([readConfig, 4], [readSippy, 2]), { ...base, r2_a: 6, r2_b: 6 });
});

test('other unclassified requests and malformed configuration metrics still fail closed', () => {
  assert.throws(() => metrics(['UnlistedOperation', 1]), /Unclassified R2 operation/);
  assert.throws(() => metrics(['GetBucketOtherConfiguration', 1]), /Unclassified R2 operation/);
  assert.throws(() => metrics(['PutBucketSippyConfiguration', 1]), /Unclassified R2 operation/);
  for (const action of [readConfig, readSippy]) {
    for (const n of [-1, 0.1, null, '1']) assert.throws(() => metrics([action, n]), /Invalid metric/);
  }
});

test('a configuration read permits the check without bypassing a full operations budget', async t => {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  sql.prepare("UPDATE quota_policy SET enabled=1, scope='account', r2_bytes_limit=100000000000, verified_until=?").run(current);
  const db = { prepare(query) { return { first: async () => sql.prepare(query).get() }; } };
  const state = () => sql.prepare('SELECT * FROM quota_state').get();
  const before = state();
  const usage = async () => metrics([readConfig, 3], [readSippy, 2]);
  assert.deepEqual(await renewQuota(db, usage, { now }), { status: 'current', deadline: current });
  for (const [action, amount, code] of [['PutObject', 800000, /r2_a/], ['GetObject', 8000000, /r2_b/]]) {
    for (const extra of [readConfig, readSippy]) {
      await assert.rejects(renewQuota(db, async () => metrics([action, amount], [extra, 1]), { now }), code);
    }
  }
  assert.deepEqual(state(), before);
  assert.equal(sql.prepare('SELECT verified_until FROM quota_policy').get().verified_until, current);
});
