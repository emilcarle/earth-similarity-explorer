import { store, useAppStore } from "../../state/store";
import { text } from "../../theme/text";
import { ClassPanel } from "../ClassPanel/ClassPanel";
import { SelectionPanel } from "../SelectionPanel/SelectionPanel";
import "./SidePanel.css";

/** The panel under the title, which shows the selection or the classes, with a toggle at its top between them. */
export function SidePanel() {
  const panel = useAppStore((state) => state.panel);
  return (
    <section className="side-panel panel" aria-label={text.panel[panel]}>
      <div className="side-toggle" role="tablist">
        {(["selection", "classes"] as const).map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={panel === name}
            onClick={() => store.setState({ panel: name })}
          >
            {text.panel[name]}
          </button>
        ))}
        <span
          className="side-toggle-thumb"
          style={{
            transform: `translateX(${panel === "selection" ? 0 : 100}%)`,
          }}
        />
      </div>
      {/* The content changes with a short fade, keyed by the panel shown */}
      <div className="side-content" key={panel}>
        {panel === "selection" ? <SelectionPanel /> : <ClassPanel />}
      </div>
    </section>
  );
}
