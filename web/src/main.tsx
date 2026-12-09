import "@fontsource/inter-tight/400.css";
import "@fontsource/inter-tight/500.css";
import "@fontsource/inter-tight/600.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/600.css";
import "@fontsource/space-grotesk/600.css";
import "./app/global.css";
import { createRoot } from "react-dom/client";
import { App } from "./app/App/App";
import { wakeApi } from "./data/api";
import { loadRelease } from "./state/release";
import { startSearching } from "./state/search";
import { writeCssColors } from "./theme/colors";

// The search API may need a cold start, which runs while the area loads
wakeApi();
writeCssColors(document.documentElement);
startSearching();
loadRelease();
const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<App />);
}
