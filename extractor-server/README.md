# ClipsMe `yt-dlp` + FFmpeg Extractor Server

Self-hosted backend for YouTube / platform metadata (`/info`), captions (`/captions`), and real trimmed MP4 clip downloads (`/download`).

## Quick Local Run
```bash
pip install -r requirements.txt
python server.py
```
*(Install `ffmpeg` on your machine/VPS for exact frame-accurate trimming and `9:16` / `1:1` cropping.)*

In **My Clips -> Video Download Server** on ClipsMe, paste `http://127.0.0.1:8787` and press **Save & Test**.

## Free VPS + Free Proxy Setup (Oracle Always Free / Fly.io + Cloudflare WARP)
1. **Free VPS:** Create an **Oracle Cloud Always Free** ARM VM (2 OCPUs, 12 GB RAM, 200 GB storage, 10 TB/mo egress) or **Fly.io** ($5/mo free allowance).
2. **Free Bot-Check Bypass Proxy (Cloudflare WARP):** Run `wireproxy` + WARP on the VPS exposing `socks5h://127.0.0.1:1080`, then set:
   ```bash
   export YTDLP_PROXY="socks5h://127.0.0.1:1080"
   export EXTRACTOR_API_KEY="your-secret"
   python server.py
   ```
3. Put it behind HTTPS (Caddy / Nginx / Cloudflare Tunnel) and set `var UPSTREAM = "https://extractor.yourdomain.com";` in your Cloudflare Worker or paste the URL into ClipsMe's **Download Server** box.
