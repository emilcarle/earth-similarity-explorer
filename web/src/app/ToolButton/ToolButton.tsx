import { type CSSProperties, type PointerEvent, useCallback } from "react";
import { Icon, type IconName } from "../icons";
import "./ToolButton.css";

/** What a tool or toggle button shows and does. */
type ToolButtonProps = {
  icon: IconName;
  // One word under the icon, and the full description in its tooltip
  caption: string;
  description: string;
  pressed?: boolean;
  disabled?: boolean;
  // The accent of the button when pressed, a CSS colour (the page's accent by default)
  accent?: string;
  onClick: () => void;
  onPointerEnter?: () => void;
};

/** Send a ring out from where a button is pressed, within the button's layer for rings. */
function addPressRing(event: PointerEvent<HTMLElement>): void {
  const layer = event.currentTarget.querySelector(".press-layer");
  if (!layer) {
    return;
  }
  const bounds = layer.getBoundingClientRect();
  const ring = document.createElement("span");
  ring.className = "press-ring";
  ring.style.left = `${event.clientX - bounds.left}px`;
  ring.style.top = `${event.clientY - bounds.top}px`;
  layer.append(ring);
  // Removed once its animation ends, or after a second where animations are off
  ring.addEventListener("animationend", () => ring.remove());
  window.setTimeout(() => ring.remove(), 1000);
}

/** A button with an icon and one word under it, which gives way when pressed and keeps the accent while it is on. */
export function ToolButton({
  icon,
  caption,
  description,
  pressed,
  disabled,
  accent,
  onClick,
  onPointerEnter,
}: ToolButtonProps) {
  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      if (!disabled) {
        addPressRing(event);
      }
    },
    [disabled],
  );
  return (
    <button
      type="button"
      className="tool-button"
      aria-pressed={pressed}
      aria-label={description}
      disabled={disabled}
      style={accent ? ({ "--accent": accent } as CSSProperties) : undefined}
      onClick={onClick}
      onPointerDown={onPointerDown}
      onPointerEnter={onPointerEnter}
    >
      <span className="press-layer" />
      <Icon name={icon} />
      <span className="tool-caption">{caption}</span>
      <span className="tool-tip" role="tooltip">
        {description}
      </span>
    </button>
  );
}
