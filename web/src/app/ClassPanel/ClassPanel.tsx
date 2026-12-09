import { store, useAppStore } from "../../state/store";
import { toCss } from "../../theme/colors";
import { text } from "../../theme/text";
import "./ClassPanel.css";

/** Switch a class on or off. */
function toggleClass(key: string): void {
  const { activeClasses } = store.getState();
  store.setState({
    activeClasses: activeClasses.includes(key)
      ? activeClasses.filter((active) => active !== key)
      : [...activeClasses, key],
  });
}

/** Switch all classes of a label set on, or off. */
function setLabelSet(keys: string[], on: boolean): void {
  const { activeClasses } = store.getState();
  const others = activeClasses.filter((key) => !keys.includes(key));
  store.setState({ activeClasses: on ? [...others, ...keys] : others });
}

/** Every class of the release grouped by label set, each with its colour and best F1, which a click switches on or off for the overlays, tooltips and cloud. */
export function ClassPanel() {
  const release = useAppStore((state) => state.release);
  const activeClasses = useAppStore((state) => state.activeClasses);
  const loading = useAppStore((state) => state.classesLoading);
  if (!release) {
    return null;
  }
  const active = new Set(activeClasses);
  return (
    <div className="class-panel">
      <p className="class-hint">{text.panel.classHint}</p>
      {release.labels.label_sets.map((labelSet) => {
        const classes = release.labels.classes
          .map((labelClass, classId) => ({ ...labelClass, classId }))
          .filter((labelClass) => labelClass.label_set === labelSet.id);
        const keys = classes.map(({ key }) => key);
        const activeCount = keys.filter((key) => active.has(key)).length;
        return (
          <div className="class-set" key={labelSet.id}>
            <div className="class-set-header">
              <h3 className="group-title">{labelSet.name}</h3>
              <span className="class-set-count">
                {text.panel.activeCount(activeCount, keys.length)}
              </span>
              <button type="button" onClick={() => setLabelSet(keys, true)}>
                {text.panel.all}
              </button>
              <button type="button" onClick={() => setLabelSet(keys, false)}>
                {text.panel.none}
              </button>
            </div>
            <ul>
              {classes.map((labelClass) => (
                <li key={labelClass.key}>
                  <button
                    type="button"
                    className="class-row"
                    aria-pressed={active.has(labelClass.key)}
                    onClick={() => toggleClass(labelClass.key)}
                  >
                    <span
                      className="class-swatch"
                      style={{
                        background: toCss(
                          release.classColors[labelClass.classId],
                        ),
                      }}
                    />
                    <span className="class-name">{labelClass.name}</span>
                    <span className="class-f1 mono" title={text.panel.f1}>
                      {labelClass.best_f1.toFixed(2)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {loading && <div className="class-loading" aria-hidden="true" />}
    </div>
  );
}
