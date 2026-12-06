import {
  DEFAULT_SLIDER_SHARE,
  HEATMAP_RAMP,
  SLIDER_SHARE_POSITIONS,
  TOAST_DURATION_MS,
  VIEW_ACCENTS,
  type ViewName,
} from "./settings";
import {
  getSharePosition,
  getSliderOffset,
  getSliderPosition,
  getSliderValue,
  listSliderTicks,
  type SliderBreak,
} from "./slider";

// All code that touches the page's elements lives here, so the rest of the page only
// decides what to show.

/** A label on the map, at a point in screen pixels. */
export type MapLabel = {
  x: number;
  y: number;
  text: string;
};

/** Return the element with this id, which index.html must contain. */
function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`index.html has no element #${id}`);
  }
  return element as T;
}

/** Return a colour from settings.ts as a CSS colour. */
function toCssColor([red, green, blue]: [number, number, number]): string {
  return `rgb(${red} ${green} ${blue})`;
}

// VIEWS

/** Set up the view switch, which reports the view a visitor picks, and draw the heatmap's legend. */
export function initViewSwitch(onSelect: (view: ViewName) => void): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#views button",
  )) {
    button.addEventListener("click", () =>
      onSelect(button.dataset.view as ViewName),
    );
  }
  // The legend shows the heatmap's colours from settings.ts, evenly spaced
  getElement("legend-ramp").style.background =
    `linear-gradient(90deg, ${HEATMAP_RAMP.map(toCssColor).join(", ")})`;
}

/** Show which view is on, in the view switch and in the page's accent colour, with the heatmap's legend in the heatmap. */
export function showView(view: ViewName): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#views button",
  )) {
    button.setAttribute("aria-pressed", String(button.dataset.view === view));
  }
  getElement("view-name").textContent = view;
  getElement("legend").hidden = view !== "heatmap";
  document.documentElement.style.setProperty(
    "--accent",
    toCssColor(VIEW_ACCENTS[view]),
  );
}

// SLIDER

/** Move the slider's thumb to a position, with the track filled up to it. */
function placeSlider(slider: HTMLInputElement, position: number): void {
  slider.value = String(getSliderValue(position));
  // The thumb's centre stands half a thumb inside the track's ends, like the labels
  slider.style.setProperty(
    "--fill",
    `calc(8px + (100% - 16px) * ${getSliderOffset(position)})`,
  );
}

/** Set up the share slider with its labels, report each move as a position and return the start position. */
export function initShareSlider(onChange: (position: number) => void): number {
  const slider = getElement<HTMLInputElement>("share");
  // A value for nothing at the left end, and one per share up to the whole area at the
  // right end
  const start = getSharePosition(DEFAULT_SLIDER_SHARE);
  slider.min = "0";
  slider.max = String(SLIDER_SHARE_POSITIONS);
  slider.step = "1";
  placeSlider(slider, start);
  // "input" fires continuously while the slider moves
  slider.addEventListener("input", () => {
    const position = getSliderPosition(Number(slider.value));
    placeSlider(slider, position);
    onChange(position);
  });
  // Label every factor of ten of the share under the track, where style.css places each
  // label by its offset
  getElement("share-ticks").replaceChildren(
    ...listSliderTicks().map((tick) => {
      const label = document.createElement("span");
      label.textContent = tick.text;
      label.style.setProperty("--offset", String(tick.offset));
      return label;
    }),
  );
  return start;
}

/** Show a search's natural breaks as marks above the slider. A click sends a ring out from the mark and moves the slider to its position. */
export function showShareBreaks(
  breaks: SliderBreak[],
  onSelect: (position: number) => void,
): void {
  const slider = getElement<HTMLInputElement>("share");
  getElement("share-breaks").replaceChildren(
    ...breaks.map((sliderBreak) => {
      // style.css places each mark by its offset, like the labels under the track
      const mark = document.createElement("div");
      mark.className = "has-tip";
      mark.style.setProperty("--offset", String(sliderBreak.offset));
      const ring = document.createElement("span");
      ring.className = "ring";
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-label", sliderBreak.text);
      const tip = document.createElement("span");
      tip.className = "tip up";
      tip.textContent = sliderBreak.text;
      button.addEventListener("click", () => {
        // Restart the ring's animation, which a class removed and added in the same frame
        // would not do
        ring.classList.remove("pinged");
        void ring.offsetWidth;
        ring.classList.add("pinged");
        placeSlider(slider, sliderBreak.position);
        onSelect(sliderBreak.position);
      });
      mark.append(ring, button, tip);
      return mark;
    }),
  );
}

/** Show in the dock the share of the area the slider highlights and its similarity threshold, or that no search has run yet. */
export function showShareReadout(
  share: string,
  threshold: string | null,
): void {
  getElement("share-value").textContent = share;
  getElement("share-threshold").textContent =
    threshold === null ? "No search yet" : `Sim ≥ ${threshold}`;
}

// QUERY CARD, HINT AND FEEDBACK

/** Show in the query card what the search or the cloud is based on. */
export function showQuery(label: string, value: string): void {
  getElement("query-label").textContent = label;
  getElement("query-value").textContent = value;
}

/** Show whether a search has highlighted pixels, which wakes the slider and hides the first-visit hint, and whether to show the hint at all. */
export function showSearchState(searched: boolean, showHint: boolean): void {
  getElement("dock").dataset.searched = String(searched);
  getElement("hint").hidden = !showHint;
}

/** Show or hide the bar that sweeps along the dock while a search or a cloud is on its way. */
export function showLoading(loading: boolean): void {
  getElement("dock").dataset.loading = String(loading);
}

let toastTimer: number | undefined;

/** Show a message above the dock for a few seconds. */
export function showToast(text: string): void {
  const toast = getElement("toast");
  toast.textContent = text;
  toast.classList.remove("leaving");
  toast.hidden = false;
  // A new message restarts the time, then the message fades and hides
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.classList.add("leaving");
    toastTimer = window.setTimeout(() => {
      toast.hidden = true;
    }, 400);
  }, TOAST_DURATION_MS);
}

// TOOLS

/** Set up the draw button, which switches the draw mode on and off, and the clear button, which removes the selection. */
export function initDrawButtons(
  onDrawingChange: (drawing: boolean) => void,
  onClear: () => void,
): void {
  const drawButton = getElement<HTMLButtonElement>("draw");
  // The draw button stays pressed while the mode is on, which aria-pressed tells both
  // the style sheet and screen readers
  drawButton.addEventListener("click", () => {
    const drawing = drawButton.getAttribute("aria-pressed") !== "true";
    drawButton.setAttribute("aria-pressed", String(drawing));
    onDrawingChange(drawing);
  });
  getElement("clear").addEventListener("click", onClear);
}

/** Show the draw button pressed or not, for a draw mode the page switched itself. */
export function showDrawing(drawing: boolean): void {
  getElement("draw").setAttribute("aria-pressed", String(drawing));
}

/** Set up the button that leaves the cloud to edit the selection on the map. */
export function initEditButton(onEdit: () => void): void {
  getElement("edit").addEventListener("click", onEdit);
}

/** Show the draw button on the map and the edit button in the cloud, which has no map to draw on. */
export function showCloudTools(cloudShown: boolean): void {
  getElement("draw").hidden = cloudShown;
  getElement("edit").hidden = !cloudShown;
}

/** Set up the about button, which opens and closes the about panel. */
export function initAboutPanel(): void {
  const button = getElement<HTMLButtonElement>("about-button");
  const panel = getElement("about");
  button.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    button.setAttribute("aria-expanded", String(!panel.hidden));
    button.setAttribute("aria-pressed", String(!panel.hidden));
  });
}

// MAP OVERLAY

/** Show labels on the map, each joined by a leader line to its point. Labels that stay the same are moved, not drawn anew, so they fade in only once. */
export function showMapLabels(labels: MapLabel[]): void {
  const overlay = getElement("map-overlay");
  const existing = [...overlay.querySelectorAll<HTMLElement>(".map-label")];
  // Remove the labels beyond the new ones and those whose text changed
  existing.forEach((element, i) => {
    if (labels[i]?.text !== element.dataset.text) {
      element.remove();
    }
  });
  labels.forEach((label, i) => {
    let element = overlay.querySelector<HTMLElement>(
      `.map-label[data-index="${i}"]`,
    );
    if (!element) {
      element = document.createElement("div");
      element.className = "map-label";
      element.dataset.index = String(i);
      element.dataset.text = label.text;
      // A line from the point up to the left, then along to the label, with a dot at the
      // point (the SVG's bottom-right corner, 4 pixels in from its edges)
      element.innerHTML =
        '<svg viewBox="0 0 116 52"><path d="M112 48L78 12H0" /><circle cx="112" cy="48" r="2.5" fill="#fff" stroke="none" /></svg><span></span>';
      const text = element.querySelector("span");
      if (text) {
        text.textContent = label.text;
      }
      overlay.append(element);
    }
    element.style.left = `${label.x}px`;
    element.style.top = `${label.y}px`;
  });
}

/** Send a ring out from a point on the screen where the visitor clicked. */
export function showRipple(x: number, y: number): void {
  const ripple = document.createElement("span");
  ripple.className = "ripple";
  ripple.style.left = `${x}px`;
  ripple.style.top = `${y}px`;
  getElement("map-overlay").append(ripple);
  // Removed once its animation ends, or after a second where animations are off
  ripple.addEventListener("animationend", () => ripple.remove());
  window.setTimeout(() => ripple.remove(), 1000);
}
