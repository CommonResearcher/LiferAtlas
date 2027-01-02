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

test("hiding a visit keeps its custom airport chain and outgoing icons without counting the visit", async t => {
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
  edits.motionIcons = { ICN: "plane", NRT: "train" };
  for (const hiddenSubIds of [["S2"], ["S1","S2"], []]) {
    const story = buildRouteStory(visits, { ...edits, hiddenSubIds }, "en");
    assert.deepEqual(story.nodes.filter(n => n.kind === "custom").map(n => n.label), codes);
    assert.equal(story.stats.totalChecklists, visits.length - hiddenSubIds.length);
    assert.deepEqual(story.events.slice(-3).map(e => [e.from.label, e.to.label, e.motionIcon]),
      [["ICN","NRT","plane"],["NRT","SEA","train"],["SEA","ANC",undefined]]);
  }
  assert.equal(buildRouteStory(visits.slice(0,1), edits, "en").nodes.some(n => n.kind === "custom"), false);
});

test("boat legs are straight in Mercator and stay on the globe surface", async t => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true } });
  t.after(() => server.close());
  const { buildDirectionalCurve } = await server.ssrLoadModule("/src/lib/route-engine.ts");
  const { latToMercY } = await server.ssrLoadModule("/src/lib/route-playback.ts");
  const { buildGlobeArc3D } = await server.ssrLoadModule("/src/lib/route-globe.ts");
  for (const dest of [{ lat: 35, lon: 130 }, { lat: 60, lon: -150 }]) {
    const pts = buildDirectionalCurve({ lat: 33, lon: 127 }, dest, { straight: true });
    pts.forEach(([lat, lon], i) => {
      const t = i / (pts.length - 1);
      assert.ok(Math.abs(lon - (127 + (pts.at(-1)[1] - 127) * t)) < 1e-9);
      assert.ok(Math.abs(latToMercY(lat) - ((1-t)*latToMercY(33) + t*latToMercY(dest.lat))) < 1e-9);
    });
    const path = buildGlobeArc3D(33, 127, dest.lat, dest.lon, true, true);
    assert.ok(path.length > 2);
    for (const point of path) assert.ok(Math.abs(Math.hypot(...point) - 1) < 1e-9);
  }
});
