const bucket = "clipsme-media";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxUploadBytes = 150 * 1024 * 1024;
const isUuid = value => typeof value === "string" && uuid.test(value);

async function readRequest(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let length = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 4096) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export function createHandler({ origin, serviceUrl, publicKey, serviceKey, fetcher = fetch }) {
  if (!origin || !serviceUrl || !publicKey || !serviceKey) throw new Error("Configure the media transfer service");
  const cors = {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, x-client-info",
    "Vary": "Origin",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  };
  const serviceHeaders = { apikey: serviceKey };
  if (serviceKey.startsWith("ey")) serviceHeaders.Authorization = "Bearer " + serviceKey;
  const reply = (status, data) => Response.json(data, { status, headers: cors });

  function upstream(path, headers, body, method) {
    const options = { method, headers, redirect: "error", signal: AbortSignal.timeout(15000) };
    if (body !== undefined) {
      options.method = "POST";
      options.headers = { ...headers, "Content-Type": "application/json" };
      options.body = JSON.stringify(body);
    }
    return fetcher(serviceUrl.replace(/\/$/, "") + path, options);
  }

  function signedUrl(value, path) {
    if (typeof value !== "string") throw new Error("Storage returned no signed URL");
    const prefix = "/storage/v1";
    const url = new URL(value.startsWith("/object/") ? prefix + value : value, serviceUrl);
    if (url.origin !== new URL(serviceUrl).origin || url.pathname !== prefix + path || !url.searchParams.has("token")) {
      throw new Error("Storage returned an unexpected signed URL");
    }
    return url.href;
  }

  return async function handle(request) {
    const requestOrigin = request.headers.get("Origin");
    if (requestOrigin && requestOrigin !== origin) return reply(403, { error: "origin denied" });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return reply(405, { error: "POST required" });
    const bearer = request.headers.get("Authorization") || "";
    if (!/^Bearer [a-zA-Z0-9_.-]+$/.test(bearer)) return reply(401, { error: "sign in first" });
    const userHeaders = { apikey: publicKey, Authorization: bearer };
    const body = await readRequest(request);
    if (!body || !isUuid(body.workspaceId) || !isUuid(body.projectId)) {
      return reply(400, { error: "workspace and project IDs are required" });
    }
    const target = { target_workspace: body.workspaceId.toLowerCase(), target_project: body.projectId.toLowerCase() };
    try {
      if (body.action === "upload") {
        if (!Number.isSafeInteger(body.bytes) || body.bytes < 1 || body.bytes > maxUploadBytes) {
          return reply(400, { error: "upload size is outside the allowed range" });
        }
        const reserved = await upstream("/rest/v1/rpc/reserve_clipsme_upload", userHeaders, {
          ...target, asset_bytes: body.bytes,
        });
        if (!reserved.ok) return reply(reserved.status < 500 ? 403 : 502, { error: "could not reserve an upload" });
        const reservation = await reserved.json();
        const asset = Array.isArray(reservation) ? reservation[0] : reservation;
        if (!isUuid(asset?.id)) throw new Error("Invalid upload reservation");
        const path = "/object/upload/sign/" + bucket + "/" + target.target_workspace + "/" + target.target_project + "/" + asset.id;
        const signed = await upstream("/storage/v1" + path, serviceHeaders, {});
        if (!signed.ok) return reply(502, { error: "could not sign an upload URL" });
        const result = await signed.json();
        return reply(200, { assetId: asset.id, uploadUrl: signedUrl(result.url, path) });
      }

      if (!isUuid(body.assetId) || !["complete", "download"].includes(body.action)) {
        return reply(400, { error: "a valid action and asset ID are required" });
      }
      const assetId = body.assetId.toLowerCase();
      const key = target.target_workspace + "/" + target.target_project + "/" + assetId;
      if (body.action === "download") {
        const path = "/object/sign/" + bucket + "/" + key;
        const signed = await upstream("/storage/v1" + path, userHeaders, { expiresIn: 120 });
        if (!signed.ok) return reply(signed.status < 500 ? 404 : 502, { error: "asset unavailable" });
        const result = await signed.json();
        return reply(200, { downloadUrl: signedUrl(result.signedURL, path) });
      }

      const access = await upstream("/rest/v1/rpc/can_edit_clipsme_workspace", userHeaders, {
        target_workspace: target.target_workspace,
      });
      if (!access.ok || await access.json() !== true) return reply(403, { error: "workspace edit permission required" });
      const metadata = await upstream("/storage/v1/object/authenticated/" + bucket + "/" + key, serviceHeaders, undefined, "HEAD");
      const bytes = Number(metadata.headers.get("Content-Length"));
      if (!metadata.ok || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > maxUploadBytes) {
        return reply(400, { error: "upload is unavailable or exceeds its size limit" });
      }
      const completed = await upstream("/rest/v1/rpc/complete_clipsme_upload", serviceHeaders, {
        ...target, target_asset: assetId, observed_bytes: bytes,
      });
      if (!completed.ok || await completed.json() !== true) return reply(409, { error: "upload reservation has expired or does not match" });
      return reply(200, { assetId });
    } catch {
      return reply(502, { error: "media storage service unavailable" });
    }
  };
}
