import { DEFAULT_SLIDER_SHARE, SLIDER_SHARE_POSITIONS } from "./settings";
import { getSharePosition } from "./slider";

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

/** Set up the share slider, report each move and return the start position. */
export function initShareSlider(onChange: (position: number) => void): number {
  const slider = getElement<HTMLInputElement>("share");
  // One position per share from the whole area at the left, and one more at the right
  // end that highlights nothing
  const start = getSharePosition(DEFAULT_SLIDER_SHARE);
  slider.min = "0";
  slider.max = String(SLIDER_SHARE_POSITIONS);
  slider.step = "1";
  slider.value = String(start);
  // "input" fires continuously while the slider moves
  slider.addEventListener("input", () => onChange(Number(slider.value)));
  return start;
}

/** Show next to the slider what its position highlights. */
export function showShareLabel(text: string): void {
  getElement("share-label").textContent = text;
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
