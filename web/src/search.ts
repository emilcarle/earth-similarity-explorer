import { fetchSelectionSearch, type SearchResult } from "./api";
import {
  type App,
  animate,
  clamp01,
  clock,
  easeInOut,
  hasSelection,
  retire,
} from "./app";
import { createScoreTexture, type SearchProps } from "./codes";
import { buildSelectionPolygons } from "./selection";
import {
  AREA_ID,
  DEFAULT_SLIDER_POSITION,
  HIGHLIGHT_FADE_S,
  OVERLAY_ACCENTS,
} from "./settings";
import { clampPosition, getRamp, getThreshold } from "./slider";
import { TEXT } from "./text";

export function getSearchProps(app: App, now: number): SearchProps {
  const { search, previous, gpu } = app;
  return {
    release: app.metadata,
    stage1ScoreTexture: search?.stage1Texture ?? gpu?.neutralStage1 ?? null,
    stage2ScoreTexture: search?.stage2Texture ?? gpu?.neutralStage2 ?? null,
    previousStage1ScoreTexture: previous?.stage1Texture ?? null,
    previousStage2ScoreTexture: previous?.stage2Texture ?? null,
    threshold: getThreshold(app.sliderPosition, search?.table ?? null),
    previousThreshold: previous?.threshold ?? Number.POSITIVE_INFINITY,
    ramp: getRamp(search?.table ?? null),
    previousRamp: previous?.ramp ?? [0, 1],
    searched: search !== null,
    previousSearched: previous !== null,
    fade: easeInOut(clamp01((now - app.fadeStart) / HIGHLIGHT_FADE_S)),
    accentColor: OVERLAY_ACCENTS[app.overlay],
    heatmap: app.overlay === "similarity",
  };
}

function keepPrevious(app: App): void {
  const { search } = app;
  if (app.previous) {
    retire(app, app.previous.stage1Texture);
    retire(app, app.previous.stage2Texture);
  }
  app.previous = search
    ? {
        stage1Texture: search.stage1Texture,
        stage2Texture: search.stage2Texture,
        threshold: getThreshold(app.sliderPosition, search.table),
        ramp: getRamp(search.table),
      }
    : null;
  app.fadeStart = clock();
  app.map.fadesUntil = Math.max(
    app.map.fadesUntil,
    app.fadeStart + HIGHLIGHT_FADE_S,
  );
}

function showScores(app: App, result: SearchResult): void {
  const { gpu } = app;
  if (!gpu) {
    return;
  }
  keepPrevious(app);
  app.search = {
    stage1Texture: createScoreTexture(gpu.device, result.scores.stage1),
    stage2Texture: createScoreTexture(gpu.device, result.scores.stage2),
    scores: result.scores,
    table: result.table,
    query: result.query,
  };
  app.sliderPosition = DEFAULT_SLIDER_POSITION;
  if (app.searchHint === "waiting") {
    app.searchHint = "shown";
  }
  app.onChange();
  animate(app);
}

export function clearSearch(app: App): void {
  app.latestSearch++;
  if (app.loading === "search") {
    app.loading = null;
  }
  keepPrevious(app);
  app.search = null;
  app.onChange();
  animate(app);
}

export async function runSearch(app: App): Promise<void> {
  if (!hasSelection(app)) {
    clearSearch(app);
    return;
  }
  const number = ++app.latestSearch;
  app.loading = "search";
  app.onChange();
  try {
    const result = await fetchSelectionSearch(
      AREA_ID,
      app.polygons.length > 0
        ? buildSelectionPolygons(app.polygons, app.metadata)
        : null,
      app.classes.map(({ key }) => key),
      app.metadata,
    );
    if (number === app.latestSearch) {
      showScores(app, result);
    }
  } catch (error) {
    if (number === app.latestSearch) {
      throw new Error(
        `${TEXT.searchFailed} ${error instanceof Error ? error.message : error}`,
      );
    }
  } finally {
    if (number === app.latestSearch) {
      app.loading = null;
      app.onChange();
    }
  }
}

export function setSliderPosition(app: App, position: number): void {
  app.sliderPosition = clampPosition(position);
  animate(app);
}
