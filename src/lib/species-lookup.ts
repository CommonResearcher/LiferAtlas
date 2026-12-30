import data from "../data/species-index.json";
import taxonomy from "../data/species-taxonomy.json";
import { speciesKey } from "./life-list";

export type FamilyInfo = { index: number; korean: string; english: string; scientific: string };

const names = data as unknown as Record<string, string[]>;
const taxData = taxonomy as unknown as { families: string[][]; order: Record<string, number[]> };
const families = taxData.families;
const orderMap = taxData.order;

const looseKey = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/[-‐‑‒–—]+/g, " ")
    .replace(/\bgrey/g, "gray")
    .replace(/\bcolour/g, "color")
    .replace(/\bsulphur/g, "sulfur")
    .replace(/\s+/g, " ");

const compactKey = (s: string) => looseKey(s).replace(/[\s']+/g, "");

const addKey = (map: Map<string, string | null>, key: string, code: string) => {
  if (!key) return;
  map.set(key, map.has(key) && map.get(key) !== code ? null : code);
};

const codes = new Map<string, string | null>();
const looseCodes = new Map<string, string | null>();
const compactCodes = new Map<string, string | null>();
for (const [code, aliases] of Object.entries(names)) {
  for (const alias of aliases) {
    if (!alias) continue;
    addKey(codes, speciesKey(alias), code);
    addKey(looseCodes, looseKey(alias), code);
    addKey(compactCodes, compactKey(alias), code);
  }
}

const resolveName = (raw?: string) => {
  if (!raw) return undefined;
  const exact = codes.get(speciesKey(raw));
  if (exact !== undefined) return exact ?? undefined;
  const loose = looseCodes.get(looseKey(raw));
  if (loose !== undefined) return loose ?? undefined;
  const compact = compactCodes.get(compactKey(raw));
  return compact ?? undefined;
};

export function lookup(name: string, provided?: string, scientificHint?: string) {
  const normalizedProvided = provided?.toLowerCase();
  const validProvided =
    normalizedProvided && (Object.hasOwn(names, normalizedProvided) || Object.hasOwn(orderMap, normalizedProvided))
      ? normalizedProvided
      : undefined;
  const code = validProvided ?? resolveName(scientificHint) ?? resolveName(name) ?? normalizedProvided;
  if (!code) return;
  const [english, scientific, rawKorean] = Object.hasOwn(names, code) ? names[code] : [];
  const korean = rawKorean || undefined;
  const tax = Object.hasOwn(orderMap, code) ? orderMap[code] : undefined;
  const fam = tax ? families[tax[1]] : undefined;
  const family: FamilyInfo | undefined = fam
    ? { index: tax![1], korean: fam[0], english: fam[1], scientific: fam[2] }
    : undefined;
  return { code, english, scientific, korean, taxonOrder: tax?.[0], family };
}

const EXTRA_SCIENTIFIC_ALIASES: Record<string, string[]> = {
  y00960: ["Apus nipalensis"],
};

export function scientificAliasesForCode(code?: string): string[] {
  if (!code) return [];
  const raw = Object.hasOwn(names, code) ? names[code].slice(3) : [];
  const sci = raw.filter(v => /^[A-Z][a-z]+ [a-z]+/.test(v));
  const extra = EXTRA_SCIENTIFIC_ALIASES[code] ?? [];
  return extra.length ? [...sci, ...extra] : sci;
}

export function buildFamilyCatalog() {
  const catalog = families.map(([korean, english, scientific], index) => ({
    index, korean, english, scientific,
    species: [] as { code: string; korean?: string; english: string; scientific?: string; scientificAliases: string[] }[],
  }));
  for (const [code, [, familyIndex]] of Object.entries(orderMap).sort((a, b) => a[1][0] - b[1][0])) {
    const [english, scientific, korean] = names[code] ?? [];
    if (english) {
      catalog[familyIndex]?.species.push({
        code,
        english,
        korean: korean || undefined,
        scientific: scientific || undefined,
        scientificAliases: scientificAliasesForCode(code),
      });
    }
  }
  return catalog.filter(family => family.species.length > 0);
}
