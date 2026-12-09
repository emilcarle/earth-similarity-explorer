import { MAX_WORKERS } from "../settings";
import type { ClassTable } from "./classes";
import type { Bounds, Ring } from "./geometry";
import type { TilePoints } from "./points";
import type { ReleaseMetadata } from "./release";
import type { SelectionShape } from "./selection";
import type { DecodedTile } from "./tiles";

// Decoding a code tile, drawing its selection mask, finding its pixels in view or its
// pixels' most probable classes take tens of milliseconds each, which would make the page
// stutter on its main thread. A small pool of workers (browser threads without access to
// the page) does them instead, several tiles at once.

/** The tasks a worker carries out, each with what it is given and what it returns. */
export type WorkerTasks = {
  decodeTile: { input: { png: ArrayBuffer }; output: DecodedTile };
  drawMask: {
    input: {
      rgba: Uint8Array;
      shape: SelectionShape;
      bounds: Bounds;
      metadata: ReleaseMetadata;
    };
    output: Uint8Array;
  };
  findViewPixels: {
    input: {
      png: ArrayBuffer;
      view: Ring;
      bounds: Bounds;
      metadata: ReleaseMetadata;
    };
    output: TilePoints;
  };
  markPoints: {
    input: {
      positions: Float32Array;
      codes: Float32Array;
      inverseLengths: Float32Array;
      level: number;
      shape: SelectionShape;
      metadata: ReleaseMetadata;
    };
    output: Float32Array;
  };
  // Each worker keeps the tables of the active classes, which setClassTables sends once
  setClassTables: { input: { tables: ClassTable[] }; output: null };
  findTileClasses: {
    input: { rgba: Uint8Array; metadata: ReleaseMetadata };
    output: Uint8Array;
  };
  findPointClasses: {
    input: { codes: Float32Array; inverseLengths: Float32Array };
    output: Uint8Array;
  };
};

/** A task sent to a worker, numbered so its answer finds its way back. */
export type WorkerRequest = {
  [Task in keyof WorkerTasks]: {
    id: number;
    task: Task;
    input: WorkerTasks[Task]["input"];
  };
}[keyof WorkerTasks];

/** A worker's answer to a task, its output or the error it raised. */
export type WorkerResponse = { id: number; output?: unknown; error?: string };

/** A worker of the pool and the number of its tasks not yet answered. */
type PoolWorker = { worker: Worker; busy: number };

const pool: PoolWorker[] = [];
// The tasks sent and not yet answered, by their number
const waiting = new Map<
  number,
  {
    resolve: (output: unknown) => void;
    reject: (error: Error) => void;
    poolWorker: PoolWorker;
  }
>();
let nextId = 0;
// The tables of the active classes that every worker holds, which a new worker gets first
let classTables: ClassTable[] = [];

/** Return the worker with the fewest tasks, starting a new one while the pool has room and every worker is busy. */
function getIdlestWorker(): PoolWorker {
  const idlest = pool.reduce<PoolWorker | null>(
    (best, candidate) =>
      best === null || candidate.busy < best.busy ? candidate : best,
    null,
  );
  // One core stays with the page itself
  const poolSize = Math.min(
    MAX_WORKERS,
    Math.max(navigator.hardwareConcurrency - 1, 1),
  );
  if (idlest && (idlest.busy === 0 || pool.length >= poolSize)) {
    return idlest;
  }
  const poolWorker: PoolWorker = {
    worker: new Worker(new URL("./pixels.worker.ts", import.meta.url), {
      type: "module",
    }),
    busy: 0,
  };
  // Hand each answer to the task that waits for it
  poolWorker.worker.addEventListener(
    "message",
    (event: MessageEvent<WorkerResponse>) => {
      const { id, output, error } = event.data;
      const task = waiting.get(id);
      if (!task) {
        return;
      }
      waiting.delete(id);
      poolWorker.busy--;
      if (error === undefined) {
        task.resolve(output);
      } else {
        task.reject(new Error(error));
      }
    },
  );
  pool.push(poolWorker);
  sendTask(poolWorker, "setClassTables", { tables: classTables });
  return poolWorker;
}

/** Send a task to one worker, and return its answer. Each worker carries out its tasks in the order they were sent. */
function sendTask<Task extends keyof WorkerTasks>(
  poolWorker: PoolWorker,
  task: Task,
  input: WorkerTasks[Task]["input"],
  transfer: Transferable[] = [],
): Promise<WorkerTasks[Task]["output"]> {
  poolWorker.busy++;
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, {
      resolve: (output) => resolve(output as WorkerTasks[Task]["output"]),
      reject,
      poolWorker,
    });
    poolWorker.worker.postMessage({ id, task, input }, transfer);
  });
}

/** Carry out a task in a worker. The buffers in transfer move to the worker instead of being copied, and can't be used here afterwards. */
export function runInWorker<Task extends keyof WorkerTasks>(
  task: Task,
  input: WorkerTasks[Task]["input"],
  transfer: Transferable[] = [],
): Promise<WorkerTasks[Task]["output"]> {
  return sendTask(getIdlestWorker(), task, input, transfer);
}

/** Give every worker the tables of the active classes, which the tasks sent after them use. */
export function setClassTables(tables: ClassTable[]): void {
  classTables = tables;
  for (const poolWorker of pool) {
    sendTask(poolWorker, "setClassTables", { tables }).catch(() => {});
  }
}
