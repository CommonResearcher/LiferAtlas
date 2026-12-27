import { useEffect, useRef } from "react";
import { Film, X } from "lucide-react";
import { computeVideoTimings } from "../lib/video-export";

const DURATION_PRESETS = [5, 10, 15, 20, 30];

export function VideoDurationDialog({
  open,
  title,
  speciesCount,
  durationSec,
  onDurationChange,
  onClose,
  onStart,
}: {
  open: boolean;
  title: string;
  speciesCount: number;
  durationSec: number;
  onDurationChange: (sec: number) => void;
  onClose: () => void;
  onStart: (sec: number) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  const { clampedSec, revealMs } = computeVideoTimings(durationSec);
  const perSec = speciesCount > 0 ? speciesCount / (revealMs / 1000) : 0;
  const paceLabel = perSec >= 10 ? `초당 약 ${Math.round(perSec)}종` : `초당 약 ${perSec.toFixed(1)}종`;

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
              <small>{speciesCount.toLocaleString()}종 · MP4 (H.264)</small>
            </div>
            <button type="button" className="plain" aria-label="닫기" onClick={onClose}>
              <X size={18} />
            </button>
          </header>

          <div className="video-duration-body">
            <div className="video-duration-presets" role="group" aria-label="영상 길이 선택">
              {DURATION_PRESETS.map(sec => (
                <button
                  key={sec}
                  type="button"
                  aria-pressed={clampedSec === sec}
                  onClick={() => onDurationChange(sec)}
                >
                  {sec}초
                </button>
              ))}
            </div>

            <label className="video-duration-slider">
              <div className="video-duration-slider-head">
                <span>영상 길이</span>
                <strong>{clampedSec}초</strong>
              </div>
              <input
                type="range"
                aria-label="영상 총 길이(초)"
                min={3}
                max={60}
                step={1}
                value={clampedSec}
                onChange={e => onDurationChange(Number(e.target.value))}
              />
            </label>

            <p className="video-duration-pace">
              {speciesCount.toLocaleString()}종이 {paceLabel} 속도로 등장합니다.
            </p>
          </div>

          <footer className="video-duration-foot">
            <button
              type="button"
              className="primary"
              disabled={speciesCount <= 0}
              onClick={() => {
                onClose();
                onStart(clampedSec);
              }}
            >
              <Film size={15} />영상 만들기 ({clampedSec}초)
            </button>
          </footer>
        </>
      )}
    </dialog>
  );
}
