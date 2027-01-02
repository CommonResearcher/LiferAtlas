import { Image as ImageIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLang } from "../lib/i18n";
import type { ChecklistVisit } from "../lib/life-list";
import { groupChecklistPhotosBySpecies } from "../lib/route-photos";
import { checklistUrl } from "./species-detail-parts";

type Props = {
  visits: ChecklistVisit[];
  busy?: boolean;
  selected: string[];
  limitReached?: boolean;
  onPick: (id: string, hotspot?: string) => void;
  getPhotoLabel?: (id: string) => string | undefined;
};

type PendingChecklistLink = {
  loc: string;
  url: string;
};

export function RoutePhotoPicker({ visits, busy, selected, limitReached, onPick, getPhotoLabel }: Props) {
  const { L } = useLang();
  const [open, setOpen] = useState<string>();
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const [pendingLink, setPendingLink] = useState<PendingChecklistLink | null>(null);
  const confirmDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = confirmDialogRef.current;
    if (!el) return;
    if (pendingLink && !el.open) el.showModal();
    else if (!pendingLink && el.open) el.close();
  }, [pendingLink]);

  if (!visits.length) return null;
  return (
    <div className="route-photo-checklists">
      {visits.some(v => !v.mediaIds?.length && v.hasMedia !== false) && (
        <p>{L("사진 목록을 보려면 ML Catalog Numbers 열이 있는 CSV 또는 ZIP을 다시 올려주세요.",
          "Re-import a CSV or ZIP with ML Catalog Numbers to see checklist photos.")}</p>
      )}
      {visits.map(v => {
        const ids = v.mediaIds ?? [];
        const visible = ids.filter(id => !failed.has(id));
        const expanded = open === v.subId;
        const link = checklistUrl(v.subId);
        return (
          <div key={v.subId}>
            <div className="route-photo-source">
              <button
                type="button"
                className="route-photo-source-name"
                disabled={!link}
                title={v.loc}
                onClick={() => {
                  if (link) setPendingLink({ loc: v.loc, url: link });
                }}
              >
                <span>{v.loc}</span>
              </button>
              <button
                type="button"
                className="route-photo-source-expand"
                disabled={!ids.length}
                aria-expanded={expanded}
                aria-label={
                  ids.length
                    ? L(`${v.loc} 사진 ${ids.length}장 펼치기`, `Toggle ${ids.length} photos for ${v.loc}`)
                    : L("미디어 없음", "No media")
                }
                onClick={() => setOpen(expanded ? undefined : v.subId)}
              >
                {ids.length ? (
                  <span className="route-photo-count">
                    <ImageIcon size={12} aria-hidden="true" />
                    <span>{ids.length}</span>
                  </span>
                ) : (
                  <small>{v.hasMedia === false ? L("미디어 없음", "No media") : L("미확인", "Unknown")}</small>
                )}
                {!!ids.length && (
                  <svg
                    className="route-photo-caret"
                    width="9"
                    height="9"
                    viewBox="0 0 10 10"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M1.5 3h7L5 7.5z" />
                  </svg>
                )}
              </button>
            </div>
            {expanded && (visible.length ? (() => {
              const groups = groupChecklistPhotosBySpecies(
                visible,
                id => getPhotoLabel?.(id),
                L("기타 사진", "Other photos"),
              );
              return (
                <div className="route-photo-groups">
                  {groups.map(group => (
                    <div className="route-photo-group" key={group.label || "__all"}>
                      {group.label && <span className="route-photo-species">{group.label}</span>}
                      <div className="route-photo-thumbs">
                        {group.ids.map(id => {
                          const speciesLabel = getPhotoLabel?.(id);
                          const isSelected = selected.includes(id);
                          return (
                            <button type="button" key={id} disabled={busy || (limitReached && !isSelected)}
                              aria-pressed={isSelected}
                              title={speciesLabel || `ML ${id}`}
                              onClick={() => onPick(id, v.loc)}>
                              <img alt={speciesLabel || `ML ${id}`} loading="lazy" referrerPolicy="no-referrer"
                                src={`https://cdn.download.ams.birds.cornell.edu/api/v1/asset/${id}/320`}
                                onError={() => setFailed(prev => new Set(prev).add(id))} />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })() : <p>{L("표시할 수 있는 사진이 없습니다.", "No photos available.")}</p>)}
          </div>
        );
      })}

      <dialog
        ref={confirmDialogRef}
        className="route-confirm-dialog"
        aria-label={L("체크리스트 연결 확인", "Open checklist confirmation")}
        onClose={() => setPendingLink(null)}
        onClick={e => {
          if (e.target === e.currentTarget) setPendingLink(null);
        }}
      >
        {pendingLink && (
          <div className="route-confirm-body">
            <p className="route-confirm-msg">
              {L("eBird 체크리스트 페이지로 연결할까요?", "Open this eBird checklist page?")}
            </p>
            <p className="route-confirm-sub">{pendingLink.loc}</p>
            <div className="route-confirm-actions">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  window.open(pendingLink.url, "_blank", "noopener,noreferrer");
                  setPendingLink(null);
                }}
              >
                {L("예", "Yes")}
              </button>
              <button type="button" onClick={() => setPendingLink(null)}>
                {L("아니오", "No")}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
