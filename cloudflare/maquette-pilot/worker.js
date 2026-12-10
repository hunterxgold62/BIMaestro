import { reserve, modelRequestCost } from '../family-library/quota.js';

const shareApi = 'https://xqovxfgghbqxwsadzhzl.functions.supabase.co/mep-share';
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inhxb3Z4ZmdnaGJxeHdzYWR6aHpsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTI0MDY5MzMsImV4cCI6MjA2Nzk4MjkzM30.ocKoeuUTLQ_oOr83TtpaJD3RUDOBbwLQ5nJNvOinYlo';
const allowedOrigins = new Set(['https://viewer.bimaestro.fr', 'http://localhost:3000', 'http://localhost:3001']);

function headers(origin) {
  return {
    'Access-Control-Allow-Origin': allowedOrigins.has(origin) ? origin : 'https://viewer.bimaestro.fr',
    'Access-Control-Allow-Headers': 'content-type, authorization',
    'Access-Control-Allow-Methods': 'POST, PUT, OPTIONS',
    'Access-Control-Max-Age': '600',
    'Cache-Control': 'no-store',
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
  };
}

function failure(origin, status, message) {
  return new Response(message, { status, headers: headers(origin) });
}

async function authorize(body, bearer, timeoutMs = 15_000) {
  const response = await fetch(shareApi, {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'content-type': 'application/json', apikey: supabaseKey, ...(bearer ? { authorization: bearer } : {}) },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = new Error(`Supabase ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function authorizationFailure(origin, error, message) {
  return error?.status >= 400 && error.status < 500
    ? failure(origin, error.status, message)
    : failure(origin, 503, 'Vérification Supabase temporairement indisponible');
}

function readControlRequest(request) {
  if (!request.body) throw new Error('Empty request');
  let size = 0;
  const stream = request.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > 16 * 1024) throw new Error('Oversized request');
      controller.enqueue(chunk);
    },
  }));
  return new Response(stream).json();
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function validTarget(id, revision, name) {
  return /^[0-9a-f-]{36}$/.test(id || '') && Number.isSafeInteger(revision) && revision > 0 &&
    /^(index\.zip|tile-\d{5}\.glb\.gz)$/.test(name || '');
}

function nameMarker(publicationName) {
  const readable = String(publicationName || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._ -]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `00 - ${readable || 'Maquette'}.txt`;
}

async function readModelBody(request, expectedBytes) {
  if (!request.body) throw new Error('Missing upload');
  const reader = request.body.getReader();
  const bytes = new Uint8Array(expectedBytes);
  let offset = 0, timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Upload timeout')), 90000); });
  try {
    while (true) {
      const { done, value } = await Promise.race([reader.read(), deadline]);
      if (done) break;
      if (offset + value.length > expectedBytes) throw new Error('Upload too large');
      bytes.set(value, offset); offset += value.length;
    }
    if (offset !== expectedBytes) throw new Error('Incomplete upload');
    return bytes;
  } catch (error) {
    // Do not wait indefinitely for a stalled client to acknowledge cancellation.
    void reader.cancel().catch(() => {}); throw error;
  } finally { clearTimeout(timer); reader.releaseLock(); }
}

export default {
  async scheduled(_event, env) {
    if (env.QUOTA_ENABLED !== 'true') return;
    if (!env.MEP_CLEANUP_SECRET) throw new Error('MEP_CLEANUP_SECRET is missing');
    await authorize({ action: 'cleanup' }, `Bearer ${env.MEP_CLEANUP_SECRET}`, 120_000);
  },

  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const path = new URL(request.url).pathname;
    if (request.method === 'OPTIONS' && ['/asset', '/upload', '/verify', '/delete'].includes(path)) return new Response(null, { status: 204, headers: headers(origin) });
    if (origin && !allowedOrigins.has(origin)) return failure(origin, 403, 'Origine refusée');
    // No bypass or fallback if the shared binding, policy or accounting is unavailable.
    if (env.QUOTA_ENABLED !== 'true') return failure(origin, 503, 'Service temporairement fermé');
    try {
    if (request.method === 'PUT' && path === '/upload') {
      const url = new URL(request.url);
      const publicationId = url.searchParams.get('publicationId');
      const revision = Number(url.searchParams.get('revision'));
      const name = url.searchParams.get('name');
      if (!validTarget(publicationId, revision, name)) return failure(origin, 400, 'Fichier invalide');
      const bearer = request.headers.get('authorization');
      if (!bearer?.startsWith('Bearer ')) return failure(origin, 401, 'Licence requise');
      const authorization = { action: 'r2-upload-authorize', publicationId, revision, name };
      let access;
      try { access = await authorize(authorization, bearer); }
      catch (error) { return authorizationFailure(origin, error, 'Publication non autorisée ou envoi expiré'); }
      const asset = access.asset;
      if (access.publicationId !== publicationId || access.revision !== revision || asset?.name !== name ||
          !Number.isSafeInteger(asset.bytes) || asset.bytes < 1 || asset.bytes > 48 * 1024 * 1024 ||
          !/^[0-9a-f]{64}$/.test(asset.sha256 || '')) return failure(origin, 403, 'Manifeste invalide');
      if (Number(request.headers.get('content-length')) > asset.bytes) return failure(origin, 413, 'Fichier trop volumineux');
      let markerKey = '', markerBody = '', markerBytes = 0;
      if (name === 'index.zip' && typeof access.publicationName === 'string') {
        if (access.publicationName.length > 1000) return failure(origin, 403, 'Nom de publication invalide');
        markerKey = `${publicationId}/${revision}/${nameMarker(access.publicationName)}`;
        markerBody = `Maquette : ${access.publicationName}\nPublication : ${publicationId}\nRévision : ${revision}\n`;
        markerBytes = new TextEncoder().encode(markerBody).byteLength;
      }
      if (!await reserve(env.CATALOG, modelRequestCost('upload', { bytes: asset.bytes, markerBytes })))
        return failure(origin, 429, 'Quota commun atteint ou contrôle expiré');
      let bytes;
      try { bytes = await readModelBody(request, asset.bytes); }
      catch { return failure(origin, 413, 'Envoi incomplet, trop volumineux ou expiré'); }
      if (bytes.byteLength !== asset.bytes || await sha256(bytes) !== asset.sha256) return failure(origin, 409, 'Intégrité incorrecte');
      let current;
      try { current = await authorize(authorization, bearer); }
      catch (error) { return authorizationFailure(origin, error, 'Publication non autorisée ou envoi expiré'); }
      if (current.publicationId !== publicationId || current.revision !== revision || current.asset?.name !== name ||
          current.asset.bytes !== asset.bytes || current.asset.sha256 !== asset.sha256 ||
          !(Date.parse(current.uploadUntil) > Date.now() + 10_000))
        return failure(origin, 409, 'Cet envoi a expiré ou a été remplacé');
      const key = `${publicationId}/${revision}/${name}`;
      const stored = await env.MODELS.put(key, bytes, {
        onlyIf: new Headers({ 'If-None-Match': '*' }),
        customMetadata: { sha256: asset.sha256 },
      });
      if (!stored) {
        if (!await reserve(env.CATALOG, modelRequestCost('verify')))
          return failure(origin, 429, 'Quota commun atteint ou contrôle expiré');
        const existing = await env.MODELS.head(key);
        if (existing?.size !== asset.bytes || existing.customMetadata?.sha256 !== asset.sha256)
          return failure(origin, 409, 'Une copie différente existe pour cette révision');
      } else if (stored.size !== asset.bytes) {
        return failure(origin, 503, 'Envoi R2 incomplet');
      }
      if (markerKey) {
        await env.MODELS.put(markerKey, markerBody);
      }
      return new Response(null, { status: 201, headers: headers(origin) });
    }
    if (request.method === 'POST' && path === '/verify') {
      let input;
      try { input = await readControlRequest(request); } catch { return failure(origin, 400, 'Requête invalide'); }
      const { publicationId, revision, names } = input || {};
      if (!/^[0-9a-f-]{36}$/.test(publicationId || '') || !Number.isSafeInteger(revision) || revision < 1 ||
          !Array.isArray(names) || names.length < 1 || names.length > 32 || names.some(name => !/^(index\.zip|tile-\d{5}\.glb\.gz)$/.test(name))) return failure(origin, 400, 'Lot invalide');
      const bearer = request.headers.get('authorization');
      if (!bearer?.startsWith('Bearer ')) return failure(origin, 401, 'Licence requise');
      let access;
      try { access = await authorize({ action: 'r2-verify-authorize', publicationId, revision, names }, bearer); }
      catch (error) { return authorizationFailure(origin, error, 'Publication non autorisée'); }
      if (access.publicationId !== publicationId || access.revision !== revision || access.assets?.length !== names.length) return failure(origin, 403, 'Manifeste invalide');
      if (new Set(access.assets.map(asset => asset.name)).size !== names.length || access.assets.some(asset =>
        !names.includes(asset.name) || !Number.isSafeInteger(asset.bytes) || asset.bytes < 1 ||
        !/^[0-9a-f]{64}$/.test(asset.sha256 || ''))) return failure(origin, 403, 'Manifeste invalide');
      if (!await reserve(env.CATALOG, modelRequestCost('verify', { count: access.assets.length })))
        return failure(origin, 429, 'Quota commun atteint ou contrôle expiré');
      const objects = await Promise.all(access.assets.map(asset => env.MODELS.head(`${publicationId}/${revision}/${asset.name}`)));
      const valid = objects.filter((object, index) => object?.size === access.assets[index].bytes && object.customMetadata?.sha256 === access.assets[index].sha256);
      return new Response(JSON.stringify({ expected: names.length, valid: valid.length, bytes: valid.reduce((sum, item) => sum + item.size, 0) }),
        { headers: { ...headers(origin), 'content-type': 'application/json' } });
    }
    if (request.method === 'POST' && path === '/delete') {
      let input;
      try { input = await readControlRequest(request); } catch { return failure(origin, 400, 'Requête invalide'); }
      const { publicationId, revision, names } = input || {};
      if (!/^[0-9a-f-]{36}$/.test(publicationId || '') || !Number.isSafeInteger(revision) || revision < 1 ||
          !Array.isArray(names) || names.length < 1 || names.length > 100 || names.some(name => !/^(index\.zip|tile-\d{5}\.glb\.gz)$/.test(name))) return failure(origin, 400, 'Lot invalide');
      const bearer = request.headers.get('authorization');
      if (!bearer?.startsWith('Bearer ')) return failure(origin, 401, 'Accès refusé');
      let access;
      try { access = await authorize({ action: 'r2-delete-authorize', publicationId, revision, names }, bearer); }
      catch (error) { return authorizationFailure(origin, error, 'Suppression non autorisée'); }
      if (access.publicationId !== publicationId || access.revision !== revision || access.names?.length !== names.length ||
          names.some(name => !access.names.includes(name))) return failure(origin, 403, 'Manifeste invalide');
      // R2 deletes are free, but listing the marker files consumes one Class A op.
      if (!await reserve(env.CATALOG, modelRequestCost('delete')))
        return failure(origin, 429, 'Quota commun atteint ou contrôle expiré');
      await env.MODELS.delete(names.map(name => `${publicationId}/${revision}/${name}`));
      const markers = await env.MODELS.list({ prefix: `${publicationId}/${revision}/00 - `, limit: 1000 });
      if (markers.objects.length) await env.MODELS.delete(markers.objects.map(object => object.key));
      if (markers.truncated) return failure(origin, 503, 'Nettoyage incomplet ; aucune réservation remboursée');
      return new Response(null, { status: 204, headers: headers(origin) });
    }
    if (request.method !== 'POST' || path !== '/asset') return failure(origin, 404, 'Introuvable');
    let input;
    try { input = await readControlRequest(request); } catch { return failure(origin, 400, 'Requête invalide'); }
    const { token, revision, name } = input || {};
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,160}$/.test(token) ||
        !Number.isSafeInteger(revision) || revision < 1 ||
        typeof name !== 'string' || !/^[A-Za-z0-9._-]{1,120}$/.test(name)) {
      return failure(origin, 400, 'Fichier invalide');
    }
    let access;
    try { access = await authorize({ action: 'r2-asset', token, revision, name }); }
    catch (error) { return authorizationFailure(origin, error, 'Lien indisponible'); }
    if (!/^[0-9a-f-]{36}$/.test(access.publicationId || '') || access.revision !== revision) {
      return failure(origin, 403, 'Publication non autorisée');
    }
    const asset = access.asset;
    if (asset?.name !== name || !Number.isSafeInteger(asset.bytes) || asset.bytes <= 0 || !/^[0-9a-f]{64}$/.test(asset.sha256 || '')) return failure(origin, 404, 'Fichier inconnu');
    if (!await reserve(env.CATALOG, modelRequestCost('download')))
      return failure(origin, 429, 'Quota commun atteint ou contrôle expiré');
    const object = await env.MODELS.get(`${access.publicationId}/${revision}/${name}`);
    if (!object || object.size !== asset.bytes) return failure(origin, 503, 'Copie R2 absente ou incomplète');
    return new Response(object.body, {
      headers: { ...headers(origin), 'Content-Type': 'application/octet-stream', 'Content-Length': String(object.size) },
    });
    } catch {
      return failure(origin, 503, 'Contrôle du quota ou stockage indisponible ; aucun accès supplémentaire');
    }
  },
};
