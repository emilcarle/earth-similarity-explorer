import {
  clearSelection,
  hasSelection,
  selectSimilar,
} from "../../state/selection";
import { store, useAppStore } from "../../state/store";
import { text } from "../../theme/text";
import { About } from "../About/About";
import { ClassSearch } from "../ClassSearch/ClassSearch";
import { SimilaritySlider } from "../SimilaritySlider/SimilaritySlider";
import { ToolButton } from "../ToolButton/ToolButton";
import "./Toolbar.css";

/** The toolbar at the bottom: the selection tools, the similarity threshold while something is selected, and About. The polygon tool is hidden in the cloud. */
export function Toolbar() {
  const tool = useAppStore((state) => state.tool);
  const view = useAppStore((state) => state.view);
  const selected = useAppStore(hasSelection);
  const searched = useAppStore((state) => state.search !== null);
  const busy = useAppStore((state) => state.searching || state.cloudLoading);
  const draft = useAppStore((state) => state.draft);
  const classSearchOpen = useAppStore((state) => state.classSearchOpen);
  const aboutOpen = useAppStore((state) => state.aboutOpen);
  const tools = text.toolbar.tools;
  const descriptions = text.toolbar.toolDescriptions;
  return (
    <div className="toolbar-anchor">
      {draft && (
        <p className="toolbar-status panel mono">
          {text.toolbar.drafting(draft.length)}
        </p>
      )}
      <div className="toolbar panel tips-up" data-busy={busy}>
        <span className="toolbar-loading" aria-hidden="true" />
        <section
          className="toolbar-group"
          aria-label={text.toolbar.selectionTitle}
        >
          <h2 className="group-title">{text.toolbar.selectionTitle}</h2>
          <div className="toggle-row">
            <ToolButton
              icon="pixel"
              caption={tools.pixel}
              description={descriptions.pixel}
              pressed={tool === "pixel"}
              onClick={() => store.setState({ tool: "pixel", draft: null })}
            />
            {view === "map" && (
              <ToolButton
                icon="polygon"
                caption={tools.polygon}
                description={descriptions.polygon}
                pressed={tool === "polygon"}
                onClick={() => store.setState({ tool: "polygon" })}
              />
            )}
            <ToolButton
              icon="search"
              caption={tools.search}
              description={descriptions.search}
              pressed={classSearchOpen}
              onClick={() =>
                store.setState({
                  classSearchOpen: !classSearchOpen,
                  aboutOpen: false,
                })
              }
            />
            <ToolButton
              icon="similar"
              caption={tools.similar}
              description={descriptions.similar}
              disabled={!searched}
              onClick={selectSimilar}
            />
            <ToolButton
              icon="clear"
              caption={tools.clear}
              description={descriptions.clear}
              disabled={!selected && !draft}
              onClick={clearSelection}
            />
          </div>
          {classSearchOpen && <ClassSearch />}
        </section>
        {selected && (
          <section
            className="toolbar-group toolbar-slider"
            aria-label={text.toolbar.sliderTitle}
          >
            <h2 className="group-title">{text.toolbar.sliderTitle}</h2>
            <SimilaritySlider />
            <p className="slider-description">
              {text.toolbar.sliderDescription}
            </p>
          </section>
        )}
        <section className="toolbar-group toolbar-about">
          <h2 className="group-title">{tools.about}</h2>
          <ToolButton
            icon="about"
            caption={tools.about}
            description={descriptions.about}
            pressed={aboutOpen}
            onClick={() =>
              store.setState({ aboutOpen: !aboutOpen, classSearchOpen: false })
            }
          />
          {aboutOpen && <About />}
        </section>
      </div>
    </div>
  );
}
