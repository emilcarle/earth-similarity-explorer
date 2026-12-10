import { fetchPixelClasses } from "./api";
import { type App, animate, getLabelClass, getSetName } from "./app";
import { getPointPlace } from "./cloudView";
import { findLoadedTile } from "./map";
import type { Place } from "./scene";
import { AREA_ID, SLIDER_STEPS, TOOLTIP_CLASS_COUNT } from "./settings";
import { getSimilarityPosition } from "./slider";
import { classSelectionName, TEXT } from "./text";
import {
  getInverseLength,
  getInverseLengthByte,
  getSimilarity,
  readTilePixel,
  splitPackedId,
} from "./tiles";

export type TooltipClass = {
  name: string;
  similarity: number;
  f1: number;
};

async function inspect(
  app: App,
  place: Place,
  id: number,
  inverseLengthByte: number,
): Promise<void> {
  const number = ++app.latestInspection;
  const [stage1Code, stage2Code] = splitPackedId(id, app.metadata);
  const { search } = app;
  const similarity = search
    ? Math.min(
        Math.max(
          (getSimilarityPosition(
            getSimilarity(
              search.scores,
              app.metadata,
              stage1Code,
              stage2Code,
              getInverseLength(inverseLengthByte, app.metadata),
            ),
            search.table,
          ) /
            SLIDER_STEPS) *
            100,
          0,
        ),
        100,
      )
    : null;
  app.inspection = { place, similarity, classes: null };
  app.onChange();
  animate(app);
  try {
    const classes = await fetchPixelClasses(AREA_ID, id, inverseLengthByte);
    if (number === app.latestInspection && app.inspection) {
      app.inspection.classes = classes;
      app.onChange();
    }
  } catch (error) {
    if (number === app.latestInspection) {
      app.inspection = null;
      app.onError(
        `${TEXT.inspectFailed} ${error instanceof Error ? error.message : error}`,
      );
    }
  }
}

export function inspectMapPoint(app: App, point: [number, number]): boolean {
  const found = findLoadedTile(app, point);
  if (!found?.tile) {
    return false;
  }
  const { id, inverseLengthByte } = readTilePixel(
    found.tile.png,
    found.pixel[0],
    found.pixel[1],
  );
  inspect(app, [point[0], point[1], 0], id, inverseLengthByte);
  return true;
}

export function inspectCloudPoint(app: App, point: number): void {
  const { cloud } = app;
  const place = getPointPlace(app, point);
  if (!cloud || !place) {
    return;
  }
  inspect(
    app,
    place,
    (cloud.points.codes[2 * point] << app.metadata.stage2_bits) |
      cloud.points.codes[2 * point + 1],
    getInverseLengthByte(cloud.points.inverseLengths[point], app.metadata),
  );
}

export function listTooltipClasses(app: App): TooltipClass[] {
  return (app.inspection?.classes ?? [])
    .filter(({ key }) => app.activeClasses.has(key))
    .slice(0, TOOLTIP_CLASS_COUNT)
    .map(({ key, similarity }) => {
      const labelClass = getLabelClass(app, key);
      return {
        name: classSelectionName(getSetName(app, labelClass), labelClass.name),
        similarity: similarity * 100,
        f1: labelClass.best_f1,
      };
    });
}
