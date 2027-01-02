export type CollageTwoUpMode = "rows" | "cols";

export interface StoredRoutePhoto {
  mediaId?: string;
  hotspot?: string;
  collageTwoUp?: CollageTwoUpMode;
  parts?: StoredRoutePhoto[];
  id: string;
  dataUrl: string;
  width: number;
  height: number;
}

const DB_NAME = "lifer-atlas-route-photos";
const STORE_NAME = "photos";

function openPhotoDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Downscales & compresses a user-selected photo cleanly (max 720px longest side) for fast preview & video export. */
export async function prepareRoutePhoto(file: Blob, maxDim = 720): Promise<StoredRoutePhoto> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image load failed"));
      el.src = objectUrl;
    });

    const natW = Math.max(1, img.naturalWidth || img.width || 1);
    const natH = Math.max(1, img.naturalHeight || img.height || 1);
    const ratio = Math.min(1, maxDim / Math.max(natW, natH));
    const outW = Math.max(1, Math.round(natW * ratio));
    const outH = Math.max(1, Math.round(natH * ratio));

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, outW, outH);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
    const id = `rp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    return { id, dataUrl, width: outW, height: outH };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function saveRoutePhoto(photo: StoredRoutePhoto): Promise<void> {
  const db = await openPhotoDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(photo, photo.id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function loadAllRoutePhotos(): Promise<Record<string, StoredRoutePhoto>> {
  const db = await openPhotoDb();
  if (!db) return {};
  try {
    return await new Promise<Record<string, StoredRoutePhoto>>(resolve => {
      const result: Record<string, StoredRoutePhoto> = {};
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const val = cursor.value as StoredRoutePhoto | undefined;
          if (val && typeof val.id === "string" && typeof val.dataUrl === "string") {
            result[val.id] = val;
          }
          cursor.continue();
        } else {
          resolve(result);
        }
      };
      req.onerror = () => resolve(result);
    });
  } finally {
    db.close();
  }
}

export async function deleteRoutePhoto(photoId: string): Promise<void> {
  const db = await openPhotoDb();
  if (!db) return;
  try {
    await new Promise<void>(resolve => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(photoId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}

export function photoParts(photo?: StoredRoutePhoto | null): StoredRoutePhoto[] {
  return photo?.parts ?? (photo ? [photo] : []);
}

export const COLLAGE_WIDTH = 720;
export const COLLAGE_HEIGHT = 540;

// Save a single render-ready image alongside the editable, downscaled sources.
export async function composeRoutePhotos(
  parts: StoredRoutePhoto[],
  twoUp?: CollageTwoUpMode,
): Promise<StoredRoutePhoto | null> {
  if (parts.length < 2) return parts[0] ?? null;
  const canvas = document.createElement("canvas");
  const width = canvas.width = COLLAGE_WIDTH;
  const height = canvas.height = COLLAGE_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  const resolvedTwoUp: CollageTwoUpMode | undefined =
    parts.length === 2
      ? (twoUp ?? (parts.every(p => p.width > p.height) ? "rows" : "cols"))
      : undefined;
  const rows = resolvedTwoUp ? (resolvedTwoUp === "rows" ? 2 : 1) : Math.round(Math.sqrt(parts.length));
  let index = 0;
  for (let row = 0; row < rows; row++) {
    const cols = Math.floor((parts.length - index) / (rows - row));
    const y = Math.round(row * height / rows);
    const h = Math.round((row + 1) * height / rows) - y - (row < rows - 1 ? 4 : 0);
    for (let col = 0; col < cols; col++) {
      const x = Math.round(col * width / cols);
      const w = Math.round((col + 1) * width / cols) - x - (col < cols - 1 ? 4 : 0);
      const part = parts[index++];
      const img = new Image();
      img.src = part.dataUrl;
      await img.decode();
      const scale = Math.max(w / part.width, h / part.height);
      const sw = w / scale, sh = h / scale;
      ctx.drawImage(img, (part.width - sw) / 2, (part.height - sh) / 2, sw, sh, x, y, w, h);
    }
  }
  return {
    id: `rp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    width,
    height,
    dataUrl: canvas.toDataURL("image/jpeg", 0.9),
    parts,
    ...(resolvedTwoUp ? { collageTwoUp: resolvedTwoUp } : {}),
  };
}

export type MediaSpeciesRef = {
  name?: string;
  sci?: string;
};

export type SpeciesLookupFn = (
  name: string,
  provided?: string,
  scientificHint?: string,
) => { english?: string; korean?: string; scientific?: string } | undefined;

export function buildMediaSpeciesIndex(
  checklists?: { mediaSpecies?: Record<string, MediaSpeciesRef> }[],
  entries?: { name?: string; sci?: string; mediaIds?: string[]; countryMediaIds?: string[] }[],
  countryEntries?: { name?: string; sci?: string; mediaIds?: string[]; countryMediaIds?: string[] }[],
): Map<string, MediaSpeciesRef> {
  const map = new Map<string, MediaSpeciesRef>();
  const addEntryList = (list?: { name?: string; sci?: string; mediaIds?: string[]; countryMediaIds?: string[] }[]) => {
    if (!list) return;
    for (const entry of list) {
      if (!entry.name && !entry.sci) continue;
      const ref: MediaSpeciesRef = {
        ...(entry.name ? { name: entry.name } : {}),
        ...(entry.sci ? { sci: entry.sci } : {}),
      };
      for (const id of entry.mediaIds ?? []) {
        if (id && !map.has(id)) map.set(id, ref);
      }
      for (const id of entry.countryMediaIds ?? []) {
        if (id && !map.has(id)) map.set(id, ref);
      }
    }
  };
  addEntryList(entries);
  addEntryList(countryEntries);
  for (const visit of checklists ?? []) {
    if (!visit.mediaSpecies) continue;
    for (const [id, ref] of Object.entries(visit.mediaSpecies)) {
      if (id && ref && (ref.name || ref.sci)) map.set(id, ref);
    }
  }
  return map;
}

const hasHangul = (s: string) => /[\uAC00-\uD7A3]/.test(s);

export function resolveMediaSpeciesLabel(
  ref: MediaSpeciesRef | undefined,
  lang: "ko" | "en",
  lookupFn?: SpeciesLookupFn,
): string {
  if (!ref) return "";
  const preferred = (ref.name || ref.sci || "").trim();
  if (!preferred) return "";
  const info = lookupFn?.(preferred, undefined, ref.sci || undefined);
  if (lang === "en") {
    return (
      info?.english ??
      (!hasHangul(preferred) ? preferred : undefined) ??
      ref.sci ??
      info?.scientific ??
      preferred
    );
  }
  return hasHangul(preferred) ? preferred : (info?.korean ?? info?.english ?? preferred);
}

export function nextPhotoCaption(
  currentLabel: string,
  prevAutoCaption: string | undefined,
  partCount: number,
  singleSpeciesCaption: string,
): { label: string; autoCaption?: string } {
  return nextAutoCaption(
    currentLabel,
    prevAutoCaption,
    partCount === 1 ? singleSpeciesCaption : "",
  );
}

export function nextAutoCaption(
  currentLabel: string,
  prevAutoCaption: string | undefined,
  suggestedCaption: string,
): { label: string; autoCaption?: string } {
  const isUntouched =
    !currentLabel.trim() || (prevAutoCaption !== undefined && currentLabel === prevAutoCaption);
  if (!isUntouched) {
    return { label: currentLabel, autoCaption: undefined };
  }
  const next = suggestedCaption.trim();
  if (next) {
    return { label: next, autoCaption: next };
  }
  if (prevAutoCaption !== undefined && currentLabel === prevAutoCaption) {
    return { label: "", autoCaption: undefined };
  }
  return { label: currentLabel, autoCaption: undefined };
}

export function collageDefaultCaption(parts: { hotspot?: string }[]): string {
  for (const part of parts) {
    const name = part.hotspot?.trim();
    if (name) return name;
  }
  return "";
}

export function groupChecklistPhotosBySpecies(
  ids: string[],
  getLabel: (id: string) => string | undefined,
  fallbackLabel: string,
): { label: string; ids: string[] }[] {
  const groups: { label: string; ids: string[] }[] = [];
  const byLabel = new Map<string, { label: string; ids: string[] }>();
  const unknown: string[] = [];

  for (const id of ids) {
    const label = getLabel(id)?.trim();
    if (!label) {
      unknown.push(id);
      continue;
    }
    let group = byLabel.get(label);
    if (!group) {
      group = { label, ids: [] };
      byLabel.set(label, group);
      groups.push(group);
    }
    group.ids.push(id);
  }

  if (unknown.length > 0) {
    if (groups.length === 0) {
      return [{ label: "", ids: unknown }];
    }
    const existing = byLabel.get(fallbackLabel);
    if (existing) existing.ids.push(...unknown);
    else groups.push({ label: fallbackLabel, ids: unknown });
  }
  return groups;
}
