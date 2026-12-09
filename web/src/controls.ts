import type { LabelSet } from "./release";
import {
  BREAK_FLASH_STAGGER_MS,
  DEFAULT_SLIDER_SHARE,
  HEATMAP_RAMP,
  SEARCH_CATEGORIES,
  SLIDER_SHARE_POSITIONS,
  TOAST_DURATION_MS,
  VIEW_ACCENTS,
  VIEW_LABELS,
  type ViewName,
} from "./settings";
import {
  getSharePosition,
  getSliderOffset,
  getSliderPosition,
  getSliderValue,
  listSliderTicks,
  type SliderBreak,
} from "./slider";

// All code that touches the page's elements lives here, so the rest of the page only
// decides what to show.

/** A label on the map, at a point in screen pixels. */
export type MapLabel = {
  x: number;
  y: number;
  text: string;
};

/** The tools that act on the map: the pixel tool selects and deselects pixels by clicks, the polygon tool selects by placing vertices. */
export type Tool = "pixel" | "polygon";

/** The hints above the dock: how to start, and what to do after the first search. */
export type Hint = "start" | "search";

/** Return the element with this id, which index.html must contain. */
function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`index.html has no element #${id}`);
  }
  return element as T;
}

/** Return a colour from settings.ts as a CSS colour. */
function toCssColor([red, green, blue]: [number, number, number]): string {
  return `rgb(${red} ${green} ${blue})`;
}

/** Restart a CSS animation on an element by taking its class away and giving it back. */
function restartAnimation(element: HTMLElement, className: string): void {
  // A class removed and added in the same frame would not restart the animation, so the
  // element's layout is read in between
  element.classList.remove(className);
  void element.offsetWidth;
  element.classList.add(className);
}

/** Show or hide a panel, fading it out before it hides. */
function showPanel(panel: HTMLElement, shown: boolean): void {
  if (shown) {
    panel.classList.remove("leaving");
    panel.hidden = false;
    return;
  }
  if (panel.hidden || panel.classList.contains("leaving")) {
    return;
  }
  // Hide the panel once its fade has ended, or at once where animations are off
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

// BUTTONS

/** Give every button a ring that goes out from where it is pressed, at the moment it is pressed. */
export function initPressFeedback(): void {
  document.addEventListener("pointerdown", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "button.icon",
    );
    if (
      !button ||
      button.disabled ||
      button.getAttribute("aria-disabled") === "true"
    ) {
      return;
    }
    const bounds = button.getBoundingClientRect();
    const ring = document.createElement("span");
    ring.className = "press";
    ring.style.left = `${event.clientX - bounds.left}px`;
    ring.style.top = `${event.clientY - bounds.top}px`;
    button.append(ring);
    // Removed once its animation ends, or after a second where animations are off
    ring.addEventListener("animationend", () => ring.remove());
    window.setTimeout(() => ring.remove(), 1000);
  });
}

// VIEWS

/** Set up the view switch, which reports the view a visitor picks and when the pointer reaches the cloud's button, and draw the heatmap's legend. */
export function initViewSwitch(
  onSelect: (view: ViewName) => void,
  onCloudHover: () => void,
): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#views button",
  )) {
    const view = button.dataset.view as ViewName;
    button.addEventListener("click", () => onSelect(view));
    if (view === "cloud") {
      button.addEventListener("pointerenter", onCloudHover);
    }
  }
  // The legend shows the heatmap's colours from settings.ts, evenly spaced
  getElement("legend-ramp").style.background =
    `linear-gradient(90deg, ${HEATMAP_RAMP.map(toCssColor).join(", ")})`;
}

/** Show which view is on, in the view switch and in the page's accent colour, with the heatmap's legend in the heatmap. The switch grows or shrinks to the view's name. */
export function showView(view: ViewName): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#views button",
  )) {
    button.setAttribute("aria-pressed", String(button.dataset.view === view));
  }
  // Measure the name's new width, then let it glide there from its old width. Reading
  // the layout between the two widths makes the change a transition.
  const name = getElement("view-name");
  const views = getElement("views");
  const oldWidth = name.getBoundingClientRect().width;
  name.textContent = VIEW_LABELS[view];
  name.style.width = "auto";
  const newWidth = name.getBoundingClientRect().width;
  const viewsWidth = views.getBoundingClientRect().width;
  name.style.width = `${oldWidth}px`;
  void name.offsetWidth;
  name.style.width = `${newWidth}px`;
  // The panels below the switch take its width
  document.documentElement.style.setProperty(
    "--views-width",
    `${viewsWidth}px`,
  );
  showPanel(getElement("legend"), view === "heatmap");
  document.documentElement.style.setProperty(
    "--accent",
    toCssColor(VIEW_ACCENTS[view]),
  );
}

/** Show under the view switch how many points the cloud has and how much of their variance its three axes explain, or that its points are being read. */
export function showCloudInfo(shown: boolean, text: string): void {
  showPanel(getElement("cloud-info"), shown);
  getElement("cloud-info-text").textContent = text;
}

// SLIDER

/** Move the slider's thumb to a position, with the track filled up to it and the share at the thumb in its bubble. */
export function placeSlider(position: number, bubbleText: string): void {
  const slider = getElement<HTMLInputElement>("share");
  slider.value = String(getSliderValue(position));
  // The thumb's centre stands half a thumb inside the track's ends, like the labels
  const offset = `calc(8px + (100% - 16px) * ${getSliderOffset(position)})`;
  getElement("slider").style.setProperty("--fill", offset);
  getElement("share-bubble").textContent = bubbleText;
}

/** Set up the share slider with its labels, report each move as a position and return the start position. */
export function initShareSlider(onChange: (position: number) => void): number {
  const slider = getElement<HTMLInputElement>("share");
  const sliderBox = getElement("slider");
  // A value for nothing at the left end, and one per share up to the whole area at the
  // right end
  const start = getSharePosition(DEFAULT_SLIDER_SHARE);
  slider.min = "0";
  slider.max = String(SLIDER_SHARE_POSITIONS);
  slider.step = "1";
  // "input" fires continuously while the slider moves
  slider.addEventListener("input", () =>
    onChange(getSliderPosition(Number(slider.value))),
  );
  // The bubble over the thumb stays while the slider is held
  slider.addEventListener("pointerdown", () => {
    sliderBox.dataset.dragging = "true";
    window.addEventListener(
      "pointerup",
      () => {
        sliderBox.dataset.dragging = "false";
      },
      { once: true },
    );
  });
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

/** Show a search's class marks above the slider. A click sends a ring out from the mark and moves the slider to its position. New marks flash one after the other. */
export function showShareBreaks(
  breaks: SliderBreak[],
  onSelect: (position: number) => void,
  flash: boolean,
): void {
  const marks = breaks.map((sliderBreak) => {
    // style.css places each mark by its offset, like the labels under the track
    const mark = document.createElement("div");
    mark.className = "has-tip";
    mark.style.setProperty("--offset", String(sliderBreak.offset));
    const ring = document.createElement("span");
    ring.className = "ring";
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", sliderBreak.text);
    const tip = document.createElement("span");
    tip.className = "tip up";
    tip.textContent = sliderBreak.text;
    button.addEventListener("click", () => {
      restartAnimation(ring, "pinged");
      onSelect(sliderBreak.position);
    });
    mark.append(ring, button, tip);
    return mark;
  });
  getElement("share-breaks").replaceChildren(...marks);
  if (flash && marks.length > 0) {
    // The track glows once, and each mark sends out a ring after the one before it
    restartAnimation(getElement("slider"), "flashed");
    marks.forEach((mark, i) => {
      window.setTimeout(() => {
        const ring = mark.querySelector<HTMLElement>(".ring");
        if (ring) {
          restartAnimation(ring, "pinged");
        }
        restartAnimation(mark, "popped");
      }, i * BREAK_FLASH_STAGGER_MS);
    });
  }
}

/** Show in the dock the share of the total area the slider highlights. */
export function showShareReadout(share: string): void {
  getElement("share-value").textContent = share;
}

// QUERY CARD, HINT AND FEEDBACK

/** Show in the query card what the search or the cloud is based on. */
export function showQuery(label: string, value: string): void {
  getElement("query-label").textContent = label;
  getElement("query-value").textContent = value;
}

/** Show whether a search has highlighted pixels, which wakes the slider. */
export function showSearchState(searched: boolean): void {
  getElement("dock").dataset.searched = String(searched);
}

let shownHint: Hint | null = null;

/** Show a hint above the dock, with its pointer at the button it explains, or hide it. */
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
  // Point at the button's middle once the hint has its new width
  const target = getElement(hint === "start" ? "tool-pixel" : "select-similar");
  requestAnimationFrame(() => {
    const button = target.getBoundingClientRect();
    panel.style.setProperty(
      "--pointer-x",
      `${button.left + button.width / 2 - panel.getBoundingClientRect().left}px`,
    );
  });
}

/** Show or hide the bar that sweeps along the dock while a search or a cloud is on its way. */
export function showLoading(loading: boolean): void {
  getElement("dock").dataset.loading = String(loading);
}

let toastTimer: number | undefined;

/** Show a message above the dock for a few seconds. */
export function showToast(text: string): void {
  const toast = getElement("toast");
  toast.textContent = text;
  showPanel(toast, true);
  // A new message restarts the time, then the message fades and hides
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(
    () => showPanel(toast, false),
    TOAST_DURATION_MS,
  );
}

// TOOLS

/** What the tool buttons report. */
export type ToolHandlers = {
  onTool: (tool: Tool) => void;
  onSelectSimilar: () => void;
  onClear: () => void;
  onEdit: () => void;
};

/** Set up the tool buttons: the pixel and the polygon tool, the button that selects similar pixels, the clear button and the cloud's edit button. */
export function initTools(handlers: ToolHandlers): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#tools [data-tool]",
  )) {
    button.addEventListener("click", () =>
      handlers.onTool(button.dataset.tool as Tool),
    );
  }
  getElement("select-similar").addEventListener(
    "click",
    handlers.onSelectSimilar,
  );
  getElement("clear").addEventListener("click", handlers.onClear);
  getElement("edit").addEventListener("click", handlers.onEdit);
}

/** Show which tool is on. */
export function showTool(tool: Tool): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#tools [data-tool]",
  )) {
    button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
  }
}

/** Show whether the highlight can become the selection, which needs a search on the map. */
export function showSelectSimilar(enabled: boolean): void {
  getElement<HTMLButtonElement>("select-similar").disabled = !enabled;
}

/** Show the map's tools on the map and the edit button in the cloud, which has no map to draw on. */
export function showCloudTools(cloudShown: boolean): void {
  for (const id of [
    "tool-pixel",
    "tool-polygon",
    "search-button",
    "select-similar",
  ]) {
    getElement(id).hidden = cloudShown;
  }
  getElement("edit").hidden = !cloudShown;
  if (cloudShown) {
    showSearchPanel(false);
  }
}

// SEARCH

/** Show or hide the category search, with its button pressed while it is open. */
export function showSearchPanel(shown: boolean): void {
  const button = getElement("search-button");
  showPanel(getElement("search"), shown);
  button.setAttribute("aria-expanded", String(shown));
  button.setAttribute("aria-pressed", String(shown));
  if (shown) {
    const input = getElement<HTMLInputElement>("search-input");
    input.value = "";
    input.dispatchEvent(new Event("input"));
    input.focus();
  }
}

/** Set up the category search: its button opens and closes it, typing filters the categories, and a picked category is reported. */
export function initSearch(onPick: (category: string) => void): void {
  const panel = getElement("search");
  const input = getElement<HTMLInputElement>("search-input");
  const results = getElement("search-results");
  getElement("search-button").addEventListener("click", () =>
    showSearchPanel(
      panel.hidden !== false || panel.classList.contains("leaving"),
    ),
  );
  /** Pick a category and close the search. */
  const pick = (category: string) => {
    showSearchPanel(false);
    onPick(category);
  };
  // List the categories whose name holds the typed text, the first one ready for Enter
  input.addEventListener("input", () => {
    const typed = input.value.trim().toLowerCase();
    const matches = SEARCH_CATEGORIES.filter((category) =>
      category.toLowerCase().includes(typed),
    );
    results.replaceChildren(
      ...matches.map((category) => {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = category;
        button.addEventListener("click", () => pick(category));
        item.append(button);
        return item;
      }),
    );
    getElement("search-empty").hidden = matches.length > 0;
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      const first = results.querySelector<HTMLButtonElement>("button");
      if (first?.textContent) {
        pick(first.textContent);
      }
    }
    if (event.key === "Escape") {
      showSearchPanel(false);
    }
  });
}

// SMALL SCREENS

/** Show the note that the page is made for desktop browsers. It covers the page until the visitor goes on. */
export function showSmallScreenNote(): void {
  const note = getElement<HTMLDialogElement>("small-screen");
  document.body.dataset.smallScreen = "true";
  getElement("small-screen-continue").addEventListener("click", () =>
    note.close(),
  );
  // A modal dialog keeps clicks and keys from the page behind it, and Escape closes it
  note.showModal();
}

/** Show the note that the area can't be loaded, in place of the page. */
export function showUnavailableNote(): void {
  getElement<HTMLDialogElement>("unavailable").showModal();
}

// ABOUT

/** List the label sets in the about panel, each with its source, the attribution its license asks for, and how the release changed it. Sets that share their attribution and changes share one entry. */
export function showLabelSources(labelSets: LabelSet[]): void {
  const groups = new Map<string, LabelSet[]>();
  for (const set of labelSets) {
    const key = `${set.attribution} ${set.changes}`;
    groups.set(key, [...(groups.get(key) ?? []), set]);
  }
  const entries = [...groups.values()].map((sets) => {
    const [first] = sets;
    const entry = document.createElement("p");
    entry.className = "sources";
    const link = document.createElement("a");
    link.href = first.url;
    link.textContent = first.source;
    // The set names, the source as a link, then the attribution and the changes
    entry.append(
      `${sets.map((set) => set.name).join(" and ")} classes from `,
      link,
      // An attribution may end in a full stop of its own
      ` by ${first.producer}. ${first.attribution.replace(/\.$/, "")}. Changes: ${first.changes}.`,
    );
    return entry;
  });
  getElement("about").append(...entries);
}

/** Set up the about button, which opens and closes the about panel, fading it in and out. */
export function initAboutPanel(): void {
  const button = getElement<HTMLButtonElement>("about-button");
  const panel = getElement("about");
  button.addEventListener("click", () => {
    const opening =
      panel.hidden !== false || panel.classList.contains("leaving");
    showPanel(panel, opening);
    button.setAttribute("aria-expanded", String(opening));
    button.setAttribute("aria-pressed", String(opening));
  });
}

// MAP OVERLAY

/** Show labels on the map, each joined by a leader line to its point. Labels that stay the same are moved, not drawn anew, so they fade in only once. */
export function showMapLabels(labels: MapLabel[]): void {
  const overlay = getElement("map-overlay");
  const existing = [...overlay.querySelectorAll<HTMLElement>(".map-label")];
  // Remove the labels beyond the new ones and those whose text changed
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
      element = document.createElement("div");
      element.className = "map-label";
      element.dataset.index = String(i);
      element.dataset.text = label.text;
      // A line from the point up to the left, then along to the label, with a dot at the
      // point (the SVG's bottom-right corner, 4 pixels in from its edges)
      element.innerHTML =
        '<svg viewBox="0 0 116 52"><path d="M112 48L78 12H0" /><circle cx="112" cy="48" r="2.5" fill="#fff" stroke="none" /></svg><span></span>';
      const text = element.querySelector("span");
      if (text) {
        text.textContent = label.text;
      }
      overlay.append(element);
    }
    element.style.left = `${label.x}px`;
    element.style.top = `${label.y}px`;
  });
}

/** Send a ring out from a point on the screen where the visitor clicked, a small one for a polygon's vertex. */
export function showRipple(x: number, y: number, small = false): void {
  const ripple = document.createElement("span");
  ripple.className = small ? "ripple small" : "ripple";
  ripple.style.left = `${x}px`;
  ripple.style.top = `${y}px`;
  getElement("map-overlay").append(ripple);
  // Removed once its animation ends, or after a second where animations are off
  ripple.addEventListener("animationend", () => ripple.remove());
  window.setTimeout(() => ripple.remove(), 1000);
}
