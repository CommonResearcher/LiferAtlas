import { useEffect, useRef } from "react";
import { Film, X } from "lucide-react";
import { computeVideoTimings } from "../lib/video-export";
import { useLang } from "../lib/i18n";

const DEFAULT_DURATION_PRESETS = [5, 10, 15, 20, 30];

export function VideoDurationDialog({
  open,
  title,
  speciesCount,
  durationSec,
  itemUnitKo = "종",
  itemUnitEn = "species",
  maxSec = 60,
  presets = DEFAULT_DURATION_PRESETS,
  onDurationChange,
  onClose,
  onStart,
}: {
  open: boolean;
  title: string;
  speciesCount: number;
  durationSec: number;
  itemUnitKo?: string;
  itemUnitEn?: string;
  maxSec?: number;
  presets?: number[];
  onDurationChange: (sec: number) => void;
  onClose: () => void;
  onStart?: (sec: number) => void;
}) {
  const { isKo, L } = useLang();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  const { clampedSec, revealMs } = computeVideoTimings(durationSec, maxSec);
  const perSec = speciesCount > 0 ? speciesCount / (revealMs / 1000) : 0;
  const paceNum = perSec >= 10 ? String(Math.round(perSec)) : perSec.toFixed(1);

  return (
    <dialog
      ref={dialogRef}
      className="video-duration-dialog"
      aria-label={title}
      onClose={onClose}
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {open && (
        <>
          <header className="row video-duration-head">
            <div className="min-w-0">
              <h2>{title}</h2>
              <small>
                {isKo
                  ? `${speciesCount.toLocaleString()}${itemUnitKo} · MP4 (H.264)`
                  : `${speciesCount.toLocaleString()} ${itemUnitEn} · MP4 (H.264)`}
              </small>
            </div>
            <button type="button" className="plain" aria-label={L("닫기", "Close")} onClick={onClose}>
              <X size={18} />
            </button>
          </header>

          <div className="video-duration-body">
            <div className="video-duration-presets" role="group" aria-label={L("영상 길이 선택", "Video duration")}>
              {presets.map(sec => (
                <button
                  key={sec}
                  type="button"
                  aria-pressed={clampedSec === sec}
                  onClick={() => onDurationChange(sec)}
                >
                  {isKo ? `${sec}초` : `${sec}s`}
                </button>
              ))}
            </div>

            <label className="video-duration-slider">
              <div className="video-duration-slider-head">
                <span>{L("영상 길이", "Duration")}</span>
                <strong>{isKo ? `${clampedSec}초` : `${clampedSec}s`}</strong>
              </div>
              <input
                type="range"
                aria-label={L("영상 총 길이(초)", "Total video duration (seconds)")}
                min={3}
                max={maxSec}
                step={1}
                value={clampedSec}
                onChange={e => onDurationChange(Number(e.target.value))}
              />
            </label>

            <p className="video-duration-pace">
              {isKo
                ? `${speciesCount.toLocaleString()}${itemUnitKo}이(가) 초당 약 ${paceNum}${itemUnitKo} 속도로 등장합니다.`
                : `${speciesCount.toLocaleString()} ${itemUnitEn} will appear at ~${paceNum}/sec.`}
            </p>
          </div>

          <footer className="video-duration-foot">
            <button
              type="button"
              className="primary"
              disabled={!!onStart && speciesCount <= 0}
              onClick={() => {
                onClose();
                onStart?.(clampedSec);
              }}
            >
              {onStart && <Film size={15} />}
              {!onStart ? L("확인", "Done") : isKo ? `영상 만들기 (${clampedSec}초)` : `Create Video (${clampedSec}s)`}
            </button>
          </footer>
        </>
      )}
    </dialog>
  );
}
