# ClipsMe extractor release and operations

The separate `clipsme-extractor` checkout at `clipsme-extractor-clean/` owns the hosted API. Deploy its reviewed Docker image to staging before promoting the same image digest. Use the smaller extractor in the frontend repository for the Windows helper and local testing. The frontend supports the unversioned hosted routes during migration.

## Hosted API v1

| Routes under `/v1` | Contract |
| --- | --- |
| `GET /health`, `GET /readiness` | Process status and a dependency check for yt-dlp and FFmpeg. Both accept HEAD. Readiness makes no upstream requests. |
| `GET /info`, `GET /captions` | YouTube metadata, replay signals, and timed caption tracks. |
| `GET /download` | Resolves a supported platform URL. Optional `start` and `end` select a clip. Success redirects to a signed cache URL on the same service. |
| `GET /file/{id}.mp4` | Serves only a currently signed URL issued by the hosted extractor. HEAD checks the existing object without starting media work. |
| `GET /yt-api` | Budgeted YouTube Data API proxy with an operator-provided key. |
| `GET /analyze`, `POST /analyze` | Operator-only analysis of supported source URLs. |
| `POST` / `DELETE /cookies`, `/proxy`, `/ai-keys` | Read-only by default. The legacy mutation interface requires explicit enablement and an owner token. |

Browser-selected files are processed on-device by default. The hosted extractor rejects direct uploads and server-side clipping of uploaded files. The Windows app can send selected files to its same-origin loopback helper after the user opts in. Split layouts and captioned exports use the browser renderer.

The edge Worker template in `index.html` and the staged standalone Worker must match. Check 91 in the audit runner compares their source and tests direct file and upstream redirects. Configure `UPSTREAM` as the HTTPS hosted API base ending in `/v1` to use the versioned routes. Replace deployed Workers generated from earlier templates during promotion.

## Staged SaaS database

The migrations in `supabase/migrations/` target managed Supabase PostgreSQL. They use verified Supabase identities, composite tenant foreign keys, row-level access policies, a private media bucket, and a persistent job table with worker leases. CI supplies disposable Auth and Storage schema fixtures to check database behavior without live provider credentials. On staging, validate the same policies through actual login, recovery, Storage, and API sessions before connecting them to the website.

Keep the database service credential on the trusted Edge Function and worker. For staged website sign-in, set the public `CM_SITE_CONFIG.supabaseUrl` and `supabasePublishableKey` in the static site. Enable email confirmation, set up SMTP and Auth rate limits, and configure both the sign-up and magic link email templates to send the one-time code using `{{ .Token }}`. Signing in again requires access to the verified email. The browser keeps the access session in memory and offers workspace and project creation after verification. With blank provider settings the site retains its account demo.

The `media-transfer` Edge Function accepts authenticated POST requests with `action`, `workspaceId`, and `projectId`. For `upload`, pass the source size in `bytes` for a scoped signed PUT URL and asset ID. For `complete` and `download`, pass the `assetId`. Completion verifies the stored size through Storage and download signing uses the caller's media permissions. Supply `CLIPSME_APP_ORIGIN` on staging. The Studio's clip library stays browser-local. In a configured account, Workspaces can upload an eligible source and submit its clip for a basic MP4 export. Database RPCs issue email-bound invitations and save workspace clip reviews. The original browser review-link UI remains a demo. Restore database and storage backups together and verify that no restored media or pending jobs crossed workspace boundaries.

Build the export worker separately with `docker build --file saas-worker/Dockerfile --tag clipsme-export-worker .`. Inject `SUPABASE_URL` and `SUPABASE_WORKER_KEY` from the secret manager. Run it with a read-only filesystem, a bounded writable temporary volume of at least 320 MiB, no Linux capabilities, and explicit CPU, memory, and process limits. Restrict process egress to the managed Supabase origin. The worker claims only export jobs, uses the database lease to publish results, and stops encoding when a lease is cancelled or lost. It renders basic MP4 crop exports. Captions and split layouts still use the browser. Staging needs an object cleanup procedure for expired reservations and interrupted publication.

## Deployment gate

1. Add the YouTube key, optional provider keys, and owner token through the hosting secret manager. Mount a read-only cookie file if needed. Set `CLIPSME_FILE_SIGNING_KEY` to a long random secret on the intended instance. Omit runtime settings and mirror opt-ins. Existing runtime credential files should be removed by the operator after the deployment is switched to managed secrets.
2. Terminate TLS at a gateway. Use a restrictive egress policy to block private, link-local, and instance metadata networks, including after DNS resolution and redirects. Apply rate limits there using the gateway-verified client address. The app's rate limit and YouTube budget are per-process and reset on restart. Run a single hosted instance with the local cache until a shared store and shared counters are available. Keep image layers read-only and use a bounded writable cache volume.
3. Check HTTPS and the certificate from staging. Confirm the expected CORS origin, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`. Set and verify HSTS and a frontend content-security policy at the gateway. Keep the frontend's needed embeds, fonts, and approved API origins in the policy. Set gateway request logs to omit query strings, request bodies, and credential headers. Verify that both URL signatures and known fixture secrets are absent from logs.
4. Test real fixtures you have permission to process. Cover YouTube metadata, captions, regional failure, and bot checks, then Twitch, Vimeo, TikTok, Instagram, Facebook, and X. Confirm Kick embeds separately. Test browsers that block loopback access, the PC-helper fallback, thumbnail rendering, declined local transfer, and both split and captioned export. Verify that public uploads, unsigned cache URLs, and unauthorized analysis are rejected. Load test against the configured concurrency and verify that the application recovers when slots free up.
5. Gate promotion on both repositories' CI, the staging matrix, and resource headroom. The workflows build container images and smoke-test readiness. A tag build packages tracked files from that commit. Use those ZIPs as the distributable artifacts. The existing ignored ZIPs are outside the release inputs.

## Monitoring and rollback

- Monitor readiness, request latency, HTTP 429 and 503 rates, upstream extraction failures, volume usage, process restarts, provider quota, and egress costs. Set alerts and assign the operator who will respond before promotion.
- On overload, constrain gateway admission and check for long-running extraction, disk growth, or exhausted provider quota. Public file IDs are opaque download grants, and the cache is disposable. Job persistence and recovery require the durable SaaS job service.
- Roll back to the last reviewed image digest if staging or production smoke tests regress. Roll back the frontend and Worker with the extractor if their API contracts changed. Keep the last known-good image and the release artifacts available. Rotate the file signing key if it was exposed and expect existing cache URLs to expire immediately.
