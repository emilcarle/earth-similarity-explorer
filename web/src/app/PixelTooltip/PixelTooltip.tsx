import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import type { PixelClass } from "../../data/api";
import { formatPoints, formatShare } from "../../data/slider";
import { getCodeColor } from "../../scene/shaders/overlay";
import { SLIDER_STEPS, TOOLTIP_VISIBLE_CLASSES } from "../../settings";
import { glideSlider } from "../../state/slider";
import {
  type Release,
  type TooltipContent,
  useAppStore,
} from "../../state/store";
import { hideTooltip } from "../../state/tooltip";
import { toCss } from "../../theme/colors";
import { text } from "../../theme/text";
import "./PixelTooltip.css";

/** A class's row: its colour, name and label set, its probability as a bar and value, and its similarity. */
function ClassRow({
  pixelClass,
  release,
}: {
  pixelClass: PixelClass;
  release: Release;
}) {
  const classId = release.classIds.get(pixelClass.key) ?? 0;
  return (
    <li className="tooltip-class">
      <span
        className="tooltip-swatch"
        style={{ background: toCss(release.classColors[classId]) }}
      />
      <span className="tooltip-class-name">
        {release.labels.classes[classId].name}
        <span className="tooltip-class-set">
          {release.setNames.get(pixelClass.key)}
        </span>
      </span>
      <span className="tooltip-bar" title={text.tooltip.probability}>
        <span style={{ width: `${pixelClass.probability * 100}%` }} />
      </span>
      <span className="tooltip-number mono" title={text.tooltip.probability}>
        {pixelClass.probability.toFixed(2)}
      </span>
      <span
        className="tooltip-number mono faint"
        title={text.tooltip.classSimilarity}
      >
        {pixelClass.similarity.toFixed(2)}
      </span>
    </li>
  );
}

/** Return what a tooltip shows for its content. */
function TooltipBody({
  content,
  release,
}: {
  content: TooltipContent;
  release: Release;
}) {
  switch (content.kind) {
    case "loading":
      return <p className="tooltip-loading">{text.tooltip.loading}</p>;
    case "message":
      return <p className="tooltip-message">{content.text}</p>;
    case "classes":
      return (
        <>
          <p className="group-title">{text.tooltip.classesTitle}</p>
          <div className="tooltip-columns mono" aria-hidden="true">
            <span>{text.tooltip.probability}</span>
            <span>{text.tooltip.classSimilarity}</span>
          </div>
          {content.classes.length === 0 ? (
            <p className="tooltip-message">{text.tooltip.noClass}</p>
          ) : (
            <ul
              className="tooltip-classes"
              style={{ "--visible": TOOLTIP_VISIBLE_CLASSES } as CSSProperties}
            >
              {content.classes.map((pixelClass) => (
                <ClassRow
                  key={pixelClass.key}
                  pixelClass={pixelClass}
                  release={release}
                />
              ))}
            </ul>
          )}
        </>
      );
    case "class":
      return content.pixelClass ? (
        <ul className="tooltip-classes">
          <ClassRow pixelClass={content.pixelClass} release={release} />
        </ul>
      ) : (
        <p className="tooltip-message">{text.tooltip.noClass}</p>
      );
    case "rank":
      return (
        <button
          type="button"
          className="tooltip-rank"
          onClick={() => {
            // The pixel is lit at every position up to the one below its similarity
            glideSlider(Math.floor(content.position));
            hideTooltip();
          }}
        >
          <strong>{text.tooltip.rank(formatShare(content.share))}</strong>
          <span>{text.tooltip.rankAction}</span>
        </button>
      );
    case "similarity":
      return (
        <div className="tooltip-similarity">
          <strong className="mono">
            {text.tooltip.similarity(formatPoints(content.position))}
          </strong>
          <span className="tooltip-ramp">
            <span
              className="tooltip-ramp-marker"
              style={{ left: `${(content.position / SLIDER_STEPS) * 100}%` }}
            />
          </span>
        </div>
      );
    case "codes": {
      const [lightness, chroma, hue] = getCodeColor(content.packedId);
      return (
        <div className="tooltip-codes">
          <span
            className="tooltip-code-swatch"
            style={{ background: `oklch(${lightness} ${chroma} ${hue})` }}
          />
          <span>
            <strong className="mono">
              {text.tooltip.codes(content.stage1Code, content.stage2Code)}
            </strong>
            <span className="tooltip-code-id mono">
              {text.tooltip.packedId(content.packedId)}
            </span>
          </span>
        </div>
      );
    }
  }
}

/** The tooltip of the pixel under the resting pointer, beside the pointer and kept within the window. */
export function PixelTooltip() {
  const tooltip = useAppStore((state) => state.tooltip);
  const release = useAppStore((state) => state.release);
  const element = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(
    null,
  );

  // Place the tooltip below and to the right of the pointer, or on the other side where
  // it would leave the window
  useLayoutEffect(() => {
    const box = element.current;
    if (!tooltip || !box) {
      setPlace(null);
      return;
    }
    const { width, height } = box.getBoundingClientRect();
    const gap = 16;
    setPlace({
      left:
        tooltip.x + gap + width > window.innerWidth
          ? tooltip.x - gap - width
          : tooltip.x + gap,
      top:
        tooltip.y + gap + height > window.innerHeight
          ? tooltip.y - gap - height
          : tooltip.y + gap,
    });
  }, [tooltip]);

  if (!tooltip || !release) {
    return null;
  }
  return (
    <div
      ref={element}
      className="pixel-tooltip panel"
      role="tooltip"
      style={{
        left: place?.left ?? tooltip.x,
        top: place?.top ?? tooltip.y,
        visibility: place ? "visible" : "hidden",
      }}
    >
      <TooltipBody content={tooltip.content} release={release} />
    </div>
  );
}
