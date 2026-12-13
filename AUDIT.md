# ClipsMe audit · 14 December 2026

The full sequential run recorded 200 successful checks across the 100 scorecard items. Each item ran twice before the next item. A pass covers the named checks only. The original scorecard grouped some checks into ranges. The rows below show how those ranges were divided for testing.

## What changed for clipping

- The app keeps the strongest non-overlapping replay highlights of at least 60 seconds. A replay peak is a ranking signal, not a prediction of views.
- The PC helper returned 1,776 timed lines for `Yn3mP-H0IvY` and 220 for `YCrazWKd11o` when asked for Hindi. Both reported no audio language. The app now uses source metadata first, then tries Hindi for a Devanagari title. Caption requests are cached per language. The result message reports how many clips have timed text.
- With the helper's actual metadata and caption responses, both 66 and 72 second runs produced 10 and 5 highlights respectively. Every interval intersected at least one cue. No full video from either URL was exported in this test. Rendering and export were checked on synthetic media.
- Render did not return captions in the tested requests. A reachable PC helper, a timed transcript or manual text may still be needed. Country and platform restrictions still apply.

## Scope and limits

The UI matrix covers visitors and owners, dark and light themes, and 1920 × 1080, 768 × 1024 and 390 × 844 viewports. The second pass reverses viewport order and expands details where applicable. Checks include visibility, overflow, control names, duplicate references and selected contrast calculations. Translucent backgrounds, shadowed text and some gradients need visual review. The matrix is not a certification of accessibility. Tools 44–48 exercise validation responses without live credentials. Other tools run sample inputs. Dialog fixtures open via their CSS state and use actual browser keyboard actions.

Network responses in the automated browser tests are isolated. External services, payment flows, inference weights and Docker builds were not validated end to end. The scan covers selected credential patterns in working tree text, not repository history. Security checks use local fixtures. Performance numbers are lab observations on this machine. One click cannot establish field INP.

**Operations.** Cloud settings require `CLIPSME_OWNER_TOKEN` on Render. Without it they are read-only. Public clipping does not require this token. The standalone Worker in direct mode now accepts recognized video file URLs and no longer probes arbitrary URLs. The Worker source and generated extension were checked locally. The running PC helper was left unchanged after the process replacement was blocked. Start-ClipsMe.cmd loads the updated helper on its next launch.

## Evidence by item

| ID | Scope | First check | Second check | Evidence or change |
|---|---|---|---|---|
| FA-001 | made | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-002 | studio | Pass · 12 cases | Pass · 12 cases | Guard delayed navigation after a hash change. |
| FA-003 | library | Pass · 12 cases | Pass · 12 cases | Added an accessible label for the owner file input. |
| FA-004 | tell-me | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-005 | home-faq | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-006 | post | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-007 | watch | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-008 | hub | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-009 | all-features | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-010 | shorts-hub | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-011 | downloader | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-012 | sm-downloader | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-013 | char-guide | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-014 | mode-proof | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-015 | smart-tools | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-016 | compare | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-017 | trending | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-018 | bulk | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-019 | analytics | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-020 | agent | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-021 | agent-audit | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-022 | streamers | Pass · 12 cases | Pass · 12 cases | Improved light-mode status contrast. |
| FA-023 | editor | Pass · 12 cases | Pass · 12 cases | Improved light-mode editor contrast. |
| FA-024 | transcript | Pass · 12 cases | Pass · 12 cases | Improved caption log contrast. |
| FA-025 | voiceover | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-026 | prompts | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-027 | characters | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-028 | brandkit | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-029 | rewards | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-030 | referral | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-031 | team | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-032 | campaigns | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-033 | review | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-034 | byok | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-035 | tools | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-036 | blog | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-037 | help-blogs | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-038 | faq | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-039 | audit | Pass · 12 cases | Pass · 12 cases | UI matrix |
| FA-040 | playModal | Pass · 12 cases | Pass · 12 cases | Dialog matrix |
| FA-041 | browserModal | Pass · 12 cases | Pass · 12 cases | Dialog matrix |
| FA-042 | dlWizard | Pass · 12 cases | Pass · 12 cases | Dialog matrix |
| FA-043 | authModal | Pass · 12 cases | Pass · 12 cases | Dialog matrix |
| FA-044 | comparison | Pass · 12 cases | Pass · 12 cases | Input validation |
| FA-045 | analyzer | Pass · 12 cases | Pass · 12 cases | Input validation |
| FA-046 | search | Pass · 12 cases | Pass · 12 cases | Input validation |
| FA-047 | channel-stats | Pass · 12 cases | Pass · 12 cases | Input validation |
| FA-048 | channel-audit | Pass · 12 cases | Pass · 12 cases | Input validation |
| FA-049 | title | Pass · 12 cases | Pass · 12 cases | Sample tool output |
| FA-050 | hashtags | Pass · 12 cases | Pass · 12 cases | Sample tool output |
| FA-051 | captions | Pass · 12 cases | Pass · 12 cases | Sample tool output |
| FA-052 | hooks | Pass · 12 cases | Pass · 12 cases | Sample tool output |
| FA-053 | calculator | Pass · 12 cases | Pass · 12 cases | Sample tool output |
| FA-054 | earnings | Pass · 12 cases | Pass · 12 cases | Sample tool output |
| FA-055 | length | Pass · 12 cases | Pass · 12 cases | Wrap unbroken preview titles on mobile. |
| FA-056 | thumbpreview | Pass · 12 cases | Pass · 12 cases | Sample tool output |
| FA-057 | description | Pass · 12 cases | Pass · 12 cases | Sample tool output |
| FA-058 | script | Pass · 12 cases | Pass · 12 cases | Sample tool output |
| FA-059 | thumbnail-maker | Pass · 12 cases | Pass · 12 cases | Corrected size badge contrast. |
| FA-060 | URL parsing and duration | Pass | Pass | Validate hosts, video IDs and time components. |
| FA-061 | Replay ranking | Pass | Pass | 59–1494 second inputs, 60 second floor, rank, overlap and flat replay. |
| FA-062 | Uploaded audio and scenes | Pass | Pass | Sample audio for large files. Generated silence, tones and two cuts. Second file padded past 150 MiB. |
| FA-063 | Highlight snapping | Pass | Pass | Choose the closest eligible scene boundary. |
| FA-064 | Crop and split | Pass | Pass | Correct portrait stretching in split layouts, odd and square dimensions. |
| FA-065 | Tracking edits | Pass | Pass | Recalculate focus using each clip's source dimensions. |
| FA-066 | Portrait export | Pass | Pass | FFmpeg and ffprobe on both orientations at 5 fps. 60.000 s audio and video, 1080 × 1920 H.264 yuv420p and AAC. |
| FA-067 | Caption pixels | Pass | Pass | Decode Chrome exports. Gold at bottom on single export and green in middle on batch export. |
| FA-068 | Download All | Pass | Pass | Ten successful downloads, then five from a second source with first source unavailable. |
| FA-069 | PC source reuse | Pass | Pass | Cached helper state and cleanup. |
| FA-070 | Retry | Pass | Pass | Transient transfer retry and verification stop. |
| FA-071 | Thumbnail | Pass | Pass | HD success and fallback to hqdefault. |
| FA-072 | Player fallback | Pass | Pass | Simulated embedding denial and playback of trimmed file. |
| FA-073 | Health | Pass | Pass | Redact diagnostics and query logs. Check HEAD and clipping defaults. |
| FA-074 | Metadata and captions | Pass | Pass | Reject invalid IDs and hosts. Preserve source language in replay response. |
| FA-075 | Download ranges | Pass | Pass | Reject invalid ranges before fetching. Check trimmed redirect. |
| FA-076 | Upload, clip and analysis | Pass | Pass | Invalid upload cleanup, missing file, minimum length and count limits. |
| FA-077 | Admin settings | Pass | Pass | Require owner token for mutations. Temporary files only. |
| FA-078 | YouTube API | Pass | Pass | Stub upstream, sanitize errors and handle HEAD. |
| FA-079 | PC helper | Pass | Pass | Loopback default, bounded rate table, cookie writes, invalid ranges and local HTTP tests. |
| FA-080 | Speech and vision | Pass | Pass | Serialize shared detector access. Mock inference, cache reuse, timing, largest face and cleanup. |
| FA-081 | Startup | Pass | Pass | Inspect Dockerfiles, import local dependencies and check executable availability. Launcher warns about missing tools. |
| FA-082 | Cache and concurrency | Pass | Pass | Retain referenced locks and protect recent partial files during eviction. |
| FA-083 | Regression suites | Pass | Pass | Node highlights and both Python suites. After language changes 18 Node, 7 local and 18 cloud tests passed twice. |
| FA-084 | Owner isolation | Pass | Pass | Clear token on exit and hide owner controls. |
| FA-085 | Credentials | Pass | Pass | No unmatched patterns. Two existing YouTube client constants matched by path and digest. |
| FA-086 | Text rendering | Pass | Pass | Plain-text scan errors and non-string handling. Inert markup round trip and selected sink review. |
| FA-087 | CORS | Pass | Pass | Preflight for admin and public endpoints, Vary header and exposed fields. |
| FA-088 | Source and file paths | Pass | Pass | Validate schemes, credentials and ports. Same-service relative redirects and invalid file names. |
| FA-089 | Availability | Pass | Pass | Check both cookie filters with yt-dlp across five availability states. |
| FA-090 | MV3 extension | Pass | Pass | Shared URL validation, manifest, script syntax and simulated click. Version 1.0.2. |
| FA-091 | Worker | Pass | Pass | Direct and configured upstream modes, methods, CORS and 1080 default. |
| FA-092 | Page overflow | Pass | Pass | Standalone routes and library at three widths. |
| FA-093 | Mobile targets | Pass | Pass | Enlarge small navigation controls. Check header and footer at 360, 390 and 768 CSS pixels. |
| FA-094 | Contrast | Pass | Pass | Improve light logo color. Distinguish text-clipped backgrounds. |
| FA-095 | Assets | Pass | Pass | Decode local fonts and images and verify manifest references. |
| FA-096 | Runtime errors | Pass | Pass | Monitor browser errors and rejected promises during route changes. |
| FA-097 | Keyboard and ARIA | Pass | Pass | Tab and Shift+Tab containment, Escape and focus restoration across four dialogs. |
| FA-098 | Lab performance | Pass | Pass | Apply owner layout early and preload fonts. Desktop LCP 376 ms, CLS 0.0035. Mobile LCP 420 ms, CLS 0.0024. Both sample interactions 24 ms. |
| FA-099 | Metadata | Pass | Pass | Canonical, social images, WebApplication, FAQPage, sitemap, robots and manifest dimensions. |
| FA-100 | Git hygiene | Pass | Pass | Ignore credentials, dependencies and media. Check tracked files and whitespace in both trees. |

## Repeat the checks

Use the main repository with [the extractor](https://github.com/ahmedfarazrajpoot/clipsme-extractor/tree/9306ce4) checked out at `clipsme-extractor-clean`. Use Chrome, Node, playwright-core 1.66, Python 3.12, the local extractor requirements, Git, FFmpeg and ffprobe. The runner uses temporary fixtures and writes a JSONL log to a new temporary directory. Run from the main repository root.

```powershell
python -B tests/run-audit.py
python -B tests/run-audit.py 60 72
```

The second command limits the run to media checks. The complete run preceded the final language selection adjustment. Relevant caption, metadata, UI and regression checks were repeated separately.
