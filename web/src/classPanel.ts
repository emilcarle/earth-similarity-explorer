import type { App } from "./app";
import {
  createElement,
  createMarquee,
  getElement,
  scrollOnHover,
  toCssColor,
} from "./feedback";
import { CLASS_COLORS, SELECTION_MAX_CLASSES } from "./settings";
import { groupCount, TEXT } from "./text";

export type ClassPanelHandlers = {
  onToggleClass: (key: string) => void;
  onToggleSet: (setId: string) => void;
  onAddClass: (key: string) => void;
};

export const ADD_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12" /></svg>';
const ADDED_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9" /></svg>';

// The label set whose classes are unfolded, if any
let openSet: string | null = null;

function buildIconButton(
  className: string,
  label: string,
  icon: string,
): HTMLButtonElement {
  const button = createElement("button", className);
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.innerHTML = icon;
  return button;
}

/** Unfold one label set and fold all others, or fold every set for null. */
function openClassSet(setId: string | null): void {
  openSet = setId;
  for (const set of document.querySelectorAll<HTMLElement>(".class-set")) {
    const open = set.dataset.set === setId;
    set.dataset.open = String(open);
    set.querySelector(".set-open")?.setAttribute("aria-expanded", String(open));
  }
}

/** Fold every label set, as a click on the map or the cloud does. */
export function collapseClassSets(): void {
  if (openSet !== null) {
    openClassSet(null);
  }
}

function buildClassRow(
  key: string,
  name: string,
  f1: number,
  handlers: ClassPanelHandlers,
): HTMLElement {
  const row = createElement("li", "class-row");
  row.dataset.key = key;
  const toggle = createElement("button", "class-toggle");
  toggle.type = "button";
  const text = createMarquee("class-name mono", name);
  scrollOnHover(row, text);
  toggle.append(
    createElement("span", "swatch"),
    text,
    createElement("span", "class-f1 mono", `${TEXT.classF1} ${f1.toFixed(2)}`),
  );
  toggle.addEventListener("click", () => handlers.onToggleClass(key));
  const add = buildIconButton(
    "class-add small-button",
    TEXT.addClass,
    ADD_ICON,
  );
  add.addEventListener("click", () => handlers.onAddClass(key));
  row.append(toggle, add);
  return row;
}

export function initClassPanel(app: App, handlers: ClassPanelHandlers): void {
  getElement("class-list").replaceChildren(
    ...app.labels.label_sets.map((set) => {
      const section = createElement("section", "class-set");
      section.dataset.set = set.id;
      const head = createElement("header", "set-head");
      const open = createElement("button", "set-open");
      open.type = "button";
      open.append(
        createElement("span", "chevron"),
        createElement("span", "set-name mono", set.name),
        createElement("span", "set-count mono"),
      );
      open.addEventListener("click", () =>
        openClassSet(openSet === set.id ? null : set.id),
      );
      // A swatch that is empty, half lit or lit as none, some or all classes are active
      const toggle = createElement("button", "set-toggle small-button");
      toggle.type = "button";
      toggle.append(createElement("span", "set-swatch"));
      toggle.dataset.set = set.id;
      toggle.addEventListener("click", () => handlers.onToggleSet(set.id));
      head.append(open, toggle);
      // The list sits in a box whose height unfolds smoothly
      const body = createElement("div", "set-body");
      const list = createElement("ul");
      list.append(
        ...app.labels.classes
          .filter((labelClass) => labelClass.label_set === set.id)
          .map(({ key, name, best_f1 }) =>
            buildClassRow(key, name, best_f1, handlers),
          ),
      );
      body.append(list);
      section.append(head, body);
      return section;
    }),
  );
  openClassSet(null);
}

export function showClassPanel(app: App): void {
  const full = app.classes.length >= SELECTION_MAX_CLASSES;
  for (const row of document.querySelectorAll<HTMLElement>(".class-row")) {
    const key = row.dataset.key ?? "";
    const active = app.activeClasses.has(key);
    const selected = app.classes.some(
      (selectedClass) => selectedClass.key === key,
    );
    row.dataset.active = String(active);
    row
      .querySelector(".class-toggle")
      ?.setAttribute("aria-pressed", String(active));
    // An active class shows its colour in the Classes overlay, if it has a slot
    const slot = app.classSlots.get(key);
    row
      .querySelector<HTMLElement>(".swatch")
      ?.style.setProperty(
        "--swatch",
        active && slot !== undefined ? toCssColor(CLASS_COLORS[slot]) : "",
      );
    const add = row.querySelector<HTMLButtonElement>(".class-add");
    if (add && add.dataset.selected !== String(selected)) {
      add.dataset.selected = String(selected);
      add.innerHTML = selected ? ADDED_ICON : ADD_ICON;
      add.title = selected ? TEXT.classAdded : TEXT.addClass;
      add.setAttribute("aria-label", add.title);
    }
    if (add) {
      add.disabled = selected || full;
    }
  }
  for (const set of document.querySelectorAll<HTMLElement>(".class-set")) {
    const keys = app.labels.classes
      .filter(({ label_set }) => label_set === set.dataset.set)
      .map(({ key }) => key);
    const activeCount = keys.filter((key) => app.activeClasses.has(key)).length;
    const count = set.querySelector(".set-count");
    if (count) {
      count.textContent = groupCount(activeCount, keys.length);
    }
    set.dataset.active =
      activeCount === 0 ? "none" : activeCount === keys.length ? "all" : "some";
    const toggle = set.querySelector<HTMLElement>(".set-toggle");
    if (toggle) {
      const label = activeCount === keys.length ? TEXT.setNone : TEXT.setAll;
      toggle.title = label;
      toggle.setAttribute("aria-label", label);
    }
  }
}
