import { MAP_STYLES, type MapStyleId } from "./map-styles";
import { photoCueIds, sanitizeRouteEdits, type RouteDetailMode, type RouteEdits } from "./route-engine";
import type { StoredRoutePhoto } from "./route-photos";
import {
  ROUTE_ASPECT_PRESETS,
  ROUTE_FONT_PRESETS,
  ROUTE_HUD_WIDTH_MAX,
  ROUTE_HUD_WIDTH_MIN,
  ROUTE_PHOTO_SCALE_MAX,
  ROUTE_PHOTO_SCALE_MIN,
  type HudPosition,
  type RouteAspectId,
  type RouteFontPresetId,
} from "./route-video";

export const ROUTE_DRAFT_FORMAT = "lifer-atlas-route-draft";
export const ROUTE_DRAFT_VERSION = 1;

export type RouteDraftSettings = {
  mapStyle?: MapStyleId;
  viewMode?: "2d" | "globe";
  detailMode?: RouteDetailMode;
  dotScale?: number;
  lineScale?: number;
  fontScale?: number;
  hudInset?: number;
  fontPreset?: RouteFontPresetId;
  aspectRatio?: RouteAspectId;
  videoDurationSec?: number;
  photoDurationSec?: number;
  photoScale?: number;
  hudWidthScale?: number;
  hudPosition?: HudPosition | null;
  photoPosition?: HudPosition | null;
  photoLeftPosition?: HudPosition | null;
};

export type RouteDraftFile = {
  format: typeof ROUTE_DRAFT_FORMAT;
  version: number;
  savedAt: string;
  edits: RouteEdits;
  photos: Record<string, StoredRoutePhoto>;
  settings?: RouteDraftSettings;
};

export type ParsedRouteDraft = {
  savedAt?: string;
  edits: RouteEdits;
  photos: Record<string, StoredRoutePhoto>;
  settings?: RouteDraftSettings;
};

function sanitizeStoredPhoto(raw: unknown, depth = 0): StoredRoutePhoto | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Partial<StoredRoutePhoto>;
  if (typeof p.id !== "string" || !p.id) return null;
  if (typeof p.dataUrl !== "string" || !p.dataUrl.startsWith("data:image/")) return null;
  if (typeof p.width !== "number" || !Number.isFinite(p.width) || p.width <= 0) return null;
  if (typeof p.height !== "number" || !Number.isFinite(p.height) || p.height <= 0) return null;

  const out: StoredRoutePhoto = {
    id: p.id,
    dataUrl: p.dataUrl,
    width: Math.round(p.width),
    height: Math.round(p.height),
    ...(typeof p.mediaId === "string" && p.mediaId ? { mediaId: p.mediaId } : {}),
    ...(typeof p.hotspot === "string" && p.hotspot.trim() ? { hotspot: p.hotspot.trim() } : {}),
    ...(p.collageTwoUp === "rows" || p.collageTwoUp === "cols" ? { collageTwoUp: p.collageTwoUp } : {}),
  };
  if (depth === 0 && Array.isArray(p.parts)) {
    const parts = p.parts
      .map(part => sanitizeStoredPhoto(part, depth + 1))
      .filter((part): part is StoredRoutePhoto => part !== null);
    if (parts.length) out.parts = parts;
  }
  return out;
}

function clampFinite(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.max(min, Math.min(max, value));
}

function sanitizePosition(value: unknown): HudPosition | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== "object") return undefined;
  const pos = value as Partial<HudPosition>;
  if (typeof pos.x === "number" && Number.isFinite(pos.x) && typeof pos.y === "number" && Number.isFinite(pos.y)) {
    return { x: pos.x, y: pos.y };
  }
  return undefined;
}

function sanitizeSettings(raw: unknown): RouteDraftSettings | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const s = raw as Record<string, unknown>;
  const out: RouteDraftSettings = {};
  if (typeof s.mapStyle === "string" && s.mapStyle in MAP_STYLES) {
    out.mapStyle = s.mapStyle as MapStyleId;
  }
  if (s.viewMode === "2d" || s.viewMode === "globe") {
    out.viewMode = s.viewMode;
  }
  if (s.detailMode === "detailed" || s.detailMode === "summary") {
    out.detailMode = s.detailMode;
  }
  const dotScale = clampFinite(s.dotScale, 0.4, 2.2);
  if (dotScale !== undefined) out.dotScale = dotScale;
  const lineScale = clampFinite(s.lineScale, 0.4, 2.5);
  if (lineScale !== undefined) out.lineScale = lineScale;
  const fontScale = clampFinite(s.fontScale, 0.7, 1.8);
  if (fontScale !== undefined) out.fontScale = fontScale;
  const hudInset = clampFinite(s.hudInset, 0, 30);
  if (hudInset !== undefined) out.hudInset = Math.round(hudInset);
  if (typeof s.fontPreset === "string" && s.fontPreset in ROUTE_FONT_PRESETS) {
    out.fontPreset = s.fontPreset as RouteFontPresetId;
  }
  if (typeof s.aspectRatio === "string" && s.aspectRatio in ROUTE_ASPECT_PRESETS) {
    out.aspectRatio = s.aspectRatio as RouteAspectId;
  }
  const videoDurationSec = clampFinite(s.videoDurationSec, 3, 120);
  if (videoDurationSec !== undefined) out.videoDurationSec = Math.round(videoDurationSec);
  const photoDurationSec = clampFinite(s.photoDurationSec, 1, 5);
  if (photoDurationSec !== undefined) out.photoDurationSec = Math.round(photoDurationSec);
  const photoScale = clampFinite(s.photoScale, ROUTE_PHOTO_SCALE_MIN, ROUTE_PHOTO_SCALE_MAX);
  if (photoScale !== undefined) out.photoScale = Math.round(photoScale * 100) / 100;
  const hudWidthScale = clampFinite(s.hudWidthScale, ROUTE_HUD_WIDTH_MIN, ROUTE_HUD_WIDTH_MAX);
  if (hudWidthScale !== undefined) out.hudWidthScale = Math.round(hudWidthScale * 100) / 100;
  const hudPosition = sanitizePosition(s.hudPosition);
  if (hudPosition !== undefined) out.hudPosition = hudPosition;
  const photoPosition = sanitizePosition(s.photoPosition);
  if (photoPosition !== undefined) out.photoPosition = photoPosition;
  const photoLeftPosition = sanitizePosition(s.photoLeftPosition);
  if (photoLeftPosition !== undefined) out.photoLeftPosition = photoLeftPosition;

  return Object.keys(out).length ? out : undefined;
}

export function serializeRouteDraft(
  edits: RouteEdits,
  routePhotos: Record<string, StoredRoutePhoto>,
  settings?: RouteDraftSettings,
): string {
  const photos: Record<string, StoredRoutePhoto> = {};
  for (const cue of edits.photoCues ?? []) {
    for (const id of photoCueIds(cue)) {
      if (routePhotos[id]) {
        photos[id] = routePhotos[id];
      }
    }
  }
  const payload: RouteDraftFile = {
    format: ROUTE_DRAFT_FORMAT,
    version: ROUTE_DRAFT_VERSION,
    savedAt: new Date().toISOString(),
    edits,
    photos,
    ...(settings ? { settings } : {}),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseRouteDraft(rawText: string): ParsedRouteDraft {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Invalid JSON");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid draft object");
  }
  const doc = parsed as Record<string, unknown>;
  if (doc.format !== ROUTE_DRAFT_FORMAT || !doc.edits || typeof doc.edits !== "object") {
    throw new Error("Unsupported draft format");
  }
  const edits = sanitizeRouteEdits(doc.edits);
  const referencedIds = new Set(
    (edits.photoCues ?? []).flatMap(cue => photoCueIds(cue)),
  );
  const photos: Record<string, StoredRoutePhoto> = {};
  if (doc.photos && typeof doc.photos === "object") {
    for (const [id, rawPhoto] of Object.entries(doc.photos as Record<string, unknown>)) {
      if (!referencedIds.has(id)) continue;
      const clean = sanitizeStoredPhoto(rawPhoto);
      if (clean && clean.id === id) {
        photos[id] = clean;
      }
    }
  }
  const settings = sanitizeSettings(doc.settings);
  return {
    savedAt: typeof doc.savedAt === "string" ? doc.savedAt : undefined,
    edits,
    photos,
    ...(settings ? { settings } : {}),
  };
}

export function draftFileName(labelTag: string, isKo: boolean, now = new Date()): string {
  const safeTag = labelTag.replace(/[\\/:*?"<>|]/g, "-").trim();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
  const prefix = isKo ? "LiferAtlas-경로편집" : "LiferAtlas-route-draft";
  return safeTag ? `${prefix}_${safeTag}_${stamp}.json` : `${prefix}_${stamp}.json`;
}
