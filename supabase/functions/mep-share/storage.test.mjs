import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import ts from '../../../viewer-web/node_modules/typescript/lib/typescript.js';

const source = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
const list = source.slice(source.indexOf('async function publicationList('), source.indexOf('\n}', source.indexOf('async function storageSummary(')) + 2);
const { outputText } = ts.transpileModule(list, { compilerOptions: { target: ts.ScriptTarget.ES2022 } });
const future = new Date(Date.now() + 3600000).toISOString();
const model = {
  id: 'a', name: 'Cannes', expires_at: future, active_revision: 1, revision_counter: 2,
  mep_exports: [{ revision: 1, package_bytes: 350 }, { revision: 2, package_bytes: 400 }],
};
let limit = 4e9;
const query = {
  rpc(name, args) {
    assert.equal(name, 'mep_storage_summary');
    assert.deepEqual(args, { p_owner: 'owner' });
    return { single: async () => ({ data: { limit_bytes: limit, used_bytes: 1100 } }) };
  },
  from(table) { assert.equal(table, 'mep_publications'); return this; },
  select() { return this; },
  eq(column, hash) { assert.equal(column, 'owner_license_hash'); assert.equal(hash, 'owner'); return this; },
  order() { return this; },
  range(start, end) {
    assert.deepEqual([start, end], [0, 99]);
    return { data: [model, { ...model, id: 'b', expires_at: '2020-01-01' },
      { ...model, id: 'c', upload_until: future },
      { ...model, id: 'd', upload_until: future, pending_upload_bytes: 200 },
      { ...model, id: 'e', mep_exports: [] }] };
  },
};
const load = new Function('admin', 'licenseIdentity', outputText + '\nreturn {publicationList,publicationQuota};');
const api = load(query, async () => ({ licenseHash: 'owner' }));
const summary = await api.publicationList({});
assert.equal(summary.limitBytes, 4e9);
assert.equal(summary.remainingBytes, 4e9 - 1100);
assert.deepEqual(await api.publicationQuota({}), { limitBytes: 4e9, usedBytes: 1100, remainingBytes: 4e9 - 1100 });
limit = 0;
assert.equal((await api.publicationQuota({})).remainingBytes, 0);
assert.equal(summary.usedBytes, 1100);
assert.deepEqual(summary.items.map(x => x.bytes), [350, 0, 400, 350, 0]);
assert.deepEqual(summary.items.map(x => x.days), [1, 0, 1, 1, 0]);
assert.equal(summary.items[2].busy, true);
assert.ok(!('mep_exports' in summary.items[0]));
