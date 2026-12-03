# ClipsMe Extractor Server — Deployment Guide

The static frontend (`index.html`) auto-connects to `http://127.0.0.1:8787` when running locally.
For public/online visitors (GitHub Pages, Netlify, Cloudflare Pages, or custom domain), host `extractor-server/` behind HTTPS using one of the options below.

## Option 1: Free Instant Public HTTPS via Cloudflare Tunnel (Best for Home IP / No Datacenter Block)

Keep `server.py` running locally and expose it with a free Quick Tunnel:

```bash
python extractor-server/server.py
# In another terminal:
cloudflared tunnel --url http://127.0.0.1:8787
```

Copy the generated `https://....trycloudflare.com` URL and either:
- Paste it into **My Clips -> Download Server**, or
- Set `extractorUrl` inside `window.CM_SITE_CONFIG` in `index.html`.

## Option 2: Render.com Docker Blueprint (`render.yaml`)

1. Push this repo to GitHub.
2. In Render Dashboard -> **New +** -> **Blueprint** (or **Web Service** pointing to `extractor-server/Dockerfile`).
3. Health check path: `/health`.
4. Copy the live `https://clipsme-extractor.onrender.com` URL into `window.CM_SITE_CONFIG.extractorUrl` in `index.html`.

> Note: Cloud datacenter IPs (Render, Railway, AWS) can trigger YouTube's bot check on some videos. If `/info` or `/download` returns bot-check errors on cloud, set `YTDLP_PROXY` (residential/WARP proxy) or `YTDLP_COOKIES_FILE` in environment variables.

## Option 3: Oracle Cloud Always Free VPS (Ubuntu)

```bash
sudo apt update && sudo apt install -y python3 python3-pip ffmpeg
pip3 install -r extractor-server/requirements.txt
PORT=8787 ALLOWED_ORIGIN="*" python3 extractor-server/server.py
```

Open TCP port `8787` (or terminate TLS with Caddy/Nginx on port `443`), then set `window.CM_SITE_CONFIG.extractorUrl` in `index.html`.
