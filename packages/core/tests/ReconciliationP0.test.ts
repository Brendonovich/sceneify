import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { describe, expect } from "vitest";
import { FilterType } from "../src/FilterType.js";
import * as Input from "../src/Input.js";
import { InputType } from "../src/InputType.js";
import * as Scene from "../src/Scene.js";
import { Sceneify } from "../src/Sceneify.js";
import { createTestLayer } from "./helpers.js";

class BrowserSource extends InputType("browser_source", {
  url: Schema.String,
}) {}

class ColorSource extends InputType("color_source_v3", {
  color: Schema.Number,
}) {}

class ColorCorrection extends FilterType("color_filter_v2", {
  brightness: Schema.Number,
}) {}

class CropFilter extends FilterType("crop_filter", {
  failure: Schema.Number,
}) {}

const owned = { SCENEIFY: {} };

const singleItemScene = (source: Input.Declaration<any, any>, name = "Main") =>
  Scene.declare({
    name,
    items: { source: { source } },
  });

const mutationCalls = (calls: ReadonlyArray<{ requestType: string }>) =>
  calls.filter((call) => /^(Create|Set|Remove)/.test(call.requestType));

describe("P0 reconciliation", () => {
  it.effect(
    "propagates generic CreateInput failures without poisoning the registry or issuing undefined-ID requests",
    () => {
      const input = Input.declare(BrowserSource, { name: "Browser" });
      const declaration = singleItemScene(input);
      const { layer, calls } = createTestLayer({
        failures: [
          {
            requestType: "CreateInput",
            message: "generic create failure",
          },
        ],
      });

      return Effect.gen(function* () {
        const result = yield* Effect.result(Scene.sync(declaration));
        const sceneify = yield* Sceneify;

        expect(result).toMatchObject({
          _tag: "Failure",
          failure: {
            _tag: "OBSError",
            message: expect.stringContaining("generic create failure"),
          },
        });
        expect(yield* sceneify.hasInput("Browser")).toBe(false);
        expect(
          calls.filter(
            (call) =>
              "sceneItemId" in (call.requestData ?? {}) &&
              call.requestData?.sceneItemId === undefined
          )
        ).toEqual([]);
      }).pipe(Effect.provide(layer));
    }
  );

  it.effect("rejects an existing input with the wrong kind", () => {
    const declaration = singleItemScene(
      Input.declare(BrowserSource, { name: "Browser" })
    );
    const { layer } = createTestLayer({
      scenes: [{ name: "Main", privateSettings: owned }],
      inputs: [
        {
          name: "Browser",
          kind: "color_source_v3",
          privateSettings: owned,
        },
      ],
    });

    return Effect.gen(function* () {
      const result = yield* Effect.result(Scene.sync(declaration));
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: {
          _tag: "NameConflictError",
          name: "Browser",
          expectedKind: "browser_source",
          actualKind: "color_source_v3",
        },
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect("rejects an unowned existing input without mutating OBS", () => {
    const declaration = singleItemScene(
      Input.declare(BrowserSource, {
        name: "Browser",
        settings: { url: "https://new.example" },
      })
    );
    const { layer, calls, snapshot } = createTestLayer({
      scenes: [{ name: "Main", privateSettings: owned }],
      inputs: [
        {
          name: "Browser",
          kind: "browser_source",
          settings: { url: "https://manual.example" },
        },
      ],
    });
    const before = snapshot();

    return Effect.gen(function* () {
      const result = yield* Effect.result(Scene.sync(declaration));
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "NameConflictError", name: "Browser" },
      });
      expect(snapshot()).toEqual(before);
      expect(mutationCalls(calls)).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "preserves manual stale items while removing Sceneify-owned stale items",
    () => {
      const declaration = Scene.declare({ name: "Main", items: {} });
      const { layer, calls, snapshot } = createTestLayer({
        inputs: [
          { name: "Manual", kind: "browser_source" },
          { name: "Owned", kind: "browser_source", privateSettings: owned },
        ],
        scenes: [
          {
            name: "Main",
            privateSettings: owned,
            items: [
              { id: 10, sourceName: "Manual" },
              {
                id: 11,
                sourceName: "Owned",
                privateSettings: { SCENEIFY: { key: "old" } },
              },
            ],
          },
        ],
      });

      return Effect.gen(function* () {
        yield* Scene.sync(declaration);
        expect(snapshot().scenes[0]?.items.map((item) => item.id)).toEqual([
          10,
        ]);
        expect(
          calls.filter((call) => call.requestType === "RemoveSceneItem")
        ).toEqual([
          {
            requestType: "RemoveSceneItem",
            requestData: { sceneName: "Main", sceneItemId: 11 },
          },
        ]);
      }).pipe(Effect.provide(layer));
    }
  );

  it.effect("does not adopt an unmarked same-source scene item", () => {
    const input = Input.declare(BrowserSource, { name: "Browser" });
    const declaration = singleItemScene(input);
    const { layer, snapshot } = createTestLayer({
      inputs: [
        { name: "Browser", kind: "browser_source", privateSettings: owned },
      ],
      scenes: [
        {
          name: "Main",
          privateSettings: owned,
          items: [{ id: 10, sourceName: "Browser" }],
        },
      ],
    });

    return Effect.gen(function* () {
      const scene = yield* Scene.sync(declaration);

      expect(scene.item("source").id).not.toBe(10);
      expect(snapshot().scenes[0]?.items).toMatchObject([
        { id: 10, privateSettings: {} },
        { privateSettings: { SCENEIFY: { key: "source" } } },
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("reconciles input filters idempotently", () => {
    const input = Input.declare(BrowserSource, {
      name: "Browser",
      filters: {
        keep: {
          type: ColorCorrection,
          name: "Keep",
          settings: { brightness: 0.75 },
          enabled: false,
        },
        added: {
          type: CropFilter,
          name: "Added",
          settings: { failure: 12 },
        },
      },
    });
    const declaration = singleItemScene(input);
    const { layer, calls, snapshot } = createTestLayer({
      inputs: [
        {
          name: "Browser",
          kind: "browser_source",
          privateSettings: {
            SCENEIFY: {
              filters: [
                { key: "keep", name: "Keep" },
                { key: "stale", name: "Stale" },
              ],
            },
          },
          filters: [
            {
              name: "Keep",
              kind: "color_filter_v2",
              settings: { brightness: 0 },
            },
            { name: "Stale", kind: "crop_filter" },
          ],
        },
      ],
      scenes: [{ name: "Main", privateSettings: owned }],
    });

    return Effect.gen(function* () {
      yield* Scene.sync(declaration);
      yield* Scene.sync(declaration);

      expect(snapshot().inputs[0]?.filters).toMatchObject([
        { name: "Keep", settings: { brightness: 0.75 }, enabled: false },
        { name: "Added", settings: { failure: 12 }, enabled: true },
      ]);
      expect(
        calls.filter((call) => call.requestType === "CreateSourceFilter")
      ).toHaveLength(1);
      expect(
        calls.filter((call) => call.requestType === "RemoveSourceFilter")
      ).toEqual([
        {
          requestType: "RemoveSourceFilter",
          requestData: { sourceName: "Browser", filterName: "Stale" },
        },
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("reconciles scene filters idempotently", () => {
    const declaration = Scene.declare({
      name: "Main",
      items: {},
      filters: {
        keep: {
          type: ColorCorrection,
          name: "Keep",
          settings: { brightness: 0.5 },
        },
        added: { type: CropFilter, name: "Added" },
      },
    });
    const { layer, calls, snapshot } = createTestLayer({
      scenes: [
        {
          name: "Main",
          privateSettings: {
            SCENEIFY: {
              filters: [
                { key: "keep", name: "Keep" },
                { key: "stale", name: "Stale" },
              ],
            },
          },
          filters: [
            { name: "Keep", kind: "color_filter_v2" },
            { name: "Stale", kind: "crop_filter" },
          ],
        },
      ],
    });

    return Effect.gen(function* () {
      yield* Scene.sync(declaration);
      yield* Scene.sync(declaration);

      expect(
        snapshot().scenes[0]?.filters.map((filter) => filter.name)
      ).toEqual(["Keep", "Added"]);
      expect(
        calls.filter((call) => call.requestType === "CreateSourceFilter")
      ).toHaveLength(1);
      expect(
        calls.filter((call) => call.requestType === "RemoveSourceFilter")
      ).toHaveLength(1);
      expect(snapshot().scenes[0]?.privateSettings).toMatchObject({
        SCENEIFY: {
          filters: [
            { key: "keep", name: "Keep" },
            { key: "added", name: "Added" },
          ],
        },
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect("applies scene-item indexes and keeps them stable", () => {
    const first = Input.declare(BrowserSource, { name: "First" });
    const second = Input.declare(ColorSource, { name: "Second" });
    const declaration = Scene.declare({
      name: "Main",
      items: {
        first: { source: first, index: 1 },
        second: { source: second, index: 0 },
      },
    });
    const { layer, snapshot } = createTestLayer();

    return Effect.gen(function* () {
      const initial = yield* Scene.sync(declaration);
      const ids = {
        first: initial.item("first").id,
        second: initial.item("second").id,
      };
      const again = yield* Scene.sync(declaration);

      expect(
        snapshot().scenes[0]?.items.map((item) => item.sourceName)
      ).toEqual(["Second", "First"]);
      expect(again.item("first").id).toBe(ids.first);
      expect(again.item("second").id).toBe(ids.second);
    }).pipe(Effect.provide(layer));
  });

  it.effect("applies declarative indexes to input and scene filters", () => {
    const input = Input.declare(BrowserSource, {
      name: "Browser",
      filters: {
        color: { type: ColorCorrection, name: "Input Color", index: 1 },
        crop: { type: CropFilter, name: "Input Crop", index: 0 },
      },
    });
    const declaration = Scene.declare({
      name: "Main",
      items: { browser: { source: input } },
      filters: {
        color: { type: ColorCorrection, name: "Scene Color", index: 1 },
        crop: { type: CropFilter, name: "Scene Crop", index: 0 },
      },
    });
    const { layer, snapshot } = createTestLayer();

    return Effect.gen(function* () {
      yield* Scene.sync(declaration);
      yield* Scene.sync(declaration);

      expect(
        snapshot().inputs[0]?.filters.map((filter) => filter.name)
      ).toEqual(["Input Crop", "Input Color"]);
      expect(
        snapshot().scenes[0]?.filters.map((filter) => filter.name)
      ).toEqual(["Scene Crop", "Scene Color"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "maps duplicate same-source declarations to distinct stable scene-item IDs",
    () => {
      const source = Input.declare(BrowserSource, { name: "Browser" });
      const declaration = Scene.declare({
        name: "Main",
        items: {
          first: { source },
          second: { source },
        },
      });
      const { layer, calls } = createTestLayer();

      return Effect.gen(function* () {
        const initial = yield* Scene.sync(declaration);
        const initialIds = [
          initial.item("first").id,
          initial.item("second").id,
        ];
        const again = yield* Scene.sync(declaration);

        expect(new Set(initialIds).size).toBe(2);
        expect([again.item("first").id, again.item("second").id]).toEqual(
          initialIds
        );
        expect(
          calls.filter((call) => call.requestType === "CreateInput")
        ).toHaveLength(1);
        expect(
          calls.filter((call) => call.requestType === "CreateSceneItem")
        ).toHaveLength(1);
      }).pipe(Effect.provide(layer));
    }
  );

  it.live("serializes concurrent syncs so they create one input", () => {
    const declaration = singleItemScene(
      Input.declare(BrowserSource, { name: "Browser" })
    );
    const { layer, calls, snapshot } = createTestLayer({ requestDelayMs: 2 });

    return Effect.gen(function* () {
      yield* Effect.all([Scene.sync(declaration), Scene.sync(declaration)], {
        concurrency: "unbounded",
      });

      expect(snapshot().inputs.map((input) => input.name)).toEqual(["Browser"]);
      expect(
        calls.filter((call) => call.requestType === "CreateInput")
      ).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "retries a failed sync without duplicating resources created before the failure response",
    () => {
      const declaration = singleItemScene(
        Input.declare(BrowserSource, { name: "Browser" })
      );
      const { layer, calls, snapshot } = createTestLayer({
        failures: [
          {
            requestType: "CreateInput",
            phase: "after",
            message: "response lost after create",
          },
        ],
      });

      return Effect.gen(function* () {
        const failed = yield* Effect.result(Scene.sync(declaration));
        expect(failed).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "OBSError" },
        });

        const retried = yield* Effect.result(Scene.sync(declaration));
        expect(retried._tag).toBe("Success");
        expect(snapshot().scenes).toHaveLength(1);
        expect(snapshot().inputs).toHaveLength(1);
        expect(snapshot().scenes[0]?.items).toHaveLength(1);
        expect(
          calls.filter((call) => call.requestType === "CreateInput")
        ).toHaveLength(1);
      }).pipe(Effect.provide(layer));
    }
  );

  it.effect("recovers a scene after its create response is lost", () => {
    const declaration = Scene.declare({ name: "Main", items: {} });
    const { layer, calls, snapshot } = createTestLayer({
      failures: [
        {
          requestType: "CreateScene",
          phase: "after",
          message: "scene response lost",
        },
      ],
    });

    return Effect.gen(function* () {
      expect((yield* Effect.result(Scene.sync(declaration)))._tag).toBe("Failure");
      expect((yield* Effect.result(Scene.sync(declaration)))._tag).toBe(
        "Success"
      );
      expect(snapshot().scenes).toHaveLength(1);
      expect(snapshot().scenes[0]?.privateSettings).toEqual(owned);
      expect(
        calls.filter((call) => call.requestType === "CreateScene")
      ).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("recovers a filter after its create response is lost", () => {
    const input = Input.declare(BrowserSource, {
      name: "Browser",
      filters: {
        color: { type: ColorCorrection, name: "Color" },
      },
    });
    const declaration = singleItemScene(input);
    const { layer, calls, snapshot } = createTestLayer({
      failures: [
        {
          requestType: "CreateSourceFilter",
          phase: "after",
          message: "filter response lost",
        },
      ],
    });

    return Effect.gen(function* () {
      expect((yield* Effect.result(Scene.sync(declaration)))._tag).toBe("Failure");
      expect((yield* Effect.result(Scene.sync(declaration)))._tag).toBe(
        "Success"
      );
      expect(snapshot().inputs[0]?.filters).toHaveLength(1);
      expect(snapshot().scenes[0]?.items).toHaveLength(1);
      expect(
        calls.filter((call) => call.requestType === "CreateSourceFilter")
      ).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("recovers a scene item after its create response is lost", () => {
    const input = Input.declare(BrowserSource, { name: "Browser" });
    const declaration = singleItemScene(input);
    const { layer, calls, snapshot } = createTestLayer({
      inputs: [
        {
          name: "Browser",
          kind: "browser_source",
          privateSettings: owned,
        },
      ],
      scenes: [
        {
          name: "Main",
          privateSettings: owned,
          items: [{ id: 5, sourceName: "Browser" }],
        },
      ],
      failures: [
        {
          requestType: "CreateSceneItem",
          phase: "after",
          message: "item response lost",
        },
      ],
    });

    return Effect.gen(function* () {
      expect((yield* Effect.result(Scene.sync(declaration)))._tag).toBe("Failure");
      expect((yield* Effect.result(Scene.sync(declaration)))._tag).toBe(
        "Success"
      );
      expect(snapshot().scenes[0]?.items).toHaveLength(2);
      expect(snapshot().scenes[0]?.items[0]?.privateSettings).toEqual({});
      expect(snapshot().scenes[0]?.items[1]?.privateSettings).toEqual({
        SCENEIFY: { key: "source" },
      });
      expect(
        calls.filter((call) => call.requestType === "CreateSceneItem")
      ).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("does not transfer an owned filter key to a manual filter", () => {
    const input = Input.declare(BrowserSource, {
      name: "Browser",
      filters: {
        color: { type: ColorCorrection, name: "Manual" },
      },
    });
    const declaration = singleItemScene(input);
    const { layer, snapshot } = createTestLayer({
      inputs: [
        {
          name: "Browser",
          kind: "browser_source",
          privateSettings: {
            SCENEIFY: {
              filters: [{ key: "color", name: "Old" }],
            },
          },
          filters: [
            { name: "Old", kind: "color_filter_v2" },
            { name: "Manual", kind: "color_filter_v2" },
          ],
        },
      ],
      scenes: [{ name: "Main", privateSettings: owned }],
    });

    return Effect.gen(function* () {
      const result = yield* Effect.result(Scene.sync(declaration));
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "NameConflictError", name: "Browser/Manual" },
      });
      expect(
        snapshot().inputs[0]?.filters.map((filter) => filter.name)
      ).toEqual(["Old", "Manual"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("replaces an owned filter when its name changes", () => {
    const input = Input.declare(BrowserSource, {
      name: "Browser",
      filters: {
        color: { type: ColorCorrection, name: "New" },
      },
    });
    const declaration = singleItemScene(input);
    const { layer, calls, snapshot } = createTestLayer({
      inputs: [
        {
          name: "Browser",
          kind: "browser_source",
          privateSettings: {
            SCENEIFY: {
              filters: [{ key: "color", name: "Old" }],
            },
          },
          filters: [{ name: "Old", kind: "color_filter_v2" }],
        },
      ],
      scenes: [{ name: "Main", privateSettings: owned }],
      failures: [
        {
          requestType: "RemoveSourceFilter",
          message: "stale filter removal failed",
        },
      ],
    });

    return Effect.gen(function* () {
      expect((yield* Effect.result(Scene.sync(declaration)))._tag).toBe("Failure");
      yield* Scene.sync(declaration);
      expect(
        snapshot().inputs[0]?.filters.map((filter) => filter.name)
      ).toEqual(["New"]);
      expect(snapshot().inputs[0]?.privateSettings).toMatchObject({
        SCENEIFY: {
          filters: [{ key: "color", name: "New" }],
        },
      });
      expect(
        calls.filter((call) => call.requestType === "CreateSourceFilter")
      ).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });
});
