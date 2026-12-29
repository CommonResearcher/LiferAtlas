import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLang } from "../lib/i18n";

type PreviewSpecies = {
  name: string;
  english?: string;
  scientific?: string;
  sizeCm?: number;
  spotsLabel: string;
  url?: string;
};

type BirdHintState = { species: PreviewSpecies; touch: boolean; x: number; y: number };

function BirdHint({ hint }: { hint: BirdHintState }) {
  const { isKo } = useLang();
  const ref = useRef<HTMLDivElement>(null);
  const { species, x, y } = hint;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    el.style.left = Math.max(8, Math.min(x + 14, innerWidth - width - 10)) + "px";
    el.style.top = Math.max(8, y + height + 20 < innerHeight ? y + 14 : y - height - 14) + "px";
  }, [x, y, species]);
  return createPortal(
    <div role="tooltip" ref={ref} className="schedule-hint visit-hint">
      <strong>{species.name}</strong>
      {species.english && species.english !== species.name && <div lang="en">{species.english}</div>}
      {species.scientific && <div style={{ fontStyle: "italic" }}>{species.scientific}</div>}
      {species.sizeCm != null && (
        <div className="visit-size">{isKo ? `크기 약 ${species.sizeCm}cm` : `Size ~${species.sizeCm} cm`}</div>
      )}
      {species.spotsLabel && <div>{species.spotsLabel}</div>}
    </div>,
    document.body,
  );
}

export function useBirdPreview() {
  const [hint, setHint] = useState<BirdHintState>();
  const input = useRef("");

  useEffect(() => {
    if (!hint?.touch) return;
    const dismiss = () => setHint(undefined);
    const onScroll = (event: Event) => {
      if (
        event.target === document ||
        (event.target instanceof Element && event.target.matches(".bird-list, .poster-scroll-area"))
      ) {
        dismiss();
      }
    };
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest("[data-bird-preview]"))) dismiss();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", dismiss);
    };
  }, [hint?.touch]);

  const showHint = (species: PreviewSpecies, x: number, y: number, touch: boolean) => {
    setHint({ species, x, y, touch });
  };

  const clearHint = () => {
    setHint(undefined);
  };

  function events(species: PreviewSpecies) {
    const hover = (e: React.PointerEvent) => {
      if (e.pointerType === "mouse") setHint({ species, x: e.clientX, y: e.clientY, touch: false });
    };
    return {
      "data-bird-preview": hint?.touch && hint.species.name === species.name ? "active" : "",
      onPointerDown: (e: React.PointerEvent) => {
        input.current = e.pointerType;
      },
      onPointerEnter: hover,
      onPointerMove: hover,
      onPointerLeave: (e: React.PointerEvent) => {
        if (e.pointerType === "mouse") setHint(undefined);
      },
      onClick: (e: React.MouseEvent) => {
        if (!e.detail || input.current !== "touch") return;
        if (hint?.touch && hint.species.name === species.name && hint.species.url === species.url) {
          setHint(undefined);
          return;
        }
        e.preventDefault();
        setHint({ species, x: e.clientX, y: e.clientY, touch: true });
      },
    };
  }

  return {
    events,
    hint,
    showHint,
    clearHint,
    preview: hint && <BirdHint hint={hint} />,
  };
}
