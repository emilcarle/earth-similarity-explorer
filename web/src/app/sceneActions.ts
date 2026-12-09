import { createContext, useContext } from "react";
import type { SceneActions } from "../scene/scene";

// The scene's actions reach the panels through React's context, once the scene has started

export const SceneActionsContext = createContext<SceneActions | null>(null);

/** Return the scene's actions, or null before the scene has started. */
export function useSceneActions(): SceneActions | null {
  return useContext(SceneActionsContext);
}
