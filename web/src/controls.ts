import { DEFAULT_THRESHOLD, THRESHOLD_STEP } from "./settings";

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

/** Describe a threshold as the similarity it stands for. */
function describeThreshold(threshold: number): string {
  // A threshold above 1 is beyond every similarity, so nothing is highlighted
  return threshold > 1 ? "nothing" : `≥ ${threshold.toFixed(3)}`;
}

/** Set up the similarity threshold slider, report each move and return the start value. */
export function initThresholdSlider(
  onChange: (threshold: number) => void,
): number {
  const slider = getElement<HTMLInputElement>("threshold");
  const label = getElement("threshold-label");

  // From −1 to one step above 1, which highlights nothing
  slider.min = "-1";
  slider.max = String(1 + THRESHOLD_STEP);
  slider.step = String(THRESHOLD_STEP);
  slider.value = String(DEFAULT_THRESHOLD);
  label.textContent = describeThreshold(DEFAULT_THRESHOLD);

  // "input" fires continuously while the slider moves
  slider.addEventListener("input", () => {
    const threshold = Number(slider.value);
    label.textContent = describeThreshold(threshold);
    onChange(threshold);
  });
  return DEFAULT_THRESHOLD;
}
