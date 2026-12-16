import codebookFigure from "./about/codebook.svg?raw";
import f1Figure from "./about/f1.svg?raw";
import searchFigure from "./about/search.svg?raw";
import systemFigure from "./about/system.svg?raw";
import { createElement, getElement, initPanelButton } from "./feedback";
import type { LabelSet } from "./release";
import { ABOUT_CHART_MAX_F1, ABOUT_CHART_TICKS } from "./settings";
import { ABOUT, labelSetNames } from "./text";

/** Build the About panel's pages and let the tabs, buttons and arrow keys turn them. */
export function initAbout(labelSets: LabelSet[]): void {
  const panel = getElement("about");
  const aboutButton = getElement<HTMLButtonElement>("about-button");
  const pages = [
    buildAtlasPage(),
    buildDesignPage(),
    buildSourcesPage(labelSets),
  ];
  getElement("about-pages").replaceChildren(...pages);
  // One tab per page, numbered like slides
  const tabs = ABOUT.pages.map((name, index) => {
    const tab = createElement("button", "about-tab");
    tab.type = "button";
    tab.setAttribute("role", "tab");
    tab.append(createElement("span", "mono", `0${index + 1}`), name);
    tab.addEventListener("click", () => showPage(index));
    return tab;
  });
  getElement("about-tabs").replaceChildren(...tabs);
  let currentPage = 0;
  const showPage = (index: number) => {
    currentPage = Math.min(Math.max(index, 0), pages.length - 1);
    pages.forEach((page, pageIndex) => {
      page.hidden = pageIndex !== currentPage;
    });
    tabs.forEach((tab, tabIndex) => {
      tab.setAttribute("aria-selected", String(tabIndex === currentPage));
    });
    getElement("about-counter").textContent =
      `${currentPage + 1} / ${pages.length}`;
    getElement<HTMLButtonElement>("about-previous").disabled =
      currentPage === 0;
    getElement<HTMLButtonElement>("about-next").disabled =
      currentPage === pages.length - 1;
  };
  showPage(0);
  // The buttons of the header and footer
  onClick("about-previous", () => showPage(currentPage - 1));
  onClick("about-next", () => showPage(currentPage + 1));
  // Closing goes through the toolbar's button, which keeps its pressed state
  onClick("about-close", () => aboutButton.click());
  getElement("about-backdrop").addEventListener("click", () =>
    aboutButton.click(),
  );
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

/** Build the page on what the atlas is, why it exists, what it does and its terms. */
function buildAtlasPage(): HTMLElement {
  return buildPage(
    "about-atlas",
    `
    <div class="about-lead">
      <p class="about-headline">${ABOUT.lead}</p>
      <p>${ABOUT.leadMore}</p>
    </div>
    ${buildCard(ABOUT.searchHeading, `<figure class="about-figure">${searchFigure}</figure>`, "about-search")}
    ${buildCard(ABOUT.whyHeading, buildTable(ABOUT.whyColumns, ABOUT.whyRows, "about-why-table"), "about-why")}
    ${buildCard(ABOUT.featuresHeading, buildTerms(ABOUT.features, "about-features-list"), "about-features")}
    ${buildCard(
      ABOUT.termsHeading,
      `${buildTerms(ABOUT.terms)}<figure class="about-figure about-f1">${f1Figure}</figure>`,
      "about-terms",
    )}`,
  );
}

/** Build the page on the system, the codebook, the search and the evaluation. */
function buildDesignPage(): HTMLElement {
  const stats = ABOUT.designStats
    .map(([value, label]) => buildStat(value, label))
    .join("");
  const serving = ABOUT.servingSteps
    .map(
      ([name, text]) =>
        `<li class="about-step"><b class="mono">${name}</b>${text}</li>`,
    )
    .join("");
  return buildPage(
    "about-design",
    `
    <div class="about-lead about-lead-row">
      <p class="about-headline">${ABOUT.designLead}</p>
      <div class="about-stats">${stats}</div>
    </div>
    ${buildCard(ABOUT.systemHeading, `<figure class="about-figure">${systemFigure}</figure>`, "about-system")}
    ${buildCard(
      ABOUT.compressionHeading,
      `<figure class="about-figure">${codebookFigure}</figure>
      <div class="about-stats">${ABOUT.compressionStats.map(([value, label]) => buildStat(value, label)).join("")}</div>`,
    )}
    ${buildCard(
      ABOUT.searchDesignHeading,
      `<p class="about-formula">${ABOUT.formula}</p>
      <p class="about-note">${ABOUT.formulaNote}</p>
      <ol class="about-flow">${serving}</ol>
      <p class="about-note">${ABOUT.servingNote}</p>`,
    )}
    ${buildCard(
      ABOUT.evaluationHeading,
      `<ul class="about-facts">${ABOUT.evaluationStats.map(([value, label]) => `<li><b class="about-stat-value">${value}</b>${label}</li>`).join("")}</ul>
      ${buildF1Chart()}`,
    )}`,
  );
}

/** Build the page that lists every data source with its license and attribution. */
function buildSourcesPage(labelSets: LabelSet[]): HTMLElement {
  const page = buildPage(
    "about-sources",
    `
    <div class="about-lead"><p class="about-headline">${ABOUT.sourcesLead}</p></div>
    ${buildCard("", buildTable(ABOUT.sourcesColumns, ABOUT.sources, "about-sources-table"))}`,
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

/** Make one page from its markup, hidden until its tab is picked. */
function buildPage(id: string, html: string): HTMLElement {
  const page = createElement("article", "about-page");
  page.id = id;
  page.setAttribute("role", "tabpanel");
  page.innerHTML = html;
  return page;
}

/** Wrap content in a card under a small heading. */
function buildCard(heading: string, html: string, className = ""): string {
  const title = heading ? `<h3 class="mono">${heading}</h3>` : "";
  return `<section class="about-card ${className}">${title}${html}</section>`;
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

/** List names with their explanations. */
function buildTerms(
  terms: readonly (readonly [string, string])[],
  className = "about-terms-list",
): string {
  const entries = terms
    .map(
      ([name, text]) =>
        `<div class="about-term"><dt>${name}</dt><dd>${text}</dd></div>`,
    )
    .join("");
  return `<dl class="${className}">${entries}</dl>`;
}

/** Show a large number above what it counts. */
function buildStat(value: string, label: string): string {
  return `<div class="about-stat"><b class="about-stat-value">${value}</b>${label}</div>`;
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

/** Run an action when a button is clicked. */
function onClick(id: string, action: () => void): void {
  getElement(id).addEventListener("click", action);
}
