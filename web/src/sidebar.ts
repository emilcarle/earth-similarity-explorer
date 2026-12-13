import { type App, getLabelClass, getSetName, hasSelection } from "./app";
import { blink, createElement, getElement, scrollOnHover } from "./feedback";
import { SELECTION_MAX_CLASSES, SELECTION_MAX_POLYGONS } from "./settings";
import { classSelectionName, groupCount, polygonName, TEXT } from "./text";

export type SidebarHandlers = {
  onZoomPolygon: (index: number) => void;
  onRemovePolygon: (index: number) => void;
  onClearPolygons: () => void;
  onZoomClass: (key: string) => void;
  onRemoveClass: (key: string) => void;
  onClearClasses: () => void;
  onToggleClass: (key: string) => void;
  onToggleSet: (setId: string) => void;
  onAddClass: (key: string) => void;
};

type Item = { name: string; onZoom: () => void; onRemove: () => void };

const REMOVE_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" /></svg>';
const ADD_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12" /></svg>';

let shownSelection = "";
let shownSelectionCount = 0;

function selectTab(tab: string): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#sidebar-switch button",
  )) {
    button.setAttribute("aria-selected", String(button.dataset.tab === tab));
  }
  getElement("selection-list").hidden = tab !== "selection";
  getElement("class-list").hidden = tab !== "classes";
  getElement("sidebar").dataset.tab = tab;
  getElement("sidebar-switch").style.setProperty(
    "--index",
    tab === "classes" ? "1" : "0",
  );
}

function buildIconButton(className: string, label: string, icon: string) {
  const button = createElement("button", className);
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.innerHTML = icon;
  return button;
}

function buildGroup(
  title: string,
  count: string,
  items: Item[],
  onClear: () => void,
): HTMLElement {
  const group = createElement("section", "group");
  const header = createElement("header", "group-head");
  const clear = createElement("button", "group-clear mono", TEXT.clearGroup);
  clear.type = "button";
  clear.addEventListener("click", onClear);
  header.append(
    createElement("span", "group-title", title),
    createElement("span", "group-count mono", count),
    clear,
  );
  const list = createElement("ul");
  list.append(
    ...items.map(({ name, onZoom, onRemove }) => {
      const row = createElement("li", "item");
      const zoom = createElement("button", "item-name");
      zoom.type = "button";
      const text = createElement("span", "item-text mono", name);
      zoom.append(text);
      scrollOnHover(row, text);
      zoom.addEventListener("click", onZoom);
      const remove = buildIconButton(
        "item-remove small-button",
        TEXT.clearItem,
        REMOVE_ICON,
      );
      remove.addEventListener("click", onRemove);
      row.append(zoom, remove);
      return row;
    }),
  );
  group.append(header, list);
  return group;
}

function showSelectionList(app: App, handlers: SidebarHandlers): void {
  const classNames = app.classes.map(({ key }) => {
    const labelClass = getLabelClass(app, key);
    return classSelectionName(getSetName(app, labelClass), labelClass.name);
  });
  const key = JSON.stringify([app.polygons.length, classNames]);
  if (key === shownSelection) {
    return;
  }
  shownSelection = key;
  const groups: HTMLElement[] = [];
  if (app.polygons.length > 0) {
    groups.push(
      buildGroup(
        TEXT.polygons,
        groupCount(app.polygons.length, SELECTION_MAX_POLYGONS),
        app.polygons.map((_, i) => ({
          name: polygonName(i),
          onZoom: () => handlers.onZoomPolygon(i),
          onRemove: () => handlers.onRemovePolygon(i),
        })),
        handlers.onClearPolygons,
      ),
    );
  }
  if (app.classes.length > 0) {
    groups.push(
      buildGroup(
        TEXT.classes,
        groupCount(app.classes.length, SELECTION_MAX_CLASSES),
        app.classes.map(({ key: classKey }, i) => ({
          name: classNames[i],
          onZoom: () => handlers.onZoomClass(classKey),
          onRemove: () => handlers.onRemoveClass(classKey),
        })),
        handlers.onClearClasses,
      ),
    );
  }
  getElement("selection-list").replaceChildren(
    ...(hasSelection(app)
      ? groups
      : [createElement("p", "empty", TEXT.emptySelection)]),
  );
}

export function initSidebar(app: App, handlers: SidebarHandlers): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#sidebar-switch button",
  )) {
    button.addEventListener("click", () => selectTab(button.dataset.tab ?? ""));
  }
  selectTab("selection");
  getElement("class-list").replaceChildren(
    ...app.labels.label_sets.map((set) => {
      const group = createElement("details", "class-set");
      group.open = true;
      const list = createElement("ul");
      list.append(
        ...app.labels.classes
          .filter((labelClass) => labelClass.label_set === set.id)
          .map((labelClass) => {
            const row = createElement("li", "class-row");
            row.dataset.key = labelClass.key;
            const toggle = createElement("button", "class-toggle");
            toggle.type = "button";
            const name = createElement(
              "span",
              "class-name mono",
              labelClass.name,
            );
            scrollOnHover(row, name);
            toggle.append(
              createElement("span", "check"),
              name,
              createElement(
                "span",
                "class-f1 mono",
                `${TEXT.classF1} ${labelClass.best_f1.toFixed(2)}`,
              ),
            );
            toggle.addEventListener("click", () =>
              handlers.onToggleClass(labelClass.key),
            );
            const add = buildIconButton(
              "class-add small-button",
              TEXT.addClass,
              ADD_ICON,
            );
            add.title = TEXT.addClass;
            add.addEventListener("click", () =>
              handlers.onAddClass(labelClass.key),
            );
            row.append(toggle, add);
            return row;
          }),
      );
      const summary = createElement("summary", "set-name");
      const toggle = createElement("button", "set-toggle mono");
      toggle.type = "button";
      toggle.dataset.set = set.id;
      // A click on the toggle switches the classes without folding the set
      toggle.addEventListener("click", (event) => {
        event.preventDefault();
        handlers.onToggleSet(set.id);
      });
      summary.append(createElement("span", "", set.name), toggle);
      group.append(summary, list);
      return group;
    }),
  );
}

export function showSidebar(app: App, handlers: SidebarHandlers): void {
  const count = app.polygons.length + app.classes.length;
  if (count > shownSelectionCount) {
    blink(document.querySelector('#sidebar-switch [data-tab="selection"]'));
  }
  shownSelectionCount = count;
  showSelectionList(app, handlers);
  const full = app.classes.length >= SELECTION_MAX_CLASSES;
  for (const row of document.querySelectorAll<HTMLElement>(".class-row")) {
    const key = row.dataset.key ?? "";
    const selected = app.classes.some(
      (selectedClass) => selectedClass.key === key,
    );
    row.dataset.active = String(app.activeClasses.has(key));
    row
      .querySelector(".class-toggle")
      ?.setAttribute("aria-pressed", String(app.activeClasses.has(key)));
    const add = row.querySelector<HTMLButtonElement>(".class-add");
    if (add) {
      add.disabled = selected || full;
      add.dataset.selected = String(selected);
    }
  }
  for (const toggle of document.querySelectorAll<HTMLButtonElement>(
    ".set-toggle",
  )) {
    const allActive = app.labels.classes
      .filter(({ label_set }) => label_set === toggle.dataset.set)
      .every(({ key }) => app.activeClasses.has(key));
    toggle.textContent = allActive ? TEXT.setNone : TEXT.setAll;
  }
}
