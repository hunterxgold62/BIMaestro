import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from '../../../viewer-web/node_modules/typescript/lib/typescript.js';

const source = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function load(name, next, mocks) {
  const part = source.slice(source.indexOf('async function ' + name + '('), source.indexOf('async function ' + next + '('));
  const compiled = ts.transpileModule(part + '\nexport { ' + name + ' };', {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const injected = { HttpError, ...mocks };
  globalThis.mepSecurityTest = injected;
  const moduleSource = 'const { ' + Object.keys(injected).join(', ') + ' } = globalThis.mepSecurityTest;\n' + compiled;
  return (await import('data:text/javascript;base64,' + Buffer.from(moduleSource).toString('base64') + '#' + Math.random()))[name];
}

test('publication access rechecks expiration, licence status and enrolled device', async () => {
  const license = { status: 'active', expires_at: '2099-01-01', machine_ids: ['known-device'] };
  const database = { data: license };
  const jwt = { license_key: 'known-license', machine_id: 'known-device', exp: Math.floor(Date.now() / 1000) + 60 };
  const identity = await load('licenseIdentity', 'shareAccess', {
    verify: async () => jwt, hmacKey: {}, sha256: async () => 'owner', cleanName: value => value,
    admin: { from(table) {
      const query = { select: () => query, eq: () => query, order: () => query, limit: () => query,
        maybeSingle: async () => table === 'licenses' ? database : { data: null } };
      return query;
    } },
  });
  const request = new Request('https://example.test', { headers: { authorization: 'Bearer fixture' } });
  assert.equal((await identity(request)).licenseHash, 'owner');
  license.machine_ids = [];
  await assert.rejects(identity(request), { status: 403 });
  license.machine_ids = ['known-device'];
  license.status = 'disabled';
  await assert.rejects(identity(request), { status: 403 });
  license.status = 'active';
  license.expires_at = '2020-01-01';
  await assert.rejects(identity(request), { status: 403 });
  database.error = true;
  await assert.rejects(identity(request), { status: 503 });
  jwt.exp = 0;
  await assert.rejects(identity(request), { status: 401 });
});

test('verification must succeed before the atomic activation and a repeated completion is safe', async t => {
  let verificationComplete = false;
  const publication = { id: 'test-model', active_revision: 1, expires_at: '2099-01-01' };
  const asset = { name: 'index.zip', bytes: 42 };
  let activations = 0;
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    expected: 1, valid: verificationComplete ? 1 : 0, bytes: verificationComplete ? 42 : 0,
  }));
  const complete = await load('completePublication', 'resolveShare', {
    licenseIdentity: async () => ({ licenseHash: 'owner' }),
    publicationOwned: async () => publication, requireUpload: () => {},
    r2WorkerUrl: 'https://worker.example.test',
    admin: {
      from() {
        const query = { select: () => query, eq: () => query, single: async () =>
          ({ data: { package_bytes: 42, manifest: { storage_backend: 'r2', assets: [asset] } } }) };
        return query;
      },
      async rpc(name, args) {
        assert.equal(name, 'mep_activate_verified_export');
        assert.deepEqual(args, { p_id: 'test-model', p_owner: 'owner', p_revision: 2 });
        activations++;
        publication.active_revision = 2;
        return { data: { expiresAt: publication.expires_at, removedValveIds: ['obsolete-valve'] } };
      },
    },
  });
  const request = new Request('https://example.test');
  const body = { publicationId: 'test-model', revision: 2 };
  await assert.rejects(complete(request, body), { status: 409 });
  assert.equal(activations, 0);
  verificationComplete = true;
  assert.deepEqual((await complete(request, body)).removedValveIds, ['obsolete-valve']);
  assert.equal((await complete(request, body)).active, true);
  assert.equal(activations, 1);
});
