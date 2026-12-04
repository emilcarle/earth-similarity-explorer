import { DEFAULT_SLIDER_SHARE, SLIDER_SHARE_POSITIONS } from "./settings";
import {
  getSharePosition,
  getSliderPosition,
  getSliderValue,
  listSliderTicks,
  type SliderBreak,
} from "./slider";

/** Return the element with this id, which index.html must contain. */
function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`index.html has no element #${id}`);
  }
  return element as T;
}

/** Show a line of text in the status line. */
export function showStatus(text: string): void {
  getElement("status").textContent = text;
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
  slider.value = String(getSliderValue(start));
  // "input" fires continuously while the slider moves
  slider.addEventListener("input", () =>
    onChange(getSliderPosition(Number(slider.value))),
  );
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

/** Show a search's natural breaks as marks above the slider, each moving the slider to its position when clicked. */
export function showShareBreaks(
  breaks: SliderBreak[],
  onSelect: (position: number) => void,
): void {
  const slider = getElement<HTMLInputElement>("share");
  getElement("share-breaks").replaceChildren(
    ...breaks.map((sliderBreak) => {
      const mark = document.createElement("button");
      mark.type = "button";
      // The text shows as a tooltip and names the mark for screen readers
      mark.title = sliderBreak.text;
      mark.setAttribute("aria-label", sliderBreak.text);
      // style.css places each mark by its offset, like the labels under the track
      mark.style.setProperty("--offset", String(sliderBreak.offset));
      mark.addEventListener("click", () => {
        slider.value = String(getSliderValue(sliderBreak.position));
        onSelect(sliderBreak.position);
      });
      return mark;
    }),
  );
}

/** Show next to the slider what its position highlights. */
export function showShareLabel(text: string): void {
  getElement("share-label").textContent = text;
}

/** Switch the draw button off and grey it out, or on again, unpressed. */
export function enableDrawButton(enabled: boolean): void {
  const drawButton = getElement<HTMLButtonElement>("draw");
  drawButton.disabled = !enabled;
  drawButton.setAttribute("aria-pressed", "false");
}

/** Set up the cloud button, which asks to show the cloud or the map. */
export function initCloudButton(onToggle: () => void): void {
  getElement<HTMLButtonElement>("cloud").addEventListener("click", onToggle);
}

/** Show on the cloud button whether the cloud is shown, and what a click switches to. */
export function showCloudButton(cloudShown: boolean): void {
  const cloudButton = getElement<HTMLButtonElement>("cloud");
  cloudButton.setAttribute("aria-pressed", String(cloudShown));
  cloudButton.textContent = cloudShown ? "Show map" : "Show cloud";
}

/** Set up the draw button, which switches the draw mode on and off, and the clear button, which removes the drawn polygons. */
export function initDrawButtons(
  onDrawingChange: (drawing: boolean) => void,
  onClear: () => void,
): void {
  const drawButton = getElement<HTMLButtonElement>("draw");
  const clearButton = getElement<HTMLButtonElement>("clear");

  // The draw button stays pressed while the mode is on, which aria-pressed tells both
  // the style sheet and screen readers
  drawButton.addEventListener("click", () => {
    const drawing = drawButton.getAttribute("aria-pressed") !== "true";
    drawButton.setAttribute("aria-pressed", String(drawing));
    onDrawingChange(drawing);
  });
  clearButton.addEventListener("click", onClear);
}
