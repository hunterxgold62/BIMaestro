import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import ts from '../../../viewer-web/node_modules/typescript/lib/typescript.js';

const source = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
const cleanup = source.slice(source.indexOf('async function cleanupExpiredPublications('), source.indexOf('async function cleanupAbandonedExports('));
const { outputText } = ts.transpileModule(cleanup + '\nexport { cleanupExpiredPublications };', { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
async function run(results, failStorage = false) {
  const calls = [], removed = [], rpcs = [];
  const admin = { rpc: async name => { rpcs.push(name); return { data: 99 }; }, from(table) {
    const call = { table, filters: [] }; calls.push(call);
    const query = new Proxy({}, { get(_, key) {
      if (key === 'then') return (resolve) => resolve(results.shift());
      return (...args) => { call.filters.push([key, ...args]); return query; };
    } });
    return query;
  } };
  globalThis.retentionTest = { admin, publicationOwned: async () => ({ expires_at: '2026-01-01' }), releaseUpload: async () => {}, removeExportAssets: async item => { removed.push(item); return { error: failStorage ? new Error('R2 unavailable') : null }; }, HttpError: Error };
  const { cleanupExpiredPublications } = await import('data:text/javascript;base64,' + Buffer.from('const { admin, publicationOwned, releaseUpload, removeExportAssets, HttpError } = globalThis.retentionTest;\n' + outputText).toString('base64') + '#' + Math.random());
  await cleanupExpiredPublications();
  assert.equal(results.length, 0);
  return { calls, removed, rpcs };
}
const geometry = { publication_id: 'retained', revision: 4 };
let result = await run([{ data: [{ id: 'retained' }] }, { data: [geometry] }, {}]);
assert.deepEqual(result.removed, [geometry]);
assert.equal(result.calls.some(c => c.table === 'mep_publications' && c.filters.some(f => f[0] === 'delete')), false, '30-day cleanup must keep reservations');
result = await run([{ data: [] }]);
assert.deepEqual(result.rpcs, ['mep_purge_expired_publications']);
result = await run([{ data: [{ id: 'retained' }] }, { data: [geometry] }], true);
assert.equal(result.calls.length, 2, 'storage failure must preserve database state');
console.log('PASS: geometry expiry keeps state, five-month purge protects active shares and pending files, R2 failure preserves data');

// Exercise the actual publication entrypoint with a retained share and no
// local publication ID, as when Revit is reopened on another workstation.
const startSource = source.slice(source.indexOf('function publicationIntent('), source.indexOf('\n}', source.indexOf('function publicationIntent(')) + 2) + '\n' + source.slice(source.indexOf('async function startPublication('), source.indexOf('async function completePublication('));
const startJs = ts.transpileModule(startSource + '\nexport { startPublication };', { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const state = { markups: { r: { kind: 'reservation' } }, reservationLots: { MEP: { name: 'Plomberie' } }, valves: { v: false } };
const retained = { id: 'retained', active_revision: 4, expires_at: '2026-01-01T00:00:00Z', scenario_state: state };
const answers = [{ data: retained }, {}, {}];
const calls = [];
let quota = { revision: 5 };
const admin = { rpc: async (name, args) => {
  assert.equal(name, 'mep_reserve_quota_upload');
  assert.deepEqual(args, { p_id: 'retained', p_owner: 'owner', p_bytes: 300_000_000 });
  return { data: quota };
}, from(table) {
  const call = { table, filters: [] }; calls.push(call);
  const query = new Proxy({}, { get(_, key) {
    if (key === 'then') return resolve => resolve(answers.shift());
    return (...args) => { call.filters.push([key, ...args]); return query; };
  } }); return query;
} };
globalThis.retentionStartTest = { admin, reserveUpload: async () => 5, releaseUpload: async () => {}, licenseIdentity: async () => ({ licenseHash: 'owner', licenseKey: 'license', userName: 'Test' }), validateAssets: () => [{ name: 'index.zip', bytes: 1, sha256: 'a'.repeat(64) }], cleanupExpiredPublications: async () => {}, sha256: async () => 'hash', randomToken: () => 'token', cleanName: x => x || 'MEP', r2WorkerUrl: 'https://example.test', maxPackageBytes: 100, maxR2PackageBytes: 2 * 1024 ** 3, maxViewerStorageBytes: 1000, retentionDeadline: () => new Date(Date.now() + 90 * 86400000).toISOString(), HttpError: class extends Error { constructor(status, message) { super(message); this.status = status; } } };
const startModule = await import('data:text/javascript;base64,' + Buffer.from('const { admin, reserveUpload, releaseUpload, licenseIdentity, validateAssets, cleanupExpiredPublications, sha256, randomToken, cleanName, r2WorkerUrl, maxPackageBytes, maxR2PackageBytes, maxViewerStorageBytes, retentionDeadline, HttpError } = globalThis.retentionStartTest;\n' + startJs).toString('base64'));
const start = { packageBytes: 300_000_000, packageSha256: 'a'.repeat(64), storageBackend: 'r2', modelKey: 'same-model' };
const started = await startModule.startPublication({}, start);
assert.equal(started.publicationId, 'retained'); assert.equal(started.revision, 5);
assert(new Date(started.expiresAt).getTime() >= Date.now() + 89 * 86400000);
assert(calls[0].filters.some(f => f[0] === 'eq' && f[1] === 'owner_license_hash' && f[2] === 'owner'));
assert(calls[0].filters.some(f => f[0] === 'eq' && f[1] === 'model_key_hash' && f[2] === 'hash'));
const changed = calls[1].filters.find(f => f[0] === 'update')[1];
assert.equal('scenario_state' in changed, false, 'restoring access must not overwrite reservations');
assert.deepEqual(retained.scenario_state, state); assert.equal(answers.length, 0);
answers.push({ data: retained });
quota = { availableBytes: 200_000_000 };
await assert.rejects(startModule.startPublication({}, start), /200 Mo/);
assert.equal(answers.length, 0, 'quota refusal must precede draft creation');
console.log('PASS: reopening the same model restores retained publication and advances revision without overwriting collaborative state');


const quotaSource = source.slice(source.indexOf('async function publicationQuota('), source.indexOf('async function startPublication('));
const quotaJs = ts.transpileModule(quotaSource + '\nexport { publicationQuota };', {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
let sharedUsage = 0;
globalThis.mepQuotaTest = {
  admin: { rpc(name, args) {
    assert.equal(name, 'mep_storage_summary');
    assert.deepEqual(args, { p_owner: 'same-license' });
    return { single: async () => ({ data: { used_bytes: sharedUsage, limit_bytes: 1_000_000_000 } }) };
  } },
  licenseIdentity: async req => {
    if (!req.licensed) throw new Error('Licence requise');
    return { licenseHash: 'same-license' };
  },
};
const quotaModule = await import('data:text/javascript;base64,' + Buffer.from(
  'const { admin, licenseIdentity } = globalThis.mepQuotaTest;\n' + quotaJs,
).toString('base64'));
assert.deepEqual(await quotaModule.publicationQuota({ licensed: true }), { limitBytes: 1_000_000_000, usedBytes: sharedUsage, remainingBytes: 1_000_000_000 });
sharedUsage = 600_000_000;
for (const app of ['Navisworks', 'Revit']) {
  assert.deepEqual(await quotaModule.publicationQuota({ licensed: true, app }), { limitBytes: 1_000_000_000, usedBytes: sharedUsage, remainingBytes: 400_000_000 });
}
await assert.rejects(quotaModule.publicationQuota({ licensed: false }), /Licence requise/);
console.log('PASS: Revit and Navisworks see the same authenticated license balance');
