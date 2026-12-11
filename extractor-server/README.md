# ClipsMe `yt-dlp` + FFmpeg Extractor Server

Self-hosted backend for YouTube / platform metadata (`/info`), captions (`/captions`), and real trimmed MP4 clip downloads (`/download`).

## Run ClipsMe on Windows

Install Python 3.10+, FFmpeg and Node.js 22+ on your PATH. Double-click
`Start-ClipsMe.cmd` in the project root. The first run installs yt-dlp and
its [JavaScript dependencies](https://github.com/yt-dlp/yt-dlp/wiki/EJS)
in a project virtual environment. Keep the window open while using
http://127.0.0.1:8787/ and press Ctrl+C to stop.

The local page uses this PC for clip downloads. The published sites at
`https://clipsme.vercel.app` and `https://ahmedfarazrajpoot.github.io`
can request public YouTube metadata and downloads from the running helper
if the browser allows local access.
This fallback is disabled when cookies, a proxy or an API key are configured
on the PC. Other sites cannot use the helper.

If YouTube still asks for verification, **Use original file** on a clip
lets you select the full source video and keep your existing clip times.
This action processes the file in the browser for the current tab.

## Run the standalone extractor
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
