import {
  type KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CLASS_SEARCH_MAX_RESULTS,
  SELECTION_MAX_CLASSES,
} from "../../settings";
import { selectClass } from "../../state/selection";
import { store, useAppStore } from "../../state/store";
import { toCss } from "../../theme/colors";
import { text } from "../../theme/text";
import "./ClassSearch.css";

/** The search for a class to add to the selection, above the toolbar. The arrow keys move through the matches, Enter picks one and Escape closes it. */
export function ClassSearch() {
  const release = useAppStore((state) => state.release);
  const classParts = useAppStore((state) => state.classParts);
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  // The classes whose name or label set holds the query, in the release's order
  const matches = useMemo(() => {
    if (!release) {
      return [];
    }
    const needle = query.trim().toLowerCase();
    return release.labels.classes
      .filter(
        (labelClass) =>
          labelClass.name.toLowerCase().includes(needle) ||
          (release.setNames.get(labelClass.key) ?? "")
            .toLowerCase()
            .includes(needle),
      )
      .slice(0, CLASS_SEARCH_MAX_RESULTS);
  }, [release, query]);

  const full = classParts.length >= SELECTION_MAX_CLASSES;
  const close = () => store.setState({ classSearchOpen: false });

  /** Add a class to the selection and close the search. */
  const pick = (key: string) => {
    selectClass(key);
    close();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setHighlighted(
        (current) =>
          (current + step + matches.length) % Math.max(matches.length, 1),
      );
    } else if (event.key === "Enter" && matches[highlighted] && !full) {
      pick(matches[highlighted].key);
    }
  };

  if (!release) {
    return null;
  }
  return (
    <div
      className="class-search panel"
      role="dialog"
      aria-label={text.toolbar.tools.search}
    >
      <input
        ref={input}
        type="text"
        placeholder={text.classSearch.placeholder}
        value={query}
        autoComplete="off"
        onChange={(event) => {
          setQuery(event.target.value);
          setHighlighted(0);
        }}
        onKeyDown={onKeyDown}
      />
      {full && (
        <p className="class-search-note">
          {text.classSearch.full(SELECTION_MAX_CLASSES)}
        </p>
      )}
      <div
        className="class-search-list"
        role="listbox"
        aria-label={text.toolbar.tools.search}
      >
        {matches.map((labelClass, i) => {
          const classId = release.classIds.get(labelClass.key) ?? 0;
          const selected = classParts.some(
            (part) => part.key === labelClass.key,
          );
          return (
            <button
              key={labelClass.key}
              type="button"
              role="option"
              aria-selected={i === highlighted}
              disabled={full || selected}
              onPointerEnter={() => setHighlighted(i)}
              onClick={() => pick(labelClass.key)}
            >
              <span
                className="class-search-swatch"
                style={{ background: toCss(release.classColors[classId]) }}
              />
              <span className="class-search-name">{labelClass.name}</span>
              <span className="class-search-set">
                {release.setNames.get(labelClass.key)}
              </span>
            </button>
          );
        })}
      </div>
      {matches.length === 0 && (
        <p className="class-search-note">{text.classSearch.empty}</p>
      )}
    </div>
  );
}
