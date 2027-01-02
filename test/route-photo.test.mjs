import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { routePhoto } from "../functions/api/route-photo.js";

test("Only numeric Macaulay IDs can be requested", async () => {
  for (const id of [null, "", "0", "../123", "https://example.org", "123?size=1"]) {
    assert.equal((await routePhoto(id, () => assert.fail())).status, 400);
  }
});

test("Route photos use a fixed size and reject other media", async () => {
  for (const type of ["image/jpeg", "audio/mpeg", "text/html"]) {
    const result = await routePhoto("1234", (url, options) => {
      assert.equal(url, "https://cdn.download.ams.birds.cornell.edu/api/v1/asset/1234/900");
      assert.equal(options.redirect, "error");
      return new Response("sample", { headers: { "content-type": type } });
    });
    assert.equal(result.status, type === "image/jpeg" ? 200 : 404);
  }
});

test("Photo captions wrap cleanly and expand photo card bounds above the bottom safe zone", async t => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const {
    wrapPhotoCaption,
    routePhotoBounds,
    drawRouteOverlay,
    ROUTE_ASPECT_PRESETS,
  } = await server.ssrLoadModule("/src/lib/route-video.ts");

  const fixedWidth = s => Array.from(s).length * 10;
  assert.deepEqual(wrapPhotoCaption("   ", 100, fixedWidth), []);
  assert.deepEqual(wrapPhotoCaption("흑로", 100, fixedWidth), ["흑로"]);
  assert.deepEqual(wrapPhotoCaption("제주 성산일출봉 흑로", 80, fixedWidth), ["제주 성산일출봉", "흑로"]);
  assert.deepEqual(wrapPhotoCaption("노랑부리저어새제주도성산일출봉", 60, fixedWidth), ["노랑부리저어", "새제주도성…"]);

  const aspect = ROUTE_ASPECT_PRESETS["9:16"];
  const img = { naturalWidth: 720, naturalHeight: 540 };
  const plain = routePhotoBounds(aspect, 16, img);
  const withCaption = routePhotoBounds(aspect, 16, img, undefined, { caption: "제주 성산일출봉 흑로", fontScale: 1 });
  // Outer photo area box stays fixed and caption overlays inside the photo so 4:3 ratio is preserved.
  assert.equal(withCaption.x, plain.x);
  assert.equal(withCaption.y, plain.y);
  assert.equal(withCaption.width, plain.width);
  assert.equal(withCaption.height, plain.height);
  assert.equal(withCaption.photoHeight, plain.photoHeight);
  assert.ok((withCaption.caption?.height ?? 0) > 0);

  const clamped = routePhotoBounds(aspect, 16, img, { x: 20, y: aspect.logH }, { caption: "흑로", fontScale: 1 });
  assert.equal(clamped.y + clamped.height, aspect.logH - 1);

  const small = routePhotoBounds(aspect, 16, img, undefined, { photoScale: 0.5 });
  const large = routePhotoBounds(aspect, 16, img, undefined, { photoScale: 2.0 });
  assert.ok(small.width < plain.width && small.height < plain.height);
  assert.ok(large.width > plain.width && large.height > plain.height);
  assert.ok(large.x >= 1 && large.x + large.width <= aspect.logW - 1);
  assert.ok(large.y >= 16 && large.y + large.height <= aspect.logH - 1);
  const clampedHigh = routePhotoBounds(aspect, 16, img, undefined, { photoScale: 10 });
  const maxScale = routePhotoBounds(aspect, 16, img, undefined, { photoScale: 4.0 });
  assert.equal(clampedHigh.width, maxScale.width);
  assert.equal(clampedHigh.height, maxScale.height);
  assert.equal(maxScale.width, aspect.logW - 12);

  const drawnTexts = [];
  const filledRects = [];
  const ctx = {
    font: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    shadowColor: "",
    shadowBlur: 0,
    shadowOffsetY: 0,
    textAlign: "left",
    textBaseline: "alphabetic",
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arcTo() {},
    closePath() {},
    clip() {},
    fill() {},
    stroke() {},
    drawImage() {},
    fillRect(x, y, w, h) {
      filledRects.push({ x, y, w, h, fillStyle: this.fillStyle });
    },
    fillText(text, x, y) {
      drawnTexts.push({ text, x, y });
    },
    measureText(text) {
      return { width: Array.from(text).length * 9 };
    },
  };

  const baseOverlay = {
    plan: { timedEvents: [] },
    story: { events: [] },
    stats: null,
    activeIdx: -1,
    liveDistanceKm: 0,
    fade: 0,
    aspect,
    fontPreset: "source",
    fontScale: 1,
    hudInset: 16,
    mapStyle: "darkSatellite",
    isKo: true,
    photoImage: img,
  };

  drawRouteOverlay(ctx, {
    ...baseOverlay,
    photo: { cueId: "pc-1", photoId: "rp-1", caption: "제주 흑로", opacity: 1 },
  });
  assert.ok(drawnTexts.some(entry => entry.text === "제주 흑로"));
  assert.equal(filledRects.length, 1);

  drawnTexts.length = 0;
  filledRects.length = 0;
  drawRouteOverlay(ctx, {
    ...baseOverlay,
    photo: { cueId: "pc-2", photoId: "rp-1", caption: "   ", opacity: 1 },
  });
  assert.equal(filledRects.length, 0);
});

test("Single selected checklist photo resolves and auto-fills its bird species name", async t => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const { parseEbirdLifeListCsv } = await server.ssrLoadModule("/src/lib/life-list.ts");
  const { buildMediaSpeciesIndex, resolveMediaSpeciesLabel, nextPhotoCaption, groupChecklistPhotosBySpecies } =
    await server.ssrLoadModule("/src/lib/route-photos.ts");
  const { lookup } = await server.ssrLoadModule("bird-taxonomy/lookup");

  const csv = [
    "Submission ID,Common Name,Scientific Name,Taxonomic Order,Count,State/Province,County,Location ID,Location,Latitude,Longitude,Date,Time,Protocol,Duration (Min),All Obs Reported,Distance Traveled (km),Area Covered (ha),Number of Observers,Breeding Code,Observation Details,Checklist Comments,ML Catalog Numbers",
    "S100,Pacific Reef-Heron,Egretta sacra,100,1,KR-49,Jeju,L1,Seongsan,33.46,126.94,2026-05-01,08:00,Traveling,30,1,1.0,,1,,, ,123456 123457",
    "S100,Black-faced Spoonbill,Platalea minor,101,2,KR-49,Jeju,L1,Seongsan,33.46,126.94,2026-05-01,08:00,Traveling,30,1,1.0,,1,,, ,987654",
  ].join("\n");

  const parsed = parseEbirdLifeListCsv(csv);
  assert.equal(parsed.checklists.length, 1);
  assert.deepEqual(parsed.checklists[0].mediaSpecies?.["123456"], {
    name: "Pacific Reef-Heron",
    sci: "Egretta sacra",
  });

  const index = buildMediaSpeciesIndex(parsed.checklists, parsed.entries, parsed.countryEntries);
  const koHeron = resolveMediaSpeciesLabel(index.get("123456"), "ko", lookup);
  const enHeron = resolveMediaSpeciesLabel(index.get("123456"), "en", lookup);
  const koSpoonbill = resolveMediaSpeciesLabel(index.get("987654"), "ko", lookup);
  assert.equal(koHeron, "흑로");
  assert.equal(enHeron, "Pacific Reef-Heron");
  assert.equal(koSpoonbill, "저어새");

  // 1 photo selected -> auto-fills species name
  const first = nextPhotoCaption("", undefined, 1, koHeron);
  assert.deepEqual(first, { label: "흑로", autoCaption: "흑로" });

  // 2nd photo added -> clears untouched auto-filled caption
  const collage = nextPhotoCaption(first.label, first.autoCaption, 2, "");
  assert.deepEqual(collage, { label: "", autoCaption: undefined });

  // Removed back down to 1 photo -> auto-fills remaining single photo's species name
  const remaining = nextPhotoCaption(collage.label, collage.autoCaption, 1, koSpoonbill);
  assert.deepEqual(remaining, { label: "저어새", autoCaption: "저어새" });

  // User-edited caption is preserved when changing photo count
  const custom = nextPhotoCaption("성산일출봉 흑로", first.autoCaption, 2, "");
  assert.deepEqual(custom, { label: "성산일출봉 흑로", autoCaption: undefined });

  const grouped = groupChecklistPhotosBySpecies(
    ["123456", "123457", "987654", "555555"],
    id => resolveMediaSpeciesLabel(index.get(id), "ko", lookup) || undefined,
    "기타 사진",
  );
  assert.deepEqual(grouped, [
    { label: "흑로", ids: ["123456", "123457"] },
    { label: "저어새", ids: ["987654"] },
    { label: "기타 사진", ids: ["555555"] },
  ]);
});

test("Side-by-side individual photos align to bottom with per-photo captions and collage defaults to first hotspot", async t => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const { collageDefaultCaption, nextAutoCaption, COLLAGE_WIDTH, COLLAGE_HEIGHT } =
    await server.ssrLoadModule("/src/lib/route-photos.ts");
  assert.equal(COLLAGE_WIDTH * 3, COLLAGE_HEIGHT * 4);
  const { routePhotoGroupLayout, drawRouteOverlay, ROUTE_ASPECT_PRESETS } =
    await server.ssrLoadModule("/src/lib/route-video.ts");

  assert.equal(collageDefaultCaption([{ hotspot: "성산일출봉" }, { hotspot: "하도리 철새도래지" }]), "성산일출봉");
  assert.equal(collageDefaultCaption([{ hotspot: "하도리 철새도래지" }]), "하도리 철새도래지");
  assert.equal(collageDefaultCaption([{}]), "");
  const auto1 = nextAutoCaption("", undefined, "성산일출봉");
  assert.deepEqual(auto1, { label: "성산일출봉", autoCaption: "성산일출봉" });
  const auto2 = nextAutoCaption(auto1.label, auto1.autoCaption, "성산일출봉");
  assert.deepEqual(auto2, { label: "성산일출봉", autoCaption: "성산일출봉" });
  const afterRemoveFirst = nextAutoCaption(auto2.label, auto2.autoCaption, "하도리 철새도래지");
  assert.deepEqual(afterRemoveFirst, { label: "하도리 철새도래지", autoCaption: "하도리 철새도래지" });

  const aspect = ROUTE_ASPECT_PRESETS["9:16"];
  const landscape = { naturalWidth: 720, naturalHeight: 480 };
  const portrait = { naturalWidth: 480, naturalHeight: 720 };
  const square = { naturalWidth: 600, naturalHeight: 600 };
  const single = routePhotoGroupLayout(aspect, 16, [{ img: landscape, caption: "흑로" }], undefined, { photoScale: 2 });
  const triangle = routePhotoGroupLayout(
    aspect,
    16,
    [
      { img: landscape, caption: "흑로" },
      { img: portrait, caption: "저어새" },
      { img: square, caption: "백로" },
    ],
    undefined,
    { photoScale: 2 },
  );

  // Outer 4:3 photo area box is identical across 1, 3, and 4 photos (never overflows or jumps).
  assert.equal(triangle.x, single.x);
  assert.equal(triangle.y, single.y);
  assert.equal(triangle.width, single.width);
  assert.equal(triangle.height, single.height);
  assert.equal(triangle.cards.length, 3);
  // 3 photos form a triangle: top photo centered between the bottom 2 photos, gapless vertically & horizontally.
  const [topCard, botLeft, botRight] = triangle.cards;
  assert.equal(topCard.y, triangle.y);
  assert.equal(botLeft.x, triangle.x);
  assert.equal(botLeft.y, topCard.y + topCard.height);
  assert.equal(botRight.x, botLeft.x + botLeft.width);
  assert.equal(botRight.y, botLeft.y);
  assert.equal(botRight.x + botRight.width, triangle.x + triangle.width);
  assert.equal(botLeft.y + botLeft.height, triangle.y + triangle.height);
  assert.ok(topCard.x > botLeft.x && topCard.x + topCard.width < botRight.x + botRight.width);

  // 4 photos form a 2x2 gapless grid keeping exact 4:3 box ratio including captions inside each photo.
  const grid = routePhotoGroupLayout(
    aspect,
    16,
    [
      { img: landscape, caption: "흑로" },
      { img: portrait, caption: "저어새" },
      { img: square, caption: "백로" },
      { img: landscape, caption: "왜가리" },
    ],
    undefined,
    { photoScale: 2 },
  );
  assert.equal(grid.cards.length, 4);
  assert.equal(grid.cards[0].x, grid.x);
  assert.equal(grid.cards[0].y, grid.y);
  assert.equal(grid.cards[1].x, grid.cards[0].x + grid.cards[0].width);
  assert.equal(grid.cards[1].y, grid.y);
  assert.equal(grid.cards[2].x, grid.x);
  assert.equal(grid.cards[2].y, grid.cards[0].y + grid.cards[0].height);
  assert.equal(grid.cards[3].x, grid.cards[2].x + grid.cards[2].width);
  assert.equal(grid.cards[3].y, grid.cards[2].y);
  assert.equal(grid.cards[3].x + grid.cards[3].width, grid.x + grid.width);
  assert.equal(grid.cards[3].y + grid.cards[3].height, grid.y + grid.height);
  assert.ok(Math.abs(grid.width / grid.height - 4 / 3) < 0.02);

  const drawnTexts = [];
  const ctx = {
    font: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    shadowColor: "",
    shadowBlur: 0,
    shadowOffsetY: 0,
    textAlign: "left",
    textBaseline: "alphabetic",
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arcTo() {},
    closePath() {},
    clip() {},
    fill() {},
    stroke() {},
    drawImage() {},
    fillRect() {},
    fillText(text) { drawnTexts.push(text); },
    measureText(text) { return { width: Array.from(text).length * 9 }; },
  };
  drawRouteOverlay(ctx, {
    plan: { timedEvents: [] },
    story: { events: [] },
    stats: null,
    activeIdx: -1,
    liveDistanceKm: 0,
    fade: 0,
    aspect,
    fontPreset: "source",
    fontScale: 1,
    hudInset: 16,
    mapStyle: "darkSatellite",
    isKo: true,
    photo: {
      cueId: "pc-multi",
      photoId: "p1",
      caption: "흑로",
      items: [
        { photoId: "p1", caption: "흑로" },
        { photoId: "p2", caption: "저어새" },
        { photoId: "p3", caption: "백로" },
        { photoId: "p4", caption: "왜가리" },
      ],
      opacity: 1,
    },
    photoImages: { p1: landscape, p2: portrait, p3: square, p4: landscape },
  });
  assert.ok(drawnTexts.includes("흑로"));
  assert.ok(drawnTexts.includes("저어새"));
  assert.ok(drawnTexts.includes("백로"));
  assert.ok(drawnTexts.includes("왜가리"));

  // Merged captions for matching species across 2, 3, and 4 photos:
  // 2 same species -> 1 continuous single-line band spanning both
  const twoSame = routePhotoGroupLayout(
    aspect,
    16,
    [
      { img: landscape, caption: "흑로" },
      { img: landscape, caption: "흑로" },
    ],
    undefined,
    { photoScale: 2 },
  );
  assert.equal(twoSame.captionBands.length, 1);
  assert.deepEqual(twoSame.captionBands[0].cardIndices, [0, 1]);
  assert.equal(twoSame.captionBands[0].width, twoSame.width);
  assert.equal(twoSame.captionBands[0].caption.lines.length, 1);

  // 3 same species -> top has no caption, bottom pair shares 1 continuous band
  const threeSame = routePhotoGroupLayout(
    aspect,
    16,
    [
      { img: landscape, caption: "저어새" },
      { img: landscape, caption: "저어새" },
      { img: landscape, caption: "저어새" },
    ],
    undefined,
    { photoScale: 2 },
  );
  assert.equal(threeSame.captionBands.length, 1);
  assert.deepEqual(threeSame.captionBands[0].cardIndices, [1, 2]);
  assert.equal(threeSame.captionBands[0].width, threeSame.width);

  // 3 photos with 2 same + 1 different (even when picked as [A, A, B]) -> B on top, [A, A] merged on bottom
  const threePair = routePhotoGroupLayout(
    aspect,
    16,
    [
      { img: landscape, caption: "흑로" },
      { img: landscape, caption: "흑로" },
      { img: landscape, caption: "저어새" },
    ],
    undefined,
    { photoScale: 2 },
  );
  assert.equal(threePair.captionBands.length, 2);
  assert.deepEqual(threePair.captionBands[0].cardIndices, [0]);
  assert.deepEqual(threePair.captionBands[0].caption.lines, ["저어새"]);
  assert.deepEqual(threePair.captionBands[1].cardIndices, [1, 2]);
  assert.deepEqual(threePair.captionBands[1].caption.lines, ["흑로"]);
  assert.equal(threePair.captionBands[1].width, threePair.width);

  // 4 same species -> top row has no captions, bottom row shares 1 continuous band
  const fourSame = routePhotoGroupLayout(
    aspect,
    16,
    [
      { img: landscape, caption: "흑로" },
      { img: landscape, caption: "흑로" },
      { img: landscape, caption: "흑로" },
      { img: landscape, caption: "흑로" },
    ],
    undefined,
    { photoScale: 2 },
  );
  assert.equal(fourSame.captionBands.length, 1);
  assert.deepEqual(fourSame.captionBands[0].cardIndices, [2, 3]);
  assert.equal(fourSame.captionBands[0].width, fourSame.width);

  // 4 photos with 3 same + 1 different -> top-right gets B, bottom row gets merged A, top-left omits duplicate A
  const fourTriple = routePhotoGroupLayout(
    aspect,
    16,
    [
      { img: landscape, caption: "흑로" },
      { img: landscape, caption: "흑로" },
      { img: landscape, caption: "흑로" },
      { img: landscape, caption: "저어새" },
    ],
    undefined,
    { photoScale: 2 },
  );
  assert.equal(fourTriple.captionBands.length, 2);
  assert.deepEqual(fourTriple.captionBands[0].cardIndices, [1]);
  assert.deepEqual(fourTriple.captionBands[0].caption.lines, ["저어새"]);
  assert.deepEqual(fourTriple.captionBands[1].cardIndices, [2, 3]);
  assert.deepEqual(fourTriple.captionBands[1].caption.lines, ["흑로"]);

  // 4 photos with 2 pairs -> top row merged A, bottom row merged B
  const fourTwoPairs = routePhotoGroupLayout(
    aspect,
    16,
    [
      { img: landscape, caption: "흑로" },
      { img: landscape, caption: "저어새" },
      { img: landscape, caption: "흑로" },
      { img: landscape, caption: "저어새" },
    ],
    undefined,
    { photoScale: 2 },
  );
  assert.equal(fourTwoPairs.captionBands.length, 2);
  assert.deepEqual(fourTwoPairs.captionBands[0].cardIndices, [0, 1]);
  assert.deepEqual(fourTwoPairs.captionBands[0].caption.lines, ["흑로"]);
  assert.deepEqual(fourTwoPairs.captionBands[1].cardIndices, [2, 3]);
  assert.deepEqual(fourTwoPairs.captionBands[1].caption.lines, ["저어새"]);
});

test("Route safe frame and playback camera keep routes clear of top HUD box and photo area", async t => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const {
    computeRouteSafeFrame,
    routeHudBounds,
    routePhotoBounds,
    ROUTE_ASPECT_PRESETS,
  } = await server.ssrLoadModule("/src/lib/route-video.ts");
  const { buildRouteStory, defaultRouteEdits } = await server.ssrLoadModule("/src/lib/route-engine.ts");
  const { buildPlaybackPlan, latToMercY, lonToMercX, sampleCamera } =
    await server.ssrLoadModule("/src/lib/route-playback.ts");

  const aspect = ROUTE_ASPECT_PRESETS["9:16"];
  const hud = routeHudBounds(aspect, 16, 1);
  const narrowHud = routeHudBounds(aspect, 16, 1, undefined, 0.65);
  assert.ok(narrowHud.width < hud.width);
  assert.equal(narrowHud.x, Math.round((aspect.logW - narrowHud.width) / 2));
  const photoArea = routePhotoBounds(aspect, 16, undefined, undefined, { photoScale: 1, caption: "A", fontScale: 1 });
  const safeFrame = computeRouteSafeFrame({ aspect, hudInset: 16, fontScale: 1, photoScale: 1 });

  // Safe frame sits strictly below the top HUD box and strictly above the bottom photo area
  assert.ok(safeFrame.top >= hud.y + hud.height);
  assert.ok(safeFrame.bottom <= photoArea.y);

  // Larger photo shrinks safeFrame bottom upward so routes stay above it
  const bigPhotoFrame = computeRouteSafeFrame({ aspect, hudInset: 16, fontScale: 1, photoScale: 1.8 });
  assert.ok(bigPhotoFrame.bottom < safeFrame.bottom);
  assert.ok(bigPhotoFrame.bottom > bigPhotoFrame.top);

  // 16:9 landscape puts routes in the center clear of left photo box, right photo box, and top HUD box
  const wide = ROUTE_ASPECT_PRESETS["16:9"];
  const { routeWidescreenPhotoBoxes } = await server.ssrLoadModule("/src/lib/route-video.ts");
  const wideHud = routeHudBounds(wide, 16, 1);
  const wideBoxes = routeWidescreenPhotoBoxes(wide, 16, undefined, undefined, 1);
  const wideFrame = computeRouteSafeFrame({ aspect: wide, hudInset: 16, fontScale: 1, photoScale: 1 });
  assert.ok(wideBoxes.right.x > wide.logW / 2);
  assert.ok(wideBoxes.left.x + wideBoxes.left.width < wide.logW / 2);
  assert.ok(wideFrame.top >= wideHud.y + wideHud.height);
  assert.ok(wideFrame.left >= wideBoxes.left.x + wideBoxes.left.width);
  assert.ok(wideFrame.right <= wideBoxes.right.x);

  // 16:9 widescreen side layouts: 1 right-bottom, 2 right-stack, 3 right-2 + left-1, 4 right-2 + left-2, split collage
  const { routePhotoGroupLayout } = await server.ssrLoadModule("/src/lib/route-video.ts");
  const sampleImg = { naturalWidth: 720, naturalHeight: 540 };
  const w1 = routePhotoGroupLayout(wide, 16, [{ img: sampleImg, caption: "흑로" }]);
  assert.equal(w1.cards.length, 1);
  assert.equal(w1.cards[0].panel, "right");
  assert.ok(w1.cards[0].x > wide.logW / 2);

  const w2 = routePhotoGroupLayout(wide, 16, [
    { img: sampleImg, caption: "흑로" },
    { img: sampleImg, caption: "저어새" },
  ]);
  assert.equal(w2.cards.length, 2);
  assert.ok(w2.cards.every(c => c.panel === "right"));
  assert.equal(w2.cards[0].x, w2.cards[1].x);
  assert.equal(w2.cards[0].y + w2.cards[0].height, w2.cards[1].y);

  const w3 = routePhotoGroupLayout(wide, 16, [
    { img: sampleImg, caption: "흑로" },
    { img: sampleImg, caption: "저어새" },
    { img: sampleImg, caption: "백로" },
  ]);
  assert.equal(w3.cards.filter(c => c.panel === "right").length, 2);
  assert.equal(w3.cards.filter(c => c.panel === "left").length, 1);
  assert.ok(w3.cards[2].x < wide.logW / 2);
  assert.equal(w3.cards[2].y, w3.cards[1].y);

  const w4 = routePhotoGroupLayout(
    wide,
    16,
    [
      { img: sampleImg, caption: "흑로" },
      { img: sampleImg, caption: "저어새" },
      { img: sampleImg, caption: "백로" },
      { img: sampleImg, caption: "왜가리" },
    ],
    { x: 470, y: 90 },
    { leftPosition: { x: 20, y: 80 } },
  );
  assert.equal(w4.cards.filter(c => c.panel === "right").length, 2);
  assert.equal(w4.cards.filter(c => c.panel === "left").length, 2);
  assert.equal(w4.cards[0].x, 470);
  assert.equal(w4.cards[0].y, 90);
  assert.equal(w4.cards[2].x, 20);
  assert.equal(w4.cards[2].y, 80);

  const wCollage = routePhotoGroupLayout(
    wide,
    16,
    [{ img: sampleImg, caption: "성산일출봉" }],
    undefined,
    { collageParts: [sampleImg, sampleImg, sampleImg, sampleImg, sampleImg] },
  );
  assert.equal(wCollage.cards.filter(c => c.panel === "right").length, 3);
  assert.equal(wCollage.cards.filter(c => c.panel === "left").length, 2);
  assert.equal(wCollage.captionBands.length, 1);
  assert.deepEqual(wCollage.captionBands[0].caption.lines, ["성산일출봉"]);

  // Custom HUD and photo positions apply on non-9:16 aspect ratios too
  const movedWideHud = routeHudBounds(wide, 16, 1, { x: 80, y: 40 }, 0.7);
  const movedWidePhoto = routePhotoBounds(wide, 16, undefined, { x: 400, y: 70 }, { photoScale: 1.2 });
  assert.equal(movedWideHud.x, 80);
  assert.equal(movedWideHud.y, 40);
  assert.equal(movedWidePhoto.x, 400);
  assert.equal(movedWidePhoto.y, 70);

  // Verify actual projected Korean route points stay inside safeFrame during playback
  const visits = [
    { subId: "S1", loc: "Cheorwon", cc: "KR", sp: "KR-42", lat: 38.2, lon: 127.2, speciesCount: 5, date: "2026-01-01" },
    { subId: "S2", loc: "Jeju", cc: "KR", sp: "KR-49", lat: 33.3, lon: 126.5, speciesCount: 8, date: "2026-01-02" },
  ];
  const edits = defaultRouteEdits();
  edits.home = { label: "Seoul", lat: 37.55, lon: 126.97, regionKey: "KR-11" };
  const story = buildRouteStory(visits, edits, "ko");
  const plan = buildPlaybackPlan(story, edits.home, 20, aspect.logW, aspect.logH, "detailed", safeFrame);
  const cam = sampleCamera(plan, plan.introMs + 50);
  const worldPx = 256 * Math.pow(2, cam.zoom);
  const originX = lonToMercX(cam.pacLon) * worldPx - aspect.logW / 2;
  const originY = latToMercY(cam.lat) * worldPx - aspect.logH / 2;
  for (const pt of [[38.2, 127.2], [33.3, 126.5], [37.55, 126.97]]) {
    const sx = lonToMercX(pt[1]) * worldPx - originX;
    const sy = latToMercY(pt[0]) * worldPx - originY;
    assert.ok(sx >= safeFrame.left && sx <= safeFrame.right, `sx=${sx} outside [${safeFrame.left}, ${safeFrame.right}]`);
    assert.ok(sy >= safeFrame.top && sy <= safeFrame.bottom, `sy=${sy} outside [${safeFrame.top}, ${safeFrame.bottom}]`);
  }
});
