import { drawShapeMask, findSelectedPixels } from "./points";
import { decodeCodeTile } from "./tiles";
import type { WorkerRequest, WorkerResponse } from "./workers";

// A worker of the pool in workers.ts. It decodes code tiles, draws their selection masks
// and finds their selected pixels, and sends the arrays it made back without copying them.

/** Carry out one task, and return its output with the buffers that move back to the page. */
function runTask(request: WorkerRequest): {
  output: unknown;
  transfer: Transferable[];
} {
  if (request.task === "decodeTile") {
    const output = decodeCodeTile(request.input.png);
    return {
      output,
      transfer: [output.rgba.buffer, output.area.buffer] as ArrayBuffer[],
    };
  }
  if (request.task === "drawMask") {
    // The tile's pixels in the selection
    const { png, area, shape, bounds, metadata } = request.input;
    const output = drawShapeMask(png, shape, bounds, metadata);
    // Keep only the pixels of the area
    for (let pixel = 0; pixel < output.length; pixel++) {
      if (area[pixel] === 0) {
        output[pixel] = 0;
      }
    }
    return { output, transfer: [output.buffer as ArrayBuffer] };
  }
  const { png, shape, marks, bounds, metadata } = request.input;
  const output = findSelectedPixels(png, shape, marks, bounds, metadata);
  return {
    output,
    transfer: [
      output.positions.buffer,
      output.codes.buffer,
      output.inverseLengths.buffer,
      output.selected.buffer,
    ] as ArrayBuffer[],
  };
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
