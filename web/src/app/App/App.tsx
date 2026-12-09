import { useEffect, useRef, useState } from "react";
import { type SceneActions, startScene } from "../../scene/scene";
import { useAppStore } from "../../state/store";
import { writeCssAccent } from "../../theme/colors";
import { text } from "../../theme/text";
import { Legend } from "../Legend/Legend";
import { SmallScreenNote, UnavailableNote } from "../Notes/Notes";
import { OverlayToggle } from "../OverlayToggle/OverlayToggle";
import { PixelTooltip } from "../PixelTooltip/PixelTooltip";
import { PolygonLabels } from "../PolygonLabels/PolygonLabels";
import { SidePanel } from "../SidePanel/SidePanel";
import { SceneActionsContext } from "../sceneActions";
import { TitlePanel } from "../TitlePanel/TitlePanel";
import { Toast } from "../Toast/Toast";
import { Toolbar } from "../Toolbar/Toolbar";
import { ViewToggle } from "../ViewToggle/ViewToggle";
import "./App.css";

/** The line that names the sources of the data shown, as their licenses ask. */
function Attribution() {
  return (
    <p className="attribution">
      {text.attribution.map((part) =>
        typeof part === "string" ? (
          part
        ) : (
          <a key={part.url} href={part.url}>
            {part.label}
          </a>
        ),
      )}
    </p>
  );
}

/** The page: the scene under the panels, the title and the side panel at the top left, the view and overlay toggles with the legend at the top right, and the toolbar at the bottom. */
export function App() {
  const status = useAppStore((state) => state.status);
  const release = useAppStore((state) => state.release);
  const overlay = useAppStore((state) => state.overlay);
  const container = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  const [scene, setScene] = useState<SceneActions | null>(null);

  // The scene starts once, as soon as the release has loaded
  useEffect(() => {
    if (release && container.current && !started.current) {
      started.current = true;
      setScene(startScene(release, container.current));
    }
  }, [release]);

  // The page's accent follows the overlay
  useEffect(() => writeCssAccent(document.documentElement, overlay), [overlay]);

  const ready = status === "ready";
  return (
    <SceneActionsContext.Provider value={scene}>
      <div className="scene" ref={container} />
      <PolygonLabels />
      <div className="corner corner-left">
        <TitlePanel />
        {ready && <SidePanel />}
      </div>
      {ready && (
        <div className="corner corner-right">
          <ViewToggle />
          <div className="overlay-column">
            <OverlayToggle />
            <Legend />
          </div>
        </div>
      )}
      {ready && <Toolbar />}
      <PixelTooltip />
      <Toast />
      <Attribution />
      <SmallScreenNote />
      {status === "unavailable" && <UnavailableNote />}
    </SceneActionsContext.Provider>
  );
}
