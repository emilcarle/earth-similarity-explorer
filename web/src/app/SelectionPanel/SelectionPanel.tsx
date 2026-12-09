import type { ReactNode } from "react";
import { countCells } from "../../data/selection";
import { countSelectedPixels, removeItem } from "../../state/selection";
import { type ItemRef, useAppStore } from "../../state/store";
import { toCss } from "../../theme/colors";
import { text } from "../../theme/text";
import { Icon } from "../icons";
import { useSceneActions } from "../sceneActions";
import "./SelectionPanel.css";

/** One item of the selection, which zooms to its pixels when clicked and has its own button to remove it. */
function SelectionItem({
  item,
  badge,
  label,
  detail,
}: {
  item: ItemRef;
  badge: ReactNode;
  label: string;
  detail?: string;
}) {
  const scene = useSceneActions();
  return (
    <li className="selection-item">
      <button
        type="button"
        className="item-zoom"
        title={text.panel.zoom(label)}
        onClick={() => scene?.zoomToItem(item)}
      >
        {badge}
        <span className="item-label">{label}</span>
        {detail && <span className="item-detail">{detail}</span>}
      </button>
      <button
        type="button"
        className="item-remove"
        aria-label={text.panel.remove(label)}
        onClick={() => removeItem(item)}
      >
        <Icon name="close" />
      </button>
    </li>
  );
}

/** A group of items of one type, under its subheader. */
function ItemGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="item-group">
      <h3 className="group-title">{title}</h3>
      <ul>{children}</ul>
    </div>
  );
}

/** The selection's items grouped by type: the drawn polygons one by one, the clicked and similar pixels as one count, and the selected classes by name. */
export function SelectionPanel() {
  const release = useAppStore((state) => state.release);
  const polygons = useAppStore((state) => state.polygons);
  const cells = useAppStore((state) => state.cells);
  const similar = useAppStore((state) => state.similar);
  const classParts = useAppStore((state) => state.classParts);
  const areaPixels = useAppStore((state) => state.areaPixels);
  const pixels = countSelectedPixels({ cells, similar, areaPixels });
  const hasPixels = countCells(cells) > 0 || similar !== null;
  if (polygons.length === 0 && !hasPixels && classParts.length === 0) {
    return <p className="selection-empty">{text.panel.empty}</p>;
  }
  return (
    <div className="selection-panel">
      {polygons.length > 0 && (
        <ItemGroup title={text.panel.polygons}>
          {polygons.map((polygon, i) => (
            <SelectionItem
              key={polygon.id}
              item={{ kind: "polygon", id: polygon.id }}
              badge={<span className="badge badge-number">{i + 1}</span>}
              label={text.panel.polygon(i + 1)}
            />
          ))}
        </ItemGroup>
      )}
      {hasPixels && (
        <ItemGroup title={text.panel.pixels}>
          <SelectionItem
            item={{ kind: "pixels" }}
            badge={<span className="badge badge-pixel" />}
            label={text.panel.pixelCount(pixels.count, pixels.estimated)}
          />
        </ItemGroup>
      )}
      {classParts.length > 0 && release && (
        <ItemGroup title={text.panel.selectedClasses}>
          {classParts.map(({ key }) => {
            const classId = release.classIds.get(key) ?? 0;
            return (
              <SelectionItem
                key={key}
                item={{ kind: "class", key }}
                badge={
                  <span
                    className="badge badge-class"
                    style={{ background: toCss(release.classColors[classId]) }}
                  />
                }
                label={release.labels.classes[classId].name}
                detail={release.setNames.get(key)}
              />
            );
          })}
        </ItemGroup>
      )}
    </div>
  );
}
