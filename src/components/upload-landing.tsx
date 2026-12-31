import { useRef, useState } from "react";
import { Bird, ExternalLink, Sparkles, Upload } from "lucide-react";
import { useLang } from "../lib/i18n";

export function UploadLanding({
  uploading,
  error,
  onUploadFile,
  onLoadSample,
}: {
  uploading: boolean;
  error: string;
  onUploadFile: (file: File) => void;
  onLoadSample: () => void;
}) {
  const { lang, isKo, setLang, L } = useLang();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function handleFiles(files: FileList | null) {
    const file = files?.[0];
    if (file) onUploadFile(file);
  }

  return (
    <section className="landing-card">
      <div className="landing-hero">
        <div className="landing-brand">
          <span className="brand-mark brand-mark-lg" aria-hidden="true">
            <Bird size={26} />
          </span>
          <div>
            <h1>LiferAtlas</h1>
            <p className="landing-sub">
              {L("eBird 종추 지도 & 라이프 리스트 아틀라스", "eBird Life List Map, Poster & Timeline")}
            </p>
          </div>
        </div>

        <div className="settings-segmented-group landing-lang-switch" role="group" aria-label={L("언어 선택", "Language")}>
          <button type="button" aria-pressed={lang === "ko"} onClick={() => setLang("ko")}>
            한국어
          </button>
          <button type="button" aria-pressed={lang === "en"} onClick={() => setLang("en")}>
            English
          </button>
        </div>
      </div>

      <div
        className="dropzone"
        data-dragging={dragging || undefined}
        onDragOver={e => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={e => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={e => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
      >
        <div className="dropzone-icon" aria-hidden="true">
          <Upload size={28} />
        </div>
        <h2>{L("CSV 또는 ZIP 파일을 여기에 끌어다 놓으세요", "Drag & drop your CSV or ZIP file here")}</h2>
        <p className="dropzone-desc">
          {isKo ? (
            <>
              <code>MyEBirdData.csv</code> 또는 eBird <code>.zip</code> 파일을 지원합니다.
            </>
          ) : (
            <>
              Supports <code>MyEBirdData.csv</code> or your eBird export <code>.zip</code> file.
            </>
          )}
        </p>

        <div className="dropzone-actions">
          <button type="button" className="primary" disabled={uploading} onClick={() => inputRef.current?.click()}>
            <Upload size={16} />
            {uploading ? L("분석 중…", "Reading…") : L("파일 선택", "Choose File")}
          </button>
          <button type="button" className="sample-btn" disabled={uploading} onClick={onLoadSample}>
            <Sparkles size={16} />
            {L("샘플 보기", "Try Sample")}
          </button>
        </div>

        <input
          hidden
          ref={inputRef}
          type="file"
          accept=".csv,.zip,text/csv,application/zip,application/x-zip-compressed"
          onChange={e => {
            handleFiles(e.target.files);
            e.target.value = "";
          }}
        />

        {error && (
          <p role="alert" className="dropzone-error">
            {error}
          </p>
        )}
      </div>

      <div className="guide-box">
        <h3>{L("eBird에서 내 데이터 받는 방법", "How to download your eBird data")}</h3>
        <ol>
          {isKo ? (
            <>
              <li>
                <a
                  href="https://ebird.org/downloadMyData"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="guide-link"
                >
                  eBird 데이터 다운로드 페이지 <ExternalLink size={13} />
                </a>
                에서 로그인 후 <b>Request My Observations</b> 클릭
              </li>
              <li>
                이메일로 받은 <code>.zip</code> 파일(또는 압축 해제한 <code>MyEBirdData.csv</code>)을 위 영역에 드래그&amp;드롭
              </li>
            </>
          ) : (
            <>
              <li>
                Sign in at the{" "}
                <a
                  href="https://ebird.org/downloadMyData"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="guide-link"
                >
                  eBird Download My Data page <ExternalLink size={13} />
                </a>{" "}
                and click <b>Request My Observations</b>
              </li>
              <li>
                Drag &amp; drop the emailed <code>.zip</code> file (or unzipped <code>MyEBirdData.csv</code>) above
              </li>
            </>
          )}
        </ol>
      </div>
    </section>
  );
}
