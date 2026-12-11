import { FREE_LIMITS, METRICS, R2_STORAGE_CEILING, requestCost } from './quota.js';

const limits = { ...FREE_LIMITS, r2_bytes: R2_STORAGE_CEILING };
const maximum = Object.fromEntries(METRICS.map(metric => [
  metric, Math.floor(limits[metric] * (metric === 'r2_bytes' ? 1 : 0.8)),
]));
const catalogueCost = requestCost('list');
const policyConditions = METRICS.map(metric =>
  `typeof(p.${metric}_limit) = 'integer' AND p.${metric}_limit = ${limits[metric]}`).join(' AND ');
const stateConditions = METRICS.map(metric =>
  `typeof(s.${metric}) = 'integer' AND s.${metric} BETWEEN 0 AND ${maximum[metric] - (catalogueCost[metric] ?? 0)}`).join(' AND ');
const policySelection = `FROM quota_policy AS p JOIN quota_state AS s USING (id)
  WHERE p.id = 1 AND p.enabled = 1 AND p.scope = 'account' AND p.threshold_percent = 80
    AND ${policyConditions} AND ${stateConditions}`;
const selectPolicy = `SELECT p.verified_until ${policySelection}`;
const updatePolicy = `UPDATE quota_policy SET verified_until = ?
  WHERE id = 1 AND verified_until = ?
  AND EXISTS (SELECT 1 ${policySelection})
  RETURNING verified_until`;

export function renewalDeadline(now) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + (now.getUTCDate() >= 20 ? 1 : 0), 27)).toISOString();
}

export async function renewQuota(db, readAccountUsage, { now = new Date(), dryRun = false } = {}) {
  const deadline = renewalDeadline(now);
  const policy = await db.prepare(selectPolicy).first();
  if (!policy) throw new Error('Quota policy or reserved budget failed validation');

  const previous = policy.verified_until;
  const previousMs = Date.parse(previous);
  if (!Number.isFinite(previousMs) || new Date(previousMs).toISOString() !== previous) {
    throw new Error('Quota policy has an invalid validation deadline');
  }
  const observed = await readAccountUsage(now);
  for (const metric of METRICS) {
    const value = observed?.[metric];
    if (!Number.isFinite(value) || value < 0 ||
        Math.ceil(value) + (catalogueCost[metric] ?? 0) > maximum[metric]) {
      throw new Error(`Invalid or insufficient account usage margin for ${metric}`);
    }
  }

  if (dryRun) return { status: 'validated', deadline: previous };
  if (previous >= deadline) return { status: 'current', deadline: previous };
  const changed = await db.prepare(updatePolicy).bind(deadline, previous).first();
  if (changed?.verified_until === deadline) return { status: 'renewed', deadline };

  // Another renewal can win between the read and update. Recheck the policy and meters.
  const current = await db.prepare(selectPolicy).first();
  if (current?.verified_until >= deadline) return { status: 'current', deadline: current.verified_until };
  throw new Error('Quota policy or reserved budget changed during renewal');
}
