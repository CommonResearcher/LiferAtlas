import { useEffect, useRef, useState } from "react";
import { Copy, Download, Share2, X } from "lucide-react";
import { useLang } from "../lib/i18n";
import { countUsage } from "../lib/usage";
import { shareFileIfPossible, triggerBlobDownload } from "../lib/video-export";

const tags = "#LiferAtlas #Birding #eBird";

export function RouteShareDialog({ file, onClose }: { file: File; onClose: () => void }) {
  const { L } = useLang();
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [message, setMessage] = useState("");
  const [sharing, setSharing] = useState(false);
  const [supported] = useState(() => {
    try {
      return typeof navigator.share === "function" && navigator.canShare?.({ files: [file] }) === true;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const player = video.current!;
    const url = URL.createObjectURL(file);
    player.src = url;
    dialog.current?.showModal();
    return () => {
      player.pause();
      player.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const share = async () => {
    countUsage("route_share");
    video.current?.pause();
    setSharing(true);
    setMessage("");
    const handled = await shareFileIfPossible(file, "LiferAtlas");
    setSharing(false);
    if (!handled) setMessage(L("공유창을 열지 못했습니다. 기기에 저장한 뒤 Instagram에서 올려주세요.",
      "Could not share. Save the video and upload it from Instagram."));
  };

  const copyTags = async () => {
    try {
      await navigator.clipboard.writeText(tags);
      setMessage(L("태그를 복사했습니다. 게시글에 붙여넣어 주세요.", "Tags copied. Paste them into your caption."));
    } catch {
      setMessage(L("위 태그를 직접 선택해 복사해 주세요.", "Select the tags above and copy them manually."));
    }
  };

  return (
    <dialog ref={dialog} className="route-share-dialog" aria-labelledby="route-share-title" onClose={onClose}>
      <header className="map-family-dialog-head">
        <h2 id="route-share-title">{L("경로 영상 저장 & 공유", "Save & share route video")}</h2>
        <button type="button" className="plain" aria-label={L("닫기", "Close")} onClick={onClose}><X size={18} /></button>
      </header>
      <video ref={video} controls playsInline preload="metadata" aria-label={L("완성된 영상", "Finished video")} />
      <div className="route-share-actions">
        <button type="button" className="primary" onClick={() => {
          countUsage("route_save");
          triggerBlobDownload(URL.createObjectURL(file), file.name);
        }}>
          <Download size={16} />{L("기기에 저장", "Save to device")}
        </button>
        {supported && (
          <button type="button" disabled={sharing} onClick={share}>
            <Share2 size={16} />{L("공유", "Share")}
          </button>
        )}
        <p>{supported
          ? L("공유창에서 Instagram 또는 다른 앱을 선택하세요. Instagram이 없으면 영상을 저장한 뒤 직접 올려주세요.",
            "Choose Instagram or another app in the share sheet. If Instagram is missing, save the video and upload it manually.")
          : L("이 브라우저에서는 파일 공유를 지원하지 않습니다. 영상을 저장한 뒤 Instagram에서 직접 올려주세요.",
            "This browser does not support file sharing. Save the video and upload it from Instagram.")}</p>
        <div className="route-share-tags">
          <span>{tags}</span>
          <button type="button" onClick={copyTags}><Copy size={14} />{L("태그 복사", "Copy tags")}</button>
        </div>
        <p role="status">{message}</p>
      </div>
    </dialog>
  );
}
