import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLang } from "../lib/i18n";
import { loadPref, savePref } from "../lib/prefs";
import type { RoutePhotoCue } from "../lib/route-engine";
import { deleteRoutePhoto, prepareRoutePhoto, saveRoutePhoto, type StoredRoutePhoto } from "../lib/route-photos";

const autoKey = "routes.autoClipboardPhoto";
const isImage = (type: string) => type.startsWith("image/");

type Props = {
  stopId: string;
  links: { url: string; name: string; hasMedia?: boolean }[];
  cue?: RoutePhotoCue;
  photo?: StoredRoutePhoto;
  onChange: (cue?: RoutePhotoCue, photo?: StoredRoutePhoto, removeId?: string) => void;
};

export function RouteChecklists({ stopId, links, cue, photo, onChange }: Props) {
  const { L } = useLang();
  const supported = !!navigator.clipboard?.read && "onclipboardchange" in navigator.clipboard;
  const [auto, setAuto] = useState(() => loadPref<boolean>(autoKey, true));
  const [message, setMessage] = useState("");
  const [undo, setUndo] = useState<{ id: string; previous?: RoutePhotoCue }>();
  const pending = useRef<{ expires: number; left: boolean } | null>(null);
  const busy = useRef(false);
  const hint = L("이미지 복사 후 ⌘V 또는 Ctrl+V로 붙여넣으세요.", "Copy an image, then press ⌘V or Ctrl+V.");
  const canUndo = undo && cue?.photoId === undo.id;

  useEffect(() => {
    let active = true;
    const clipboard = navigator.clipboard;
    async function addImage(source: () => Promise<Blob | undefined>) {
      if (busy.current) return;
      busy.current = true;
      setMessage(L("사진을 불러오는 중…", "Importing photo…"));
      try {
        const blob = await source();
        if (!active) return;
        if (!blob) return setMessage(hint);
        const next = await prepareRoutePhoto(blob);
        if (!active) return;
        if (photo?.dataUrl === next.dataUrl) {
          setMessage(L("이미 추가한 사진입니다.", "This photo is already attached."));
          return;
        }
        await saveRoutePhoto(next);
        if (!active) {
          void deleteRoutePhoto(next.id);
          return;
        }
        setUndo({ id: next.id, previous: cue });
        setMessage("");
        onChange({ id: "pc-" + next.id, afterStopId: stopId, mode: "show", photoId: next.id }, next);
      } catch {
        if (active) setMessage(L("사진을 가져오지 못했습니다. ", "Could not import the image. ") + hint);
      } finally {
        busy.current = false;
      }
    }

    function paste(event: ClipboardEvent) {
      if (document.querySelector("dialog[open]") ||
          (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]"))) return;
      const image = Array.from(event.clipboardData?.files ?? []).find(file => isImage(file.type));
      if (!image) return;
      event.preventDefault();
      pending.current = null;
      void addImage(async () => image);
    }

    // Chrome defers clipboardchange until this tab regains focus. Only accept
    // the first change on return from a checklist opened for this stop.
    function visibility() {
      const trip = pending.current;
      if (!trip) return;
      if (Date.now() > trip.expires) {
        pending.current = null;
      } else if (document.hidden) {
        // A background link or a second tab switch is not a checklist return.
        pending.current = trip.left ? null : { left: true, expires: Date.now() + 5 * 60_000 };
      } else if (trip.left) {
        trip.expires = Math.min(trip.expires, Date.now() + 1000);
      }
    }
    function changed(event: Event) {
      const trip = pending.current;
      pending.current = null;
      if (!trip?.left || Date.now() > trip.expires || !document.hasFocus()) return;
      const types = (event as Event & { types?: readonly string[] }).types;
      if (types && !types.some(isImage)) return;
      void addImage(async () => {
        for (const item of await clipboard.read()) {
          const type = item.types.find(isImage);
          if (type) return item.getType(type);
        }
      });
    }
    window.addEventListener("paste", paste);
    document.addEventListener("visibilitychange", visibility);
    if (supported && auto) clipboard.addEventListener("clipboardchange", changed);
    return () => {
      active = false;
      pending.current = null;
      window.removeEventListener("paste", paste);
      document.removeEventListener("visibilitychange", visibility);
      clipboard?.removeEventListener("clipboardchange", changed);
    };
  }, [auto, supported, cue, photo, stopId, hint, L, onChange]);

  return (
    <div className="routes-checklists">
      <div className="routes-checklist-heading">
        <strong>{L("eBird 체크리스트", "eBird checklists")}</strong>
        {supported && (
          <label>
            <input type="checkbox" checked={auto} onChange={e => {
              setAuto(e.target.checked);
              savePref(autoKey, e.target.checked);
              setMessage("");
            }} />
            {L("사진 자동 가져오기", "Auto-import photo")}
          </label>
        )}
      </div>
      <div className="routes-checklist-feedback" role="status">
        <span>{message || (canUndo ? L("사진을 추가했습니다.", "Photo added.") : supported && auto
          ? L("체크리스트에서 이미지를 복사하고 돌아오세요.", "Copy an image from the checklist and return here.")
          : hint)}</span>
        {canUndo && (
          <button type="button" className="routes-mini-btn" onClick={() => {
            onChange(undo.previous, undefined, undo.id);
            void deleteRoutePhoto(undo.id);
            setUndo(undefined);
            setMessage("");
          }}>{L("실행 취소", "Undo")}</button>
        )}
      </div>
      {links.some(link => link.hasMedia === undefined) && (
        <p>{L("미디어 확인에는 ML Catalog Numbers 열이 있는 CSV 또는 ZIP을 다시 올려 주세요.",
          "To check media, re-upload a CSV or ZIP with the ML Catalog Numbers column.")}</p>
      )}
      {links.map(({ url, name, hasMedia }) => (
        <a key={url} href={url} target="_blank" rel="noopener noreferrer" onClick={() => {
          if (supported && auto) pending.current = { left: false, expires: Date.now() + 2000 };
          setMessage("");
        }}>
          <span className="routes-media-badge" data-present={hasMedia}>
            {hasMedia === undefined ? L("미확인", "Unknown")
              : hasMedia ? L("미디어 있음", "Has media") : L("미디어 없음", "No media")}
          </span>
          <span className="routes-checklist-name">{name}</span>
          <ExternalLink size={14} aria-hidden="true" />
        </a>
      ))}
    </div>
  );
}
