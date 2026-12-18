import { Effect, Schema } from "effect";
import { describe, expect } from "vitest";
import { propTest } from "@anomaly/tear/pbt/vitest";
import { gen, property } from "@anomaly/tear/pbt";
import { InputType } from "../../src/InputType.js";
import * as Input from "../../src/Input.js";
import * as Scene from "../../src/Scene.js";
import { createTestLayer } from "../helpers.js";

class ReviewSource extends InputType("browser_source", {
  url: Schema.String,
}) {}

const oneSource = (name: string) =>
  Input.declare(ReviewSource, { name, settings: { url: "https://example.com" } });

const declarationFor = (firstIndex: number, secondIndex: number) =>
  Scene.declare({
    name: "Main",
    items: {
      first: { source: oneSource("First"), index: firstIndex },
      second: { source: oneSource("Second"), index: secondIndex },
    },
  });

const index = gen.oneOf(
  gen.int({ min: -2, max: 2 }),
  gen.constantFrom(0.5, -0.5, Number.NaN, Number.POSITIVE_INFINITY)
);

describe("Scene.sync declared indexes", () => {
  propTest(
    "rejects invalid or duplicate scene item indexes before mutating OBS, and orders valid indexes",
    property(index, index, async (firstIndex, secondIndex, cx) => {
      const validIndex = (value: number) =>
        Number.isInteger(value) && value >= 0;
      const declaration = declarationFor(firstIndex, secondIndex);
      const { layer, calls, snapshot } = createTestLayer();
      const before = snapshot();
      const result = await Effect.runPromise(
        Effect.result(Scene.sync(declaration)).pipe(Effect.provide(layer))
      );

      if (!validIndex(firstIndex) || !validIndex(secondIndex)) {
        cx.collect("invalid-index");
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "InvalidDeclarationError" },
        });
        expect(snapshot()).toEqual(before);
        expect(calls).toEqual([]);
        return;
      }

      if (firstIndex === secondIndex) {
        cx.collect("duplicate-index");
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "InvalidDeclarationError" },
        });
        expect(snapshot()).toEqual(before);
        expect(calls).toEqual([]);
        return;
      }

      cx.collect("valid-index");
      expect(result._tag).toBe("Success");
      const scene = snapshot().scenes.find((candidate) => candidate.name === "Main");
      expect(scene).toBeDefined();
      const ordered = [...scene!.items]
        .sort((a, b) => a.index - b.index)
        .map((item) => item.sourceName);
      const expected = [
        { index: firstIndex, name: "First" },
        { index: secondIndex, name: "Second" },
      ]
        .sort((a, b) => a.index - b.index)
        .map((item) => item.name);
      expect(ordered).toEqual(expected);
      expect(scene!.items).toHaveLength(2);
      expect(scene!.items.every((item) => item.privateSettings.SCENEIFY !== undefined)).toBe(true);
    })
      .example([0, 1])
      .example([-1, 0])
      .example([1, 1])
  );
});
