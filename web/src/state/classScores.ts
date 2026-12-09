import pLimit from "p-limit";
import { fetchClassScores } from "../data/api";
import {
  buildClassTable,
  type ClassScores,
  type ClassTable,
} from "../data/classes";
import { getClassColorIndexes } from "../scene/shaders/overlay";
import { AREA_ID, CLASS_SCORE_MAX_PARALLEL_REQUESTS } from "../settings";
import { store } from "./store";

// Each class's own search, asked of the API once and kept, and the tables built from it
// for the workers. The Classes and Association overlays, the cloud's lines and the class
// parts of a selection all use them.

// The requests of the whole page share one queue
const requests = pLimit(CLASS_SCORE_MAX_PARALLEL_REQUESTS);
const loadedScores = new Map<string, Promise<ClassScores>>();
const builtTables = new Map<string, Promise<ClassTable>>();
// Calls of loadClassTables that haven't finished
let pendingLoads = 0;

/** Return a class's own search, asked of the API the first time. */
export function loadClassScores(key: string): Promise<ClassScores> {
  const { release } = store.getState();
  if (!release) {
    return Promise.reject(new Error("The release hasn't loaded"));
  }
  let scores = loadedScores.get(key);
  if (!scores) {
    scores = requests(() => fetchClassScores(AREA_ID, key, release.metadata));
    // A failed request is asked again next time
    scores.catch(() => loadedScores.delete(key));
    loadedScores.set(key, scores);
  }
  return scores;
}

/** Return a class's table, built the first time. */
function loadClassTable(key: string): Promise<ClassTable> {
  let table = builtTables.get(key);
  if (!table) {
    table = loadClassScores(key).then((scores) => {
      const { release } = store.getState();
      const classId = release?.classIds.get(key);
      if (!release || classId === undefined) {
        throw new Error(`Unknown class: ${key}`);
      }
      return buildClassTable(
        getClassColorIndexes(release.labels)[classId],
        release.labels.classes[classId],
        scores,
        release.metadata,
      );
    });
    table.catch(() => builtTables.delete(key));
    builtTables.set(key, table);
  }
  return table;
}

/** Return the tables of some classes in their order, and show that they are loading meanwhile. */
export async function loadClassTables(keys: string[]): Promise<ClassTable[]> {
  pendingLoads++;
  store.setState({ classesLoading: true });
  try {
    return await Promise.all(keys.map(loadClassTable));
  } finally {
    pendingLoads--;
    store.setState({ classesLoading: pendingLoads > 0 });
  }
}
