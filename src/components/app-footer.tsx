export function AppFooter() {
  return (
    <footer className="app-footer">
      <p>
        스티커:{" "}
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
        ) · 지도: Esri,{" "}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
          OpenStreetMap contributors
        </a>{" "}
        · 사진: Wikipedia / Wikimedia Commons
      </p>
      <p>
        eBird / Cornell Lab과 무관한 비공식 도구이며, 업로드한 CSV는 브라우저에서만 처리되고 서버로 전송되지 않습니다.
      </p>
    </footer>
  );
}
