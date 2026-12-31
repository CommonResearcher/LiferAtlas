import { lazy, useEffect, useState } from "react";
import { Upload } from "lucide-react";
import { AppFooter } from "./components/app-footer";
import { readEbirdCsvFile } from "./lib/extract-csv";
import { parseEbirdLifeListCsv, type StoredLifeList } from "./lib/life-list";
import { createSampleLifeList } from "./lib/sample-data";
import { clearStoredLifeList, loadStoredLifeList, saveStoredLifeList } from "./lib/storage";
import { useLang } from "./lib/i18n";

const LifeListSummary = lazy(() => import("./components/lifelist-summary").then(m => ({ default: m.LifeListSummary })));
const UploadLanding = lazy(() => import("./components/upload-landing").then(m => ({ default: m.UploadLanding })));
const RoutesPage = lazy(() => import("./components/routes-page"));

export default function App({ routesOnly }: { routesOnly: boolean }) {
  const { L } = useLang();
  useEffect(() => {
    if (routesOnly) document.title = L("탐조 경로 | LiferAtlas", "Birding Routes | LiferAtlas");
  }, [routesOnly, L]);
  const [lifeList, setLifeList] = useState<StoredLifeList | null>(null);
  const [booting, setBooting] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [windowDragging, setWindowDragging] = useState(false);

  useEffect(() => {
    loadStoredLifeList()
      .then(async saved => {
        if (!saved) return;
        if (saved.isSample && (!saved.checklists || !saved.checklists.some(c => Array.isArray(c.speciesKeys)))) {
          const refreshed = createSampleLifeList();
          setLifeList(refreshed);
          await saveStoredLifeList(refreshed);
          return;
        }
        setLifeList(saved);
      })
      .finally(() => setBooting(false));
  }, []);

  async function handleUploadFile(file: File) {
    setUploading(true);
    setError("");
    try {
      const { text, sourceName } = await readEbirdCsvFile(file);
      const parsed = parseEbirdLifeListCsv(text);
      const next: StoredLifeList = {
        sourceName,
        isFullExport: parsed.isFullExport,
        isSample: false,
        updatedAt: new Date().toISOString(),
        count: parsed.count,
        scientific: parsed.scientific,
        names: parsed.names,
        entries: parsed.entries,
        countryEntries: parsed.countryEntries,
        checklists: parsed.checklists,
      };
      setLifeList(next);
      await saveStoredLifeList(next);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : L("CSV 또는 ZIP 파일을 읽지 못했습니다.", "Could not read the CSV or ZIP file."),
      );
    } finally {
      setUploading(false);
    }
  }

  async function handleLoadSample() {
    setError("");
    const sample = createSampleLifeList();
    setLifeList(sample);
    await saveStoredLifeList(sample);
  }

  async function handleClear() {
    setError("");
    setLifeList(null);
    try {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    } catch {}
    await clearStoredLifeList();
  }

  return (
    <main
      className={lifeList ? "wrap app-shell" : "wrap app-shell app-shell-landing"}
      onDragOver={e => {
        if (!lifeList && !routesOnly) return;
        e.preventDefault();
        setWindowDragging(true);
      }}
      onDragLeave={e => {
        if (!lifeList && !routesOnly) return;
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setWindowDragging(false);
      }}
      onDrop={e => {
        if (!lifeList && !routesOnly) return;
        e.preventDefault();
        setWindowDragging(false);
        const file = e.dataTransfer.files?.[0];
        if (file && !uploading) void handleUploadFile(file);
      }}
    >
      {booting ? (
        <section className="boot-card">
          <p>{L("저장된 기록 확인 중…", "Loading saved life list…")}</p>
        </section>
      ) : routesOnly && !lifeList ? (
        <RoutesPage uploading={uploading} error={error}
          onUploadFile={handleUploadFile} onSample={handleLoadSample} />
      ) : lifeList ? (
        <LifeListSummary
          routesOnly={routesOnly}
          lifeList={lifeList}
          uploading={uploading}
          uploadError={error}
          onUploadFile={file => void handleUploadFile(file)}
          onClear={() => void handleClear()}
        />
      ) : (
        <>
          <UploadLanding
            uploading={uploading}
            error={error}
            onUploadFile={file => void handleUploadFile(file)}
            onLoadSample={() => void handleLoadSample()}
          />
          <AppFooter />
        </>
      )}

      {windowDragging && (
        <div className="global-drop-overlay" aria-hidden="true">
          <div className="global-drop-box">
            <Upload size={32} />
            <strong>{L("새 CSV 또는 ZIP 파일을 놓아 업데이트", "Drop a new CSV or ZIP file to update")}</strong>
          </div>
        </div>
      )}
    </main>
  );
}
