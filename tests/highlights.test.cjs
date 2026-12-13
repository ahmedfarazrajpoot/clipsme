const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Exercise the same inline functions shipped in the self-contained HTML app.
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const state = {};
const context = vm.createContext({state, fmt: String});
const functions = [
  "shortsFlowScoreSegment", "cmHighlights", "speechRatio", "energyPeakRatio",
  "snapBoundaryToPause", "cmEven", "cmCrop916", "ratioSize", "focusAt",
  "cmCaptionAt", "cmCaptionCues"
];
for (const name of functions) {
  const start = html.indexOf("function " + name + "(");
  assert.ok(start >= 0, name);
  const end = html.indexOf("\nfunction ", start + 1);
  const code = html.slice(start, end);
  vm.runInContext(code.slice(0, code.lastIndexOf("}") + 1), context);
}
const peak = (mid, value) => ({start_time: mid - 3, end_time: mid + 3, value});
test("captions at the original source offset change with the dialogue and clear during gaps", () => {
  const cues = context.cmCaptionCues([
    {t: 1779, text: "one two three four five", end: 1784},
    {t: 1775, text: "पहली पंक्ति"},
    {t: 1900, text: "outside the clip"}
  ],1776,1842);
  assert.equal(cues.length,2);
  assert.equal(context.cmCaptionAt(cues,1776,0).words.join(" "),"पहली पंक्ति");
  assert.equal(context.cmCaptionAt(cues,1779,3).words.join(" "),"one two three");
  const later=context.cmCaptionAt(cues,1783,3);
  assert.equal(later.words.join(" "),"four five");
  assert.equal(later.active,1);
  assert.equal(context.cmCaptionAt(cues,1784,3),null);
});
const rank = (duration, replay, lines = [], min = 60, max = 72) =>
  context.cmHighlights(duration, min, max, replay, lines, null, [], []);

test("rank by audience replays, preserve context and skip overlapping peaks", () => {
  const clips = rank(1248, [peak(11, .6), peak(44, .2), peak(542.88, 1),
    peak(555, .1), peak(580, .9), peak(650, .1), peak(1000, .15), peak(1200, .1)]);
  assert.equal(clips[0].start, 510);
  assert.equal(clips[0].end, 576);
  assert.equal(clips.length, 2);
  assert.ok(clips[0].score > clips[1].score);
  assert.ok(clips[1].end <= clips[0].start);
});

test("honor the minimum at both edges and never invent highlights", () => {
  assert.equal(rank(59.99, [peak(20, 1)]).length, 0);
  assert.equal(rank(360, []).length, 0);
  for (const duration of [60, 61, 72, 175, 1248]) {
    for (const target of [60, 90, 120, 180]) {
      const [clip] = rank(duration, [peak(duration - 3, 1)], [], target, target);
      assert.ok(clip.start >= 0 && clip.end <= duration);
      assert.equal(clip.end - clip.start, Math.min(duration, target));
    }
  }
});

test("use actual timestamps and choose transcript hooks over filler", () => {
  const clips = rank(600, [], [{t: 0, text: "Introduction"}, {t: 532, text: "Wait! What?! [laughter]"}]);
  assert.ok(clips[0].start <= 532 && clips[0].end > 532);
  assert.match(clips[0].caption, /laughter/);
  assert.ok(clips[0].end - clips[0].start >= 60);
});

test("activity in the upload outranks silent portions", () => {
  state.rmsMap = Array.from({length: 1200}, (_, i) => i >= 800 && i < 980 ? 1 : 0);
  state.speechMap = state.rmsMap.map(Boolean);
  const [clip] = context.cmHighlights(300, 60, 72, [], [], state.rmsMap, [], []);
  assert.ok(clip.start <= 200 && clip.end >= 245 && clip.end - clip.start >= 60);
});

test("auto framing uses nearby faces, then motion, then the frame center", () => {
  const tracking = {trackStep: 4, faceMap: [{t: 0, x: .25}],
    motionMap: [{t: 0, x: .75}, {t: 4, x: .75}]};
  const focus = (t, mode) => context.focusAt(t, mode);
  Object.assign(state, tracking);
  try {
    assert.equal(focus(1, "face"), .25);
    assert.equal(focus(4, "face"), .75);
    assert.equal(focus(0, "motion"), .75);
    assert.equal(focus(0, "centre"), .5);
    assert.equal(focus(8, "face"), .5);
    assert.equal(context.cmCrop916(1920, 1080, focus(8, "face"), "face").x, 656);
  } finally {
    for (const key of Object.keys(tracking)) delete state[key];
  }
});

test("Full HD geometry is independent of input size", () => {
  for (const [width, height] of [[1280, 720], [1920, 1080], [1080, 1920], [3840, 2160]]) {
    const crop = context.cmCrop916(width, height, .5, "centre");
    assert.deepEqual([crop.outW, crop.outH], [1080, 1920]);
    assert.ok(crop.x >= 0 && crop.y >= 0 && crop.x + crop.w <= width && crop.y + crop.h <= height);
  }
  assert.deepEqual([...context.ratioSize("16:9")], [1920, 1080]);
  assert.deepEqual([...context.ratioSize("1:1")], [1080, 1080]);
});

test("reuse a working local source only on the published sites and only for the same video", async () => {
  let calls = 0;
  const sandbox = vm.createContext({
    window: {},
    location: new URL("https://example.com/"),
    cmSourceInfo: async (id, server) => {
      calls++;
      assert.equal(server, "http://127.0.0.1:8787");
      return {duration: 1248, sourceHeight: id === "first" ? 720 : 0};
    }
  });
  vm.runInContext(html.slice(html.indexOf("function cmCanTryPc("),
    html.indexOf("function localInfoServer(")), sandbox);
  vm.runInContext(html.slice(html.indexOf("var cmLocalExtractor="),
    html.indexOf("function cmResolveVideo(")), sandbox);
  const prefer = id => sandbox.cmPreferLocal({plat: "YouTube", id});
  await sandbox.cmPcSourceInfo("first");
  assert.equal(calls, 0);
  for (const site of ["https://clipsme.vercel.app", "https://ahmedfarazrajpoot.github.io/clipsme/"]) {
    sandbox.location = new URL(site);
    await sandbox.cmPcSourceInfo("first");
    assert.equal(prefer("first"), true);
    await sandbox.cmPcSourceInfo("other");
    assert.equal(prefer("other"), false);
    assert.equal(sandbox.cmPreferLocal({plat: "Vimeo", id: "first"}), false);
  }
  assert.equal(calls, 4);
});

const pc = "http://127.0.0.1:8787";
const cloud = "https://cloud.example";
function videoSandbox(fetchT, sessionStorage) {
  const sandbox = vm.createContext({
    window: {CM_EXTRACTOR_URL: cloud},
    location: new URL("https://clipsme.vercel.app"),
    document: {getElementById: () => null},
    CM_DL_SERVER: cloud, cmWorkerList: () => [],
    fetchT, setTimeout, clearTimeout, Blob, sessionStorage
  });
  vm.runInContext(html.slice(html.indexOf("var cmInfoRequests="),
    html.indexOf("function localInfoServer(")), sandbox);
  vm.runInContext(html.slice(html.indexOf("function cmNoServerError("),
    html.indexOf("/* First-answer-wins race:")), sandbox);
  vm.runInContext(html.slice(html.indexOf("function cmBuildExtUrl("),
    html.indexOf("/* One-tap consent,")), sandbox);
  vm.runInContext(html.slice(html.indexOf("function cmResolveWithConsent("),
    html.indexOf("function cmFetchBlob(")), sandbox);
  sandbox.window.__cmResolveVideo = sandbox.cmResolveVideo;
  return sandbox;
}

const active = () => true;
test("regional cloud limits still allow public PC captions and a trimmed clip", async () => {
  const denied = () => Response.json({code:"youtube_region_unavailable"}, {status:403});
  const lines = [{t:80,text:"Wait! What?"}];
  const app = videoSandbox(async url => {
    const u = new URL(url);
    assert.equal(u.pathname, "/captions");
    assert.equal(u.searchParams.get("lang"), "ur");
    return u.origin === cloud ? denied() : Response.json({lines});
  });
  assert.deepEqual(await app.cmCaptionLines("abcdefghijk","ur"),lines);
  const calls = [];
  app.cmFetchTO = async url => {
    const u = new URL(url);
    if(u.pathname === "/health")return Response.json({ffmpegClip:true});
    calls.push(u.origin);
    return u.origin === cloud ? denied() : videoResponse();
  };
  const info = {plat:"YouTube", id:"abcdefghijk", url:"https://www.youtube.com/watch?v=abcdefghijk", start:10,end:76};
  assert.equal((await app.cmResolveVideo(info,1080)).trimmed,true);
  assert.deepEqual(calls,[cloud,pc]);
  app.cmFetchTO = async url => url.endsWith("/health") ? Response.json({ffmpegClip:true}) :
    Response.json({error:"The uploader has not made this video available in your country"},{status:502});
  await assert.rejects(app.cmResolveVideo(info,1080),{code:"youtube_region_unavailable"});
});

test("a refresh remembers the helper only in the current tab and forgets failed sources", () => {
  const data = new Map();
  const tab = {getItem: key => data.get(key), setItem: (key, value) => data.set(key, value)};
  const info = {plat: "YouTube", id: "abcdefghijk"};
  videoSandbox(null, tab).window.__cmLocalSourceReady(info.id);
  const refreshed = videoSandbox(null, tab);
  assert.equal(refreshed.cmPreferLocal(info), true);
  assert.equal(videoSandbox().cmPreferLocal(info), false);
  refreshed.cmRememberLocal(info.id, false);
  assert.equal(videoSandbox(null, tab).cmPreferLocal(info), false);
});
const metadata = id => ({ok: true, json: async () => ({
  id, duration: 1248, sourceHeight: 720, heatmap: [peak(542.88, 1)]
})});

test("a stalled cloud lookup leaves time for the PC and reuses its replay data", async () => {
  const calls = [];
  const app = videoSandbox(async url => {
    const {origin} = new URL(url);
    calls.push(origin);
    if (origin === cloud) return new Promise(() => {});
    return metadata("first");
  });
  let startFallback;
  app.setTimeout = (fn, ms) => {
    assert.ok(ms > 0 && ms + 25000 < 28000);
    startFallback = fn;
  };
  const duration = app.cmVideoInfo("first", false, active);
  assert.deepEqual(calls, [cloud]);
  startFallback();
  assert.equal((await duration).duration, 1248);
  assert.equal((await app.cmVideoInfo("first", true, active)).heatmap.length, 1);
  assert.deepEqual(calls, [cloud, pc]);
});

test("usable cloud metadata and cancelled lookups do not contact the PC", async () => {
  const calls = [];
  const app = videoSandbox(async url => {
    calls.push(new URL(url).origin);
    return metadata("first");
  });
  assert.equal((await app.cmVideoInfo("first", true, active)).duration, 1248);
  await app.cmVideoInfo("other", false, () => false);
  assert.deepEqual(calls, [cloud, cloud]);
});

test("a duration-only cloud response can still use PC replay peaks", async () => {
  const calls = [];
  const app = videoSandbox(async url => {
    const {origin} = new URL(url);
    calls.push(origin);
    return origin === pc ? metadata("first") : Response.json({duration: 1248});
  });
  assert.equal((await app.cmVideoInfo("first", false, active)).duration, 1248);
  assert.deepEqual(calls, [cloud]);
  assert.equal((await app.cmVideoInfo("first", true, active)).heatmap.length, 1);
  assert.deepEqual(calls, [cloud, pc]);
});

const videoResponse = () => new Response(new Uint8Array(24000), {
  headers: {"Content-Type": "video/mp4", "X-ClipsMe-Trimmed": "1"}
});

test("losing one PC source falls back to cloud without forgetting the others", async () => {
  const app = videoSandbox();
  const origins = [];
  app.cmFetchTO = async url => {
    const {origin, pathname} = new URL(url);
    if (pathname === "/health") return Response.json({ffmpegClip: true});
    origins.push(origin);
    if (origin === pc) throw new Error("PC stopped");
    return videoResponse();
  };
  app.window.__cmLocalSourceReady("first");
  app.window.__cmLocalSourceReady("second");
  const info = {plat: "YouTube", id: "first", url: "https://www.youtube.com/watch?v=first", start: 5, end: 70};
  assert.equal((await app.cmResolveVideo(info, 1080)).trimmed, true);
  assert.deepEqual(origins, [pc, cloud]);
  assert.equal(app.cmPreferLocal(info), false);
  assert.equal(app.cmPreferLocal({...info, id: "second"}), true);
});

test("an extractor without FFmpeg returns a full source for browser trimming", async () => {
  const app = videoSandbox();
  let request;
  app.cmFetchTO = async url => {
    if (url.endsWith("/health")) return Response.json({ffmpegClip: false});
    request = new URL(url).searchParams;
    return videoResponse();
  };
  const info = {url: "https://www.youtube.com/watch?v=abcdefghijk", start: 510, end: 576, ratio: "9:16"};
  assert.equal((await app.cmTryExtractor(pc, info, 1080)).trimmed, false);
  assert.equal(request.get("url"), info.url);
  assert.equal(request.has("start") || request.has("end"), false);
});

test("trimmed downloads use the caption renderer when enabled and release their temporary video", async () => {
  let enabled=true, rendered=0, saved=0, revoked=0;
  const clip={start:1776,end:1842,n:1,ratio:"9:16"};
  const app=vm.createContext({
    cmCaptionsOn:()=>enabled,
    URL:{createObjectURL:()=>"blob:test",revokeObjectURL:()=>revoked++},
    downloadBlob:()=>saved++,
    exportFileClip(c,btn,done){
      assert.equal(c.start,1776);
      assert.equal(c.alreadyTrimmed,true);
      assert.equal(c.fileUrl,"blob:test");
      rendered++;
      done(true);
    }
  });
  vm.runInContext(html.slice(html.indexOf("function cmSaveTrimmed("),html.indexOf("function cmRecordClip(")),app);
  await app.cmSaveTrimmed(clip,{}, {});
  assert.deepEqual([rendered,saved,revoked],[1,0,1]);
  assert.equal(clip.fileUrl,undefined);
  enabled=false;
  await app.cmSaveTrimmed(clip,{}, {});
  assert.deepEqual([rendered,saved,revoked],[1,1,1]);
});

test("Download All sends exact ranges for every PC source while cloud health is offline", async () => {
  const clips = ["abcdefghijk", "0123456789_", "abcdefghijk"].map((ytId, i) => ({
    ytId, n: i + 1, source: "yt", start: i * 100, end: i * 100 + 66, ratio: "9:16", cropFocus: .4
  }));
  const app = videoSandbox(async url => {
    const {origin, searchParams} = new URL(url);
    if (origin === cloud) return {ok: false};
    return metadata(new URL(searchParams.get("url")).searchParams.get("v"));
  });
  for (const {ytId} of clips) await app.cmVideoInfo(ytId, true, active);
  const requests = [], saved = [];
  const button = {addEventListener(event, run) { this.click = run; }};
  const finished = new Promise(resolve => { app.renderClips = resolve; });
  Object.assign(app, {
    state: {clips}, cmLinkFiles: {}, toast() {}, $: id => id === "downloadAllClips" ? button : null,
    downloadBlob: (_, name) => saved.push(name)
  });
  app.cmFetchTO = async url => {
    const {origin, pathname, searchParams: params} = new URL(url);
    if (pathname === "/health") return Response.json({ffmpegClip: true});
    requests.push([origin, new URL(params.get("url")).searchParams.get("v"), params.get("start"),
      params.get("end"), params.get("ratio"), params.get("fx"), params.get("quality")]);
    return videoResponse();
  };
  app.window.__cmFetchBlob = () => assert.fail("should reuse the returned blob");
  vm.runInContext(html.slice(html.indexOf("function cmCaptionsOn("),html.indexOf("var cmCaptionCache=")), app);
  vm.runInContext(html.slice(html.indexOf("function cmSaveTrimmed("),html.indexOf("function cmRecordClip(")), app);
  vm.runInContext(html.slice(html.indexOf("var dlAllBusy="),
    html.indexOf("/* ---------- MY CLIPS: Extractor Server UI")), app);
  button.click();
  await finished;
  assert.deepEqual(requests, [clips[0], clips[2], clips[1]].map(c =>
    [pc, c.ytId, c.start.toFixed(2), c.end.toFixed(2), c.ratio, c.cropFocus.toFixed(3), "1080"]));
  assert.equal(new Set(saved).size, 3);
  assert.equal(button.disabled, false);
});

test("automatic captions try Hindi for a Devanagari title and cache tracks separately", async () => {
  const calls=[];
  const app=videoSandbox(async url=>{
    const u=new URL(url);
    if(u.origin===cloud)return Response.json({}, {status:404});
    const lang=u.searchParams.get("lang");
    calls.push(lang);
    return Response.json({lines:[{t:5,text:lang}]});
  });
  vm.runInContext(html.slice(html.indexOf("var cmCaptionCache="),html.indexOf("async function cmExportCues(")),app);
  const title="Show | जुगलबंदी";
  assert.equal(app.cmSourceLanguage({title,language:"mr"}),"mr");
  assert.equal(app.cmSourceLanguage({title:"A video"}),"en");
  for(const lang of ["en",app.cmSourceLanguage({title}),"hi"]){
    const lines=await app.cmGetCaptions("abcdefghijk",lang);
    assert.equal(lines[0].text,lang);
  }
  assert.deepEqual(calls,["en","hi"]);
});
