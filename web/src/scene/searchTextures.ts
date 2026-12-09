import type { Texture } from "@luma.gl/core";
import { clock, getFade } from "../animation";
import type { SearchResult } from "../data/api";
import { HIGHLIGHT_FADE_S, SLIDER_STEPS } from "../settings";
import type { SceneContext } from "./context";
import { createScoreTexture } from "./layers/codes";

// The latest search's scores on the GPU, and the search before it while the latest fades
// in over it. The code tiles and the cloud's points read the same textures.

/** The values the code tiles and the cloud share about the searches. */
export type SearchProps = {
  scoreTexture: Texture | null;
  previousScoreTexture: Texture | null;
  threshold: number;
  previousThreshold: number;
  searched: boolean;
  previousSearched: boolean;
  fade: number;
};

/** Keep the textures of the latest and the previous search. */
export function createSearchTextures(context: SceneContext) {
  let latest: { texture: Texture; search: SearchResult } | null = null;
  let previous: { texture: Texture; threshold: number } | null = null;
  let fadeStart = Number.NEGATIVE_INFINITY;

  /** Free the previous search's textures. */
  const freePrevious = () => {
    if (previous) {
      context.retire(previous.texture);
      previous = null;
    }
  };

  return {
    /** Show a new search, or none, fading in over the latest one as it looked at its threshold. */
    update(search: SearchResult | null, latestThreshold: number): void {
      const device = context.device;
      if (!device || search === latest?.search) {
        return;
      }
      freePrevious();
      previous = latest
        ? { texture: latest.texture, threshold: latestThreshold }
        : null;
      latest = search
        ? { texture: createScoreTexture(device, search.scores), search }
        : null;
      fadeStart = clock();
      context.animate(fadeStart + HIGHLIGHT_FADE_S);
    },

    /** Free the previous search once the latest has faded in. */
    step(now: number): void {
      if (previous && now - fadeStart > HIGHLIGHT_FADE_S) {
        freePrevious();
      }
    },

    /** Return the values the layers need at a slider position. */
    getProps(sliderPosition: number, now: number): SearchProps {
      const placeholders = context.placeholders;
      return {
        scoreTexture: latest?.texture ?? placeholders?.scores ?? null,
        previousScoreTexture: previous?.texture ?? null,
        threshold: latest
          ? latest.search.slider.thresholds[
              Math.min(sliderPosition, SLIDER_STEPS)
            ]
          : Number.POSITIVE_INFINITY,
        previousThreshold: previous?.threshold ?? Number.POSITIVE_INFINITY,
        searched: latest !== null,
        previousSearched: previous !== null,
        fade: getFade(fadeStart, HIGHLIGHT_FADE_S, now),
      };
    },
  };
}
