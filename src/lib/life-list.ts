export const speciesKey = (s: string) =>
  s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

export type LifeListEntry = {
  sci: string;
  name: string;
  date?: string;
  loc?: string;
  sp?: string;
  locId?: string;
  subId?: string;
  latestDate?: string;
  latestLoc?: string;
  latestLocId?: string;
  latestSubId?: string;
  countryLatestDate?: string;
  countryLatestLoc?: string;
  countryLatestLocId?: string;
  countryLatestSubId?: string;
  observedMonths?: number[];
  countryObservedMonths?: number[];
  lat?: number;
  lon?: number;
  order?: number;
  observationCount?: number;
  countryObservationCount?: number;
  mediaIds?: string[];
  countryMediaIds?: string[];
};

export type ChecklistVisit = {
  mediaIds?: string[];
  mediaSpecies?: Record<string, { name?: string; sci?: string }>;
  hasMedia?: boolean; // Undefined for older imports and exports without ML catalog numbers.
  subId: string;
  date: string;         // YYYY-MM-DD
  time?: string;        // HH:MM (24h)
  loc: string;
  locId?: string;
  sp?: string;          // e.g. "KR-11", "KR-49", "JP-01", "XX"
  cc?: string;          // 2-letter uppercase country code
  county?: string;      // e.g. "Paju", "Sokcho", "Songpa"
  lat?: number;
  lon?: number;
  speciesCount: number;
  speciesKeys?: string[];
  durationMin?: number;
  distanceKm?: number;
};

export type StoredLifeList = {
  sourceName: string;
  isFullExport: boolean;
  isSample?: boolean;
  updatedAt: string;
  count: number;
  scientific: string[];
  names: string[];
  entries: LifeListEntry[];
  countryEntries: LifeListEntry[];
  checklists?: ChecklistVisit[];
};

const MONTHS: Record<string, string> = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
};

export function parseEbirdDate(raw: string): string | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  let m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})\.?$/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})$/);
  if (m) {
    const mon = MONTHS[m[2].toLowerCase()];
    if (mon) return `${m[3]}-${mon}-${m[1].padStart(2, "0")}`;
  }
  m = s.match(/^([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m) {
    const mon = MONTHS[m[1].toLowerCase()];
    if (mon) return `${m[3]}-${mon}-${m[2].padStart(2, "0")}`;
  }
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return undefined;
}

// RFC-4180 CSV parser supporting UTF-8 BOM, quoted fields, embedded commas, and escaped quotes.
export function parseCsvRows(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell === "") {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some(c => c.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some(c => c.trim() !== "")) rows.push(row);
  return rows;
}

function parseEbirdTime(raw: string): string {
  const s = raw.trim();
  if (!s) return "99:99";
  const ampm = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
  if (ampm) {
    let h = Number(ampm[1]);
    const min = ampm[2];
    const p = ampm[3].toUpperCase();
    if (p === "PM" && h < 12) h += 12;
    if (p === "AM" && h === 12) h = 0;
    return `${String(h).padStart(2, "0")}:${min}`;
  }
  const h24 = s.match(/^(\d{1,2}):(\d{2})/);
  if (h24) return `${h24[1].padStart(2, "0")}:${h24[2]}`;
  return "99:99";
}

export function parseCoordPair(rawLat: unknown, rawLon: unknown): { lat: number; lon: number } | undefined {
  const lat = typeof rawLat === "number" ? rawLat : Number(String(rawLat ?? "").trim());
  const lon = typeof rawLon === "number" ? rawLon : Number(String(rawLon ?? "").trim());
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return undefined;
  if (lat === 0 && lon === 0) return undefined;
  return {
    lat: Math.round(lat * 100000) / 100000,
    lon: Math.round(lon * 100000) / 100000,
  };
}

function isNonSpeciesRow(name: string, sci: string): boolean {
  const combined = `${name} ${sci}`;
  if (/(?:^|\s)sp\.?(?:\s|$|\()/i.test(sci) || /\bsp\.(?:\s|$)/i.test(name)) return true;
  if (/\(\s*domestic\b/i.test(combined)) return true;
  if (sci) {
    const cleanSci = sci.replace(/\[[^\]]*\]/g, " ").replace(/\([^)]*\)/g, " ").trim();
    const words = cleanSci.split(/\s+/).filter(Boolean);
    if (words.length < 2) return true;
    // Slash in genus or species epithet -> uncertain species slash (e.g. "Larus vegae/mongolicus").
    // Slash only in subspecies epithet (words[2+], e.g. "Acanthis flammea flammea/rostrata") is an identifiable subspecies (issf) of a certain species!
    if (words[0].includes("/") || words[1].includes("/")) return true;
    // Inter-species hybrid ("Genus sp1 x sp2" or "Genus1 sp1 x Genus2 sp2" or "Genus x sp").
    // Intraspecific intergrade ("Anas crecca crecca x carolinensis", x at index >= 3) belongs to a single certain species.
    const w1 = words[1].toLowerCase();
    const w2 = words[2]?.toLowerCase();
    if (w1 === "x" || w1 === "×" || w2 === "x" || w2 === "×") return true;
    if (/\(\s*hybrid\s*\)/i.test(combined)) return true;
    return false;
  }
  if (name.includes("/")) return true;
  if (/\s[x×]\s/i.test(name)) return true;
  return false;
}

function normalizeSpeciesNames(rawName: string, rawSci: string, isFullExport: boolean): { name: string; sci: string } {
  if (!isFullExport) return { name: rawName, sci: rawSci };
  const sciWords = rawSci
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const sci = sciWords.length >= 2 ? `${sciWords[0]} ${sciWords[1]}` : rawSci;
  const strippedName = rawName.replace(/\s*\([^)]*\)\s*$/, "").trim();
  return { name: strippedName || rawName, sci };
}

export function parseEbirdLifeListCsv(text: string): {
  isFullExport: boolean;
  count: number;
  scientific: string[];
  names: string[];
  entries: LifeListEntry[];
  countryEntries: LifeListEntry[];
  checklists: ChecklistVisit[];
} {
  const rows = parseCsvRows(text);
  if (rows.length < 2) throw Error("eBird CSV 형식이 아닙니다.");
  const headers = rows[0].map(h => h.trim().toLowerCase());
  const rowIdx = headers.findIndex(h => h === "row #" || h === "row");
  const sciIdx = headers.findIndex(h => h === "scientific name" || h === "scientific");
  const nameIdx = headers.findIndex(h => h === "common name" || h === "name" || h === "species");
  const catIdx = headers.findIndex(h => h === "category");
  const countIdx = headers.findIndex(h => h === "countable");
  const obsCountIdx = headers.findIndex(h => h === "count");
  const locIdx = headers.findIndex(h => h === "location");
  const spIdx = headers.findIndex(h => h === "s/p" || h === "state/province" || h === "region");
  const countyIdx = headers.findIndex(h => h === "county");
  const dateIdx = headers.findIndex(h => h === "date");
  const timeIdx = headers.findIndex(h => h === "time");
  const locIdIdx = headers.findIndex(h => h === "locid" || h === "location id");
  const mediaIdx = headers.indexOf("ml catalog numbers");
  const subIdIdx = headers.findIndex(h => h === "subid" || h === "submission id");
  const latIdx = headers.findIndex(h => h === "latitude" || h === "lat");
  const lonIdx = headers.findIndex(h => h === "longitude" || h === "lon" || h === "lng");
  const durIdx = headers.findIndex(h => h === "duration (min)" || h === "duration");
  const distIdx = headers.findIndex(h => h === "distance traveled (km)" || h === "distance");

  if (sciIdx < 0 && nameIdx < 0) {
    throw Error("eBird CSV에 Scientific Name 또는 Common Name 열이 필요합니다.");
  }

  // Detect MyEBirdData.csv (full observation export with lat/lon and no Category/Countable columns)
  const isFullExport = catIdx < 0 && countIdx < 0 && (latIdx >= 0 || subIdIdx >= 0);

  const scientificSet = new Set<string>();
  const nameSet = new Set<string>();
  const entriesByUnit = new Map<string, { entry: LifeListEntry; sortKey: string; cc: string }>();
  const entriesByUnitCountry = new Map<string, { unit: string; cc: string; entry: LifeListEntry; sortKey: string }>();
  const checklistsByUnit = new Map<string, Set<string>>();
  const latestByUnit = new Map<string, { date: string; loc?: string; locId?: string; subId?: string; sortKey: string }>();
  const monthsByUnit = new Map<string, Set<number>>();
  const mediaByUnit = new Map<string, { sortKey: string; ids: string[] }[]>();
  const MAX_STORED_MEDIA_IDS = 12;
  const parseMlCatalogNumbers = (raw: string | undefined): string[] => {
    if (!raw) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const m of raw.matchAll(/(?:^|[\s,;])(?:ML)?([1-9]\d*)(?=$|[\s,;])/gi)) {
      const id = m[1];
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  };
  const recordMedia = (key: string, sortKey: string, ids: string[]) => {
    if (!ids.length) return;
    let list = mediaByUnit.get(key);
    if (!list) {
      list = [];
      mediaByUnit.set(key, list);
    }
    list.push({ sortKey, ids });
  };
  const collectFirstMediaIds = (key: string): string[] | undefined => {
    const list = mediaByUnit.get(key);
    if (!list?.length) return undefined;
    list.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of list) {
      for (const id of item.ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(id);
        if (out.length >= MAX_STORED_MEDIA_IDS) return out;
      }
    }
    return out.length ? out : undefined;
  };
  const countChecklist = (key: string, checklist: string) => {
    let checklists = checklistsByUnit.get(key);
    if (!checklists) {
      checklists = new Set();
      checklistsByUnit.set(key, checklists);
    }
    checklists.add(checklist);
  };
  const recordMonth = (key: string, month: number) => {
    let months = monthsByUnit.get(key);
    if (!months) {
      months = new Set();
      monthsByUnit.set(key, months);
    }
    months.add(month);
  };
  const recordLatest = (
    key: string,
    candidate: { date: string; loc?: string; locId?: string; subId?: string; sortKey: string },
  ) => {
    const prev = latestByUnit.get(key);
    if (!prev || candidate.sortKey > prev.sortKey) {
      latestByUnit.set(key, candidate);
    }
  };
  const locCoords = new Map<string, { lat: number; lon: number }>();
  type ChecklistBucket = {
    mediaIds?: Set<string>;
    mediaSpecies?: Record<string, { name?: string; sci?: string }>;
    hasMedia?: boolean;
    subId: string;
    date: string;
    time?: string;
    loc: string;
    locId?: string;
    sp?: string;
    cc?: string;
    county?: string;
    lat?: number;
    lon?: number;
    species: Set<string>;
    durationMin?: number;
    distanceKm?: number;
  };
  const checklistBuckets = new Map<string, ChecklistBucket>();

  const countryOfSp = (sp: string) => {
    const cc = (sp.split("-")[0] ?? "").trim().toUpperCase();
    return /^[A-Z]{2}$/.test(cc) ? cc : "";
  };

  const parsePositiveNumber = (raw: string | undefined): number | undefined => {
    if (!raw) return undefined;
    const n = Number(raw.trim());
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (catIdx >= 0) {
      const cat = (r[catIdx] ?? "").trim().toLowerCase();
      if (cat && cat !== "species") continue;
    }
    if (countIdx >= 0) {
      const countable = (r[countIdx] ?? "").trim();
      if (countable === "0") continue;
    }

    const rawSci0 = sciIdx >= 0 ? (r[sciIdx] ?? "").trim() : "";
    const rawName0 = nameIdx >= 0 ? (r[nameIdx] ?? "").trim() : "";
    const rawDate = dateIdx >= 0 ? parseEbirdDate(r[dateIdx] ?? "") : undefined;
    const rawTime = timeIdx >= 0 ? parseEbirdTime(r[timeIdx] ?? "") : "99:99";
    const rowLoc = locIdx >= 0 ? (r[locIdx] ?? "").trim().slice(0, 160) : "";
    const rowSp = spIdx >= 0 ? (r[spIdx] ?? "").trim().toUpperCase().slice(0, 20) : "";
    const rowCc = countryOfSp(rowSp);
    const rowCounty = countyIdx >= 0 ? (r[countyIdx] ?? "").trim().slice(0, 60) : "";
    const rowLocId = locIdIdx >= 0 ? (r[locIdIdx] ?? "").trim().slice(0, 24) : "";
    const rowSubId = subIdIdx >= 0 ? (r[subIdIdx] ?? "").trim().slice(0, 24) : "";
    const rowMediaIds = mediaIdx >= 0 ? parseMlCatalogNumbers(r[mediaIdx]) : [];
    const rowCoords = latIdx >= 0 && lonIdx >= 0 ? parseCoordPair(r[latIdx], r[lonIdx]) : undefined;
    if (rowCoords && rowLocId && !locCoords.has(rowLocId)) locCoords.set(rowLocId, rowCoords);

    if (isFullExport && rawDate) {
      const cKey = rowSubId
        ? `${rowSubId}|${rawDate}|${rowLocId || rowLoc}`
        : `row|${rawDate}|${rawTime}|${rowLocId || rowLoc}`;
      let bucket = checklistBuckets.get(cKey);
      if (!bucket) {
        bucket = {
          subId: rowSubId || `row-${i}`,
          date: rawDate,
          ...(rawTime !== "99:99" ? { time: rawTime } : {}),
          loc: rowLoc || rowSp || rowSubId || rawDate,
          ...(rowLocId ? { locId: rowLocId } : {}),
          ...(rowSp ? { sp: rowSp } : {}),
          ...(rowCc ? { cc: rowCc } : {}),
          ...(rowCounty ? { county: rowCounty } : {}),
          ...(rowCoords ? { lat: rowCoords.lat, lon: rowCoords.lon } : {}),
          species: new Set<string>(),
          durationMin: durIdx >= 0 ? parsePositiveNumber(r[durIdx]) : undefined,
          distanceKm: distIdx >= 0 ? parsePositiveNumber(r[distIdx]) : undefined,
        };
        checklistBuckets.set(cKey, bucket);
      } else {
        if (!bucket.time && rawTime !== "99:99") bucket.time = rawTime;
        if (bucket.lat == null && rowCoords) {
          bucket.lat = rowCoords.lat;
          bucket.lon = rowCoords.lon;
        }
        if (!bucket.locId && rowLocId) bucket.locId = rowLocId;
        if (!bucket.sp && rowSp) bucket.sp = rowSp;
        if (!bucket.cc && rowCc) bucket.cc = rowCc;
        if (!bucket.county && rowCounty) bucket.county = rowCounty;
        if (bucket.durationMin == null && durIdx >= 0) bucket.durationMin = parsePositiveNumber(r[durIdx]);
        if (bucket.distanceKm == null && distIdx >= 0) bucket.distanceKm = parsePositiveNumber(r[distIdx]);
      }
      if (mediaIdx >= 0) {
        bucket.hasMedia ||= rowMediaIds.length > 0;
        if (rowMediaIds.length > 0) {
          const spNorm = (rawSci0 || rawName0) ? normalizeSpeciesNames(rawName0, rawSci0, true) : null;
          const spName = spNorm?.name || rawName0 || undefined;
          const spSci = spNorm?.sci || rawSci0 || undefined;
          for (const id of rowMediaIds) {
            (bucket.mediaIds ??= new Set()).add(id);
            if (spName || spSci) {
              (bucket.mediaSpecies ??= {})[id] ??= {
                ...(spName ? { name: spName } : {}),
                ...(spSci ? { sci: spSci } : {}),
              };
            }
          }
        }
      }
      if (rawSci0 || rawName0) {
        const obsCountRaw = obsCountIdx >= 0 ? (r[obsCountIdx] ?? "").trim() : "";
        if (obsCountRaw !== "0" && !isNonSpeciesRow(rawName0, rawSci0)) {
          const norm = normalizeSpeciesNames(rawName0, rawSci0, true);
          const spUnit = norm.sci ? speciesKey(norm.sci) : speciesKey(norm.name);
          if (spUnit) bucket.species.add(spUnit);
        }
      }
    }

    if (isFullExport && obsCountIdx >= 0) {
      const obsCount = (r[obsCountIdx] ?? "").trim();
      if (obsCount === "0") continue;
    }

    if (!rawSci0 && !rawName0) continue;
    if (isFullExport && isNonSpeciesRow(rawName0, rawSci0)) continue;

    const { name: rawName, sci: rawSci } = normalizeSpeciesNames(rawName0, rawSci0, isFullExport);
    const sciKey = rawSci ? speciesKey(rawSci) : "";
    const nameKey = rawName ? speciesKey(rawName) : "";
    if (!sciKey && !nameKey) continue;
    if (sciKey) scientificSet.add(sciKey);
    if (nameKey) nameSet.add(nameKey);

    const unit = sciKey || nameKey;
    const rawRowNum = rowIdx >= 0 ? Number((r[rowIdx] ?? "").trim()) : NaN;
    const date = rawDate;
    const time = rawTime;
    const loc = rowLoc;
    const sp = rowSp;
    const cc = rowCc;
    const locId = rowLocId;
    const subId = rowSubId;
    const coords = rowCoords;
    if (isFullExport) {
      const checklist = subId || `row-${i}`;
      countChecklist(unit, checklist);
      if (cc) countChecklist(`${unit}|${cc}`, checklist);
    }
    if (date) {
      const month = Number(date.slice(5, 7));
      if (month >= 1 && month <= 12) {
        recordMonth(unit, month);
        if (isFullExport && cc) recordMonth(`${unit}|${cc}`, month);
      }
      if (isFullExport) {
        const latestSortKey = `${date}T${time === "99:99" ? "00:00" : time}#${String(i).padStart(7, "0")}`;
        const latestInfo = {
          date,
          ...(loc ? { loc } : {}),
          ...(locId ? { locId } : {}),
          ...(subId ? { subId } : {}),
          sortKey: latestSortKey,
        };
        recordLatest(unit, latestInfo);
        if (cc) recordLatest(`${unit}|${cc}`, latestInfo);
      }
    }
    if (coords && locId && !locCoords.has(locId)) locCoords.set(locId, coords);

    const entry: LifeListEntry = {
      sci: rawSci.slice(0, 140),
      name: (rawName || rawSci).slice(0, 140),
      ...(date ? { date } : {}),
      ...(loc ? { loc } : {}),
      ...(sp ? { sp } : {}),
      ...(locId ? { locId } : {}),
      ...(subId ? { subId } : {}),
      ...(coords ? { lat: coords.lat, lon: coords.lon } : {}),
      ...(Number.isInteger(rawRowNum) && rawRowNum > 0 ? { order: rawRowNum } : {}),
    };
    const sortKey = `${date ?? "9999-99-99"}T${time}#${String(i).padStart(7, "0")}`;
    if (rowMediaIds.length > 0) {
      recordMedia(unit, sortKey, rowMediaIds);
      if (isFullExport && cc) recordMedia(`${unit}|${cc}`, sortKey, rowMediaIds);
    }
    const prev = entriesByUnit.get(unit);
    if (!prev || sortKey < prev.sortKey) {
      entriesByUnit.set(unit, { entry, sortKey, cc });
    }
    if (isFullExport && cc) {
      const ucKey = `${unit}|${cc}`;
      const prevCountry = entriesByUnitCountry.get(ucKey);
      if (!prevCountry || sortKey < prevCountry.sortKey) {
        entriesByUnitCountry.set(ucKey, { unit, cc, entry: { ...entry }, sortKey });
      }
    }
  }

  if (!entriesByUnit.size) {
    throw Error("표시할 수 있는 관찰 종이 없습니다. eBird CSV 파일을 확인하세요.");
  }

  const collected = [...entriesByUnit.values()];
  const countryEntries: LifeListEntry[] = [];
  const backfillCoords = (e: LifeListEntry) => {
    if (e.lat == null && e.locId) {
      const hit = locCoords.get(e.locId);
      if (hit) {
        e.lat = hit.lat;
        e.lon = hit.lon;
      }
    }
  };

  const sortedMonths = (key: string): number[] | undefined => {
    const months = monthsByUnit.get(key);
    return months && months.size > 0 ? [...months].sort((a, b) => a - b) : undefined;
  };

  if (isFullExport) {
    collected.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
    for (const [unit, item] of entriesByUnit) {
      item.entry.observationCount = checklistsByUnit.get(unit)?.size;
      item.entry.countryObservationCount = item.cc
        ? checklistsByUnit.get(`${unit}|${item.cc}`)?.size : undefined;
      const latest = latestByUnit.get(unit);
      if (latest) {
        item.entry.latestDate = latest.date;
        if (latest.loc) item.entry.latestLoc = latest.loc;
        if (latest.locId) item.entry.latestLocId = latest.locId;
        if (latest.subId) item.entry.latestSubId = latest.subId;
      }
      item.entry.observedMonths = sortedMonths(unit);
      const mediaIds = collectFirstMediaIds(unit);
      if (mediaIds) item.entry.mediaIds = mediaIds;
      if (item.cc) {
        const cKey = `${unit}|${item.cc}`;
        const cLatest = latestByUnit.get(cKey);
        if (cLatest) {
          item.entry.countryLatestDate = cLatest.date;
          if (cLatest.loc) item.entry.countryLatestLoc = cLatest.loc;
          if (cLatest.locId) item.entry.countryLatestLocId = cLatest.locId;
          if (cLatest.subId) item.entry.countryLatestSubId = cLatest.subId;
        }
        item.entry.countryObservedMonths = sortedMonths(cKey);
        const cMediaIds = collectFirstMediaIds(cKey);
        if (cMediaIds) item.entry.countryMediaIds = cMediaIds;
      }
    }
    collected.forEach((item, idx) => {
      item.entry.order = idx + 1;
      backfillCoords(item.entry);
    });

    const extraByCountry = new Map<string, { entry: LifeListEntry; sortKey: string }[]>();
    for (const item of entriesByUnitCountry.values()) {
      const world = entriesByUnit.get(item.unit);
      if (world && world.cc === item.cc) continue;
      const cKey = `${item.unit}|${item.cc}`;
      item.entry.observationCount = checklistsByUnit.get(cKey)?.size;
      const cLatest = latestByUnit.get(cKey);
      if (cLatest) {
        item.entry.latestDate = cLatest.date;
        if (cLatest.loc) item.entry.latestLoc = cLatest.loc;
        if (cLatest.locId) item.entry.latestLocId = cLatest.locId;
        if (cLatest.subId) item.entry.latestSubId = cLatest.subId;
      }
      item.entry.observedMonths = sortedMonths(cKey);
      const cMediaIds = collectFirstMediaIds(cKey);
      if (cMediaIds) item.entry.mediaIds = cMediaIds;
      backfillCoords(item.entry);
      const bucket = extraByCountry.get(item.cc) ?? [];
      bucket.push({ entry: item.entry, sortKey: item.sortKey });
      extraByCountry.set(item.cc, bucket);
    }
    for (const bucket of extraByCountry.values()) {
      bucket.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
      bucket.forEach((item, idx) => {
        item.entry.order = idx + 1;
        countryEntries.push(item.entry);
      });
    }
  } else {
    for (const [unit, item] of entriesByUnit) {
      item.entry.observedMonths = sortedMonths(unit);
      const mediaIds = collectFirstMediaIds(unit);
      if (mediaIds) item.entry.mediaIds = mediaIds;
    }
    collected.forEach((item, idx) => {
      if (item.entry.order == null) item.entry.order = idx + 1;
    });
  }

  const checklists: ChecklistVisit[] = isFullExport
    ? [...checklistBuckets.values()]
        .map(b => {
          const hit = b.lat == null && b.locId ? locCoords.get(b.locId) : undefined;
          const lat = b.lat ?? hit?.lat;
          const lon = b.lon ?? hit?.lon;
          return {
            subId: b.subId,
            hasMedia: b.hasMedia,
            ...(b.mediaIds ? { mediaIds: [...b.mediaIds] } : {}),
            ...(b.mediaSpecies ? { mediaSpecies: b.mediaSpecies } : {}),
            date: b.date,
            ...(b.time ? { time: b.time } : {}),
            loc: b.loc,
            ...(b.locId ? { locId: b.locId } : {}),
            ...(b.sp ? { sp: b.sp } : {}),
            ...(b.cc ? { cc: b.cc } : {}),
            ...(b.county ? { county: b.county } : {}),
            ...(lat != null && lon != null ? { lat, lon } : {}),
            speciesCount: b.species.size,
            speciesKeys: [...b.species],
            ...(b.durationMin != null ? { durationMin: b.durationMin } : {}),
            ...(b.distanceKm != null ? { distanceKm: b.distanceKm } : {}),
          };
        })
        .sort((a, b) =>
          a.date.localeCompare(b.date) ||
          (a.time ?? "99:99").localeCompare(b.time ?? "99:99") ||
          a.subId.localeCompare(b.subId),
        )
    : [];

  return {
    isFullExport,
    count: collected.length,
    scientific: [...scientificSet].sort(),
    names: [...nameSet].sort(),
    entries: collected.map(c => c.entry),
    countryEntries,
    checklists,
  };
}
