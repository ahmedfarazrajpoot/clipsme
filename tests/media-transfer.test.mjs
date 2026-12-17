import assert from "node:assert/strict";
import { test } from "node:test";
import { createHandler } from "../supabase/functions/media-transfer/handler.mjs";

const origin = "https://clipsme.example";
const serviceUrl = "https://storage.example";
const publicKey = "test-publishable-key";
const serviceKey = "test-service-key";
const workspaceId = "10000000-0000-0000-0000-000000000000";
const projectId = "20000000-0000-0000-0000-000000000000";
const assetId = "30000000-0000-0000-0000-000000000000";
const key = `clipsme-media/${workspaceId}/${projectId}/${assetId}`;

function setup(responses) {
  const calls = [];
  const handler = createHandler({ origin, serviceUrl, publicKey, serviceKey, fetcher: async (url, options) => {
    calls.push({ url, ...options });
    assert.ok(responses.length, "unexpected provider call");
    return responses.shift();
  }});
  const post = (action, values = {}, requestOrigin = origin) => handler(new Request(origin, {
    method: "POST", headers: { Origin: requestOrigin, Authorization: "Bearer test-user-token" },
    body: JSON.stringify({ workspaceId, projectId, assetId, action, ...values }),
  }));
  return { calls, post };
}

test("an upload uses the user session for reservation and signs only the reserved path", async () => {
  const path = "/object/upload/sign/" + key;
  const { calls, post } = setup([Response.json([{ id: assetId }]), Response.json({ url: path + "?token=upload" })]);
  const response = await post("upload", { bytes: 8200 });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { assetId, uploadUrl: serviceUrl + "/storage/v1" + path + "?token=upload" });
  assert.equal(calls[0].headers.Authorization, "Bearer test-user-token");
  assert.equal(calls[1].headers.apikey, serviceKey);
  assert.equal(calls[1].url, serviceUrl + "/storage/v1" + path);
});

test("unauthorized finalization and foreign origins never reach privileged storage", async () => {
  const { calls, post } = setup([Response.json(false)]);
  assert.equal((await post("complete", {}, "https://foreign.example")).status, 403);
  assert.equal((await post("complete")).status, 403);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.apikey, publicKey);
});

test("finalization uses the private object's observed size", async () => {
  const { calls, post } = setup([
    Response.json(true), new Response(null, { headers: { "Content-Length": "8200" } }), Response.json(true),
  ]);
  assert.equal((await post("complete", { bytes: 1 })).status, 200);
  assert.equal(calls[1].method, "HEAD");
  assert.equal(JSON.parse(calls[2].body).observed_bytes, 8200);
});

test("downloads sign with the user session and reject an unexpected provider URL", async () => {
  const path = "/object/sign/" + key;
  const { calls, post } = setup([
    Response.json({ signedURL: path + "?token=download" }),
    Response.json({ signedURL: "https://foreign.example" + path + "?token=download" }),
  ]);
  const response = await post("download");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { downloadUrl: serviceUrl + "/storage/v1" + path + "?token=download" });
  assert.equal(calls[0].headers.apikey, publicKey);
  assert.equal(calls[0].headers.Authorization, "Bearer test-user-token");
  assert.equal((await post("download")).status, 502);
});
