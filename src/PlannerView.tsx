import { useEffect, useState } from "react";
import { LifeListSummary } from "./components/lifelist-summary";
import { useLang } from "./lib/i18n";
import type { StoredLifeList } from "./lib/life-list";

const planner = "https://birding-tour-planner.vercel.app";
const SESSION_DATA_KEY = "lifer-atlas-planner-list-v1";
const SESSION_ID_KEY = "lifer-atlas-planner-tab-id-v1";
const SESSION_DB = "lifer-atlas-planner-session";
const SESSION_STORE = "tabs";
const MAX_IDB_TABS = 5;

function isValidLifeList(data: unknown): data is StoredLifeList {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  return (
    typeof d.sourceName === "string" &&
    typeof d.updatedAt === "string" &&
    typeof d.isFullExport === "boolean" &&
    Number.isInteger(d.count) &&
    Array.isArray(d.entries) &&
    Array.isArray(d.countryEntries) &&
    Array.isArray(d.scientific) &&
    Array.isArray(d.names)
  );
}

function openSessionDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(SESSION_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SESSION_STORE)) {
          db.createObjectStore(SESSION_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function savePlannerSession(data: StoredLifeList): Promise<void> {
  try {
    sessionStorage.setItem(SESSION_DATA_KEY, JSON.stringify(data));
    sessionStorage.removeItem(SESSION_ID_KEY);
    return;
  } catch {
    try {
      sessionStorage.removeItem(SESSION_DATA_KEY);
    } catch {}
  }

  let tabId = "";
  try {
    tabId = sessionStorage.getItem(SESSION_ID_KEY) || "";
    if (!tabId) {
      tabId = typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      sessionStorage.setItem(SESSION_ID_KEY, tabId);
    }
  } catch {
    return;
  }

  const db = await openSessionDb();
  if (!db) return;
  try {
    await new Promise<void>(resolve => {
      const tx = db.transaction(SESSION_STORE, "readwrite");
      const store = tx.objectStore(SESSION_STORE);
      store.put({ data, savedAt: Date.now() }, tabId);
      const keysReq = store.getAllKeys();
      const valsReq = store.getAll();
      keysReq.onsuccess = () => {
        valsReq.onsuccess = () => {
          const items = keysReq.result.map((key, idx) => ({
            key,
            savedAt: Number((valsReq.result[idx] as { savedAt?: number } | undefined)?.savedAt ?? 0),
          }));
          if (items.length > MAX_IDB_TABS) {
            items.sort((a, b) => b.savedAt - a.savedAt);
            for (const stale of items.slice(MAX_IDB_TABS)) {
              store.delete(stale.key);
            }
          }
        };
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
  db.close();
}

async function loadPlannerSession(): Promise<StoredLifeList | null> {
  try {
    const raw = sessionStorage.getItem(SESSION_DATA_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isValidLifeList(parsed)) return parsed;
    }
  } catch {}

  let tabId = "";
  try {
    tabId = sessionStorage.getItem(SESSION_ID_KEY) || "";
  } catch {
    return null;
  }
  if (!tabId) return null;

  const db = await openSessionDb();
  if (!db) return null;
  try {
    const record = await new Promise<{ data?: unknown } | null>(resolve => {
      const tx = db.transaction(SESSION_STORE, "readonly");
      const req = tx.objectStore(SESSION_STORE).get(tabId);
      req.onsuccess = () => resolve((req.result as { data?: unknown } | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
    db.close();
    return isValidLifeList(record?.data) ? record.data : null;
  } catch {
    db.close();
    return null;
  }
}

// This view never reads or writes the standalone app's life-list store.
export function PlannerView() {
  const { L } = useLang();
  const [list, setList] = useState<StoredLifeList | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const parent = window.opener;
    if (!parent || parent.closed) {
      loadPlannerSession().then(saved => {
        if (!active) return;
        if (saved) setList(saved);
        else setFailed(true);
      });
      return () => {
        active = false;
      };
    }
    function cleanup() {
      window.removeEventListener("message", receive);
      clearTimeout(timeout);
    }
    function receive(event: MessageEvent) {
      if (event.origin !== planner || event.source !== parent || event.data?.type !== "planner:life-list:v1") return;
      const data = event.data.list;
      if (!isValidLifeList(data)) return;
      cleanup();
      window.opener = null;
      setList(data);
      void savePlannerSession(data);
    }
    const timeout = window.setTimeout(() => {
      cleanup();
      loadPlannerSession().then(saved => {
        if (!active) return;
        if (saved) setList(saved);
        else setFailed(true);
      });
    }, 25000);
    window.addEventListener("message", receive);
    parent.postMessage({ type: "atlas:ready:v1" }, planner);
    return () => {
      active = false;
      cleanup();
    };
  }, []);

  return <main className="wrap app-shell" onDragOver={e => e.preventDefault()} onDrop={e => e.preventDefault()}>
    {list ? <>
      <div className="planner-source">
        <strong>{list.sourceName}</strong>
        <button type="button" onClick={() => window.close()}>{L("탭 닫기", "Close tab")}</button>
      </div>
      <LifeListSummary lifeList={list} fromPlanner />
    </> : <section className="boot-card" role="status">
      {failed ? L("여행 플래너에서 eBird 요약을 다시 열어 주세요.", "Reopen the eBird summary from the trip planner.")
        : L("플래너에서 기록을 받는 중…", "Loading from the trip planner…")}
    </section>}
  </main>;
}
