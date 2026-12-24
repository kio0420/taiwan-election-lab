import { describe, expect, it } from "vitest";
import type { Shapes } from "./MapView";
import { compose, dissolve } from "./shapes";

const box = (x: number, y: number, w = 1, h = 1) => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
  [x, y],
];
/** 3×3 方格的每一格 */
const cells = [0, 1, 2].flatMap((x) => [0, 1, 2].map((y) => [box(x, y)]));

describe("合併圖形", () => {
  it("去掉共用界線，和原本的方向無關", () => {
    for (const second of [box(1, 0), box(1, 0).reverse()]) {
      const [polygon, ...rest] = dissolve([[box(0, 0)], [second]]);
      expect(rest).toEqual([]);
      expect(polygon).toHaveLength(1);
      expect(polygon?.[0]).toHaveLength(7);
    }
  });
  it("圍出來的空洞放進外圈", () => {
    const [polygon, ...rest] = dissolve(cells.filter((_, i) => i !== 4));
    expect(rest).toEqual([]);
    expect(polygon).toHaveLength(2);
  });
  it("空洞被填滿後消失", () => {
    const ring = [box(0, 0, 3, 3), box(1, 1)];
    expect(dissolve([ring, [box(1, 1)]])).toEqual([[expect.any(Array)]]);
  });
  it("不相連的保持分開", () => {
    expect(dissolve([[box(0, 0)], [box(5, 5)]])).toHaveLength(2);
  });
});

it("依當年的組成畫出村里，重疊的畫在上層", () => {
  const layer: Shapes = {
    type: "FeatureCollection",
    features: ["a", "b", "c", "over"].map((code, x) => ({
      type: "Feature",
      properties: { code, c: [x, 0] },
      geometry: { type: "MultiPolygon", coordinates: [[box(x, 0)]] },
    })),
  };
  const found = compose(layer, ["over", "old", "gone", "c", "missing"], {
    noShape: ["gone"],
    shapes: { old: ["a", "b"] },
  });
  expect(found.map((f) => f.properties.code)).toEqual(["old", "c", "over"]);
  expect(found[0]?.geometry.coordinates).toHaveLength(1);
});
