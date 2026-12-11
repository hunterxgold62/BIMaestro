import { accountUsageQuery, summarizeAccountUsage } from './account-usage.js';
import { renewQuota } from './quota-renewal.js';

const ACCOUNT = 'fafe3694a73c1a868a3d02097f0d6448';
const CATALOG = '1918916c-c5cb-4165-8db2-0532291d859c';
export const RENEWAL_CRON = '20 9 * * *';
const D1_STORAGE_QUERY = `SELECT databaseId, max(databaseSizeBytes) AS bytes
  FROM states.d1Storage
  WHERE accountTag = $account AND timestamp >= $start
  GROUP BY databaseId LIMIT 1000`;

async function analyticsRequest(path, token, body) {
  const response = await fetch('https://api.cloudflare.com/client/v4/' + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  if (!response.ok || result.success === false || result.errors?.length) {
    const code = result.errors?.[0]?.code;
    throw new Error(`Cloudflare analytics ${path}: HTTP ${response.status}${Number.isSafeInteger(code) ? ' (' + code + ')' : ''}`);
  }
  return result;
}

export async function readQuotaUsage(token, now) {
  if (!token) throw new Error('Missing quota analytics credential');
  const [graphql, d1] = await Promise.all([
    analyticsRequest('graphql', token, { query: accountUsageQuery(ACCOUNT, now) }),
    analyticsRequest('analytics/sql', token, {
      query: D1_STORAGE_QUERY,
      params: { account: ACCOUNT, start: new Date(now.getTime() - 48 * 3600000).toISOString() },
    }),
  ]);

  const accounts = graphql.data?.viewer?.accounts;
  if (!Array.isArray(accounts) || accounts.length !== 1) throw new Error('Incomplete quota account analytics');
  const usage = accounts[0];
  const totals = summarizeAccountUsage(usage);
  const buckets = new Set(usage.r2StorageAdaptiveGroups.map(row => row.dimensions.bucketName));
  if (!buckets.has('bimaestro-families') || !buckets.has('bimaestro-maquettes')) {
    throw new Error('Missing production buckets from R2 statistics');
  }

  if (!Array.isArray(d1.data) || d1.data.length === 0 || d1.data.length >= 1000) {
    throw new Error('Incomplete D1 storage statistics');
  }
  const databaseIds = new Set();
  for (const { databaseId, bytes } of d1.data) {
    if (typeof databaseId !== 'string' || databaseIds.has(databaseId) ||
        !Number.isSafeInteger(bytes) || bytes < 0) {
      throw new Error('Invalid D1 storage statistics');
    }
    databaseIds.add(databaseId);
    totals.d1_bytes += bytes;
  }
  if (!databaseIds.has(CATALOG)) throw new Error('Missing production database from D1 statistics');
  return totals;
}

export async function runScheduledQuotaRenewal(controller, env) {
  const dryRun = controller.cron !== RENEWAL_CRON;
  try {
    const result = await renewQuota(env.CATALOG, now => readQuotaUsage(env.QUOTA_ANALYTICS_TOKEN, now), {
      now: new Date(),
      dryRun,
    });
    console.log('quota_renewal_' + result.status, result.deadline);
  } catch (error) {
    console.error('quota_renewal_failed', error.message);
    throw error;
  }
}
