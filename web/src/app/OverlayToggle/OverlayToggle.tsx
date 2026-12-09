import { OVERLAYS } from "../../settings";
import { store, useAppStore } from "../../state/store";
import { text } from "../../theme/text";
import { ToolButton } from "../ToolButton/ToolButton";
import "./OverlayToggle.css";

/** The toggle between the overlays, each button in its overlay's accent. */
export function OverlayToggle() {
  const overlay = useAppStore((state) => state.overlay);
  return (
    <section className="overlay-toggle panel" aria-label={text.overlays.title}>
      <h2 className="group-title">{text.overlays.title}</h2>
      <div className="toggle-row">
        {OVERLAYS.map((name) => (
          <ToolButton
            key={name}
            icon={name}
            caption={text.overlays.captions[name]}
            description={text.overlays.names[name]}
            pressed={overlay === name}
            accent={`var(--accent-${name})`}
            onClick={() => store.setState({ overlay: name })}
          />
        ))}
      </div>
    </section>
  );
}
