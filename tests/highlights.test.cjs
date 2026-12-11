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
  "snapBoundaryToPause", "cmEven", "cmCrop916", "ratioSize"
];
for (const name of functions) {
  const start = html.indexOf("function " + name + "(");
  assert.ok(start >= 0, name);
  const end = html.indexOf("\nfunction ", start + 1);
  const code = html.slice(start, end);
  vm.runInContext(code.slice(0, code.lastIndexOf("}") + 1), context);
}
const peak = (mid, value) => ({start_time: mid - 3, end_time: mid + 3, value});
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
  vm.runInContext(html.slice(html.indexOf("async function cmPcSourceInfo("),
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
