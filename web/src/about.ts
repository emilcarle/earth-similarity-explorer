import codebookFigure from "./about/codebook.svg?raw";
import searchFigure from "./about/search.svg?raw";
import systemFigure from "./about/system.svg?raw";
import {
  createElement,
  getElement,
  initPanelButton,
  toCssColor,
} from "./feedback";
import type { LabelSet } from "./release";
import {
  ABOUT_CHART_MAX_F1,
  ABOUT_CHART_TICKS,
  CLASS_COLORS,
} from "./settings";
import { drawSignature } from "./signature";
import { ABOUT, labelSetNames } from "./text";

/** Build the About panel's pages and let the arrows, buttons and keys turn them. */
export function initAbout(labelSets: LabelSet[]): void {
  const panel = getElement("about");
  const aboutButton = getElement<HTMLButtonElement>("about-button");
  const pages = [
    buildAtlasPage(),
    buildDesignPage(),
    buildSourcesPage(labelSets),
  ];
  getElement("about-pages").replaceChildren(...pages);
  // The figures colour composed signatures like the map's first signature slots
  CLASS_COLORS.slice(0, 3).forEach((color, slot) => {
    panel.style.setProperty(`--signature-${slot}`, toCssColor(color));
  });
  let currentPage = 0;
  const showPage = (index: number) => {
    currentPage = Math.min(Math.max(index, 0), pages.length - 1);
    pages.forEach((page, pageIndex) => {
      page.hidden = pageIndex !== currentPage;
    });
    getElement("about-name").textContent = ABOUT.pages[currentPage];
    getElement("about-counter").textContent =
      `${currentPage + 1} / ${pages.length}`;
    getElement<HTMLButtonElement>("about-previous").disabled =
      currentPage === 0;
    getElement<HTMLButtonElement>("about-next").disabled =
      currentPage === pages.length - 1;
  };
  showPage(0);
  onClick("about-previous", () => showPage(currentPage - 1));
  onClick("about-next", () => showPage(currentPage + 1));
  // Closing goes through the toolbar's button, which keeps its pressed state
  onClick("about-close", () => aboutButton.click());
  onClick("about-backdrop", () => aboutButton.click());
  // Arrow keys turn the pages and Escape closes the panel, before the map sees the keys
  document.addEventListener(
    "keydown",
    (event) => {
      if (panel.hidden || panel.classList.contains("leaving")) {
        return;
      }
      if (event.key === "ArrowRight") {
        showPage(currentPage + 1);
      } else if (event.key === "ArrowLeft") {
        showPage(currentPage - 1);
      } else if (event.key === "Escape") {
        aboutButton.click();
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true },
  );
  initPanelButton(aboutButton, panel);
}

// PAGES

/** Build the page on what the atlas is, why it exists, how it works and its terms. */
function buildAtlasPage(): HTMLElement {
  const terms = ABOUT.terms
    .map(
      ([name, text]) =>
        `<div class="about-term"><dt>${name}</dt><dd>${text}</dd></div>`,
    )
    .join("");
  // The words stand on the left, the illustration of its use fills the right
  const page = buildPage(
    "about-atlas",
    `
    <div class="about-column">
      <p class="about-description">${ABOUT.description}</p>
      ${buildSection(ABOUT.whyHeading, buildTable(ABOUT.whyColumns, ABOUT.whyRows, "about-why"))}
      ${buildSection(ABOUT.termsHeading, `<dl class="about-terms">${terms}</dl>`)}
    </div>
    ${buildSection(ABOUT.howHeading, `<figure class="about-figure">${searchFigure}</figure>`, "about-how")}`,
  );
  // An illustrative signature, a smooth wave over the 64 dimensions, in the app's own line
  const signature = drawSignature(
    Array.from(
      { length: 64 },
      (_, dimension) =>
        Math.sin(dimension / 5) + 0.6 * Math.sin(dimension / 2.2 + 1),
    ),
    180,
    96,
  );
  // Place the line inside the figure's signature step
  signature.setAttribute("x", "10");
  signature.setAttribute("y", "30");
  signature.setAttribute("width", "180");
  signature.setAttribute("height", "96");
  page.querySelector("#about-signature")?.append(signature);
  return page;
}

/** Build the page on the system, its pipeline, and the codebook and evaluation it makes. */
function buildDesignPage(): HTMLElement {
  const compressionFacts = ABOUT.compressionStats
    .map(([value, label]) => buildFact(value, label))
    .join("");
  const evaluationFacts = ABOUT.evaluationStats
    .map(([value, label]) => buildFact(value, label))
    .join("");
  const stages = ABOUT.pipelineStages
    .map(
      ([name, text], index) =>
        `<li class="about-stage"><b><span class="mono">${index}</span> ${name}</b>${text}</li>`,
    )
    .join("");
  return buildPage(
    "about-design",
    `
    <p class="about-headline">${ABOUT.designLead}</p>
    ${buildSection(ABOUT.systemHeading, `<figure class="about-figure">${systemFigure}</figure>`, "about-system")}
    ${buildSection(
      ABOUT.pipelineHeading,
      `<ol class="about-pipeline">${stages}</ol>
      <p class="about-note">${ABOUT.pipelineNote}</p>`,
    )}
    ${buildSection(
      ABOUT.compressionHeading,
      `<div class="about-pair">
        <figure class="about-figure about-codebook">${codebookFigure}</figure>
        <ul class="about-facts">${compressionFacts}</ul>
      </div>`,
      "about-half",
    )}
    ${buildSection(
      ABOUT.evaluationHeading,
      `<div class="about-pair">
        <ul class="about-facts">${evaluationFacts}</ul>
        ${buildF1Chart()}
      </div>`,
      "about-half",
    )}`,
  );
}

/** Build the page that lists every data source with its license and attribution. */
function buildSourcesPage(labelSets: LabelSet[]): HTMLElement {
  const page = buildPage(
    "about-sources",
    `
    <p class="about-headline">${ABOUT.sourcesLead}</p>
    ${buildTable(ABOUT.sourcesColumns, ABOUT.sources, "about-sources-table")}`,
  );
  // Label sets that share a source, attribution and changes share one row
  const groups = new Map<string, LabelSet[]>();
  for (const set of labelSets) {
    const key = `${set.url} ${set.attribution} ${set.changes}`;
    groups.set(key, [...(groups.get(key) ?? []), set]);
  }
  page.querySelector("tbody")?.append(
    ...[...groups.values()].map((sets) => {
      const [first] = sets;
      const link = createElement("a", "", first.source);
      link.href = first.url;
      const dataCell = createElement(
        "td",
        "",
        labelSetNames(sets.map((set) => set.name)),
      );
      dataCell.append(link);
      const row = createElement("tr");
      row.append(
        dataCell,
        createElement("td", "", first.license),
        createElement("td", "", first.attribution),
        createElement("td", "", first.changes),
      );
      return row;
    }),
  );
  return page;
}

// BUILDING BLOCKS

/** Make one page from its markup, hidden until it is turned to. */
function buildPage(id: string, html: string): HTMLElement {
  const page = createElement("article", "about-page");
  page.id = id;
  page.innerHTML = html;
  return page;
}

/** Put content under a small heading. */
function buildSection(heading: string, html: string, className = ""): string {
  return `<section class="about-section ${className}"><h3 class="mono">${heading}</h3>${html}</section>`;
}

/** Lay out rows of cells under column headings. */
function buildTable(
  columns: readonly string[],
  rows: readonly (readonly string[])[],
  className: string,
): string {
  const head = columns.map((column) => `<th>${column}</th>`).join("");
  const body = rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`)
    .join("");
  return `<table class="${className}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

/** Show a number in front of what it counts. */
function buildFact(value: string, label: string): string {
  return `<li><b class="about-fact-value">${value}</b>${label}</li>`;
}

/** Draw the median best F1 of each source dataset as grouped bars, one per kind of selection. */
function buildF1Chart(): string {
  // Plot area in the chart's own units
  const [left, right, top, base] = [28, 380, 14, 86];
  const toY = (f1: number) => base - (f1 / ABOUT_CHART_MAX_F1) * (base - top);
  const groupWidth = (right - left) / ABOUT.chartRows.length;
  const [barWidth, barGap] = [26, 2];
  // Recessive grid lines with their F1 on the left
  const grid = ABOUT_CHART_TICKS.map(
    (f1) =>
      `<path class="chart-grid" d="M${left} ${toY(f1)}H${right}"/><text class="chart-axis" x="${left - 6}" y="${toY(f1) + 3}" text-anchor="end">${f1.toFixed(1)}</text>`,
  ).join("");
  // One group of bars per source dataset, centred in its share of the width
  const groups = ABOUT.chartRows
    .map(([dataset, medians], groupIndex) => {
      const groupLeft =
        left +
        groupIndex * groupWidth +
        (groupWidth - medians.length * (barWidth + barGap) + barGap) / 2;
      const bars = medians
        .map((f1, seriesIndex) => {
          const x = groupLeft + seriesIndex * (barWidth + barGap);
          const y = toY(f1);
          // A bar rounds its top corners and stands square on the baseline
          return `<g><title>${dataset}, ${ABOUT.chartSeries[seriesIndex]}: ${f1.toFixed(2)}</title><path class="chart-bar series-${seriesIndex}" d="M${x} ${base}V${y + 3}Q${x} ${y} ${x + 3} ${y}H${x + barWidth - 3}Q${x + barWidth} ${y} ${x + barWidth} ${y + 3}V${base}Z"/><text class="chart-value" x="${x + barWidth / 2}" y="${y - 4}" text-anchor="middle">${f1.toFixed(2)}</text></g>`;
        })
        .join("");
      return `${bars}<text class="chart-label" x="${left + (groupIndex + 0.5) * groupWidth}" y="${base + 16}" text-anchor="middle">${dataset}</text>`;
    })
    .join("");
  const legend = ABOUT.chartSeries
    .map(
      (series, seriesIndex) =>
        `<li class="chart-key"><i class="chart-swatch series-${seriesIndex}"></i>${series}</li>`,
    )
    .join("");
  return `<div class="about-chart">
    <div class="chart-head"><h4 class="mono">${ABOUT.chartHeading}</h4><ul class="chart-legend">${legend}</ul></div>
    <svg class="about-svg" viewBox="0 0 380 104" role="img" aria-label="${ABOUT.chartHeading}">${grid}<path class="chart-baseline" d="M${left} ${base}H${right}"/>${groups}</svg>
  </div>`;
}

/** Run an action when an element is clicked. */
function onClick(id: string, action: () => void): void {
  getElement(id).addEventListener("click", action);
}
