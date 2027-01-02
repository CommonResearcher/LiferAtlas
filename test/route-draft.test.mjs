import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";

test("Route draft serialization round-trips edits, referenced photos, and settings", async t => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const {
    serializeRouteDraft,
    parseRouteDraft,
    draftFileName,
    ROUTE_DRAFT_FORMAT,
  } = await server.ssrLoadModule("/src/lib/route-draft.ts");

  const edits = {
    home: { label: "서울 집", lat: 37.5, lon: 127.0, regionKey: "KR-11" },
    startFromHome: true,
    endAtHome: false,
    transitionOverrides: { "stop:S1->stop:S2": "stay" },
    customStops: [
      { id: "cs-1", afterStopId: "stop:S1", kind: "airport", label: "ICN", lat: 37.46, lon: 126.44 },
    ],
    photoCues: [
      {
        id: "pc-1",
        afterStopId: "stop:S1",
        mode: "show",
        layout: "single",
        photoId: "rp-1",
        caption: "흑로",
        items: [
          { photoId: "rp-1", caption: "흑로" },
          { photoId: "rp-2", caption: "저어새" },
          { photoId: "rp-3", caption: "백로" },
          { photoId: "rp-4", caption: "왜가리" },
        ],
      },
    ],
    hiddenSubIds: ["S99"],
  };
  const routePhotos = {
    "rp-1": { id: "rp-1", dataUrl: "data:image/jpeg;base64,AAAA", width: 720, height: 540, mediaId: "123456", hotspot: "성산일출봉" },
    "rp-2": { id: "rp-2", dataUrl: "data:image/jpeg;base64,CCCC", width: 720, height: 540, mediaId: "987654" },
    "rp-3": { id: "rp-3", dataUrl: "data:image/jpeg;base64,DDDD", width: 720, height: 540 },
    "rp-4": { id: "rp-4", dataUrl: "data:image/jpeg;base64,EEEE", width: 720, height: 540 },
    "rp-unused": { id: "rp-unused", dataUrl: "data:image/jpeg;base64,BBBB", width: 720, height: 540 },
  };
  const settings = {
    mapStyle: "darkSatellite",
    viewMode: "globe",
    detailMode: "detailed",
    dotScale: 1.2,
    lineScale: 0.9,
    fontScale: 1.1,
    hudInset: 18,
    fontPreset: "pretendard",
    aspectRatio: "9:16",
    videoDurationSec: 45,
    photoDurationSec: 3,
    photoScale: 1.4,
    hudWidthScale: 0.75,
    hudPosition: { x: 20, y: 90 },
    photoPosition: null,
    photoLeftPosition: { x: 16, y: 100 },
  };

  const raw = serializeRouteDraft(edits, routePhotos, settings);
  const parsed = parseRouteDraft(raw);

  assert.deepEqual(parsed.edits, edits);
  assert.deepEqual(Object.keys(parsed.photos).sort(), ["rp-1", "rp-2", "rp-3", "rp-4"]);
  assert.equal(parsed.photos["rp-1"].mediaId, "123456");
  assert.equal(parsed.photos["rp-1"].hotspot, "성산일출봉");
  assert.deepEqual(parsed.settings, settings);

  // Rejects invalid format and sanitizes unsafe photo URLs / out-of-range settings
  assert.throws(() => parseRouteDraft("not json"));
  assert.throws(() => parseRouteDraft(JSON.stringify({ format: "other", edits })));

  const tampered = parseRouteDraft(
    JSON.stringify({
      format: ROUTE_DRAFT_FORMAT,
      version: 1,
      edits: {
        ...edits,
      },
      photos: {
        "rp-1": { id: "rp-1", dataUrl: "javascript:alert(1)", width: 100, height: 100 },
      },
      settings: {
        dotScale: 99,
        photoDurationSec: 0,
        photoScale: 9,
        hudWidthScale: 0.1,
        mapStyle: "unknownStyle",
      },
    }),
  );
  assert.deepEqual(tampered.photos, {});
  assert.equal(tampered.settings?.dotScale, 2.2);
  assert.equal(tampered.settings?.photoDurationSec, 1);
  assert.equal(tampered.settings?.photoScale, 4);
  assert.equal(tampered.settings?.hudWidthScale, 0.5);
  assert.equal(tampered.settings?.mapStyle, undefined);

  assert.equal(
    draftFileName("한국-2026", true, new Date(2027, 0, 2)),
    "LiferAtlas-경로편집_한국-2026_2027-01-02.json",
  );
});
