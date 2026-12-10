import type { CloudLabel } from "./cloudView";
import type { MapLabel } from "./map";
import type { LabelSet } from "./release";
import {
  CLOUD_LABEL_GAP_PX,
  HINT_POINTER_INSET_PX,
  type Rgb,
  TOAST_DURATION_MS,
} from "./settings";
import { labelSources, TEXT } from "./text";

export type Hint = "start" | "search";

export function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(id);
  }
  return element as T;
}

export function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

export function toCssColor([red, green, blue]: Rgb): string {
  return `rgb(${red} ${green} ${blue})`;
}

type TextKey = {
  [Key in keyof typeof TEXT]: (typeof TEXT)[Key] extends string ? Key : never;
}[keyof typeof TEXT];

export function fillText(): void {
  document.title = TEXT.pageTitle;
  for (const element of document.querySelectorAll<HTMLElement>("[data-text]")) {
    element.textContent = TEXT[element.dataset.text as TextKey];
  }
  for (const element of document.querySelectorAll<HTMLElement>("[data-html]")) {
    element.innerHTML = TEXT[element.dataset.html as TextKey];
  }
  for (const element of document.querySelectorAll<HTMLElement>(
    "[data-label]",
  )) {
    element.setAttribute("aria-label", TEXT[element.dataset.label as TextKey]);
  }
}

export function restartAnimation(
  element: HTMLElement,
  className: string,
): void {
  element.classList.remove(className);
  void element.offsetWidth;
  element.classList.add(className);
}

export function showPanel(panel: HTMLElement, shown: boolean): void {
  if (shown) {
    panel.classList.remove("leaving");
    panel.hidden = false;
    return;
  }
  if (panel.hidden || panel.classList.contains("leaving")) {
    return;
  }
  panel.classList.add("leaving");
  const hide = () => {
    if (panel.classList.contains("leaving")) {
      panel.hidden = true;
      panel.classList.remove("leaving");
    }
  };
  panel.addEventListener("animationend", hide, { once: true });
  window.setTimeout(hide, 500);
}

export function initPressFeedback(): void {
  document.addEventListener("pointerdown", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "button.icon",
    );
    if (!button || button.disabled) {
      return;
    }
    const bounds = button.getBoundingClientRect();
    const ring = createElement("span", "press");
    ring.style.left = `${event.clientX - bounds.left}px`;
    ring.style.top = `${event.clientY - bounds.top}px`;
    button.append(ring);
    ring.addEventListener("animationend", () => ring.remove());
    window.setTimeout(() => ring.remove(), 1000);
  });
}

let toastTimer: number | undefined;

export function showToast(text: string): void {
  const toast = getElement("toast");
  toast.textContent = text;
  showPanel(toast, true);
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(
    () => showPanel(toast, false),
    TOAST_DURATION_MS,
  );
}

export function showRipple(x: number, y: number, small = false): void {
  const ripple = createElement("span", small ? "ripple small" : "ripple");
  ripple.style.left = `${x}px`;
  ripple.style.top = `${y}px`;
  getElement("map-overlay").append(ripple);
  ripple.addEventListener("animationend", () => ripple.remove());
  window.setTimeout(() => ripple.remove(), 1000);
}

export function showMapLabels(labels: MapLabel[]): void {
  const overlay = getElement("map-overlay");
  const existing = [...overlay.querySelectorAll<HTMLElement>(".map-label")];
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
      element = createElement("div", "map-label");
      element.dataset.index = String(i);
      element.dataset.text = label.text;
      element.innerHTML =
        '<svg viewBox="0 0 116 52"><path d="M112 48L78 12H0" /><circle cx="112" cy="48" r="2.5" fill="#fff" stroke="none" /></svg>';
      element.append(createElement("span", "", label.text));
      overlay.append(element);
    }
    element.style.left = `${label.x}px`;
    element.style.top = `${label.y}px`;
  });
}

export function showCloudLabels(
  labels: CloudLabel[],
  hoveredKey: string | null,
  onHover: (key: string | null) => void,
): void {
  const overlay = getElement("map-overlay");
  const keys = new Set(labels.map(({ key }) => key));
  for (const element of overlay.querySelectorAll<HTMLElement>(".cloud-label")) {
    if (!keys.has(element.dataset.key ?? "")) {
      element.remove();
    }
  }
  for (const label of labels) {
    let element = overlay.querySelector<HTMLElement>(
      `.cloud-label[data-key="${label.key}"]`,
    );
    if (!element) {
      element = createElement("div", "cloud-label");
      element.dataset.key = label.key;
      const text = createElement("span", "cloud-label-text", label.text);
      text.addEventListener("pointerenter", () => onHover(label.key));
      text.addEventListener("pointerleave", () => onHover(null));
      element.append(createElement("span", "cloud-label-line"), text);
      overlay.append(element);
    }
    element.style.left = `${label.x}px`;
    element.style.top = `${label.y}px`;
    element.style.setProperty("--gap", `${CLOUD_LABEL_GAP_PX}px`);
    element.style.setProperty("--shift", `${label.shift}px`);
    element.style.setProperty(
      "--line",
      `${Math.hypot(CLOUD_LABEL_GAP_PX, label.shift)}px`,
    );
    element.style.setProperty(
      "--angle",
      `${Math.atan2(label.shift, CLOUD_LABEL_GAP_PX)}rad`,
    );
    element.style.setProperty("--color", toCssColor(label.color));
    element.dataset.hovered = String(label.key === hoveredKey);
  }
}

let shownHint: Hint | null = null;

export function showHint(hint: Hint | null): void {
  const panel = getElement("hint");
  showPanel(panel, hint !== null);
  if (hint === null || hint === shownHint) {
    shownHint = hint;
    return;
  }
  shownHint = hint;
  for (const text of panel.querySelectorAll<HTMLElement>("[data-hint]")) {
    text.hidden = text.dataset.hint !== hint;
  }
  const target = getElement(hint === "start" ? "tool-polygon" : "slider-track");
  requestAnimationFrame(() => {
    const bounds = target.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    panel.style.setProperty(
      "--pointer-x",
      `${Math.min(Math.max(bounds.left + bounds.width / 2 - box.left, HINT_POINTER_INSET_PX), box.width - HINT_POINTER_INSET_PX)}px`,
    );
  });
}

export function showLoading(loading: boolean): void {
  getElement("dock").dataset.loading = String(loading);
}

export function showSmallScreenNote(): void {
  const note = getElement<HTMLDialogElement>("small-screen");
  document.body.dataset.smallScreen = "true";
  getElement("small-screen-continue").addEventListener("click", () =>
    note.close(),
  );
  note.showModal();
}

export function showUnavailableNote(): void {
  getElement<HTMLDialogElement>("unavailable").showModal();
}

export function initAbout(labelSets: LabelSet[]): void {
  getElement("about-body").replaceChildren(
    ...TEXT.aboutBody.map((paragraph) => createElement("p", "", paragraph)),
  );
  const groups = new Map<string, LabelSet[]>();
  for (const set of labelSets) {
    const key = `${set.attribution} ${set.changes}`;
    groups.set(key, [...(groups.get(key) ?? []), set]);
  }
  const panel = getElement("about");
  panel.append(
    ...[...groups.values()].map((sets) => {
      const [first] = sets;
      const [before, after] = labelSources(
        sets.map((set) => set.name),
        first.producer,
        first.attribution,
        first.changes,
      );
      const link = createElement("a", "", first.source);
      link.href = first.url;
      const entry = createElement("p", "sources");
      entry.append(before, link, after);
      return entry;
    }),
  );
  const button = getElement<HTMLButtonElement>("about-button");
  button.addEventListener("click", () => {
    const opening =
      panel.hidden !== false || panel.classList.contains("leaving");
    showPanel(panel, opening);
    button.setAttribute("aria-expanded", String(opening));
    button.setAttribute("aria-pressed", String(opening));
  });
}
