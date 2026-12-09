import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  formatPoints,
  formatShare,
  getLitShare,
  getScrubSpeed,
  groupClassMarks,
} from "../../data/slider";
import {
  SLIDER_LOUPE_POSITIONS,
  SLIDER_SHIFT_POSITIONS,
  SLIDER_STEPS,
  SLIDER_TICK_POINTS,
} from "../../settings";
import { glideSlider, setSliderPosition } from "../../state/slider";
import { useAppStore } from "../../state/store";
import { text } from "../../theme/text";
import "./SimilaritySlider.css";

/** Return where a slider position lies along the track, 0 at its left end (100 points) and 1 at its right end (0 points). */
function getOffset(position: number): number {
  return 1 - position / SLIDER_STEPS;
}

/** The loupe above the thumb while it is dragged: the positions around it magnified, with fine ticks, the exact value and the scrub speed. */
function Loupe({ position, speed }: { position: number; speed: number }) {
  // One tick every half point, a longer one every two points with its value
  const ticks = [];
  for (
    let tick = Math.ceil((position - SLIDER_LOUPE_POSITIONS) / 5) * 5;
    tick <= position + SLIDER_LOUPE_POSITIONS;
    tick += 5
  ) {
    if (tick < 0 || tick > SLIDER_STEPS) {
      continue;
    }
    const share = 0.5 + (position - tick) / (2 * SLIDER_LOUPE_POSITIONS);
    const major = tick % 20 === 0;
    ticks.push(
      <span
        key={tick}
        className={major ? "loupe-tick major" : "loupe-tick"}
        style={{ left: `${share * 100}%` }}
      >
        {major && <span>{tick / 10}</span>}
      </span>,
    );
  }
  return (
    <div className="loupe" style={{ left: `${getOffset(position) * 100}%` }}>
      <div className="loupe-value mono">
        {formatPoints(position)}
        {speed < 0.99 && (
          <span className="loupe-speed">×{speed.toFixed(2)}</span>
        )}
      </div>
      <div className="loupe-scale">{ticks}</div>
      <span className="loupe-needle" />
    </div>
  );
}

/** The similarity threshold: a slider from the most similar pixel (100 %) to the least similar (0 %), with the share of the area it lights, the class marks of the search, and in the cloud the range the cloud covers. */
export function SimilaritySlider() {
  const search = useAppStore((state) => state.search);
  const position = useAppStore((state) => state.sliderPosition);
  const searching = useAppStore((state) => state.searching);
  const view = useAppStore((state) => state.view);
  const cloudRange = useAppStore(
    (state) => state.cloud?.similarityRange ?? null,
  );
  const release = useAppStore((state) => state.release);
  const trackRef = useRef<HTMLDivElement>(null);
  // A drag in progress, with the pointer's last place and the fraction of a position it
  // has moved, and the drag's scrub speed for the loupe
  const drag = useRef<{ x: number; position: number } | null>(null);
  const [speed, setSpeed] = useState<number | null>(null);

  // A drag that ends anywhere on the page ends the loupe
  useEffect(() => {
    const end = () => {
      drag.current = null;
      setSpeed(null);
    };
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, []);

  const disabled = search === null;

  /** Start a drag, jumping to the pointer when the press lands on the track beside the thumb. */
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const track = trackRef.current;
    if (!track || disabled || event.button !== 0) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    let start = position;
    if (!(event.target as HTMLElement).closest(".slider-thumb")) {
      const bounds = track.getBoundingClientRect();
      const offset = (event.clientX - bounds.left) / bounds.width;
      start = Math.round((1 - offset) * SLIDER_STEPS);
      setSliderPosition(start);
    }
    drag.current = { x: event.clientX, position: start };
    setSpeed(1);
  };

  /** Move the thumb by the pointer's move along the track, slower the further the pointer is from the track. */
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const track = trackRef.current;
    const current = drag.current;
    if (!track || !current) {
      return;
    }
    const bounds = track.getBoundingClientRect();
    const scrub = getScrubSpeed(
      Math.abs(event.clientY - (bounds.top + bounds.height / 2)),
    );
    // A move to the right lowers the threshold, so it lights more pixels
    current.position -=
      ((event.clientX - current.x) / bounds.width) * SLIDER_STEPS * scrub;
    current.position = Math.min(Math.max(current.position, 0), SLIDER_STEPS);
    current.x = event.clientX;
    setSliderPosition(current.position);
    setSpeed(scrub);
  };

  /** Step the thumb with the arrow keys, by one position or with Shift by more, and jump to the ends with Home and End. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? SLIDER_SHIFT_POSITIONS : 1;
    const moves: Record<string, number> = {
      ArrowLeft: position + step,
      ArrowUp: position + step,
      ArrowRight: position - step,
      ArrowDown: position - step,
      Home: SLIDER_STEPS,
      End: 0,
    };
    if (event.key in moves && !disabled) {
      event.preventDefault();
      setSliderPosition(moves[event.key]);
    }
  };

  const litShare = search ? getLitShare(position, search.slider) : null;
  const offset = getOffset(position);
  const groups = search ? groupClassMarks(search.slider.marks) : [];
  // The cloud's range on the track, the higher end of similarity to the left
  const bracket =
    view === "cloud" && cloudRange
      ? [getOffset(cloudRange[1]), getOffset(cloudRange[0])].map((value) =>
          Math.min(Math.max(value, 0), 1),
        )
      : null;
  return (
    <div className="similarity-slider" data-disabled={disabled}>
      <div className="slider-readout">
        <output className="slider-value mono">
          {disabled ? "–" : formatPoints(position)}
        </output>
        <span className="slider-share">
          {searching || litShare === null
            ? text.toolbar.searching
            : text.toolbar.litShare(formatShare(litShare))}
        </span>
      </div>
      <div className="slider-body">
        <div className="slider-marks">
          {release &&
            groups.map((group) => (
              <button
                key={group.position}
                type="button"
                className="slider-mark"
                style={{ left: `${getOffset(group.position) * 100}%` }}
                title={group.marks
                  .map((mark) => {
                    const classId = release.classIds.get(mark.key) ?? 0;
                    return text.toolbar.classMark(
                      release.labels.classes[classId].name,
                      release.setNames.get(mark.key) ?? "",
                      mark.f1,
                    );
                  })
                  .join("\n")}
                onClick={() => glideSlider(group.position)}
              />
            ))}
        </div>
        <div
          className="slider-track"
          ref={trackRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
        >
          <span className="slider-rail" />
          <span className="slider-lit" style={{ width: `${offset * 100}%` }} />
          {bracket && (
            <span
              className="slider-bracket"
              title={text.toolbar.cloudRange}
              style={{
                left: `${bracket[0] * 100}%`,
                width: `${(bracket[1] - bracket[0]) * 100}%`,
              }}
            />
          )}
          <div
            className="slider-thumb"
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-label={text.toolbar.sliderTitle}
            aria-valuemin={0}
            aria-valuemax={SLIDER_STEPS}
            aria-valuenow={position}
            aria-valuetext={formatPoints(position)}
            aria-disabled={disabled}
            title={text.toolbar.loupe}
            style={{ left: `${offset * 100}%` }}
            onKeyDown={onKeyDown}
          />
          {speed !== null && <Loupe position={position} speed={speed} />}
        </div>
        <div className="slider-ticks mono" aria-hidden="true">
          {Array.from(
            { length: 100 / SLIDER_TICK_POINTS + 1 },
            (_, i) => 100 - i * SLIDER_TICK_POINTS,
          ).map((points) => (
            <span key={points} style={{ left: `${100 - points}%` }}>
              {points} %
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
