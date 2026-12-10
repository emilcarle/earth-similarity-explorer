import {
  type App,
  getLabelClass,
  getSetName,
  hasSelection,
  type ViewMode,
} from "./app";
import { getCloudClasses } from "./cloudView";
import {
  blink,
  createElement,
  getElement,
  showPanel,
  toCssColor,
} from "./feedback";
import {
  CLASS_COLORS,
  HEATMAP_RAMP,
  OVERLAY_ACCENTS,
  type Overlay,
  type Rgb,
  SELECTION_COLOR,
} from "./settings";
import { formatPercent, OVERLAY_NAMES, OVERLAY_TIPS, TEXT } from "./text";

type LegendRow =
  | { kind: "scale"; title: string }
  | { kind: "set"; text: string }
  | { kind: "item"; text: string; color: Rgb; glow: boolean };

let shownLegend = "";
let shownView: ViewMode = "map";

export function initPanels(
  onOverlay: (overlay: Overlay) => void,
  onView: (view: ViewMode) => void,
  onCloudHover: () => void,
): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#overlays button",
  )) {
    const overlay = button.dataset.overlay as Overlay;
    button.setAttribute("aria-label", OVERLAY_NAMES[overlay]);
    const tip = button.querySelector(".tip");
    if (tip) {
      tip.textContent = OVERLAY_TIPS[overlay];
    }
    button.addEventListener("click", () => onOverlay(overlay));
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#view-toggle button",
  )) {
    const view = button.dataset.view as ViewMode;
    button.addEventListener("click", () => onView(view));
    if (view === "cloud") {
      button.addEventListener("pointerenter", onCloudHover);
    }
  }
}

function showPicker(picker: HTMLElement, name: string): void {
  const label = picker.querySelector<HTMLElement>(".picker-name");
  if (!label || label.textContent === name) {
    return;
  }
  const oldWidth = label.getBoundingClientRect().width;
  label.textContent = name;
  label.style.width = "auto";
  const newWidth = label.getBoundingClientRect().width;
  if (oldWidth > 0) {
    label.style.width = `${oldWidth}px`;
    void label.offsetWidth;
  }
  label.style.width = `${newWidth}px`;
}

function listLegendRows(app: App): LegendRow[] {
  const rows: LegendRow[] = [];
  if (app.overlay === "similarity" && app.search) {
    rows.push({ kind: "scale", title: TEXT.legendScale });
  }
  if (app.overlay === "classes" && app.view === "cloud") {
    const cloudClasses = getCloudClasses(app).map(({ key }, i) => ({
      labelClass: getLabelClass(app, key),
      color: CLASS_COLORS[i],
    }));
    for (const set of app.labels.label_sets) {
      const members = cloudClasses.filter(
        ({ labelClass }) => labelClass.label_set === set.id,
      );
      if (members.length > 0) {
        rows.push({
          kind: "set",
          text: getSetName(app, members[0].labelClass),
        });
      }
      for (const { labelClass, color } of members) {
        rows.push({ kind: "item", text: labelClass.name, color, glow: false });
      }
    }
  }
  if (app.search) {
    rows.push({
      kind: "item",
      text: TEXT.legendThreshold,
      color: OVERLAY_ACCENTS[app.overlay],
      glow: false,
    });
  }
  if (hasSelection(app)) {
    rows.push({
      kind: "item",
      text: TEXT.legendSelection,
      color: SELECTION_COLOR,
      glow: true,
    });
  }
  return rows;
}

function buildLegendRow(row: LegendRow): HTMLElement {
  if (row.kind === "scale") {
    const scale = createElement("div", "legend-scale");
    const ramp = createElement("span", "legend-ramp");
    ramp.style.background = `linear-gradient(90deg, ${HEATMAP_RAMP.map(toCssColor).join(", ")})`;
    const ends = createElement("div", "legend-ends mono");
    ends.append(
      createElement("span", "", formatPercent(0, 0)),
      createElement("span", "", row.title),
      createElement("span", "", formatPercent(100, 0)),
    );
    scale.append(ramp, ends);
    return scale;
  }
  if (row.kind === "set") {
    return createElement("div", "legend-set", row.text);
  }
  const item = createElement("div", "legend-item");
  const swatch = createElement("span", row.glow ? "swatch glow" : "swatch");
  swatch.style.setProperty("--swatch", toCssColor(row.color));
  item.append(swatch, createElement("span", "mono", row.text));
  return item;
}

function showLegend(app: App): void {
  const rows = listLegendRows(app);
  const legend = getElement("legend");
  showPanel(legend, rows.length > 0);
  const key = JSON.stringify(rows);
  if (key !== shownLegend) {
    shownLegend = key;
    legend.replaceChildren(...rows.map(buildLegendRow));
  }
}

export function showPanels(app: App): void {
  document.documentElement.style.setProperty(
    "--accent",
    toCssColor(OVERLAY_ACCENTS[app.overlay]),
  );
  document.body.dataset.view = app.view;
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#overlays button",
  )) {
    const overlay = button.dataset.overlay as Overlay;
    button.setAttribute("aria-pressed", String(overlay === app.overlay));
    button.disabled = overlay === "classes" && app.view !== "cloud";
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#view-toggle button",
  )) {
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.view === app.view),
    );
  }
  getElement("view-switch").style.setProperty(
    "--index",
    app.view === "cloud" ? "1" : "0",
  );
  if (app.view === "cloud" && shownView !== "cloud") {
    blink(document.querySelector('#overlays [data-overlay="classes"]'));
  }
  shownView = app.view;
  showPicker(getElement("overlays"), OVERLAY_NAMES[app.overlay]);
  showPicker(
    getElement("view-toggle"),
    app.view === "cloud" ? TEXT.cloudView : TEXT.mapView,
  );
  showLegend(app);
}
