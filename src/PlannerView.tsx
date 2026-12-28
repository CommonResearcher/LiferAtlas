import { useEffect, useState } from "react";
import { LifeListSummary } from "./components/lifelist-summary";
import { useLang } from "./lib/i18n";
import type { StoredLifeList } from "./lib/life-list";

const planner = "https://birding-tour-planner.vercel.app";

// This view never reads or writes the standalone app's life-list store.
export function PlannerView() {
  const { L } = useLang();
  const [list, setList] = useState<StoredLifeList | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const parent = window.opener;
    if (!parent || parent.closed) {
      setFailed(true);
      return;
    }
    function cleanup() {
      window.removeEventListener("message", receive);
      clearTimeout(timeout);
    }
    function receive(event: MessageEvent) {
      if (event.origin !== planner || event.source !== parent || event.data?.type !== "planner:life-list:v1") return;
      const data = event.data.list;
      if (!data || typeof data.sourceName !== "string" || typeof data.updatedAt !== "string" ||
          typeof data.isFullExport !== "boolean" || !Number.isInteger(data.count) ||
          ![data.entries, data.countryEntries, data.scientific, data.names].every(Array.isArray)) return;
      cleanup();
      window.opener = null;
      setList(data);
    }
    const timeout = window.setTimeout(() => {
      cleanup();
      setFailed(true);
    }, 25000);
    window.addEventListener("message", receive);
    parent.postMessage({type: "atlas:ready:v1"}, planner);
    return cleanup;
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
