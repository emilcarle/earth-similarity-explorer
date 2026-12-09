import { type ClassTable, findPointClasses, findTileClasses } from "./classes";
import { findViewPixels } from "./points";
import { drawShapeMask, markSelectedPoints } from "./selection";
import { decodeCodeTile } from "./tiles";
import type { WorkerRequest, WorkerResponse } from "./workers";

// A worker of the pool in workers.ts. It carries out the tasks that workers.ts lists, and
// sends the arrays it made back without copying them.

// The tables of the active classes, which the page sends whenever they change
let classTables: ClassTable[] = [];

/** Carry out one task, and return its output with the buffers that move back to the page. */
function runTask(request: WorkerRequest): {
  output: unknown;
  transfer: Transferable[];
} {
  switch (request.task) {
    case "decodeTile": {
      const output = decodeCodeTile(request.input.png);
      return { output, transfer: [output.rgba.buffer, output.area.buffer] };
    }
    case "drawMask": {
      const { rgba, shape, bounds, metadata } = request.input;
      const output = drawShapeMask(rgba, shape, bounds, metadata);
      return { output, transfer: [output.buffer] };
    }
    case "findViewPixels": {
      const { png, view, bounds, metadata } = request.input;
      const output = findViewPixels(png, view, bounds, metadata);
      return {
        output,
        transfer: [
          output.positions.buffer,
          output.codes.buffer,
          output.inverseLengths.buffer,
        ],
      };
    }
    case "markPoints": {
      const { positions, codes, inverseLengths, level, shape, metadata } =
        request.input;
      const output = markSelectedPoints(
        positions,
        codes,
        inverseLengths,
        level,
        shape,
        metadata,
      );
      return { output, transfer: [output.buffer] };
    }
    case "setClassTables": {
      classTables = request.input.tables;
      return { output: null, transfer: [] };
    }
    case "findTileClasses": {
      const { rgba, metadata } = request.input;
      const output = findTileClasses(rgba, classTables, metadata);
      return { output, transfer: [output.buffer] };
    }
    case "findPointClasses": {
      const { codes, inverseLengths } = request.input;
      const output = findPointClasses(codes, inverseLengths, classTables);
      return { output, transfer: [output.buffer] };
    }
  }
}

self.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const { id } = event.data;
  // A task that fails answers with its error, so the page's promise fails too
  try {
    const { output, transfer } = runTask(event.data);
    self.postMessage({ id, output } satisfies WorkerResponse, { transfer });
  } catch (error) {
    self.postMessage({ id, error: String(error) } satisfies WorkerResponse);
  }
});
