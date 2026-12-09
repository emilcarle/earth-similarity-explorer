import { text } from "../../theme/text";
import "./TitlePanel.css";

/** The page's title and the area and year it shows. */
export function TitlePanel() {
  return (
    <header className="title-panel panel">
      <h1>{text.title}</h1>
      <p>{text.subtitle}</p>
    </header>
  );
}
