import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import airports from "../src/lib/route-airports.json" with { type: "json" };

test("consecutive airports keep the camera on the route across group boundaries", async t => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true } });
  t.after(() => server.close());
  const { buildRouteStory, defaultRouteEdits, beforeVisitKey } = await server.ssrLoadModule("/src/lib/route-engine.ts");
  const { buildPlaybackPlan, sampleCamera } = await server.ssrLoadModule("/src/lib/route-playback.ts");
  const visits = [{ subId: "S123", loc: "Anchorage", cc: "US", sp: "US-AK", lat: 61.2, lon: -149.9,
    speciesCount: 1, date: "2024-01-01" }];
  const edits = defaultRouteEdits();
  const afterStopId = beforeVisitKey(buildRouteStory(visits, edits, "en").stops[0].id);
  const codes = ["ICN", "NRT", "SEA", "ANC"];
  edits.customStops = codes.map(id => ({ id, afterStopId, kind: "airport", label: id,
    lon: airports[id][0], lat: airports[id][1] })).reverse();
  for (const home of [null, { label: "Home", lat: 37.5, lon: 127 }]) {
    edits.home = home;
    for (const grouped of [true, false]) {
      edits.transitionOverrides = grouped ? { "ICN->NRT": "stay", "NRT->SEA": "stay", "SEA->ANC": "stay" } : {};
      const story = buildRouteStory(visits, edits, "en");
      const plan = buildPlaybackPlan(story, home, 60);
      const legs = plan.timedEvents.slice(home ? 1 : 0, home ? 4 : 3);
      assert.deepEqual(legs.map(l => l.ev.from.label), codes.slice(0, -1));
      assert.deepEqual(legs.map(l => l.ev.to.label), codes.slice(1));
      for (const { ev, startMs, endMs } of legs) {
        const delta = (ms, lon) => Math.abs((sampleCamera(plan, ms).pacLon - lon + 540) % 360 - 180);
        assert.ok(delta(startMs, ev.from.lon) < 0.1);
        assert.ok(delta(endMs, ev.to.lon) < 0.1);
      }
    }
  }
});

test("hiding a visit keeps its custom airport chain without counting the visit", async t => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true } });
  t.after(() => server.close());
  const { buildRouteStory, defaultRouteEdits } = await server.ssrLoadModule("/src/lib/route-engine.ts");
  const visits = ["S1", "S2"].map((subId, i) => ({ subId, loc: "Seoul", cc: "KR", sp: "KR-11",
    lat: 37.5, lon: 127, speciesCount: 1, date: "2024-01-0" + (i + 1) }));
  const edits = defaultRouteEdits();
  const codes = ["ICN", "NRT", "SEA", "ANC"];
  edits.customStops = codes.map(id => ({ id, afterStopId: "stop:S2", kind: "airport", label: id,
    lon: airports[id][0], lat: airports[id][1] }));
  for (const hiddenSubIds of [["S2"], ["S1","S2"], []]) {
    const story = buildRouteStory(visits, { ...edits, hiddenSubIds }, "en");
    assert.deepEqual(story.nodes.filter(n => n.kind === "custom").map(n => n.label), codes);
    assert.equal(story.stats.totalChecklists, visits.length - hiddenSubIds.length);
    assert.deepEqual(story.events.slice(-3).map(e => [e.from.label, e.to.label]),
      [["ICN","NRT"],["NRT","SEA"],["SEA","ANC"]]);
  }
  assert.equal(buildRouteStory(visits.slice(0,1), edits, "en").nodes.some(n => n.kind === "custom"), false);
});

test("hiding a stop inside a grouped block keeps the group intact", async t => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true } });
  t.after(() => server.close());
  const { buildRouteStory, defaultRouteEdits } = await server.ssrLoadModule("/src/lib/route-engine.ts");
  const visits = [
    { subId: "S1", loc: "Busan", cc: "KR", sp: "KR-26", lat: 35.18, lon: 129.07, speciesCount: 1, date: "2024-01-01" },
    { subId: "S2", loc: "Gyeongju", cc: "KR", sp: "KR-47", lat: 35.85, lon: 129.22, speciesCount: 1, date: "2024-01-02" },
    { subId: "S3", loc: "Pohang", cc: "KR", sp: "KR-47", lat: 36.02, lon: 129.36, speciesCount: 1, date: "2024-01-03" },
  ];
  const edits = defaultRouteEdits();
  edits.home = { label: "Seoul", lat: 37.56, lon: 126.97, regionKey: "KR-11" };
  edits.transitionOverrides = { "stop:S1->stop:S2": "stay", "stop:S2->stop:S3": "stay" };
  edits.groupColors = { "stop:S1": "#fb7185" };

  // Hiding the middle stop keeps S1, hidden S2, and S3 in one continuous trip with the same color
  const midHidden = buildRouteStory(visits, { ...edits, hiddenSubIds: ["S2"] }, "en");
  const midNodes = midHidden.nodes.filter(n => n.kind === "visit" || n.kind === "hidden");
  assert.equal(midNodes.length, 3);
  assert.deepEqual(midNodes.map(n => n.tripIndex), [0, 0, 0]);
  assert.deepEqual(midNodes.map(n => n.color), ["#fb7185", "#fb7185", "#fb7185"]);

  // Hiding the first stop keeps hidden S1, S2, and S3 in the same trip and preserves group color
  const firstHidden = buildRouteStory(visits, { ...edits, hiddenSubIds: ["S1"] }, "en");
  const firstNodes = firstHidden.nodes.filter(n => n.kind === "visit" || n.kind === "hidden");
  assert.deepEqual(firstNodes.map(n => n.tripIndex), [0, 0, 0]);
  assert.deepEqual(firstNodes.map(n => n.color), ["#fb7185", "#fb7185", "#fb7185"]);

  // Hiding the last stop keeps S1, S2, and hidden S3 in the same trip
  const lastHidden = buildRouteStory(visits, { ...edits, hiddenSubIds: ["S3"] }, "en");
  const lastNodes = lastHidden.nodes.filter(n => n.kind === "visit" || n.kind === "hidden");
  assert.deepEqual(lastNodes.map(n => n.tripIndex), [0, 0, 0]);
});

test("hiding a custom airport excludes it from route arcs while preserving its hidden node and group", async t => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true } });
  t.after(() => server.close());
  const { buildRouteStory, defaultRouteEdits } = await server.ssrLoadModule("/src/lib/route-engine.ts");
  const visits = [
    { subId: "S1", loc: "Busan", cc: "KR", sp: "KR-26", lat: 35.18, lon: 129.07, speciesCount: 1, date: "2024-01-01" },
    { subId: "S2", loc: "Anchorage", cc: "US", sp: "US-AK", lat: 61.2, lon: -149.9, speciesCount: 1, date: "2024-01-02" },
  ];
  const edits = defaultRouteEdits();
  edits.customStops = [
    { id: "ICN", afterStopId: "stop:S1", kind: "airport", label: "ICN", lon: airports.ICN[0], lat: airports.ICN[1], hidden: true },
  ];
  edits.transitionOverrides = { "stop:S1->ICN": "stay", "ICN->stop:S2": "stay" };
  const story = buildRouteStory(visits, edits, "en");
  const hiddenAirport = story.nodes.find(n => n.kind === "hidden" && n.customStop?.id === "ICN");
  assert.ok(hiddenAirport);
  assert.equal(hiddenAirport.tripIndex, 0);
  // Route should go directly Busan -> Anchorage without touching hidden ICN
  assert.equal(story.events.some(e => e.from.label === "ICN" || e.to.label === "ICN"), false);
  const visitTrips = story.nodes.filter(n => n.kind === "visit").map(n => n.tripIndex);
  assert.deepEqual(visitTrips, [0, 0]);
});

test("groupSpeeds scales playback duration inversely (500% faster vs 50% slower)", async t => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true } });
  t.after(() => server.close());
  const { buildRouteStory, defaultRouteEdits } = await server.ssrLoadModule("/src/lib/route-engine.ts");
  const { buildPlaybackPlan } = await server.ssrLoadModule("/src/lib/route-playback.ts");
  const visits = [
    { subId: "S1", loc: "Busan", cc: "KR", sp: "KR-26", lat: 35.18, lon: 129.07, speciesCount: 1, date: "2024-01-01" },
    { subId: "S2", loc: "Gyeongju", cc: "KR", sp: "KR-47", lat: 35.85, lon: 129.22, speciesCount: 1, date: "2024-01-05" },
  ];
  const edits = defaultRouteEdits();
  edits.home = { label: "Seoul", lat: 37.56, lon: 126.97, regionKey: "KR-11" };
  edits.groupSpeeds = { "stop:S1": 5, "stop:S2": 0.5 };
  const story = buildRouteStory(visits, edits, "en");
  const plan = buildPlaybackPlan(story, edits.home, 30);
  const fastLeg = plan.timedEvents.find(te => te.ev.stop?.id === "stop:S1");
  const slowLeg = plan.timedEvents.find(te => te.ev.stop?.id === "stop:S2");
  assert.ok(fastLeg && slowLeg);
  const fastDur = fastLeg.endMs - fastLeg.startMs;
  const slowDur = slowLeg.endMs - slowLeg.startMs;
  assert.ok(slowDur > fastDur * 5, `expected slowDur (${slowDur}) >> fastDur (${fastDur})`);
});
