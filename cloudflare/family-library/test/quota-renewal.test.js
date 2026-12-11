import { RENEWAL_CRON, runScheduledQuotaRenewal } from '../quota-renewal-worker.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { METRICS } from '../quota.js';
import { renewQuota } from '../quota-renewal.js';

const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
const now = new Date('2026-12-20T08:00:00.000Z');
const previous = '2026-12-27T00:00:00.000Z';
const deadline = '2027-01-27T00:00:00.000Z';
const healthyUsage = async () => Object.fromEntries(METRICS.map(metric => [metric, 1]));

function harness(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(schema);
  sqlite.prepare(`UPDATE quota_policy SET enabled=1, scope='account',
    r2_bytes_limit=100000000000, verified_until=?`).run(previous);

  const first = (sql, ...args) => sqlite.prepare(sql).get(...args);
  const db = {
    prepare: sql => ({ first: async () => first(sql), bind: (...args) => ({
      first: async () => first(sql, ...args),
    }) }),
  };
  return { db, sqlite, first };
}

test('renews only the date and leaves the shared reserves intact', async t => {
  const { db, first } = harness(t);
  const before = first('SELECT * FROM quota_policy');
  const reserves = first('SELECT * FROM quota_state');
  assert.deepEqual(await renewQuota(db, healthyUsage, { now }), { status: 'renewed', deadline });
  assert.deepEqual({ ...first('SELECT * FROM quota_policy') }, { ...before, verified_until: deadline });
  assert.deepEqual(first('SELECT * FROM quota_state'), reserves);
});

test('dry run validates account usage and keeps the original deadline', async t => {
  const { db, first } = harness(t);
  assert.deepEqual(await renewQuota(db, healthyUsage, { now, dryRun: true }), { status: 'validated', deadline: previous });
  assert.equal(first('SELECT verified_until FROM quota_policy').verified_until, previous);
});

test('checks account usage without shortening a later deadline', async t => {
  const { db, sqlite } = harness(t);
  const later = '2027-02-27T00:00:00.000Z';
  sqlite.prepare('UPDATE quota_policy SET verified_until=?').run(later);
  assert.deepEqual(await renewQuota(db, healthyUsage, { now }),
    { status: 'current', deadline: later });
});

test('declines renewal when observed data is missing or above quota', async t => {
  const { db, first } = harness(t);
  await assert.rejects(renewQuota(db, async () => ({}), { now }), /r2_bytes/);
  await assert.rejects(renewQuota(db, async () => ({ ...await healthyUsage(), r2_bytes: 100000000001 }), { now }),
    /r2_bytes/);
  assert.equal(first('SELECT verified_until FROM quota_policy').verified_until, previous);
});

test('atomically declines renewal when reserves cross a limit during analytics', async t => {
  const { db, first, sqlite } = harness(t);
  await assert.rejects(renewQuota(db, async () => {
    sqlite.exec('UPDATE quota_state SET d1_writes=80000');
    return healthyUsage();
  }, { now }), /changed during renewal/);
  assert.equal(first('SELECT verified_until FROM quota_policy').verified_until, previous);
});

test('scheduled renewal validates the provider metrics with a read-only credential', async t => {
  const { db, first } = harness(t);
  const callbacks = [];
  t.mock.timers.enable({ apis: ['Date'], now });
  t.mock.method(console, 'log', (...args) => callbacks.push(args));
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    requests.push(url);
    assert.equal(opts.headers.Authorization, 'Bearer test-analytics-token');
    if (url.endsWith('/graphql')) {
      return Response.json({ data: { viewer: { accounts: [{
        r2OperationsAdaptiveGroups: [
          { dimensions: { actionType: 'PutObject' }, sum: { requests: 2 } },
          { dimensions: { actionType: 'GetObject' }, sum: { requests: 32 } },
        ],
        r2StorageAdaptiveGroups: ['bimaestro-families', 'bimaestro-maquettes'].map(bucketName => ({
          dimensions: { bucketName, storageClass: 'Standard' },
          max: { payloadSize: 1024, metadataSize: 128, objectCount: 1 },
        })),
        workersInvocationsAdaptive: [{ sum: { requests: 20 } }],
        d1AnalyticsAdaptiveGroups: [{ sum: { rowsRead: 512, rowsWritten: 4 } }],
      }] } } });
    }
    assert.equal(url, 'https://api.cloudflare.com/client/v4/analytics/sql');
    assert.match(JSON.parse(opts.body).query, /states\.d1Storage/);
    return Response.json({
      data: [{ databaseId: '1918916c-c5cb-4165-8db2-0532291d859c', bytes: 53000 }],
    });
  });
  const env = { CATALOG: db, QUOTA_ANALYTICS_TOKEN: 'test-analytics-token' };
  await runScheduledQuotaRenewal({ cron: '' }, env);
  assert.equal(first('SELECT verified_until FROM quota_policy').verified_until, previous);
  await runScheduledQuotaRenewal({ cron: RENEWAL_CRON }, env);
  assert.equal(first('SELECT verified_until FROM quota_policy').verified_until, deadline);
  assert.equal(requests.length, 4);
  assert.deepEqual(callbacks, [
    ['quota_renewal_validated', previous],
    ['quota_renewal_renewed', deadline],
  ]);
});

test('scheduled renewal preserves the date when Cloudflare refuses metrics access', async t => {
  const { db, first } = harness(t);
  const errors = [];
  t.mock.method(console, 'error', (...args) => errors.push(args));
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    success: false, errors: [{ code: 9109 }],
  }, { status: 403 }));
  await assert.rejects(runScheduledQuotaRenewal({ cron: RENEWAL_CRON }, {
    CATALOG: db, QUOTA_ANALYTICS_TOKEN: 'test-analytics-token',
  }), /HTTP 403/);
  assert.equal(first('SELECT verified_until FROM quota_policy').verified_until, previous);
  assert.equal(errors[0][0], 'quota_renewal_failed');
});
