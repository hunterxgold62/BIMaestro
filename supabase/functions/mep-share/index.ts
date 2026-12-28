import { validateAssets, exportPaths, maxR2PackageBytes, type Asset } from "./assets.ts";
import { validateMarkup } from "./markup.ts";
import { updateReservationLot } from "./lots.ts";
import { validateAnalysis } from "./analysis.ts";
import { serve } from "https://deno.land/std@0.192.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { create, verify } from "https://deno.land/x/djwt@v2.4/mod.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ??
  Deno.env.get("SERVICE_ROLE_KEY") ?? "";
const jwtSecret = Deno.env.get("JWT_SECRET") ?? "";
const cleanupSecret = Deno.env.get("MEP_CLEANUP_SECRET") ?? "";
if (!supabaseUrl || !serviceRoleKey || !jwtSecret) {
  throw new Error("Missing Supabase configuration");
}

const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false },
});
const encoder = new TextEncoder();
const hmacKey = await crypto.subtle.importKey(
  "raw", encoder.encode(jwtSecret), { name: "HMAC", hash: "SHA-256" },
  false, ["sign", "verify"],
);
const allowedOrigins = new Set([
  "https://viewer.bimaestro.fr",
  "https://bimaestro-mep-viewer.hunterxgold.chatgpt.site",
  "http://localhost:3000",
]);
const retentionDays = 90;
const retentionDeadline = () => new Date(Date.now() + retentionDays * 86400000).toISOString();
const maxPackageBytes = 50 * 1024 * 1024;
const maxViewerStorageBytes = 850 * 1024 * 1024;
const r2WorkerUrl = "https://bimaestro-maquette-pilot.bimaestro-community.workers.dev";

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function cors(req: Request): HeadersInit {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": allowedOrigins.has(origin)
      ? origin
      : "https://viewer.bimaestro.fr",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Referrer-Policy": "no-referrer",
  };
}

function response(req: Request, value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomToken(bytes = 32): string {
  const value = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...value))
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function cleanName(value: unknown, fallback = "Maquette MEP"): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return cleaned ? cleaned.slice(0, 120) : fallback;
}

async function licenseIdentity(req: Request): Promise<{ licenseHash: string; licenseKey: string; userName: string }> {
  const authorization = req.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) throw new HttpError(401, "Licence requise");
  let payload: any;
  try { payload = await verify(authorization.slice(7).trim(), hmacKey); }
  catch { throw new HttpError(401, "Jeton de licence invalide"); }
  const licenseKey = typeof payload?.license_key === "string" ? payload.license_key.trim() : "";
  const machineId = typeof payload?.machine_id === "string" ? payload.machine_id.trim() : "";
  if (!licenseKey || !machineId || !Number.isSafeInteger(payload.exp) || payload.exp <= Date.now() / 1000)
    throw new HttpError(401, "Licence requise ou expirée");
  const { data: license, error: licenseError } = await admin.from("licenses")
    .select("status, expires_at, machine_ids").eq("license_key", licenseKey).maybeSingle();
  if (licenseError) throw new HttpError(503, "Vérification de la licence indisponible");
  if (!license || license.status !== "active" || !(Date.parse(license.expires_at) > Date.now()) ||
      !Array.isArray(license.machine_ids) || !license.machine_ids.some((id: unknown) =>
        typeof id === "string" && id.trim() === machineId))
    throw new HttpError(403, "Licence ou poste désactivé");
  const { data: profile } = await admin.from("license_profiles")
    .select("first_name, last_name")
    .eq("license_key", licenseKey)
    .order("last_seen_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const fullName = [profile?.first_name, profile?.last_name]
    .filter((part) => typeof part === "string" && part.trim())
    .join(" ").trim();
  const userName = fullName || "Utilisateur BIMaestro";
  return { licenseHash: await sha256(licenseKey), licenseKey, userName: cleanName(userName, "Utilisateur BIMaestro") };
}

async function shareAccess(token: unknown) {
  if (typeof token !== "string" || token.length < 32 || token.length > 160) {
    throw new HttpError(401, "Lien de partage invalide");
  }
  const tokenHash = await sha256(token);
  const { data, error } = await admin.from("mep_publications")
    .select("id, name, slug, active_revision, expires_at, revoked_at, viewer_token_hash, editor_token_hash")
    .or(`viewer_token_hash.eq.${tokenHash},editor_token_hash.eq.${tokenHash}`)
    .maybeSingle();
  if (error || !data) throw new HttpError(404, "Partage introuvable");
  if (data.revoked_at || new Date(data.expires_at).getTime() <= Date.now()) {
    throw new HttpError(410, "Ce partage a expiré ou a été révoqué");
  }
  const role = data.editor_token_hash === tokenHash ? "editor" : "viewer";
  return { tokenHash, role: role as "viewer" | "editor", publication: data };
}

async function publicationOwned(publicationId: string, ownerHash: string) {
  const { data, error } = await admin.from("mep_publications").select("*")
    .eq("id", publicationId).eq("owner_license_hash", ownerHash).maybeSingle();
  if (error || !data) throw new HttpError(404, "Publication introuvable");
  return data;
}

function requireUpload(publication: any, revision: number) {
  if (publication.revoked_at || !Number.isSafeInteger(revision) || revision !== publication.revision_counter ||
      revision <= publication.active_revision || new Date(publication.upload_until || 0).getTime() <= Date.now())
    throw new HttpError(409, "Cet envoi a expiré ou a été remplacé. Relancez la publication.");
}

async function reserveUpload(publicationId: string, ownerHash: string) {
  const { data, error } = await admin.rpc("mep_reserve_upload", { p_id: publicationId, p_owner: ownerHash });
  if (error) throw new HttpError(503, "Protection de publication indisponible");
  if (!data) throw new HttpError(409, "Un envoi ou une suppression est déjà en cours. Réessayez après sa fin.");
  return Number(data);
}

async function releaseUpload(publicationId: string, revision: number) {
  await admin.from("mep_publications").update({ upload_until: null, pending_upload_bytes: null })
    .eq("id", publicationId).eq("revision_counter", revision);
}

async function removeAssets(paths: string[]) {
  for (let offset = 0; offset < paths.length; offset += 500) {
    const { error } = await admin.storage.from("mep-publications").remove(paths.slice(offset, offset + 500));
    if (error) return { error };
  }
  return { error: null };
}

async function removeExportAssets(item: { publication_id: string; revision: number; storage_path: string; manifest?: { storage_backend?: string; assets?: Asset[] } }) {
  if (item.manifest?.storage_backend !== "r2") return removeAssets(exportPaths(item));
  if (!cleanupSecret) return { error: new Error("Missing MEP cleanup configuration") };
  const names = item.manifest.assets?.map(asset => asset.name) ?? [];
  if (!names.length) return { error: new Error("Missing R2 asset inventory") };
  for (let offset = 0; offset < names.length; offset += 100) {
    let result: Response;
    try {
      result = await fetch(`${r2WorkerUrl}/delete`, {
        method: "POST", signal: AbortSignal.timeout(20_000),
        headers: { "content-type": "application/json", authorization: `Bearer ${cleanupSecret}` },
        body: JSON.stringify({ publicationId: item.publication_id, revision: item.revision, names: names.slice(offset, offset + 100) }),
      });
    } catch (error) { return { error }; }
    if (!result.ok) return { error: new Error(`Nettoyage R2 refusé (${result.status})`) };
  }
  return { error: null };
}

async function cleanupExpiredPublications(strict = false, storageOnly = false) {
  const now = new Date().toISOString();
  // Keep the lightweight collaborative state after the 3D files expire.
  // The inner join skips already cleaned shares so they cannot starve the batch.
  const { data: expired, error: expiredError } = await admin.from("mep_publications").select("id, owner_license_hash, mep_exports!inner(id)")
    .or(`expires_at.lt.${now},revoked_at.not.is.null`)
    .or(`upload_until.is.null,upload_until.lt.${now}`).limit(50);
  if (strict && expiredError) throw expiredError;
  let batchFailed = false;
  let removed = 0;
  const draftCutoff = Date.now() - 125 * 60_000;
  for (const item of expired ?? []) {
    // Claim the same lease as publications and management, then recheck expiry.
    // A share extended since the initial scan must not lose its geometry.
    const { data: lease, error: lockError } = await admin.rpc("mep_reserve_upload", {
      p_id: item.id, p_owner: item.owner_license_hash,
    });
    if (lockError) throw new HttpError(503, "Protection du nettoyage indisponible");
    if (!lease) continue;
    try {
      const latest = await publicationOwned(item.id, item.owner_license_hash);
      if (!latest.revoked_at && new Date(latest.expires_at).getTime() > Date.now()) continue;
      const { data: revisions, error: revisionsError } = await admin.from("mep_exports")
        .select("publication_id, revision, storage_path, manifest, export_date").eq("publication_id", item.id);
      if (revisionsError) throw new HttpError(500, "Nettoyage des fichiers indisponible");
      for (const revision of revisions ?? []) {
        if (storageOnly && revision.revision > latest.active_revision && Date.parse(revision.export_date) > draftCutoff)
          continue;
        const { error } = await removeExportAssets(revision);
        if (error) {
          if (strict) throw error;
          return;
        }
        const { error: deleteError } = await admin.from("mep_exports").delete()
          .eq("publication_id", revision.publication_id).eq("revision", revision.revision);
        if (deleteError) {
          if (strict) throw deleteError;
          return;
        }
        removed++;
      }
    } catch (error) {
      if (!strict) throw error;
      batchFailed = true;
    } finally { await releaseUpload(item.id, Number(lease)); }
  }
  if (storageOnly) {
    if (batchFailed) throw new HttpError(503, "Nettoyage des maquettes expirées incomplet");
    return { checked: expired?.length ?? 0, removed };
  }
  const { error: purgeError } = await admin.rpc("mep_purge_expired_publications");
  if (strict && (purgeError || batchFailed)) throw new HttpError(503, "Nettoyage des partages expirés incomplet");
}

async function cleanupAbandonedExports() {
  const cutoff = new Date(Date.now() - 32 * 60_000).toISOString();
  const { data: candidates, error } = await admin.rpc("mep_abandoned_export_publications", { p_before: cutoff });
  if (error) throw new HttpError(503, "Recherche des envois abandonnés indisponible");
  let batchFailed = false;
  for (const candidate of candidates ?? []) {
    const { data: lease, error: lockError } = await admin.rpc("mep_reserve_upload", {
      p_id: candidate.id, p_owner: candidate.owner_license_hash,
    });
    if (lockError) throw new HttpError(503, "Protection du nettoyage indisponible");
    if (!lease) continue;
    try {
      const current = await publicationOwned(candidate.id, candidate.owner_license_hash);
      const { data: obsolete, error: listError } = await admin.from("mep_exports")
        .select("publication_id, revision, storage_path, manifest")
        .eq("publication_id", current.id).neq("revision", current.active_revision)
        .lt("export_date", cutoff);
      if (listError) throw listError;
      for (const item of obsolete ?? []) {
        const { error: storageError } = await removeExportAssets(item);
        if (storageError) throw storageError;
        const { error: deleteError } = await admin.from("mep_exports").delete()
          .eq("publication_id", item.publication_id).eq("revision", item.revision);
        if (deleteError) throw deleteError;
      }
    } catch {
      batchFailed = true;
    } finally { await releaseUpload(candidate.id, Number(lease)); }
  }
  if (batchFailed) throw new HttpError(503, "Nettoyage des envois abandonnés incomplet");
}

async function publicationList(req: Request) {
  const { licenseHash } = await licenseIdentity(req);
  const items = [];
  const now = Date.now();
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await admin.from("mep_publications")
      .select("id,name,expires_at,revoked_at,active_revision,revision_counter,upload_until,pending_upload_bytes,mep_exports(revision,package_bytes)")
      .eq("owner_license_hash", licenseHash).order("id").range(offset, offset + 99);
    if (error || !data) throw new HttpError(503, "Liste des maquettes indisponible");
    for (const row of data) {
      const size = (revision: number) => Number(row.mep_exports.find(e => e.revision === revision)?.package_bytes ?? 0);
      const active = !row.revoked_at && Date.parse(row.expires_at) > now;
      const busy = Date.parse(row.upload_until) > now;
      // Same reservation rule as mep_license_storage_usage during replacement.
      const pending = busy && row.revision_counter > row.active_revision
        ? Number(row.pending_upload_bytes ?? size(row.revision_counter)) : 0;
      items.push({ id: row.id, name: row.name, busy, revision: active ? row.active_revision : 0,
        bytes: Math.max(active ? size(row.active_revision) : 0, pending),
        days: active && size(row.active_revision) ? Math.ceil((Date.parse(row.expires_at) - now) / 86400000) : 0 });
    }
    if (data.length < 100) break;
  }
  return { items, ...await storageSummary(licenseHash) };
}

async function publicationQuota(req: Request) {
  const identity = await licenseIdentity(req);
  return storageSummary(identity.licenseHash);
}

async function storageSummary(licenseHash: string) {
  const { data: usage, error } = await admin.rpc("mep_storage_summary", {
    p_owner: licenseHash,
  }).single();
  const limitBytes = Number(usage?.limit_bytes);
  const usedBytes = Number(usage?.used_bytes);
  if (error || !Number.isSafeInteger(limitBytes) || !Number.isSafeInteger(usedBytes) ||
      limitBytes < 0 || usedBytes < 0) throw new HttpError(503, "Quota de publication indisponible");
  return { limitBytes, usedBytes, remainingBytes: Math.max(0, limitBytes - usedBytes) };
}

function checkRevision(pub: any, revision: unknown) {
  if (!Number.isSafeInteger(revision) || Number(revision) < 1 || pub.active_revision !== revision ||
      pub.revoked_at || !(Date.parse(pub.expires_at) > Date.now())) {
    throw new HttpError(409, "Cette publication a changé ou a expiré. Actualisez la liste.");
  }
}

function publicationIntent(body: any) {
  if (body.action !== "publish-choice") return "legacy";
  if (body.intent === "create" && body.publicationId == null) return "create";
  if (body.intent === "replace" && typeof body.publicationId === "string" && body.publicationId.trim() &&
      Number.isSafeInteger(body.expectedRevision) && body.expectedRevision > 0) return "replace";
  throw new HttpError(400, "Choix de publication incomplet");
}

// Only allow the owner to compare the active snapshot. Never forward a share credential to the client.
async function publicationIndex(req: Request, body: any) {
  const identity = await licenseIdentity(req);
  if (typeof body.publicationId !== "string" || !body.publicationId) throw new HttpError(400, "Publication requise");
  const pub = await publicationOwned(body.publicationId, identity.licenseHash);
  checkRevision(pub, body.expectedRevision);
  const {data: item, error} = await admin.from("mep_exports").select("storage_path, manifest")
    .eq("publication_id", pub.id).eq("revision", pub.active_revision).single();
  if (error || !item) throw new HttpError(404, "Version introuvable");
  const asset = item.manifest?.assets?.find((a: Asset) => a.name === "index.zip");
  if (!asset || !item.storage_path?.endsWith("/index.zip")) throw new HttpError(409, "Cet ancien format nécessite une nouvelle publication pour la comparaison.");
  let download: Response;
  const opts = {redirect:"error" as const, signal:AbortSignal.timeout(60000)};
  if (item.manifest.storage_backend === "r2") {
    const token = pub.editor_link?.split("/share/").pop();
    if (!token || await sha256(token) !== pub.editor_token_hash) throw new HttpError(409, "Lien de comparaison indisponible");
    download = await fetch(r2WorkerUrl + "/asset", {
      ...opts, method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({name:"index.zip", revision:pub.active_revision, token}),
    }).catch(() => { throw new HttpError(503, "Comparaison momentanément indisponible"); });
  } else {
    const {error: limit} = await admin.rpc("reserve_mep_viewer_usage", {
      p_publication_id:pub.id, p_kind:"download", p_amount:Number(asset.bytes),
    });
    if (limit) throw new HttpError(429, "Quota de téléchargement indisponible");
    const {data: signed, error: signing} = await admin.storage.from("mep-publications").createSignedUrl(item.storage_path, 120);
    if (signing || !signed) throw new HttpError(503, "Index indisponible");
    download = await fetch(signed.signedUrl, opts).catch(() => { throw new HttpError(503, "Index indisponible"); });
  }
  if (!download.ok || !download.body) throw new HttpError(409, "Impossible de lire la version sélectionnée. Actualisez la liste.");
  return new Response(download.body, {headers:{...cors(req), "Content-Type":"application/zip", "Cache-Control":"no-store"}});
}

async function startPublication(req: Request, body: any) {
  const intent = publicationIntent(body);
  const identity = await licenseIdentity(req);
  const packageBytes = Number(body.packageBytes);
  let assets: Asset[] | null;
  try { assets = validateAssets(body.assets, packageBytes); } catch { throw new HttpError(400, "Liste de fichiers invalide"); }
  const useR2 = body.storageBackend === "r2" && !!assets;
  const packageSha256 = String(body.packageSha256 ?? "").toLowerCase();
  if (!Number.isSafeInteger(packageBytes) || packageBytes <= 0 || packageBytes > (useR2 ? maxR2PackageBytes : assets ? 512 * 1024 * 1024 : maxPackageBytes)) {
    throw new HttpError(413, "Taille de paquet invalide");
  }
  if (!/^[0-9a-f]{64}$/.test(packageSha256)) throw new HttpError(400, "Empreinte SHA-256 invalide");
  if (!useR2) {
    await cleanupExpiredPublications();
    const { data: storedBytes, error: storageUsageError } = await admin.rpc("mep_viewer_storage_bytes");
    if (storageUsageError) throw new HttpError(500, "Quota de stockage indisponible");
    if (Number(storedBytes) + packageBytes > maxViewerStorageBytes) {
      throw new HttpError(507, "Quota gratuit du viewer atteint. Révoquez un ancien partage avant de publier.");
    }
  }
  const modelKeyHash = await sha256(String(body.modelKey ?? "model"));
  let publication: any;
  let createdPublication = false;
  let viewerToken: string | null = null;
  let editorToken: string | null = null;

  if (typeof body.publicationId === "string" && body.publicationId) {
    publication = await publicationOwned(body.publicationId, identity.licenseHash);
    if (intent === "replace") checkRevision(publication, body.expectedRevision);
    else if (publication.model_key_hash !== modelKeyHash) throw new HttpError(409, "Ce partage appartient à une autre maquette");
  } else {
    // A different Revit session may no longer have the local publication ID.
    const { data: retained, error: retainedError } = intent === "create" ? {data:null, error:null} : await admin.from("mep_publications").select("*")
      .eq("owner_license_hash", identity.licenseHash).eq("model_key_hash", modelKeyHash)
      .is("revoked_at", null).lte("expires_at", new Date().toISOString())
      .gt("data_expires_at", new Date().toISOString())
      .order("updated_at", { ascending: false }).limit(1).maybeSingle();
    if (retainedError) throw new HttpError(500, "Récupération des réservations impossible");
    viewerToken = randomToken();
    editorToken = randomToken();
    const slug = randomToken(9).toLowerCase();
    const expiresAt = retentionDeadline();
    const viewerTokenHash = await sha256(viewerToken);
    const editorTokenHash = await sha256(editorToken);
    const editorLink = `https://viewer.bimaestro.fr/#/share/${editorToken}`;
    const values = {
      owner_license_hash: identity.licenseHash,
      license_key: identity.licenseKey,
      model_key_hash: modelKeyHash,
      slug,
      name: cleanName(body.name),
      expires_at: expiresAt,
      viewer_token_hash: viewerTokenHash,
      editor_token_hash: editorTokenHash,
      editor_link: editorLink,
    };
    const { data, error } = retained
      ? { data: retained, error: null }
      : await admin.from("mep_publications").insert(values).select("*").single();
    if (error) throw new HttpError(500, error.message);
    publication = data;
    createdPublication = !retained;
  }

  const { data: reservation, error: quotaError } = await admin.rpc("mep_reserve_quota_upload", {
    p_id: publication.id, p_owner: identity.licenseHash, p_bytes: packageBytes,
  });
  if (createdPublication && !reservation?.revision) {
    await admin.from("mep_publications").delete().eq("id", publication.id).eq("revision_counter", 0);
  }
  if (quotaError || !reservation) throw new HttpError(503, "Quota de publication indisponible");
  if (reservation.revision === undefined) {
    const format = (bytes: number) => new Intl.NumberFormat("fr-FR").format(Math.floor(bytes / 1000) / 1000);
    const available = Number(reservation.availableBytes);
    throw new HttpError(409, `Quota de stockage atteint. Espace disponible pour cette maquette : ${format(available)} Mo. Supprimez une maquette publiée ou attendez son expiration.`);
  }
  if (!reservation.revision) throw new HttpError(409, "Un envoi ou une suppression est déjà en cours. Réessayez après sa fin.");
  const revision = Number(reservation.revision);
  try {
  if (intent === "replace") {
    publication = await publicationOwned(publication.id, identity.licenseHash);
    checkRevision(publication, body.expectedRevision);
    requireUpload(publication, revision);
  }
  if (new Date(publication.expires_at).getTime() <= Date.now()) {
    viewerToken = randomToken(); editorToken = randomToken();
    const { error } = await admin.from("mep_publications").update({
      viewer_token_hash: await sha256(viewerToken), editor_token_hash: await sha256(editorToken),
      editor_link: `https://viewer.bimaestro.fr/#/share/${editorToken}`,
    }).eq("id", publication.id).eq("revision_counter", revision);
    if (error) throw new HttpError(503, "Renouvellement des liens impossible");
  }
  const storagePath = assets ? `${publication.id}/${revision}/index.zip` : `${publication.id}/${revision}.bimaestro-mep.zip`;
  const valveIds = Array.isArray(body.valveIds)
    ? [...new Set(body.valveIds.filter((item: unknown) => typeof item === "string").map((item: string) => item.slice(0, 300)))].slice(0, 50000)
    : [];
  // Each transfer has its own immutable destination; no competing draft is deleted.
  const { error: revisionError } = await admin.from("mep_exports").insert({
    publication_id: publication.id,
    revision,
    user_name: identity.userName,
    license_key: identity.licenseKey,
    model_name: cleanName(body.name, publication.name),
    storage_path: storagePath,
    package_sha256: packageSha256,
    package_bytes: packageBytes,
    editor_link: publication.editor_link,
    export_date: new Date().toISOString(),
    manifest: { ...(typeof body.manifest === "object" && body.manifest ? body.manifest : {}), assets: assets ?? undefined, storage_backend: useR2 ? "r2" : "supabase" },
    valve_ids: valveIds,
  });
  if (revisionError) throw new HttpError(503, "Création de la révision indisponible");
  let upload: { path: string; token: string; signedUrl: string } | null = null;
  if (!useR2) {
    const { data, error } = await admin.storage.from("mep-publications").createSignedUploadUrl(storagePath);
    if (error || !data) throw new HttpError(500, error?.message ?? "Upload impossible");
    upload = data;
  }
  return {
    publicationId: publication.id,
    revision,
    expiresAt: new Date(Math.max(Date.parse(retentionDeadline()), Date.parse(publication.expires_at))).toISOString(),
    uploadPath: upload?.path ?? storagePath,
    uploadToken: upload?.token ?? "",
    uploadUrl: upload?.signedUrl ?? "",
    viewerToken,
    editorToken,
  };
  } catch (error) {
    await releaseUpload(publication.id, revision);
    throw error;
  }
}

async function completePublication(req: Request, body: any) {
  const identity = await licenseIdentity(req);
  const publication = await publicationOwned(String(body.publicationId ?? ""), identity.licenseHash);
  const revision = Number(body.revision);
  const { data: candidate } = await admin.from("mep_exports").select("storage_path, manifest, package_bytes").eq("publication_id", publication.id).eq("revision", revision).single();
  if (!candidate) throw new HttpError(404, "Révision introuvable");
  const assets = candidate.manifest?.assets as Asset[] | undefined;
  const expected = assets || [{ name: `${revision}.bimaestro-mep.zip`, bytes: Number(candidate.package_bytes) }];
  if (Number(publication.active_revision) === revision && !publication.revoked_at && Date.parse(publication.expires_at) > Date.now()) {
    return { publicationId: publication.id, revision, active: true, expiresAt: publication.expires_at, removedValveIds: [] };
  }
  requireUpload(publication, revision);
  let verified: { expected: number; valid: number; bytes: number } | null = null;
  if (candidate.manifest?.storage_backend === "r2") {
    verified = { expected: 0, valid: 0, bytes: 0 };
    for (let offset = 0; offset < expected.length; offset += 32) {
      const names = expected.slice(offset, offset + 32).map((asset: Asset) => asset.name);
      let response: Response;
      try {
        response = await fetch(`${r2WorkerUrl}/verify`, {
          method: "POST", signal: AbortSignal.timeout(20_000),
          headers: { "content-type": "application/json", authorization: req.headers.get("authorization") ?? "" },
          body: JSON.stringify({ publicationId: publication.id, revision, names }),
        });
      } catch { throw new HttpError(503, "Vérification R2 temporairement indisponible"); }
      if (!response.ok) throw new HttpError(503, "Vérification R2 temporairement indisponible");
      const batch = await response.json();
      verified.expected += Number(batch.expected || 0);
      verified.valid += Number(batch.valid || 0);
      verified.bytes += Number(batch.bytes || 0);
    }
  } else {
    const { data, error: verificationError } = await admin.rpc("verify_mep_export_files", { p_publication_id: publication.id, p_revision: revision });
    if (verificationError) {
      console.error("mep verification", { code: verificationError.code, message: verificationError.message });
      throw new HttpError(503, "Vérification temporairement indisponible. Les fichiers envoyés sont conservés.");
    }
    verified = data;
  }
  if (!verified || verified.expected !== expected.length || verified.valid !== expected.length || Number(verified.bytes) !== Number(candidate.package_bytes))
    throw new HttpError(409, "Des zones sont absentes ou incomplètes. Relancez la publication.");
  const { data: activated, error } = await admin.rpc("mep_activate_verified_export", {
    p_id: publication.id, p_owner: identity.licenseHash, p_revision: revision,
  });
  if (error) throw new HttpError(503, "Activation temporairement indisponible");
  if (!activated) throw new HttpError(409, "Cet envoi a expiré ou a été remplacé.");
  return { publicationId: publication.id, revision, active: true, ...activated };
}

async function resolveShare(body: any) {
  const access = await shareAccess(body.token);
  if (access.publication.active_revision <= 0) throw new HttpError(409, "Publication incomplète");
  const { data: revision, error } = await admin.from("mep_exports")
    .select("storage_path, manifest, package_bytes, export_date")
    .eq("publication_id", access.publication.id)
    .eq("revision", access.publication.active_revision).single();
  if (error) throw new HttpError(500, error.message);
  let packageUrl = "";
  if (revision.manifest?.storage_backend !== "r2") {
    const { data: signed, error: signedError } = await admin.storage
      .from("mep-publications").createSignedUrl(revision.storage_path, 900);
    if (signedError || !signed) throw new HttpError(500, signedError?.message ?? "Fichier indisponible");
    packageUrl = signed.signedUrl;
  }
  if (revision.manifest?.storage_backend !== "r2") {
    const { error: budgetError } = await admin.rpc("reserve_mep_viewer_usage", {
      p_publication_id: access.publication.id,
      p_kind: "download", p_amount: Number(revision.manifest?.assets?.find((asset: Asset) => asset.name === "index.zip")?.bytes ?? revision.package_bytes),
    });
    if (budgetError) {
      if (budgetError.message.includes("VIEWER_EGRESS_LIMIT")) {
        throw new HttpError(429, "Budget mensuel gratuit du viewer atteint");
      }
      throw new HttpError(500, "Contrôle du quota indisponible");
    }
  }
  const { data: collaborative } = await admin.from("mep_publications")
    .select("scenario_revision, scenario_state, scenario_updated_by, scenario_updated_at, scenario_events")
    .eq("id", access.publication.id).single();
  const scenario = {
    revision: collaborative?.scenario_revision ?? 0,
    state: collaborative?.scenario_state ?? { valves: {} },
    updated_by: collaborative?.scenario_updated_by ?? "Publication Revit",
    updated_at: collaborative?.scenario_updated_at ?? revision.export_date,
  };
  const events = Array.isArray(collaborative?.scenario_events)
    ? collaborative.scenario_events.slice(-20).reverse()
    : [];
  const now = Math.floor(Date.now() / 1000);
  const realtimeToken = await create({ alg: "HS256", typ: "JWT" }, {
    iss: "supabase", aud: "authenticated", role: "authenticated",
    sub: `share:${access.tokenHash.slice(0, 32)}`,
    publication_id: access.publication.id,
    share_role: access.role,
    iat: now, exp: now + 900,
  }, hmacKey);
  return {
    publication: { id: access.publication.id, name: access.publication.name, slug: access.publication.slug, revision: access.publication.active_revision, expiresAt: access.publication.expires_at },
    role: access.role,
    packageUrl,
    storageBackend: revision.manifest?.storage_backend === "r2" ? "r2" : "supabase",
    manifest: revision.manifest,
    scenario,
    events: events ?? [],
    realtimeToken,
  };
}

async function publishAsset(req: Request, body: any) {
  const identity = await licenseIdentity(req);
  const publication = await publicationOwned(String(body.publicationId ?? ""), identity.licenseHash);
  requireUpload(publication, Number(body.revision));
  const { data: heartbeat, error: heartbeatError } = await admin.from("mep_publications")
    .update({ upload_until: new Date(Date.now() + 30 * 60000).toISOString() })
    .eq("id", publication.id).eq("revision_counter", Number(body.revision))
    .gt("upload_until", new Date().toISOString()).select("id").maybeSingle();
  if (heartbeatError || !heartbeat) throw new HttpError(409, "Envoi remplacé ou expiré");
  const { data: revision } = await admin.from("mep_exports").select("storage_path, manifest").eq("publication_id", publication.id).eq("revision", body.revision).single();
  const names: string[] = Array.isArray(body.names) ? body.names : [body.name];
  if (!names.length || names.length > 32 || names.some(name => typeof name !== "string") || new Set(names).size !== names.length) throw new HttpError(400, "Lot invalide");
  const declared = new Set((revision?.manifest?.assets || []).map((asset: Asset) => asset.name));
  if (names.some(name => !declared.has(name))) throw new HttpError(404, "Zone introuvable");
  if (revision.manifest?.storage_backend === "r2") {
    const uploads = names.map(name => ({
      name,
      uploadUrl: `${r2WorkerUrl}/upload?publicationId=${encodeURIComponent(publication.id)}&revision=${body.revision}&name=${encodeURIComponent(name)}`,
    }));
    return Array.isArray(body.names) ? { uploads } : { uploadUrl: uploads[0].uploadUrl };
  }
  const uploads: { name: string; uploadUrl: string }[] = [];
  for (let offset = 0; offset < names.length; offset += 8) {
    uploads.push(...await Promise.all(names.slice(offset, offset + 8).map(async name => {
      const path = revision.storage_path.replace(/index\.zip$/, name);
      const { data, error } = await admin.storage.from("mep-publications").createSignedUploadUrl(path);
      if (error || !data) throw new HttpError(503, "Transfert temporairement indisponible");
      return { name, uploadUrl: data.signedUrl };
    })));
  }
  return Array.isArray(body.names) ? { uploads } : { uploadUrl: uploads[0].uploadUrl };
}

async function tileUrl(body: any) {
  const access = await shareAccess(body.token);
  if (body.revision !== access.publication.active_revision) throw new HttpError(409, "La maquette a changé. Rechargez le partage.");
  const { data: revision } = await admin.from("mep_exports").select("storage_path, manifest").eq("publication_id", access.publication.id).eq("revision", body.revision).single();
  const names: string[] = Array.isArray(body.names) ? body.names : [body.name];
  if (!names.length || names.length > 24 || new Set(names).size !== names.length || names.some(name => typeof name !== "string")) throw new HttpError(400, "Lot de zones invalide");
  const declared = new Map<string, Asset>((revision?.manifest?.assets || []).filter((item: Asset) => item.name !== "index.zip").map((item: Asset) => [item.name, item]));
  if (names.some(name => !declared.has(name))) throw new HttpError(404, "Zone introuvable");
  const assets = names.map(name => declared.get(name)!);
  const { error: budgetError } = await admin.rpc("reserve_mep_viewer_usage", { p_publication_id: access.publication.id, p_kind: "download", p_amount: assets.reduce((sum, asset) => sum + asset.bytes, 0) });
  if (budgetError) throw new HttpError(429, "Budget de téléchargement atteint");
  const paths = assets.map(asset => revision.storage_path.replace(/index\.zip$/, asset.name));
  const { data, error } = await admin.storage.from("mep-publications").createSignedUrls(paths, 300);
  if (error || !data || data.some(item => item.error || !item.signedUrl)) throw new HttpError(503, "Zone temporairement indisponible");
  const urls = new Map(data.map(item => [item.path, item.signedUrl]));
  const tiles = assets.map((asset, index) => ({ name: asset.name, url: urls.get(paths[index]), bytes: asset.bytes, sha256: asset.sha256 }));
  return Array.isArray(body.names) ? { tiles } : tiles[0];
}

async function mutateScenario(body: any) {
  const access = await shareAccess(body.token);
  if (access.role !== "editor") throw new HttpError(403, "Lien en lecture seule");
  const targetId = typeof body.targetId === "string" ? body.targetId.slice(0, 300) : "";
  const expectedRevision = Number(body.expectedRevision);
  const commandKind = body.commandKind === "source" ? "source" : "valve";
  const nextValue = body.value ?? body.closed;
  const operationId = String(body.operationId ?? "");
  const validValue = commandKind === "valve"
    ? typeof nextValue === "boolean"
    : nextValue === "inlet" || nextValue === "outlet" || nextValue === "none";
  if (!targetId || !validValue || !Number.isSafeInteger(expectedRevision) ||
      !/^[0-9a-f-]{36}$/i.test(operationId)) throw new HttpError(400, "Commande invalide");
  const participantName = cleanName(body.participantName, "Invité").slice(0, 40);
  const { error: realtimeBudgetError } = await admin.rpc("reserve_mep_viewer_usage", {
    p_publication_id: access.publication.id,
    p_kind: "scenario", p_amount: 1,
  });
  if (realtimeBudgetError) {
    if (realtimeBudgetError.message.includes("VIEWER_REALTIME_LIMIT")) {
      throw new HttpError(429, "Budget collaboratif mensuel atteint");
    }
    throw new HttpError(500, "Contrôle du quota indisponible");
  }
  const { data: result, error } = await admin.rpc("apply_mep_scenario_edit", {
    p_publication_id: access.publication.id,
    p_operation_id: operationId,
    p_command_kind: commandKind,
    p_target_id: targetId,
    p_expected_revision: expectedRevision,
    p_next_value: nextValue,
    p_participant_name: participantName,
  });
  if (error) {
    if (error.message.includes("VALVE_NOT_FOUND")) throw new HttpError(400, "Vanne absente de la publication");
    if (error.message.includes("REVISION_CONFLICT")) throw new HttpError(409, "Le scénario a été modifié par un autre participant");
    throw new HttpError(500, "Commande collaborative impossible");
  }
  const updated = result?.scenario;
  if (!updated) throw new HttpError(500, "Scénario indisponible");
  await broadcastScenario(access.publication.id, updated);
  return { scenario: updated, replayed: result?.replayed === true };
}

async function broadcastScenario(publicationId: string, updated: unknown) {
  try {
    const channel = admin.channel(`mep:${publicationId}`, { config: { private: true } });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Realtime timeout")), 4000);
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") { clearTimeout(timeout); resolve(); }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          clearTimeout(timeout); reject(new Error(status));
        }
      });
    });
    await channel.send({ type: "broadcast", event: "scenario", payload: updated });
    await admin.removeChannel(channel);
  } catch { /* Le client se resynchronise aussi après chaque commande. */ }
}

async function currentScenario(publicationId: string) {
  const { data, error } = await admin.from("mep_publications")
    .select("scenario_revision, scenario_state, scenario_updated_by, scenario_updated_at")
    .eq("id", publicationId).single();
  if (error || !data) throw new HttpError(500, "Annotations indisponibles");
  return { revision: data.scenario_revision, state: data.scenario_state,
    updated_by: data.scenario_updated_by, updated_at: data.scenario_updated_at };
}

async function mutateMarkup(body: any) {
  const access = await shareAccess(body.token);
  if (access.role !== "editor") throw new HttpError(403, "Lien en lecture seule");
  let mark;
  try { mark = validateMarkup(body.markup); }
  catch { throw new HttpError(400, "Annotation ou dimensions invalides"); }
  if (mark.modelRevision !== access.publication.active_revision) throw new HttpError(409, "La maquette a changé. Rechargez le partage.");
  const { error: budgetError } = await admin.rpc("reserve_mep_viewer_usage", {
    p_publication_id: access.publication.id, p_kind: "scenario", p_amount: 1,
  });
  if (budgetError) throw new HttpError(429, "Budget collaboratif indisponible");
  // Compare-and-swap preserves concurrent edits, including existing valve/source edits.
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await currentScenario(access.publication.id);
    const markups = { ...(current.state?.markups ?? {}) };
    if (body.remove === true) delete markups[mark.id];
    else markups[mark.id] = mark;
    if (Object.keys(markups).length > 500) throw new HttpError(400, "Limite de 500 annotations atteinte");
    const updated = { revision: current.revision + 1, state: { ...current.state, markups }, updated_by: "Invité web", updated_at: new Date().toISOString() };
    const { data, error } = await admin.from("mep_publications").update({
      scenario_revision: updated.revision, scenario_state: updated.state,
      scenario_updated_by: updated.updated_by, scenario_updated_at: updated.updated_at,
    }).eq("id", access.publication.id).eq("scenario_revision", current.revision)
      .eq("active_revision", mark.modelRevision).is("revoked_at", null)
      .gt("expires_at", updated.updated_at).select("id").maybeSingle();
    if (error) throw new HttpError(500, "Enregistrement impossible");
    if (data) { await broadcastScenario(access.publication.id, updated); return { scenario: updated }; }
  }
  throw new HttpError(409, "La maquette a changé. Réessayez ou rechargez le partage.");
}

async function mutateReservationLot(body: any) {
  const access = await shareAccess(body.token);
  if (access.role !== "editor") throw new HttpError(403, "Lien en lecture seule");
  if (!Number.isSafeInteger(body.expectedRevision) || body.modelRevision !== access.publication.active_revision)
    throw new HttpError(409, "La maquette a changé. Rechargez le partage.");
  const current = await currentScenario(access.publication.id);
  if (current.revision !== body.expectedRevision) throw new HttpError(409, "Le partage a changé. Attendez la synchronisation puis réessayez.");
  let reservationLots;
  try { reservationLots = updateReservationLot(current.state || {}, body.id, body.lot); }
  catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "Lot invalide."); }
  const { error: budgetError } = await admin.rpc("reserve_mep_viewer_usage", { p_publication_id: access.publication.id, p_kind: "scenario", p_amount: 1 });
  if (budgetError) throw new HttpError(429, "Budget collaboratif indisponible");
  const updated = { revision: current.revision + 1, state: { ...current.state, reservationLots }, updated_by: "Invité web", updated_at: new Date().toISOString() };
  const { data, error } = await admin.from("mep_publications").update({ scenario_revision: updated.revision, scenario_state: updated.state,
    scenario_updated_by: updated.updated_by, scenario_updated_at: updated.updated_at })
    .eq("id", access.publication.id).eq("scenario_revision", current.revision).eq("active_revision", body.modelRevision)
    .is("revoked_at", null).gt("expires_at", updated.updated_at).select("id").maybeSingle();
  if (error) throw new HttpError(500, "Enregistrement du lot impossible");
  if (!data) throw new HttpError(409, "Le partage a changé. Attendez la synchronisation puis réessayez.");
  await broadcastScenario(access.publication.id, updated);
  return { scenario: updated };
}

async function r2PublishAccess(req: Request, body: any, verifyBatch: boolean) {
  const identity = await licenseIdentity(req);
  const publication = await publicationOwned(String(body.publicationId ?? ""), identity.licenseHash);
  const revision = Number(body.revision);
  requireUpload(publication, revision);
  const { data: draft, error } = await admin.from("mep_exports").select("manifest")
    .eq("publication_id", publication.id).eq("revision", revision).single();
  if (error || draft?.manifest?.storage_backend !== "r2") throw new HttpError(404, "Publication R2 introuvable");
  const declared = new Map<string, Asset>((draft.manifest.assets as Asset[]).map(item => [item.name, item]));
  if (verifyBatch) {
    const names = body.names;
    if (!Array.isArray(names) || names.length < 1 || names.length > 32 || new Set(names).size !== names.length ||
        names.some(name => typeof name !== "string" || !declared.has(name))) throw new HttpError(400, "Lot invalide");
    return { publicationId: publication.id, publicationName: publication.name, revision, assets: names.map(name => declared.get(name)) };
  }
  const asset = declared.get(body.name);
  if (!asset) throw new HttpError(404, "Fichier inconnu");
  return { publicationId: publication.id, publicationName: publication.name, revision, asset, uploadUntil: publication.upload_until };
}

async function r2DeleteAccess(req: Request, body: any) {
  if (!cleanupSecret || req.headers.get("authorization") !== `Bearer ${cleanupSecret}`) throw new HttpError(403, "Accès refusé");
  const publicationId = String(body.publicationId ?? "");
  const revision = Number(body.revision);
  const { data: publication } = await admin.from("mep_publications")
    .select("active_revision, expires_at, revoked_at").eq("id", publicationId).single();
  if (!publication || (Number(publication.active_revision) === revision && !publication.revoked_at &&
      new Date(publication.expires_at).getTime() > Date.now())) throw new HttpError(403, "Révision active protégée");
  const { data: item } = await admin.from("mep_exports").select("manifest")
    .eq("publication_id", publicationId).eq("revision", revision).single();
  if (item?.manifest?.storage_backend !== "r2") throw new HttpError(404, "Révision R2 introuvable");
  const declared = new Set((item.manifest.assets as Asset[]).map(asset => asset.name));
  const names = body.names;
  if (!Array.isArray(names) || names.length < 1 || names.length > 100 || new Set(names).size !== names.length ||
      names.some(name => typeof name !== "string" || !declared.has(name))) throw new HttpError(400, "Lot invalide");
  return { publicationId, revision, names };
}

async function r2AssetAccess(body: any) {
  const access = await shareAccess(body.token);
  if (Number(body.revision) !== Number(access.publication.active_revision)) throw new HttpError(409, "La maquette a changé");
  const name = String(body.name ?? "");
  if (!/^(index\.zip|tile-\d{5}\.glb\.gz)$/.test(name)) throw new HttpError(400, "Fichier invalide");
  const { data: revision, error } = await admin.from("mep_exports")
    .select("manifest").eq("publication_id", access.publication.id)
    .eq("revision", access.publication.active_revision).single();
  if (error || revision?.manifest?.storage_backend !== "r2") throw new HttpError(404, "Copie R2 indisponible");
  const asset = (revision.manifest.assets as Asset[] | undefined)?.find(item => item.name === name);
  if (!asset) throw new HttpError(404, "Fichier inconnu");
  return { publicationId: access.publication.id, revision: access.publication.active_revision, asset };
}

async function mutateAnalysis(body: any) {
  const access = await shareAccess(body.token);
  if (access.role !== "editor") throw new HttpError(403, "Lien en lecture seule");
  let patch;
  try { patch = validateAnalysis(body.settings); } catch (error) { throw new HttpError(400, String(error)); }
  if (!Number.isSafeInteger(body.expectedRevision) || body.modelRevision !== access.publication.active_revision)
    throw new HttpError(409, "La maquette a changé. Rechargez le partage.");
  const current = await currentScenario(access.publication.id);
  if (current.revision !== body.expectedRevision) throw new HttpError(409, "Le scénario a changé. Attendez sa synchronisation puis réessayez.");
  const analysis = { ...(current.state?.analysis || {}), ...patch,
    endpoints: { ...(current.state?.analysis?.endpoints || {}), ...(patch.endpoints || {}) } };
  if (Object.keys(analysis.endpoints).length > 1000) throw new HttpError(400, "Limite de 1000 extrémités qualifiées atteinte");
  const { error: budgetError } = await admin.rpc("reserve_mep_viewer_usage", { p_publication_id: access.publication.id, p_kind: "scenario", p_amount: 1 });
  if (budgetError) throw new HttpError(429, "Budget collaboratif indisponible");
  const updated = { revision: current.revision + 1, state: { ...current.state, analysis }, updated_by: "Invité web", updated_at: new Date().toISOString() };
  const { data, error } = await admin.from("mep_publications").update({ scenario_revision: updated.revision, scenario_state: updated.state,
    scenario_updated_by: updated.updated_by, scenario_updated_at: updated.updated_at })
    .eq("id", access.publication.id).eq("scenario_revision", current.revision).eq("active_revision", body.modelRevision)
    .is("revoked_at", null).gt("expires_at", updated.updated_at).select("id").maybeSingle();
  if (error) throw new HttpError(500, "Enregistrement des hypothèses impossible");
  if (!data) throw new HttpError(409, "Le scénario a changé. Rechargez le partage.");
  await broadcastScenario(access.publication.id, updated);
  return { scenario: updated };
}

async function managePublication(req: Request, body: any) {
  const identity = await licenseIdentity(req);
  const publication = await publicationOwned(String(body.publicationId ?? ""), identity.licenseHash);
  if (body.command === "abort-upload") {
    const revision = Number(body.revision);
    if (!Number.isSafeInteger(revision) || revision < 1) throw new HttpError(400, "Révision invalide");
    const { error } = await admin.rpc("mep_abort_upload", {
      p_id: publication.id, p_owner: identity.licenseHash, p_revision: revision,
    });
    if (error) throw new HttpError(503, "Annulation temporairement indisponible");
    return { aborted: true };
  }
  if (body.command === "delete") {
    const scope = body.scope;
    if (!["data", "model", "both"].includes(scope)) throw new HttpError(400, "Choisissez les données à supprimer");
    const lease = await reserveUpload(publication.id, identity.licenseHash);
    try {
      if (scope === "data") {
        const current = await currentScenario(publication.id);
        const state = { ...current.state, markups: {}, reservationLots: {} };
        const { data, error } = await admin.from("mep_publications").update({
          scenario_state: state, scenario_revision: current.revision + 1,
          scenario_updated_at: new Date().toISOString(), scenario_updated_by: identity.userName,
        }).eq("id", publication.id).eq("scenario_revision", current.revision).select("id").maybeSingle();
        if (error || !data) throw new HttpError(409, "Les réservations ont changé. Réessayez la suppression.");
        await broadcastScenario(publication.id, { revision: current.revision + 1, state,
          updated_by: identity.userName, updated_at: new Date().toISOString() });
        return { deleted: scope };
      }
      // Expire access first, without marking the retained data as revoked.
      // New hashes permanently invalidate the previous two links.
      const now = new Date().toISOString();
      const { error: expireError } = await admin.from("mep_publications").update({
        expires_at: now, viewer_token_hash: await sha256(randomToken()),
        editor_token_hash: await sha256(randomToken()), editor_link: null,
      }).eq("id", publication.id);
      if (expireError) throw new HttpError(500, "Désactivation des liens impossible");
      const { data: revisions, error: listError } = await admin.from("mep_exports")
        .select("publication_id, revision, storage_path, manifest").eq("publication_id", publication.id);
      if (listError) throw new HttpError(500, "Liste des fichiers indisponible");
      for (const item of revisions ?? []) {
        const { error } = await removeExportAssets(item);
        if (error) throw new HttpError(503, "Nettoyage incomplet. Les réservations sont conservées ; réessayez.");
      }
      const { error: deleteError } = scope === "both"
        ? await admin.from("mep_publications").delete().eq("id", publication.id)
        : await admin.from("mep_exports").delete().eq("publication_id", publication.id);
      if (deleteError) throw new HttpError(500, "Suppression incomplète. Réessayez.");
      return { deleted: scope };
    } finally { await releaseUpload(publication.id, lease); }
  }
  if (body.command === "revoke") {
    throw new HttpError(409, "Choisissez : résas et annotations, maquette 3D, ou les deux. Mettez à jour BIMaestro pour accéder à ces choix.");
  }
  if (body.command === "extend") {
    const lease = await reserveUpload(publication.id, identity.licenseHash);
    try {
      const days = Math.max(1, Math.min(365, Math.trunc(Number(body.days)) || 30));
      const { data: expiresAt, error } = await admin.rpc("mep_extend_quota_publication", {
        p_id: publication.id, p_owner: identity.licenseHash, p_lease: lease,
        p_days: days,
      });
      if (error) throw new HttpError(503, "Prolongation impossible");
      if (!expiresAt) throw new HttpError(409, "La maquette 3D a expiré ou a été nettoyée. Republiez-la pour retrouver vos réservations.");
      return { expiresAt };
    } finally { await releaseUpload(publication.id, lease); }
  }
  throw new HttpError(400, "Commande de gestion inconnue");
}

async function readMepRequest(req: Request) {
  const maxBytes = 16 * 1024 * 1024;
  if (!req.body) throw new HttpError(400, "Requête vide");
  let size = 0;
  const stream = req.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > maxBytes) throw new HttpError(413, "Requête trop volumineuse");
      controller.enqueue(chunk);
    },
  }));
  let value: unknown;
  try { value = await new Response(stream).json(); }
  catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "JSON invalide");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "Requête invalide");
  return value as Record<string, unknown>;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return response(req, { error: "Method not allowed" }, 405);
  try {
    const body = await readMepRequest(req);
    let result: unknown;
    switch (body.action) {
      case "cleanup-expired": {
        const token = req.headers.get("x-mep-expiry-token");
        if (!token || !/^[0-9a-f]{64}$/.test(token)) throw new HttpError(403, "Accès refusé");
        const { data: authorized, error } = await admin.rpc("mep_verify_expiry_cleanup_token", { p_token: token });
        if (error) throw new HttpError(503, "Autorisation du nettoyage indisponible");
        if (authorized !== true) throw new HttpError(403, "Accès refusé");
        result = await cleanupExpiredPublications(true, true);
        break;
      }
      case "cleanup": {
        if (!cleanupSecret || req.headers.get("authorization") !== `Bearer ${cleanupSecret}`)
          throw new HttpError(403, "Accès refusé");
        await cleanupAbandonedExports();
        const { error } = await admin.rpc("mep_purge_expired_publications");
        if (error) throw new HttpError(503, "Nettoyage des données expirées incomplet");
        result = { cleaned: true };
        break;
      }
      case "publish-asset": result = await publishAsset(req, body); break;
      case "tile": result = await tileUrl(body); break;
      case "publication-list": result = await publicationList(req); break;
      case "publication-quota": result = await publicationQuota(req); break;
      case "publication-index": return await publicationIndex(req, body);
      case "publish-choice":
      case "publish-start": result = await startPublication(req, body); break;
      case "publish-complete": result = await completePublication(req, body); break;
      case "resolve": result = await resolveShare(body); break;
      case "r2-asset": result = await r2AssetAccess(body); break;
      case "r2-upload-authorize": result = await r2PublishAccess(req, body, false); break;
      case "r2-verify-authorize": result = await r2PublishAccess(req, body, true); break;
      case "r2-delete-authorize": result = await r2DeleteAccess(req, body); break;
      case "scenario": result = await mutateScenario(body); break;
      case "markup": result = await mutateMarkup(body); break;
      case "reservation-lot": result = await mutateReservationLot(body); break;
      case "analysis": result = await mutateAnalysis(body); break;
      case "state": { const access = await shareAccess(body.token); result = { scenario: await currentScenario(access.publication.id) }; break; }
      case "manage": result = await managePublication(req, body); break;
      default: throw new HttpError(400, "Action inconnue");
    }
    return response(req, result);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    if (status >= 500) console.error("mep-share", { status, error: error instanceof Error ? error.name : "DatabaseError" });
    return response(req, { error: status !== 500 && error instanceof HttpError ? error.message : "Erreur interne du partage" }, status);
  }
});
