import type { IucnCode } from "./gbif-range";

let iucnMap: Record<string, IucnCode> | null = null;
let pending: Promise<Record<string, IucnCode> | null> | null = null;

function ensureLoaded(): Promise<Record<string, IucnCode> | null> {
  if (iucnMap !== null) return Promise.resolve(iucnMap);
  if (pending) return pending;
  pending = import("../data/species-iucn.json")
    .then(({ default: data }) => {
      iucnMap = data as Record<string, IucnCode>;
      return iucnMap;
    })
    .catch(() => null)
    .finally(() => {
      pending = null;
    });
  return pending;
}

export function peekStaticIucnCategory(code?: string): IucnCode | null | undefined {
  if (!code) return null;
  if (iucnMap === null) return undefined;
  return Object.hasOwn(iucnMap, code) ? iucnMap[code] : null;
}

export async function loadStaticIucnCategory(code?: string): Promise<IucnCode | null> {
  if (!code) return null;
  const map = await ensureLoaded();
  if (!map) return null;
  return Object.hasOwn(map, code) ? map[code] : null;
}
