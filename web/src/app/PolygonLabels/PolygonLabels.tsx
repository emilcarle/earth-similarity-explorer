import { useAppStore } from "../../state/store";
import "./PolygonLabels.css";

/** The number of each drawn polygon on the map, at its top vertex, always shown. */
export function PolygonLabels() {
  const labels = useAppStore((state) => state.polygonLabels);
  return (
    <div className="polygon-labels" aria-hidden="true">
      {labels.map((label) => (
        <span
          key={label.id}
          className="polygon-label mono"
          style={{ transform: `translate(${label.x}px, ${label.y}px)` }}
        >
          {label.number}
        </span>
      ))}
    </div>
  );
}
