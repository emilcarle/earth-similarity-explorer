import {
  fetchReleaseLabels,
  fetchReleaseMetadata,
  getClassSetNames,
} from "../data/release";
import { getClassColors } from "../scene/shaders/overlay";
import { AREA_ID } from "../settings";
import { store } from "./store";

/** Load the area's release and what the page derives from it, with every class switched on, or note that it can't be reached. The fonts that the cloud's labels are drawn in load first. */
export async function loadRelease(): Promise<void> {
  try {
    const [metadata, labels] = await Promise.all([
      fetchReleaseMetadata(AREA_ID),
      fetchReleaseLabels(AREA_ID),
      document.fonts.load('11px "JetBrains Mono"'),
      document.fonts.load('500 12px "Inter Tight"'),
    ]);
    store.setState({
      release: {
        metadata,
        labels,
        classIds: new Map(
          labels.classes.map(({ key }, classId) => [key, classId]),
        ),
        classColors: getClassColors(labels),
        setNames: getClassSetNames(labels),
      },
      status: "ready",
      activeClasses: labels.classes.map(({ key }) => key),
    });
  } catch {
    store.setState({ status: "unavailable" });
  }
}
