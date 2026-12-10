import type { App, Search } from "./app";
import { clamp01, easeInOut, getLabelClass, getSetName } from "./app";
import { getCloudBracket } from "./cloudView";
import { createElement, getElement, restartAnimation } from "./feedback";
import { setSliderPosition } from "./search";
import {
  BREAK_FLASH_STAGGER_MS,
  SLIDER_COARSE_STEP,
  SLIDER_GLIDE_MS,
  SLIDER_LOUPE_SPAN,
  SLIDER_LOUPE_WIDTH_PX,
  SLIDER_MAX_SLOWDOWN,
  SLIDER_SLOWDOWN_DISTANCE_PX,
  SLIDER_STEPS,
} from "./settings";
import {
  formatPosition,
  getOffsetPosition,
  getPositionPercent,
  getSliderOffset,
  listSliderMarks,
  listSliderTicks,
} from "./slider";
import { classSelectionName } from "./text";

const THUMB_PX = 16;

let glideFrame = 0;
let shownMarks = "";
let flashedSearch: Search | null = null;

function glideTo(app: App, target: number): void {
  cancelAnimationFrame(glideFrame);
  const from = app.sliderPosition;
  const start = performance.now();
  const step = () => {
    const t = easeInOut(clamp01((performance.now() - start) / SLIDER_GLIDE_MS));
    setSliderPosition(app, from + (target - from) * t);
    showThresholdSlider(app);
    if (t < 1) {
      glideFrame = requestAnimationFrame(step);
    }
  };
  step();
}

function move(app: App, position: number): void {
  cancelAnimationFrame(glideFrame);
  setSliderPosition(app, position);
  showThresholdSlider(app);
}

export function initThresholdSlider(app: App): void {
  const track = getElement("slider-track");
  const thumb = getElement("slider-thumb");
  const slider = getElement("slider");
  getElement("slider-ticks").replaceChildren(
    ...listSliderTicks().map((tick) => {
      const label = createElement("span", "", tick.text);
      label.style.setProperty("--offset", String(tick.offset));
      return label;
    }),
  );
  track.addEventListener("pointerdown", (event) => {
    if (!app.search || event.button !== 0) {
      return;
    }
    track.setPointerCapture(event.pointerId);
    track.focus();
    const bounds = track.getBoundingClientRect();
    const usable = bounds.width - THUMB_PX;
    let value =
      event.target === thumb
        ? app.sliderPosition
        : getOffsetPosition(
            clamp01((event.clientX - bounds.left - THUMB_PX / 2) / usable),
          );
    let lastX = event.clientX;
    slider.dataset.dragging = "true";
    move(app, value);
    const onMove = (moveEvent: PointerEvent) => {
      const distance = Math.abs(
        moveEvent.clientY - (bounds.top + bounds.height / 2),
      );
      const slowdown =
        1 +
        (SLIDER_MAX_SLOWDOWN - 1) *
          clamp01(distance / SLIDER_SLOWDOWN_DISTANCE_PX);
      value = Math.min(
        Math.max(
          value -
            ((moveEvent.clientX - lastX) / usable) * (SLIDER_STEPS / slowdown),
          0,
        ),
        SLIDER_STEPS,
      );
      lastX = moveEvent.clientX;
      slider.style.setProperty("--slowdown", slowdown.toFixed(1));
      move(app, value);
    };
    const onUp = () => {
      slider.dataset.dragging = "false";
      slider.style.setProperty("--slowdown", "1");
      track.removeEventListener("pointermove", onMove);
      track.removeEventListener("pointerup", onUp);
      track.removeEventListener("pointercancel", onUp);
    };
    track.addEventListener("pointermove", onMove);
    track.addEventListener("pointerup", onUp);
    track.addEventListener("pointercancel", onUp);
  });
  track.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? SLIDER_COARSE_STEP : 1;
    const change =
      event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? step
        : event.key === "ArrowRight" || event.key === "ArrowDown"
          ? -step
          : 0;
    if (change !== 0 && app.search) {
      event.preventDefault();
      move(app, app.sliderPosition + change);
    }
  });
}

function showMarks(app: App): void {
  const classNames = new Map(
    [...app.classesByKey].map(([key, labelClass]) => [
      key,
      classSelectionName(
        getSetName(app, getLabelClass(app, key)),
        labelClass.name,
      ),
    ]),
  );
  const marks = listSliderMarks(
    app.search?.table ?? null,
    app.activeClasses,
    classNames,
  );
  const key = JSON.stringify(marks);
  const flash = app.search !== null && app.search !== flashedSearch;
  if (key === shownMarks && !flash) {
    return;
  }
  shownMarks = key;
  flashedSearch = app.search;
  const elements = marks.map((mark) => {
    const element = createElement("div", "has-tip");
    element.style.setProperty("--offset", String(mark.offset));
    const ring = createElement("span", "ring");
    const button = createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", mark.text);
    button.addEventListener("click", () => {
      restartAnimation(ring, "pinged");
      glideTo(app, mark.position);
    });
    element.append(ring, button, createElement("span", "tip up", mark.text));
    return element;
  });
  getElement("slider-marks").replaceChildren(...elements);
  if (flash && elements.length > 0) {
    restartAnimation(getElement("slider"), "flashed");
    elements.forEach((element, i) => {
      window.setTimeout(() => {
        const ring = element.querySelector<HTMLElement>(".ring");
        if (ring) {
          restartAnimation(ring, "pinged");
        }
        restartAnimation(element, "popped");
      }, i * BREAK_FLASH_STAGGER_MS);
    });
  }
}

export function showThresholdSlider(app: App): void {
  const position = app.sliderPosition;
  const percent = getPositionPercent(position);
  const text = formatPosition(position);
  const slider = getElement("slider");
  const track = getElement("slider-track");
  getElement("threshold").dataset.shown = String(app.search !== null);
  slider.style.setProperty("--offset", String(getSliderOffset(position)));
  slider.style.setProperty(
    "--loupe-x",
    `${SLIDER_LOUPE_WIDTH_PX / 2 + (percent * SLIDER_LOUPE_WIDTH_PX) / (2 * SLIDER_LOUPE_SPAN)}px`,
  );
  track.setAttribute("aria-valuenow", percent.toFixed(1));
  track.setAttribute("aria-valuetext", text);
  getElement("slider-value").textContent = text;
  getElement("loupe-value").textContent = text;
  const bracket = getElement("slider-bracket");
  const range = getCloudBracket(app);
  bracket.hidden = range === null;
  if (range) {
    bracket.style.setProperty("--from", String(getSliderOffset(range[1])));
    bracket.style.setProperty("--to", String(getSliderOffset(range[0])));
  }
  showMarks(app);
}
