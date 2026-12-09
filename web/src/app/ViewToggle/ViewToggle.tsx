import { VIEWS } from "../../settings";
import { store, useAppStore } from "../../state/store";
import { text } from "../../theme/text";
import { useSceneActions } from "../sceneActions";
import { ToolButton } from "../ToolButton/ToolButton";
import "./ViewToggle.css";

/** The toggle between the map and the cloud of the pixels in view, with what the cloud holds below it. */
export function ViewToggle() {
  const view = useAppStore((state) => state.view);
  const cloud = useAppStore((state) => state.cloud);
  const cloudLoading = useAppStore((state) => state.cloudLoading);
  const scene = useSceneActions();
  const explained = cloud?.explainedVariance.reduce((a, b) => a + b, 0) ?? 0;
  return (
    <section className="view-toggle panel" aria-label={text.views.title}>
      <h2 className="group-title">{text.views.title}</h2>
      <div className="toggle-row">
        {VIEWS.map((name) => (
          <ToolButton
            key={name}
            icon={name}
            caption={text.views.names[name]}
            description={text.views.descriptions[name]}
            pressed={view === name}
            onClick={() => store.setState({ view: name })}
            // Reading the cloud's points starts when the pointer reaches its button, so
            // they are often ready when it is clicked
            onPointerEnter={name === "cloud" ? scene?.prepareCloud : undefined}
          />
        ))}
      </div>
      {view === "cloud" && (
        <p className="cloud-info mono" aria-live="polite">
          {cloud && !cloudLoading
            ? text.views.cloudInfo(cloud.pointCount, explained)
            : text.views.cloudLoading}
        </p>
      )}
    </section>
  );
}
