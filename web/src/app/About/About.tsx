import type { LabelSet } from "../../data/release";
import { store, useAppStore } from "../../state/store";
import { text } from "../../theme/text";
import { Icon } from "../icons";
import "./About.css";

/** Return the label sets grouped by their attribution and changes, so sets that share both share one entry. */
function groupLabelSets(labelSets: LabelSet[]): LabelSet[][] {
  const groups = new Map<string, LabelSet[]>();
  for (const set of labelSets) {
    const key = `${set.attribution} ${set.changes}`;
    groups.set(key, [...(groups.get(key) ?? []), set]);
  }
  return [...groups.values()];
}

/** What the map shows and how, with the sources of its data and their attributions. */
export function About() {
  const release = useAppStore((state) => state.release);
  return (
    <section className="about panel" aria-labelledby="about-title">
      <div className="about-header">
        <h2 id="about-title">{text.about.title}</h2>
        <button
          type="button"
          className="about-close"
          aria-label={text.about.close}
          onClick={() => store.setState({ aboutOpen: false })}
        >
          <Icon name="close" />
        </button>
      </div>
      {text.about.paragraphs.map((paragraph) => (
        <p key={paragraph}>{paragraph}</p>
      ))}
      <p className="about-sources">{text.about.imagery}</p>
      {release &&
        groupLabelSets(release.labels.label_sets).map((sets) => (
          <p className="about-sources" key={sets[0].id}>
            {text.about.classesFrom(sets.map((set) => set.name).join(" and "))}
            <a href={sets[0].url}>{sets[0].source}</a>
            {text.about.sourceDetails(
              sets[0].producer,
              sets[0].attribution,
              sets[0].changes,
            )}
          </p>
        ))}
    </section>
  );
}
