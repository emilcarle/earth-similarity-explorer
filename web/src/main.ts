import "./style.css";
import { showStatus } from "./controls";
import { fetchReleaseMetadata } from "./release";
import { createDeck, sceneBounds } from "./scene";
import { AREA_ID } from "./settings";

/** Load the area's release and show the scene around it. */
async function main(): Promise<void> {
  const metadata = await fetchReleaseMetadata(AREA_ID);
  createDeck(sceneBounds(metadata));

  // Describe the release until the page draws its code tiles
  const tileCount = metadata.tiles.reduce(
    (sum, level) => sum + level.length,
    0,
  );
  showStatus(
    `${AREA_ID}: ${metadata.stage1_codes} + ${metadata.stage2_codes} codes, ` +
      `${tileCount} code tiles on ${metadata.tiles.length} levels`,
  );
}

// Show a failed load on the page instead of only in the browser console
main().catch((error: unknown) =>
  showStatus(`Could not load the area. ${error}`),
);
