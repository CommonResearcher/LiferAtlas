import { ChevronDown, ExternalLink } from "lucide-react";
import { useState } from "react";
import { useLang } from "../lib/i18n";
import type { ChecklistVisit } from "../lib/life-list";
import { checklistUrl } from "./species-detail-parts";

type Props = {
  visits: ChecklistVisit[];
  busy?: boolean;
  selected: string[];
  onPick: (id: string) => void;
};

export function RoutePhotoPicker({ visits, busy, selected, onPick }: Props) {
  const { L } = useLang();
  const [open, setOpen] = useState<string>();
  const [failed, setFailed] = useState<Set<string>>(new Set());
  if (!visits.length) return null;
  return (
    <div className="route-photo-checklists">
      <strong>{L("체크리스트에서 선택", "Choose from a checklist")}</strong>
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
              <button type="button" disabled={!ids.length} aria-expanded={expanded}
                onClick={() => setOpen(expanded ? undefined : v.subId)}>
                <span>{v.loc} · {v.date} {v.time}</span>
                <small>{ids.length ? `ML × ${ids.length}` : v.hasMedia === false
                  ? L("미디어 없음", "No media") : L("미확인", "Unknown")}</small>
                {!!ids.length && <ChevronDown size={14} />}
              </button>
              {link && <a href={link} target="_blank" rel="noopener noreferrer"
                aria-label={L("eBird 체크리스트 열기", "Open eBird checklist") + " " + v.subId}><ExternalLink size={15} /></a>}
            </div>
            {expanded && (visible.length ? (
              <div className="route-photo-thumbs">
                {visible.map(id => (
                  <button type="button" key={id} disabled={busy} aria-pressed={selected.includes(id)}
                    onClick={() => onPick(id)}>
                    <img alt={`ML ${id}`} loading="lazy" referrerPolicy="no-referrer"
                      src={`https://cdn.download.ams.birds.cornell.edu/api/v1/asset/${id}/320`}
                      onError={() => setFailed(prev => new Set(prev).add(id))} />
                  </button>
                ))}
              </div>
            ) : <p>{L("표시할 수 있는 사진이 없습니다.", "No photos available.")}</p>)}
          </div>
        );
      })}
    </div>
  );
}
