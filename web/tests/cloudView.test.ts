import { expect, test } from "vitest";
import { placeLabels } from "../src/cloudView";

test("a label that would cover a placed one moves up or down by whole rows until it is free", () => {
  const shifts = placeLabels(
    [
      { x: 0, y: 100, width: 80 },
      { x: 10, y: 105, width: 80 },
      { x: 20, y: 98, width: 80 },
      { x: 200, y: 100, width: 80 },
    ],
    20,
  );

  expect(shifts).toEqual([0, 20, -20, 0]);
});
