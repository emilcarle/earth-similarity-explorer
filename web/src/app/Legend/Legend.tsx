import type { CSSProperties, ReactNode } from "react";
import { getCodeColor } from "../../scene/shaders/overlay";
import { useAppStore } from "../../state/store";
import { CLASS_PALETTE, toCss } from "../../theme/colors";
import { text } from "../../theme/text";
import "./Legend.css";

// A few code pairs' colours, spread over the IDs, as a sample of the Codes overlay
const CODE_SAMPLE = Array.from({ length: 10 }, (_, i) => {
  const [lightness, chroma, hue] = getCodeColor(i * 7919 + 13);
  return `oklch(${lightness} ${chroma} ${hue})`;
});

/** A colour ramp with labels at its ends and its meaning in the middle. */
function Ramp({
  background,
  labels,
}: {
  background: string;
  labels: string[];
}) {
  return (
    <div className="legend-ramp">
      <span className="ramp-bar" style={{ background }} />
      <div className="ramp-labels">
        {labels.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
    </div>
  );
}

/** A strip of single colours, with what they mean. */
function Swatches({ colors, label }: { colors: string[]; label: string }) {
  return (
    <div className="legend-item">
      <span className="swatch-strip">
        {colors.map((color) => (
          <span key={color} style={{ background: color }} />
        ))}
      </span>
      <span>{label}</span>
    </div>
  );
}

/** One colour with what it means, in a shape of its own. */
function Item({ swatch, label }: { swatch: ReactNode; label: string }) {
  return (
    <div className="legend-item">
      {swatch}
      <span>{label}</span>
    </div>
  );
}

/** What the colours of the overlay mean: its ramp or colours, the highlight above the threshold and the selection. */
export function Legend() {
  const overlay = useAppStore((state) => state.overlay);
  const searched = useAppStore((state) => state.search !== null);
  const classesLoading = useAppStore((state) => state.classesLoading);
  let colours: ReactNode = null;
  if (overlay === "similarity") {
    colours = searched ? (
      <Ramp
        background="var(--similarity-ramp)"
        labels={text.legend.similarityRamp}
      />
    ) : (
      <p className="legend-note">{text.legend.noSearch}</p>
    );
  } else if (overlay === "association") {
    colours = (
      <Ramp
        background="var(--association-ramp)"
        labels={text.legend.associationRamp}
      />
    );
  } else if (overlay === "codes") {
    colours = <Swatches colors={CODE_SAMPLE} label={text.legend.codes} />;
  } else if (overlay === "classes") {
    colours = (
      <Swatches
        colors={CLASS_PALETTE.slice(0, 10).map((color) => toCss(color))}
        label={text.legend.classes}
      />
    );
  }
  return (
    <section className="legend panel" aria-label={text.legend.title}>
      <h2 className="group-title">{text.legend.title}</h2>
      {/* The legend's content fades in anew with each overlay */}
      <div
        className="legend-content"
        key={overlay}
        style={{ "--accent": `var(--accent-${overlay})` } as CSSProperties}
      >
        {colours}
        {classesLoading &&
          (overlay === "classes" || overlay === "association") && (
            <p className="legend-note">{text.legend.classesLoading}</p>
          )}
        <Item
          swatch={<span className="swatch swatch-lit" />}
          label={text.legend.lit}
        />
        <Item
          swatch={<span className="swatch swatch-selected" />}
          label={text.legend.selected}
        />
      </div>
    </section>
  );
}
