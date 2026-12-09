import { useEffect, useRef } from "react";
import { SMALL_SCREEN_WIDTH_PX } from "../../settings";
import { text } from "../../theme/text";
import "./Notes.css";

/** A note over the whole page, which keeps clicks and keys from the page behind it. */
function Note({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog ref={dialog} className="note panel">
      <h2>{title}</h2>
      <p>{body}</p>
      {action && (
        <button type="button" onClick={() => dialog.current?.close()}>
          {action}
        </button>
      )}
    </dialog>
  );
}

/** The note that the page is made for desktop browsers, on small screens and on screens without a mouse or trackpad. The area loads behind it. */
export function SmallScreenNote() {
  const small = window.matchMedia(
    `(width < ${SMALL_SCREEN_WIDTH_PX}px), not (any-pointer: fine)`,
  ).matches;
  return small ? (
    <Note
      title={text.notes.smallScreenTitle}
      body={text.notes.smallScreen}
      action={text.notes.continue}
    />
  ) : null;
}

/** The note in place of the page when the area's release can't be reached. */
export function UnavailableNote() {
  return (
    <Note title={text.notes.unavailableTitle} body={text.notes.unavailable} />
  );
}
