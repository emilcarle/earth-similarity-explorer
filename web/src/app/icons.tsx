// The page's icons, drawn with lines on a 24 × 24 grid in the colour of their text
import type { ReactNode } from "react";

const paths: Record<string, ReactNode> = {
  map: <path d="M3 7l6-3 6 3 6-3v13l-6 3-6-3-6 3z M9 4v13M15 7v13" />,
  cloud: (
    <>
      <rect
        x="3.5"
        y="3.5"
        width="17"
        height="17"
        rx="2.5"
        strokeDasharray="3 2.4"
      />
      <g fill="currentColor" stroke="none">
        <circle cx="8" cy="14" r="1.5" />
        <circle cx="11.5" cy="9" r="1.5" />
        <circle cx="16" cy="12" r="1.5" />
        <circle cx="13" cy="16.5" r="1.2" />
      </g>
    </>
  ),
  trueColour: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 16l5-5 4 4 3-3 6 6" />
      <circle cx="16" cy="9" r="1.6" />
    </>
  ),
  selection: (
    <>
      <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" />
      <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
    </>
  ),
  similarity: (
    <>
      <circle cx="12" cy="12" r="9" strokeOpacity=".4" />
      <circle cx="12" cy="12" r="5.5" strokeOpacity=".7" />
      <circle cx="12" cy="12" r="2" fill="currentColor" />
    </>
  ),
  codes: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.2" />
      <rect
        x="13.5"
        y="4"
        width="6.5"
        height="6.5"
        rx="1.2"
        fill="currentColor"
        fillOpacity=".35"
      />
      <rect
        x="4"
        y="13.5"
        width="6.5"
        height="6.5"
        rx="1.2"
        fill="currentColor"
        fillOpacity=".7"
      />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" />
    </>
  ),
  classes: (
    <>
      <path d="M3.5 11.5V4.5a1 1 0 0 1 1-1h7l9 9-8 8z" />
      <circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none" />
    </>
  ),
  association: (
    <>
      <path d="M3.5 17.5a8.5 8.5 0 0 1 17 0" />
      <path d="M12 17.5l4.5-6" />
      <circle cx="12" cy="17.5" r="1.4" fill="currentColor" stroke="none" />
    </>
  ),
  pixel: (
    <>
      <path d="M5 4l5.5 15 2.2-6.3L19 10.5z" />
      <rect
        x="14.5"
        y="14.5"
        width="5"
        height="5"
        rx="1"
        fill="currentColor"
        stroke="none"
      />
    </>
  ),
  polygon: (
    <>
      <path d="M5.5 7.5l9-3 5 7.5-5 7.5-9.5-4z" />
      <g fill="currentColor" stroke="none">
        <circle cx="5.5" cy="7.5" r="1.6" />
        <circle cx="14.5" cy="4.5" r="1.6" />
        <circle cx="19.5" cy="12" r="1.6" />
        <circle cx="14.5" cy="19.5" r="1.6" />
        <circle cx="5" cy="15.5" r="1.6" />
      </g>
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  similar: (
    <>
      <path d="M4 20L15 9" />
      <path d="M15 3.5v2.5M20.5 9H18M18.9 5.1l-1.8 1.8M11.1 5.1l1.8 1.8M18.9 12.9l-1.8-1.8" />
    </>
  ),
  clear: <path d="M6 6l12 12M18 6L6 18" />,
  about: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5v.5" />
    </>
  ),
  close: <path d="M7 7l10 10M17 7L7 17" />,
};

/** The names of the page's icons. */
export type IconName = keyof typeof paths;

/** An icon of the page, hidden from screen readers since its button names it. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
