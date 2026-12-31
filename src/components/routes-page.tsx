import { useRef } from "react";
import { Route, Upload } from "lucide-react";
import { useLang } from "../lib/i18n";
import "./routes-page.css";

type Props = {
  uploading: boolean;
  error: string;
  onUploadFile: (file: File) => void;
  onSample: () => void;
};

export default function RoutesPage({ uploading, error, onUploadFile, onSample }: Props) {
  const { isKo, setLang, L } = useLang();
  const input = useRef<HTMLInputElement>(null);
  const language = <button onClick={() => setLang(isKo ? "en" : "ko")}>{isKo ? "EN" : "한국어"}</button>;
  const upload = <button className="rp-upload" disabled={uploading} onClick={() => input.current?.click()}>
    <Upload size={16} />
    {uploading ? L("읽는 중…", "Reading…") : L("CSV 또는 ZIP 선택", "Choose CSV or ZIP")}
  </button>;
  const message = error && <p role="alert" className="rp-error">{error}</p>;

  return <>
    <input hidden type="file" ref={input} accept=".csv,.zip" onChange={e => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) onUploadFile(file);
    }} />
    <section className="rp-start">
      <div className="rp-brand"><Route /> LiferAtlas {language}</div>
      <h1>{L("나의 탐조 경로", "My birding routes")}</h1>
      <p>{L("eBird MyEBirdData.csv 또는 ZIP 파일을 올리면 탐조 이동 경로와 9:16 릴스 영상을 만들 수 있어요.",
        "Upload your eBird MyEBirdData.csv or ZIP to map your birding trips and create a 9:16 video for Reels.")}</p>
      <div className="rp-actions">
        {upload}
        <button disabled={uploading} onClick={onSample}>{L("샘플 체험", "Try sample")}</button>
      </div>
      {message}
      <small>{L("파일은 이 브라우저에서만 처리됩니다.", "Your file is processed in this browser only.")}</small>
    </section>
  </>;
}
