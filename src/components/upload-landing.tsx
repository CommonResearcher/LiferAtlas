import { useRef, useState } from "react";
import {
  Bird,
  CalendarDays,
  ExternalLink,
  FileImage,
  LayoutGrid,
  List,
  Map as MapIcon,
  ShieldCheck,
  Sparkles,
  Upload,
} from "lucide-react";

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
            <p className="landing-sub">eBird 종추 지도 &amp; 라이프 리스트 아틀라스</p>
          </div>
        </div>
        <div className="privacy-pill">
          <ShieldCheck size={15} />
          <span>로그인 없음 · 서버 업로드 없음 · 100% 브라우저 처리</span>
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
        <h2>CSV 파일을 여기에 끌어다 놓으세요</h2>
        <p className="dropzone-desc">
          <strong>MyEBirdData.csv</strong> (권장: 정확한 GPS 좌표 · 국가별 종추 재계산 지원) 또는{" "}
          <code>ebird_world_life_list.csv</code>를 지원합니다.
        </p>

        <div className="dropzone-actions">
          <button type="button" className="primary" disabled={uploading} onClick={() => inputRef.current?.click()}>
            <Upload size={16} />
            {uploading ? "분석 중…" : "CSV 선택"}
          </button>
          <button type="button" className="sample-btn" disabled={uploading} onClick={onLoadSample}>
            <Sparkles size={16} />
            샘플 보기
          </button>
        </div>

        <input
          hidden
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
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

      <div className="landing-grid">
        <div className="guide-box">
          <h3>eBird에서 내 데이터 받는 방법</h3>
          <ol>
            <li>
              <a
                href="https://ebird.org/downloadMyData"
                target="_blank"
                rel="noopener noreferrer"
                className="guide-link"
              >
                eBird 데이터 다운로드 페이지 <ExternalLink size={13} />
              </a>
              에서 로그인 후 <b>Submit</b> 클릭
            </li>
            <li>이메일로 받은 ZIP 파일 압축 해제</li>
            <li>
              안의 <code>MyEBirdData.csv</code> 파일을 위 영역에 드래그&amp;드롭
            </li>
          </ol>
        </div>

        <div className="feature-box">
          <h3>지원하는 5가지 보기</h3>
          <ul className="feature-list">
            <li>
              <List size={15} />
              <span>
                <b>목록</b> — 250개 과 분류·한국어 종명·체크리스트 링크
              </span>
            </li>
            <li>
              <FileImage size={15} />
              <span>
                <b>포스터</b> — 비겹침 새 스티커 원형 배치 &amp; PNG 저장
              </span>
            </li>
            <li>
              <LayoutGrid size={15} />
              <span>
                <b>사진 보드</b> — 처음 본 순 / 최근 본 순 무테두리 타일
              </span>
            </li>
            <li>
              <MapIcon size={15} />
              <span>
                <b>지도</b> — 최초 관찰 위치 스티커·국가/연도 필터·전체 화면
              </span>
            </li>
            <li>
              <CalendarDays size={15} />
              <span>
                <b>타임라인</b> — 세로 달력별 신규 종추 스티커 모아보기
              </span>
            </li>
          </ul>
        </div>
      </div>
    </section>
  );
}
