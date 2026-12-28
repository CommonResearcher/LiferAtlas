import { useLang } from "../lib/i18n";

export function AppFooter() {
  const { isKo } = useLang();
  return (
    <footer className="app-footer">
      <p>
        {isKo ? "스티커: " : "Stickers: "}
        <a href="https://birdalbum.com/" target="_blank" rel="noopener noreferrer">
          Bird Album
        </a>{" "}
        /{" "}
        <a href="https://github.com/alchaincyf/huashu-bird-sticker" target="_blank" rel="noopener noreferrer">
          huashu-bird-sticker
        </a>{" "}
        (
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">
          CC BY 4.0
        </a>
        ){isKo ? " · 지도: Esri, " : " · Maps: Esri, "}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
          OpenStreetMap contributors
        </a>
        {isKo ? " · 사진: Wikipedia / Wikimedia Commons" : " · Photos: Wikipedia / Wikimedia Commons"}
      </p>
      <p>
        {isKo
          ? "eBird / Cornell Lab과 무관한 비공식 도구이며, 업로드한 CSV는 브라우저에서만 처리되고 서버로 전송되지 않습니다."
          : "Unofficial tool not affiliated with eBird or the Cornell Lab. Uploaded CSV files are processed locally in your browser and never sent to a server."}
      </p>
    </footer>
  );
}
