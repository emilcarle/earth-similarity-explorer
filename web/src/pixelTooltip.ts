import type { App } from "./app";
import { createElement, getElement, showPanel } from "./feedback";
import { listTooltipClasses } from "./inspect";
import { formatPercent, TEXT } from "./text";

let shownTooltip = "";

export function initPixelTooltip(app: App): void {
  getElement("pixel-tip-close").addEventListener("click", () => {
    app.inspection = null;
    app.onChange();
  });
}

export function showPixelTooltip(app: App): void {
  const panel = getElement("pixel-tip");
  const { inspection } = app;
  showPanel(panel, inspection !== null);
  if (!inspection) {
    shownTooltip = "";
    return;
  }
  const classes = listTooltipClasses(app);
  const title =
    inspection.similarity === null
      ? TEXT.tooltipPixel
      : `${TEXT.tooltipSimilarity} ${formatPercent(inspection.similarity)}`;
  const key = JSON.stringify([title, inspection.classes === null, classes]);
  if (key === shownTooltip) {
    return;
  }
  shownTooltip = key;
  getElement("pixel-tip-title").textContent = title;
  const list = getElement("pixel-tip-classes");
  if (inspection.classes === null || classes.length === 0) {
    list.replaceChildren(
      createElement(
        "li",
        "pixel-tip-note",
        inspection.classes === null
          ? TEXT.tooltipLoading
          : TEXT.tooltipNoClasses,
      ),
    );
    return;
  }
  list.replaceChildren(
    ...classes.map(({ name, similarity, f1 }) => {
      const row = createElement("li");
      const bar = createElement("span", "pixel-tip-bar");
      bar.style.setProperty("--share", String(similarity / 100));
      row.append(
        createElement("span", "pixel-tip-name", name),
        createElement(
          "span",
          "pixel-tip-value mono",
          formatPercent(similarity, 0),
        ),
        createElement(
          "span",
          "pixel-tip-value mono",
          `${TEXT.classF1} ${f1.toFixed(2)}`,
        ),
        bar,
      );
      return row;
    }),
  );
}

export function placePixelTooltip(app: App): void {
  const { inspection } = app;
  const viewport = app.scene.makeViewport(app.scene.getCamera());
  if (!inspection || !viewport) {
    return;
  }
  const [x, y] = viewport.project(inspection.place);
  const panel = getElement("pixel-tip");
  panel.style.left = `${x}px`;
  panel.style.top = `${y}px`;
}
