const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright-core");
const { make } = require("./audit-ui.cjs");

async function verify() {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const html = fs.readFileSync("index.html", "utf8").replace("function cmCaptionsOn()",
      "window.testManagedClip=function(clip){state.clips=[clip]};function cmCaptionsOn()");
    const { page, errors } = await make(browser, false, false, html);
    const service = "https://auth.example";
    const accessToken = "fixture-access-token";
    const workspaceId = "10000000-0000-0000-0000-000000000000";
    const projectId = "20000000-0000-0000-0000-000000000000";
    const assetId = "30000000-0000-0000-0000-000000000000";
    const outputId = "40000000-0000-0000-0000-000000000000";
    const uploadPath = `/storage/v1/object/upload/sign/clipsme-media/${workspaceId}/${projectId}/${assetId}`;
    const downloadPath = `/storage/v1/object/sign/clipsme-media/${workspaceId}/${projectId}/${outputId}`;
    const invitation = "a".repeat(64);
    let queued = false;
    let createdProject = false;
    let signedOut = false;
    await page.addInitScript(service => {
      window.CM_SITE_CONFIG = { supabaseUrl: service, supabasePublishableKey: "sb_publishable_fixture" };
    }, service);
    await page.route(service + "/**", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const headers = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "apikey,content-type,authorization",
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      };
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (path === uploadPath) {
        assert.equal(request.method(), "PUT");
        assert.equal(request.postDataBuffer().toString(), "video fixture");
        return route.fulfill({ status: 200, headers });
      }
      assert.equal(request.headers().apikey, "sb_publishable_fixture");
      let data;
      if (path === "/auth/v1/otp") {
        assert.deepEqual(request.postDataJSON(), { email: "creator@example.com", create_user: true });
        data = {};
      } else if (path === "/auth/v1/verify") {
        assert.deepEqual(request.postDataJSON(), { email: "creator@example.com", token: "123456", type: "email" });
        data = { access_token: accessToken, expires_in: 3600 };
      } else {
        assert.equal(request.headers().authorization, "Bearer " + accessToken);
        if (path === "/rest/v1/workspaces") {
          data = [{ id: workspaceId, name: "Creator studio" }];
        } else if (path === "/rest/v1/projects" && request.method() === "POST") {
          assert.deepEqual(request.postDataJSON(), { workspace_id: workspaceId, name: "My edit" });
          createdProject = true;
          return route.fulfill({ status: 201, headers });
        } else if (path === "/rest/v1/projects") {
          data = createdProject ? [{ id: projectId, name: "My edit" }] : [];
        } else if (path === "/rest/v1/jobs") {
          data = queued ? [{ id: "job-fixture", status: "succeeded", progress: 100, output_id: outputId }] : [];
        } else if (path === "/rest/v1/rpc/submit_clipsme_export") {
          const submission = request.postDataJSON();
          assert.equal(submission.source_asset, assetId);
          assert.equal(submission.target_project, projectId);
          assert.equal(submission.clip_end_ms, 3000);
          assert(submission.request_key);
          queued = true;
          data = "job-fixture";
        } else if (path === "/rest/v1/rpc/invite_clipsme_member") {
          assert.deepEqual(request.postDataJSON(), {
            target_workspace: workspaceId, invite_email: "viewer@example.com", member_role: "viewer",
          });
          data = invitation;
        } else if (path === "/rest/v1/rpc/accept_clipsme_invitation") {
          assert.deepEqual(request.postDataJSON(), { invitation_token: invitation });
          data = workspaceId;
        } else if (path === "/functions/v1/media-transfer") {
          const transfer = request.postDataJSON();
          assert.equal(transfer.workspaceId, workspaceId);
          assert.equal(transfer.projectId, projectId);
          if (transfer.action === "upload") {
            assert.equal(transfer.bytes, 13);
            data = { assetId, uploadUrl: service + uploadPath + "?token=fixture" };
          } else if (transfer.action === "complete") {
            assert.equal(transfer.assetId, assetId);
            data = { assetId };
          } else {
            assert.equal(transfer.action, "download");
            assert.equal(transfer.assetId, outputId);
            data = { downloadUrl: service + downloadPath + "?token=fixture" };
          }
        } else if (path === "/auth/v1/logout") {
          signedOut = true;
          return route.fulfill({ status: 204, headers });
        } else {
          throw new Error("Unexpected provider request " + path);
        }
      }
      return route.fulfill({ json: data, headers });
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator("#loginBtn").click();
    assert(await page.locator("#signupForm").isHidden());
    await page.locator("#managedEmail").fill("creator@example.com");
    await page.locator("#managedAuthSubmit").click();
    await page.locator("#managedCode").fill("123456");
    await page.locator("#managedAuthSubmit").click();
    await page.evaluate(() => {
      document.getElementById("optCaptions").checked = false;
      window.testManagedClip({ source:"file", fileUrl:URL.createObjectURL(new Blob(["video fixture"], {type:"video/mp4"})),
        title:"Export clip", start:1, end:3, ratio:"9:16" });
    });
    await page.locator("#managedProjectName").fill("My edit");
    await page.locator("#managedProjectForm button").click();
    assert.equal(await page.locator("#managedProjects li").textContent(), "My edit");
    await page.locator("#managedQueue").click();
    await page.locator("#managedGetDownload").click();
    await page.locator("#managedDownload").waitFor({ state: "visible" });
    assert.equal(await page.locator("#managedDownload").getAttribute("href"), service + downloadPath + "?token=fixture");
    await page.getByText("Workspace invitations", { exact: true }).click();
    await page.locator("#managedInviteEmail").fill("viewer@example.com");
    await page.locator("#managedInviteForm button").click();
    await page.waitForFunction(value => document.getElementById("managedInviteResult").value === value, invitation);
    await page.locator("#managedInviteCode").fill(invitation);
    await page.locator("#managedAcceptInvite button").click();
    await page.getByText("Joined workspace.", { exact: true }).waitFor();
    assert.equal(await page.evaluate(token => [sessionStorage, localStorage].some(storage =>
      Object.values(storage).some(value => value.includes(token))), accessToken), false);
    await page.locator("#authClose").click();
    const logout = page.waitForResponse(response => response.url().startsWith(service + "/auth/v1/logout")
      && response.request().method() === "POST");
    await page.locator("#logoutBtn").click();
    await logout;
    await page.waitForFunction(() => document.querySelector("#userChip").hidden);
    assert(signedOut);
    assert.deepEqual(errors, []);
    console.log("Managed sign-in, project creation, signed Studio export, memory-only access token and logout passed with a mocked provider");
  } finally {
    await browser.close();
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
