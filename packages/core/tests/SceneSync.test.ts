import { it } from "@effect/vitest";
import { Context, Effect, Layer, Schema } from "effect";
import { describe, expect, expectTypeOf } from "vitest";
import { FilterType } from "../src/FilterType.js";
import * as Input from "../src/Input.js";
import { InputType } from "../src/InputType.js";
import * as Scene from "../src/Scene.js";
import { Sceneify } from "../src/Sceneify.js";
import { createTestLayer } from "./helpers.js";

class BrowserSource extends InputType("browser_source", {
  url: Schema.String,
  width: Schema.Number,
  height: Schema.Number,
}) {}

class ColorSource extends InputType("color_source_v3", {
  color: Schema.Number,
}) {}

class ColorCorrection extends FilterType("color_filter_v2", {
  brightness: Schema.Number,
}) {}

class Crop extends FilterType("crop_filter", {
  failure: Schema.Number,
}) {}

const owned = { SCENEIFY: {} } as const;

const browser = (
  name = "Browser",
  options: Omit<
    Parameters<typeof Input.declare<typeof BrowserSource>>[1],
    "name"
  > = {}
) => Input.declare(BrowserSource, { name, ...options });

const oneItem = (
  source: Input.Declaration<any, any>,
  name = "Main",
  item: Record<string, unknown> = {}
) =>
  Scene.declare({
    name,
    items: { browser: { source, ...item } },
  });

const mutations = (
  calls: ReadonlyArray<{ requestType: string; requestData?: unknown }>
) =>
  calls.filter(({ requestType }) => /^(Create|Set|Remove)/.test(requestType));

const mutationTypes = (
  calls: ReadonlyArray<{ requestType: string; requestData?: unknown }>
) => mutations(calls).map(({ requestType }) => requestType);

const errorTag = <A, E>(
  result:
    | { readonly _tag: "Failure"; readonly failure: E }
    | {
        readonly _tag: "Success";
        readonly success: A;
      }
) =>
  result._tag === "Failure" ? (result.failure as { _tag: string })._tag : "Success";

describe("Scene sync black-box reconciliation", () => {
  describe("declaration validation", () => {
    for (const [label, index] of [
      ["negative", -1],
      ["fractional", 0.5],
    ] as const) {
      it.effect(`rejects a ${label} scene item index before mutation`, () => {
        const declaration = oneItem(browser(), "Main", { index });
        const { layer, calls, snapshot } = createTestLayer();
        const before = snapshot();

        return Effect.gen(function* () {
          const result = yield* Effect.result(Scene.sync(declaration));
          expect(result).toMatchObject({
            _tag: "Failure",
            failure: {
              _tag: "InvalidDeclarationError",
              message: `Scene item "browser" index must be a non-negative integer`,
            },
          });
          expect(snapshot()).toBe(before);
          expect(calls).toEqual([]);
        }).pipe(Effect.provide(layer));
      });
    }

    it.effect("rejects duplicate scene item indexes before mutation", () => {
      const first = browser("First");
      const second = browser("Second");
      const declaration = Scene.declare({
        name: "Main",
        items: {
          first: { source: first, index: 0 },
          second: { source: second, index: 0 },
        },
      });
      const { layer, calls, snapshot } = createTestLayer();
      const before = snapshot();

      return Effect.gen(function* () {
        const result = yield* Effect.result(Scene.sync(declaration));
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: {
            _tag: "InvalidDeclarationError",
            message: 'Scene "Main" contains duplicate indexes',
          },
        });
        expect(snapshot()).toBe(before);
        expect(calls).toEqual([]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("rejects negative filter indexes before mutation", () => {
      const declaration = oneItem(
        browser("Browser", {
          filters: {
            color: { type: ColorCorrection, name: "Color", index: -1 },
          },
        })
      );
      const { layer, calls, snapshot } = createTestLayer();
      const before = snapshot();

      return Effect.gen(function* () {
        const result = yield* Effect.result(Scene.sync(declaration));
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: {
            _tag: "InvalidDeclarationError",
            message:
              'Filter "color" on "Browser" index must be a non-negative integer',
          },
        });
        expect(snapshot()).toBe(before);
        expect(mutations(calls)).toEqual([]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("rejects duplicate filter indexes before mutation", () => {
      const declaration = Scene.declare({
        name: "Main",
        items: {},
        filters: {
          color: { type: ColorCorrection, name: "Color", index: 0 },
          crop: { type: Crop, name: "Crop", index: 0 },
        },
      });
      const { layer, calls, snapshot } = createTestLayer();
      const before = snapshot();

      return Effect.gen(function* () {
        const result = yield* Effect.result(Scene.sync(declaration));
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: {
            _tag: "InvalidDeclarationError",
            message: 'Filters on "Main" contains duplicate indexes',
          },
        });
        expect(snapshot()).toBe(before);
        expect(mutations(calls)).toEqual([]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("rejects duplicate filter names before mutation", () => {
      const declaration = oneItem(
        browser("Browser", {
          filters: {
            first: { type: ColorCorrection, name: "Duplicate" },
            second: { type: Crop, name: "Duplicate" },
          },
        })
      );
      const { layer, calls, snapshot } = createTestLayer();
      const before = snapshot();

      return Effect.gen(function* () {
        const result = yield* Effect.result(Scene.sync(declaration));
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: {
            _tag: "InvalidDeclarationError",
            message: 'Source "Browser" contains duplicate filter names',
          },
        });
        expect(snapshot()).toBe(before);
        expect(mutations(calls)).toEqual([]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("rejects distinct declarations for the same input name", () => {
      const declaration = Scene.declare({
        name: "Main",
        items: {
          first: { source: browser("Shared", { settings: { url: "first" } }) },
          second: {
            source: browser("Shared", { settings: { url: "second" } }),
          },
        },
      });
      const { layer, calls } = createTestLayer();

      return Effect.gen(function* () {
        const result = yield* Effect.result(Scene.sync(declaration));
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: {
            _tag: "InvalidDeclarationError",
            message: 'Input "Shared" has multiple declarations',
          },
        });
        expect(calls).toEqual([]);
      }).pipe(Effect.provide(layer));
    });

    it.effect(
      "reports kind conflicts between duplicate input declarations",
      () => {
        const declaration = Scene.declare({
          name: "Main",
          items: {
            browser: { source: browser("Shared") },
            color: { source: Input.declare(ColorSource, { name: "Shared" }) },
          },
        });
        const { layer, calls } = createTestLayer();

        return Effect.gen(function* () {
          const result = yield* Effect.result(Scene.sync(declaration));
          expect(result).toMatchObject({
            _tag: "Failure",
            failure: {
              _tag: "NameConflictError",
              name: "Shared",
              expectedKind: "browser_source",
              actualKind: "color_source_v3",
            },
          });
          expect(calls).toEqual([]);
        }).pipe(Effect.provide(layer));
      }
    );
  });

  describe("scene ownership and inputs", () => {
    it.effect(
      "creates owned scene and input metadata in mutation order",
      () => {
        const declaration = oneItem(
          browser("Browser", { settings: { url: "https://example.test" } })
        );
        const { layer, calls, snapshot } = createTestLayer();

        return Effect.gen(function* () {
          yield* Scene.sync(declaration);

          expect(snapshot()).toMatchObject({
            scenes: [
              {
                name: "Main",
                privateSettings: owned,
                items: [
                  {
                    sourceName: "Browser",
                    privateSettings: { SCENEIFY: { key: "browser" } },
                  },
                ],
              },
            ],
            inputs: [
              {
                name: "Browser",
                kind: "browser_source",
                settings: { url: "https://example.test" },
                privateSettings: owned,
              },
            ],
          });
          expect(mutationTypes(calls)).toEqual([
            "CreateScene",
            "SetSourcePrivateSettings",
            "SetSourcePrivateSettings",
            "CreateInput",
            "SetSourcePrivateSettings",
            "SetSceneItemPrivateSettings",
            "SetSourcePrivateSettings",
            "SetSceneItemEnabled",
            "SetSceneItemLocked",
          ]);
        }).pipe(Effect.provide(layer));
      }
    );

    it.effect("batches resource creation with ownership metadata", () => {
      const source = browser("Browser", {
        filters: {
          color: {
            type: ColorCorrection,
            name: "Input Color",
            settings: { brightness: 0.25 },
          },
        },
      });
      const declaration = Scene.declare({
        name: "Main",
        items: { browser: { source } },
        filters: {
          crop: {
            type: Crop,
            name: "Scene Crop",
            settings: { failure: 12 },
          },
        },
      });
      const { layer, calls, snapshot } = createTestLayer();

      return Effect.gen(function* () {
        yield* Scene.sync(declaration);
        const groups = new Map<number, string[]>();
        for (const call of calls) {
          if (call.batch === undefined) continue;
          const group = groups.get(call.batch) ?? [];
          group.push(call.requestType);
          groups.set(call.batch, group);
        }
        expect([...groups.values()]).toEqual([
          ["CreateScene", "SetSourcePrivateSettings"],
          ["CreateSourceFilter", "SetSourcePrivateSettings"],
          [
            "CreateInput",
            "SetSourcePrivateSettings",
            "SetSceneItemPrivateSettings",
          ],
          ["CreateSourceFilter", "SetSourcePrivateSettings"],
        ]);
        const item = snapshot().scenes[0]?.items[0];
        const metadataCall = calls.find(
          ({ requestType }) =>
            requestType === "SetSceneItemPrivateSettings"
        );
        expect(metadataCall?.batch).toBeDefined();
        expect(metadataCall?.requestData).toMatchObject({
          sceneName: "Main",
          sceneItemId: item?.id,
          sceneItemSettings: { SCENEIFY: { key: "browser" } },
        });
      }).pipe(Effect.provide(layer));
    });

    it.effect("reuses an owned scene and preserves unrelated metadata", () => {
      const declaration = Scene.declare({ name: "Main", items: {} });
      const { layer, calls, snapshot } = createTestLayer({
        scenes: [
          {
            name: "Main",
            privateSettings: { custom: "keep", SCENEIFY: {} },
          },
        ],
      });

      return Effect.gen(function* () {
        yield* Scene.sync(declaration);
        expect(snapshot().scenes[0]?.privateSettings).toEqual({
          custom: "keep",
          SCENEIFY: {},
        });
        expect(mutationTypes(calls)).toEqual([
          "SetSourcePrivateSettings",
        ]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("rejects an unowned scene without changing it", () => {
      const declaration = Scene.declare({ name: "Main", items: {} });
      const { layer, calls, snapshot } = createTestLayer({
        scenes: [{ name: "Main", privateSettings: { custom: true } }],
      });
      const before = snapshot();

      return Effect.gen(function* () {
        const result = yield* Effect.result(Scene.sync(declaration));
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "NameConflictError", name: "Main" },
        });
        expect(snapshot()).toBe(before);
        expect(mutations(calls)).toEqual([]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("reuses an owned input and overlays declared settings", () => {
      const declaration = oneItem(
        browser("Browser", { settings: { url: "new", width: 1920 } })
      );
      const { layer, calls, snapshot } = createTestLayer({
        inputs: [
          {
            name: "Browser",
            kind: "browser_source",
            settings: { url: "old", height: 1080 },
            privateSettings: owned,
          },
        ],
        scenes: [{ name: "Main", privateSettings: owned }],
      });

      return Effect.gen(function* () {
        yield* Scene.sync(declaration);
        expect(snapshot().inputs[0]?.settings).toEqual({
          url: "new",
          width: 1920,
          height: 1080,
        });
        expect(mutationTypes(calls)).toEqual([
          "SetSourcePrivateSettings",
          "SetInputSettings",
          "SetSourcePrivateSettings",
          "CreateSceneItem",
          "SetSceneItemPrivateSettings",
          "SetSceneItemEnabled",
          "SetSceneItemLocked",
        ]);
      }).pipe(Effect.provide(layer));
    });

    it.effect(
      "creates one input for repeated references to one declaration",
      () => {
        const source = browser("Shared");
        const declaration = Scene.declare({
          name: "Main",
          items: { first: { source }, second: { source } },
        });
        const { layer, calls, snapshot } = createTestLayer();

        return Effect.gen(function* () {
          yield* Scene.sync(declaration);
          expect(snapshot().inputs.map(({ name }) => name)).toEqual(["Shared"]);
          expect(snapshot().scenes[0]?.items).toHaveLength(2);
          expect(
            calls.filter(({ requestType }) => requestType === "CreateInput")
          ).toHaveLength(1);
        }).pipe(Effect.provide(layer));
      }
    );

    for (const conflict of [
      {
        label: "wrong-kind",
        seed: {
          name: "Browser",
          kind: "color_source_v3",
          privateSettings: owned,
        },
        expected: {
          _tag: "NameConflictError",
          name: "Browser",
          expectedKind: "browser_source",
          actualKind: "color_source_v3",
        },
      },
      {
        label: "unowned",
        seed: { name: "Browser", kind: "browser_source" },
        expected: { _tag: "NameConflictError", name: "Browser" },
      },
    ] as const) {
      it.effect(
        `rejects a ${conflict.label} existing input without mutation`,
        () => {
          const { layer, calls, snapshot } = createTestLayer({
            inputs: [conflict.seed],
            scenes: [{ name: "Main", privateSettings: owned }],
          });
          const before = snapshot();

          return Effect.gen(function* () {
            const result = yield* Effect.result(Scene.sync(oneItem(browser())));
            expect(result).toMatchObject({
              _tag: "Failure",
              failure: conflict.expected,
            });
            expect(snapshot()).toBe(before);
            expect(mutations(calls)).toEqual([]);
          }).pipe(Effect.provide(layer));
        }
      );
    }
  });

  describe("input and scene filters", () => {
    it.effect("creates and configures input and scene filters", () => {
      const source = browser("Browser", {
        filters: {
          inputColor: {
            type: ColorCorrection,
            name: "Input Color",
            settings: { brightness: 0.25 },
            enabled: false,
          },
        },
      });
      const declaration = Scene.declare({
        name: "Main",
        items: { browser: { source } },
        filters: {
          sceneCrop: {
            type: Crop,
            name: "Scene Crop",
            settings: { failure: 12 },
            enabled: false,
          },
        },
      });
      const { layer, calls, snapshot } = createTestLayer();

      return Effect.gen(function* () {
        yield* Scene.sync(declaration);
        expect(snapshot().inputs[0]?.filters).toMatchObject([
          {
            name: "Input Color",
            kind: "color_filter_v2",
            settings: { brightness: 0.25 },
            enabled: false,
          },
        ]);
        expect(snapshot().scenes[0]?.filters).toMatchObject([
          {
            name: "Scene Crop",
            kind: "crop_filter",
            settings: { failure: 12 },
            enabled: false,
          },
        ]);
        expect(
          calls
            .filter(({ requestType }) => requestType === "CreateSourceFilter")
            .map(({ requestData }) => requestData)
        ).toEqual([
          {
            sourceName: "Main",
            filterName: "Scene Crop",
            filterKind: "crop_filter",
            filterSettings: { failure: 12 },
          },
          {
            sourceName: "Browser",
            filterName: "Input Color",
            filterKind: "color_filter_v2",
            filterSettings: { brightness: 0.25 },
          },
        ]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("rejects owned filters whose kind differs", () => {
      const declaration = oneItem(
        browser("Browser", {
          filters: { color: { type: ColorCorrection, name: "Color" } },
        })
      );
      const { layer, calls, snapshot } = createTestLayer({
        inputs: [
          {
            name: "Browser",
            kind: "browser_source",
            privateSettings: {
              SCENEIFY: { filters: [{ key: "color", name: "Color" }] },
            },
            filters: [{ name: "Color", kind: "crop_filter" }],
          },
        ],
        scenes: [{ name: "Main", privateSettings: owned }],
      });
      const before = snapshot();

      return Effect.gen(function* () {
        const result = yield* Effect.result(Scene.sync(declaration));
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: {
            _tag: "NameConflictError",
            name: "Browser/Color",
            expectedKind: "color_filter_v2",
            actualKind: "crop_filter",
          },
        });
        expect(snapshot()).toEqual(before);
        expect(mutationTypes(calls)).toEqual(["SetSourcePrivateSettings"]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("rejects unowned filters on both input and scene sources", () => {
      const source = browser("Browser", {
        filters: { input: { type: ColorCorrection, name: "Manual Input" } },
      });
      const declaration = Scene.declare({
        name: "Main",
        items: { browser: { source } },
        filters: { scene: { type: Crop, name: "Manual Scene" } },
      });
      const { layer, calls, snapshot } = createTestLayer({
        inputs: [
          {
            name: "Browser",
            kind: "browser_source",
            privateSettings: owned,
            filters: [{ name: "Manual Input", kind: "color_filter_v2" }],
          },
        ],
        scenes: [
          {
            name: "Main",
            privateSettings: owned,
            filters: [{ name: "Manual Scene", kind: "crop_filter" }],
          },
        ],
      });
      const before = snapshot();

      return Effect.gen(function* () {
        const result = yield* Effect.result(Scene.sync(declaration));
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "NameConflictError", name: "Main/Manual Scene" },
        });
        expect(snapshot()).toBe(before);
        expect(mutations(calls)).toEqual([]);
      }).pipe(Effect.provide(layer));
    });

    it.effect(
      "removes stale owned filters but preserves manual filters",
      () => {
        const declaration = Scene.declare({ name: "Main", items: {} });
        const { layer, calls, snapshot } = createTestLayer({
          scenes: [
            {
              name: "Main",
              privateSettings: {
                SCENEIFY: { filters: [{ key: "stale", name: "Stale" }] },
              },
              filters: [
                { name: "Manual", kind: "crop_filter" },
                { name: "Stale", kind: "color_filter_v2" },
              ],
            },
          ],
        });

        return Effect.gen(function* () {
          yield* Scene.sync(declaration);
          expect(snapshot().scenes[0]?.filters.map(({ name }) => name)).toEqual(
            ["Manual"]
          );
          expect(mutations(calls)).toEqual([
            {
              requestType: "RemoveSourceFilter",
              requestData: { sourceName: "Main", filterName: "Stale" },
            },
            {
              requestType: "SetSourcePrivateSettings",
              requestData: {
                sourceName: "Main",
                sourceSettings: { SCENEIFY: {} },
              },
            },
          ]);
        }).pipe(Effect.provide(layer));
      }
    );

    it.effect("clears stale filter metadata when the filter is absent", () => {
      const declaration = Scene.declare({ name: "Main", items: {} });
      const { layer, calls, snapshot } = createTestLayer({
        scenes: [
          {
            name: "Main",
            privateSettings: {
              SCENEIFY: { filters: [{ key: "stale", name: "Stale" }] },
            },
          },
        ],
      });

      return Effect.gen(function* () {
        yield* Scene.sync(declaration);
        expect(snapshot().scenes[0]?.privateSettings).toEqual(owned);
        expect(
          calls.some(({ requestType }) => requestType === "RemoveSourceFilter")
        ).toBe(false);
      }).pipe(Effect.provide(layer));
    });

    it.effect(
      "replaces a renamed owned filter and updates its key metadata",
      () => {
        const declaration = Scene.declare({
          name: "Main",
          items: {},
          filters: {
            color: { type: ColorCorrection, name: "New", enabled: false },
          },
        });
        const { layer, calls, snapshot } = createTestLayer({
          scenes: [
            {
              name: "Main",
              privateSettings: {
                SCENEIFY: { filters: [{ key: "color", name: "Old" }] },
              },
              filters: [{ name: "Old", kind: "color_filter_v2" }],
            },
          ],
        });

        return Effect.gen(function* () {
          yield* Scene.sync(declaration);
          expect(snapshot().scenes[0]).toMatchObject({
            privateSettings: {
              SCENEIFY: { filters: [{ key: "color", name: "New" }] },
            },
            filters: [{ name: "New", enabled: false }],
          });
          expect(mutationTypes(calls)).toEqual([
            "CreateSourceFilter",
            "SetSourcePrivateSettings",
            "SetSourceFilterSettings",
            "SetSourceFilterEnabled",
            "RemoveSourceFilter",
            "SetSourcePrivateSettings",
          ]);
        }).pipe(Effect.provide(layer));
      }
    );

    it.effect(
      "applies explicit input and scene filter indexes deterministically",
      () => {
        const source = browser("Browser", {
          filters: {
            color: { type: ColorCorrection, name: "Input Color", index: 1 },
            crop: { type: Crop, name: "Input Crop", index: 0 },
          },
        });
        const declaration = Scene.declare({
          name: "Main",
          items: { browser: { source } },
          filters: {
            color: { type: ColorCorrection, name: "Scene Color", index: 1 },
            crop: { type: Crop, name: "Scene Crop", index: 0 },
          },
        });
        const { layer, calls, snapshot } = createTestLayer();

        return Effect.gen(function* () {
          yield* Scene.sync(declaration);
          expect(
            snapshot().inputs[0]?.filters.map(({ name, index }) => ({
              name,
              index,
            }))
          ).toEqual([
            { name: "Input Crop", index: 0 },
            { name: "Input Color", index: 1 },
          ]);
          expect(
            snapshot().scenes[0]?.filters.map(({ name, index }) => ({
              name,
              index,
            }))
          ).toEqual([
            { name: "Scene Crop", index: 0 },
            { name: "Scene Color", index: 1 },
          ]);
          expect(
            calls
              .filter(
                ({ requestType }) => requestType === "SetSourceFilterIndex"
              )
              .map(({ requestData }) => requestData)
          ).toEqual([
            { sourceName: "Main", filterName: "Scene Crop", filterIndex: 0 },
            { sourceName: "Main", filterName: "Scene Color", filterIndex: 1 },
            { sourceName: "Browser", filterName: "Input Crop", filterIndex: 0 },
            {
              sourceName: "Browser",
              filterName: "Input Color",
              filterIndex: 1,
            },
          ]);
        }).pipe(Effect.provide(layer));
      }
    );
  });

  describe("scene items", () => {
    it.effect("matches owned same-source items by metadata key", () => {
      const source = browser("Browser");
      const declaration = Scene.declare({
        name: "Main",
        items: { first: { source }, second: { source } },
      });
      const { layer, calls } = createTestLayer({
        inputs: [
          { name: "Browser", kind: "browser_source", privateSettings: owned },
        ],
        scenes: [
          {
            name: "Main",
            privateSettings: owned,
            items: [
              {
                id: 10,
                sourceName: "Browser",
                privateSettings: { SCENEIFY: { key: "second" } },
              },
              {
                id: 11,
                sourceName: "Browser",
                privateSettings: { SCENEIFY: { key: "first" } },
              },
            ],
          },
        ],
      });

      return Effect.gen(function* () {
        const scene = yield* Scene.sync(declaration);
        expect([scene.item("first").id, scene.item("second").id]).toEqual([
          11, 10,
        ]);
        expect(
          calls.some(({ requestType }) => requestType === "CreateSceneItem")
        ).toBe(false);
      }).pipe(Effect.provide(layer));
    });

    it.effect(
      "preserves a manual same-source item while creating an owned one",
      () => {
        const declaration = oneItem(browser());
        const { layer, calls, snapshot } = createTestLayer({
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
          expect(scene.item("browser").id).toBe(11);
          expect(
            snapshot().scenes[0]?.items.map(({ id, privateSettings }) => ({
              id,
              privateSettings,
            }))
          ).toEqual([
            { id: 10, privateSettings: {} },
            { id: 11, privateSettings: { SCENEIFY: { key: "browser" } } },
          ]);
          expect(mutationTypes(calls)).toContain("CreateSceneItem");
        }).pipe(Effect.provide(layer));
      }
    );

    it.effect("removes all stale owned items and leaves manual items", () => {
      const declaration = Scene.declare({ name: "Main", items: {} });
      const { layer, calls, snapshot } = createTestLayer({
        inputs: [
          { name: "Manual", kind: "browser_source" },
          { name: "Old A", kind: "browser_source", privateSettings: owned },
          { name: "Old B", kind: "browser_source", privateSettings: owned },
        ],
        scenes: [
          {
            name: "Main",
            privateSettings: owned,
            items: [
              { id: 7, sourceName: "Manual" },
              {
                id: 8,
                sourceName: "Old A",
                privateSettings: { SCENEIFY: { key: "a" } },
              },
              {
                id: 9,
                sourceName: "Old B",
                privateSettings: { SCENEIFY: { key: "b" } },
              },
            ],
          },
        ],
      });

      return Effect.gen(function* () {
        yield* Scene.sync(declaration);
        expect(snapshot().scenes[0]?.items.map(({ id }) => id)).toEqual([7]);
        expect(
          calls
            .filter(({ requestType }) => requestType === "RemoveSceneItem")
            .map(({ requestData }) => requestData)
        ).toEqual([
          { sceneName: "Main", sceneItemId: 8 },
          { sceneName: "Main", sceneItemId: 9 },
        ]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("applies scene item defaults and explicit state", () => {
      const first = browser("First", { settings: { width: 100, height: 50 } });
      const second = browser("Second");
      const declaration = Scene.declare({
        name: "Main",
        items: {
          first: {
            source: first,
            index: 1,
            enabled: false,
            lock: true,
            transform: { positionX: 20, scaleX: 2 },
          },
          second: { source: second, index: 0 },
        },
      });
      const { layer, calls, snapshot } = createTestLayer();

      return Effect.gen(function* () {
        yield* Scene.sync(declaration);
        expect(
          snapshot().scenes[0]?.items.map((item) => ({
            sourceName: item.sourceName,
            index: item.index,
            enabled: item.enabled,
            locked: item.locked,
            transform: item.transform,
          }))
        ).toMatchObject([
          {
            sourceName: "Second",
            index: 0,
            enabled: true,
            locked: false,
          },
          {
            sourceName: "First",
            index: 1,
            enabled: false,
            locked: true,
            transform: { positionX: 20, scaleX: 2 },
          },
        ]);
        expect(
          calls
            .filter(({ requestType }) => requestType === "SetSceneItemIndex")
            .map(({ requestData }) => requestData)
        ).toEqual([
          { sceneName: "Main", sceneItemId: 2, sceneItemIndex: 0 },
          { sceneName: "Main", sceneItemId: 1, sceneItemIndex: 1 },
        ]);
      }).pipe(Effect.provide(layer));
    });

    it.effect(
      "keeps duplicate same-source IDs stable across repeated syncs",
      () => {
        const source = browser("Browser");
        const declaration = Scene.declare({
          name: "Main",
          items: { first: { source }, second: { source } },
        });
        const { layer, calls, snapshot } = createTestLayer();

        return Effect.gen(function* () {
          const first = yield* Scene.sync(declaration);
          const ids = [first.item("first").id, first.item("second").id];
          const second = yield* Scene.sync(declaration);
          expect([second.item("first").id, second.item("second").id]).toEqual(
            ids
          );
          expect(snapshot().scenes[0]?.items.map(({ id }) => id)).toEqual(ids);
          expect(
            calls.filter(({ requestType }) => requestType === "CreateInput")
          ).toHaveLength(1);
          expect(
            calls.filter(({ requestType }) => requestType === "CreateSceneItem")
          ).toHaveLength(1);
        }).pipe(Effect.provide(layer));
      }
    );
  });

  describe("failures, retries, and serialization", () => {
    it.effect(
      "stops later mutations and registers only after a successful sync",
      () => {
        const declaration = oneItem(
          browser("Browser", {
            filters: { color: { type: ColorCorrection, name: "Color" } },
          })
        );
        const { layer, calls } = createTestLayer({
          failures: [
            {
              requestType: "SetSourceFilterSettings",
              message: "settings failed",
            },
          ],
        });

        return Effect.gen(function* () {
          const sceneify = yield* Sceneify;
          expect(errorTag(yield* Effect.result(Scene.sync(declaration)))).toBe(
            "OBSError"
          );
          expect(yield* sceneify.hasInput("Browser")).toBe(false);
          expect(mutationTypes(calls)).toEqual([
            "CreateScene",
            "SetSourcePrivateSettings",
            "SetSourcePrivateSettings",
            "CreateInput",
            "SetSourcePrivateSettings",
            "SetSceneItemPrivateSettings",
            "CreateSourceFilter",
            "SetSourcePrivateSettings",
            "SetSourceFilterSettings",
          ]);

          yield* Scene.sync(declaration);
          expect(yield* sceneify.hasInput("Browser")).toBe(true);
        }).pipe(Effect.provide(layer));
      }
    );

    it.effect(
      "retries after a lost metadata response without duplicate creation",
      () => {
        const declaration = Scene.declare({ name: "Main", items: {} });
        const { layer, calls, snapshot } = createTestLayer({
          failures: [
            {
              requestType: "SetSourcePrivateSettings",
              phase: "after",
              message: "metadata response lost",
            },
          ],
        });

        return Effect.gen(function* () {
          expect(errorTag(yield* Effect.result(Scene.sync(declaration)))).toBe(
            "OBSError"
          );
          yield* Scene.sync(declaration);
          expect(snapshot().scenes).toHaveLength(1);
          expect(snapshot().scenes[0]?.privateSettings).toEqual(owned);
          expect(
            calls.filter(({ requestType }) => requestType === "CreateScene")
          ).toHaveLength(1);
        }).pipe(Effect.provide(layer));
      }
    );

    it.effect(
      "retries input settings and updates the registry only on success",
      () => {
        const declaration = oneItem(
          browser("Browser", { settings: { url: "new" } })
        );
        const { layer, calls, snapshot } = createTestLayer({
          inputs: [
            { name: "Browser", kind: "browser_source", privateSettings: owned },
          ],
          scenes: [{ name: "Main", privateSettings: owned }],
          failures: [
            { requestType: "SetInputSettings", message: "settings failed" },
          ],
        });

        return Effect.gen(function* () {
          const sceneify = yield* Sceneify;
          expect(errorTag(yield* Effect.result(Scene.sync(declaration)))).toBe(
            "OBSError"
          );
          expect(yield* sceneify.hasInput("Browser")).toBe(false);
          yield* Scene.sync(declaration);
          expect(snapshot().inputs[0]?.settings).toEqual({ url: "new" });
          expect(yield* sceneify.hasInput("Browser")).toBe(true);
          expect(
            calls.filter(
              ({ requestType }) => requestType === "SetInputSettings"
            )
          ).toHaveLength(2);
        }).pipe(Effect.provide(layer));
      }
    );

    it.effect(
      "recovers a lost input creation response using the newly created item",
      () => {
        const declaration = oneItem(browser());
        const { layer, calls, service, snapshot } = createTestLayer({
          scenes: [
            {
              name: "Main",
              privateSettings: owned,
              items: [{ id: 10, sourceName: "Browser" }],
            },
          ],
          failures: [
            {
              requestType: "CreateInput",
              phase: "after",
              message: "create response lost",
            },
          ],
        });

        return Effect.gen(function* () {
          expect(errorTag(yield* Effect.result(Scene.sync(declaration)))).toBe(
            "OBSError"
          );
          yield* service.call("SetSceneItemIndex", {
            sceneName: "Main",
            sceneItemId: 11,
            sceneItemIndex: 0,
          });
          const scene = yield* Scene.sync(declaration);
          expect(scene.item("browser").id).toBe(11);
          expect(
            snapshot().scenes[0]?.items.map(({ id, privateSettings }) => ({
              id,
              privateSettings,
            }))
          ).toEqual([
            { id: 11, privateSettings: { SCENEIFY: { key: "browser" } } },
            { id: 10, privateSettings: {} },
          ]);
          expect(
            calls.filter(({ requestType }) => requestType === "CreateInput")
          ).toHaveLength(1);
        }).pipe(Effect.provide(layer));
      }
    );

    it.effect(
      "recovers a lost scene item creation response using baseline IDs",
      () => {
        const declaration = oneItem(browser());
        const { layer, calls, service, snapshot } = createTestLayer({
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
          failures: [
            {
              requestType: "CreateSceneItem",
              phase: "after",
              message: "create response lost",
            },
          ],
        });

        return Effect.gen(function* () {
          expect(errorTag(yield* Effect.result(Scene.sync(declaration)))).toBe(
            "OBSError"
          );
          yield* service.call("CreateSceneItem", {
            sceneName: "Main",
            sourceName: "Browser",
          });
          const scene = yield* Scene.sync(declaration);
          expect(scene.item("browser").id).toBe(11);
          expect(
            snapshot().scenes[0]?.items.map(({ id, privateSettings }) => ({
              id,
              privateSettings,
            }))
          ).toEqual([
            { id: 10, privateSettings: {} },
            { id: 11, privateSettings: { SCENEIFY: { key: "browser" } } },
            { id: 12, privateSettings: {} },
          ]);
          expect(
            calls.filter(({ requestType }) => requestType === "CreateSceneItem")
          ).toHaveLength(2);
        }).pipe(Effect.provide(layer));
      }
    );

    it.effect("runtime createItem reuses an existing owned input", () => {
      const { layer, calls, snapshot } = createTestLayer({
        inputs: [
          { name: "Browser", kind: "browser_source", privateSettings: owned },
        ],
      });

      return Effect.gen(function* () {
        const scene = yield* Scene.sync(
          Scene.declare({ name: "Main", items: {} })
        );
        const item = yield* scene.createItem({
          type: BrowserSource,
          name: "Browser",
        });
        expect(item.id).toBe(1);
        expect(snapshot().inputs).toHaveLength(1);
        expect(
          calls.filter(({ requestType }) => requestType === "CreateSceneItem")
        ).toHaveLength(1);
        expect(
          calls.some(({ requestType }) => requestType === "CreateInput")
        ).toBe(false);
      }).pipe(Effect.provide(layer));
    });

    it.effect("runtime createItem rejects an existing wrong-kind input", () => {
      const { layer, calls } = createTestLayer({
        inputs: [
          { name: "Browser", kind: "color_source_v3", privateSettings: owned },
        ],
      });

      return Effect.gen(function* () {
        const scene = yield* Scene.sync(
          Scene.declare({ name: "Main", items: {} })
        );
        const result = yield* Effect.result(
          scene.createItem({ type: BrowserSource, name: "Browser" })
        );
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: {
            _tag: "NameConflictError",
            name: "Browser",
            expectedKind: "browser_source",
            actualKind: "color_source_v3",
          },
        });
        expect(
          calls.some(({ requestType }) => requestType === "CreateSceneItem")
        ).toBe(false);
      }).pipe(Effect.provide(layer));
    });

    it.effect("runtime createItem rejects an existing unowned input", () => {
      const { layer, calls } = createTestLayer({
        inputs: [{ name: "Browser", kind: "browser_source" }],
      });

      return Effect.gen(function* () {
        const scene = yield* Scene.sync(
          Scene.declare({ name: "Main", items: {} })
        );
        const result = yield* Effect.result(
          scene.createItem({ type: BrowserSource, name: "Browser" })
        );
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "NameConflictError", name: "Browser" },
        });
        expect(
          calls.some(({ requestType }) => requestType === "CreateSceneItem")
        ).toBe(false);
      }).pipe(Effect.provide(layer));
    });

    it.effect("retries stale item removal without recreating resources", () => {
      const declaration = Scene.declare({ name: "Main", items: {} });
      const { layer, calls, snapshot } = createTestLayer({
        inputs: [
          { name: "Old", kind: "browser_source", privateSettings: owned },
        ],
        scenes: [
          {
            name: "Main",
            privateSettings: owned,
            items: [
              {
                id: 4,
                sourceName: "Old",
                privateSettings: { SCENEIFY: { key: "old" } },
              },
            ],
          },
        ],
        failures: [
          { requestType: "RemoveSceneItem", message: "remove failed" },
        ],
      });

      return Effect.gen(function* () {
        expect(errorTag(yield* Effect.result(Scene.sync(declaration)))).toBe(
          "OBSError"
        );
        expect(snapshot().scenes[0]?.items).toHaveLength(1);
        yield* Scene.sync(declaration);
        expect(snapshot().scenes[0]?.items).toEqual([]);
        expect(
          calls.filter(({ requestType }) => requestType === "RemoveSceneItem")
        ).toHaveLength(2);
        expect(
          calls.some(({ requestType }) => requestType === "CreateScene")
        ).toBe(false);
      }).pipe(Effect.provide(layer));
    });

    it.live(
      "serializes different declarations that share an input",
      () => {
        const source = browser("Shared");
        const first = oneItem(source, "First");
        const second = oneItem(source, "Second");
        const { layer, calls, snapshot } = createTestLayer({
          requestDelayMs: 2,
        });

        return Effect.gen(function* () {
          yield* Effect.all([Scene.sync(first), Scene.sync(second)], {
            concurrency: "unbounded",
          });
          expect(snapshot().inputs.map(({ name }) => name)).toEqual(["Shared"]);
          expect(snapshot().scenes.map(({ name }) => name)).toEqual([
            "First",
            "Second",
          ]);
          expect(snapshot().scenes.map(({ items }) => items.length)).toEqual([
            1, 1,
          ]);
          expect(
            calls.filter(({ requestType }) => requestType === "CreateInput")
          ).toHaveLength(1);
          expect(
            calls.filter(({ requestType }) => requestType === "CreateSceneItem")
          ).toHaveLength(1);
        }).pipe(Effect.provide(layer));
      }
    );

    it.effect("sceneify.clear discards pending recovery ownership", () => {
      const declaration = Scene.declare({ name: "Main", items: {} });
      const { layer, calls, snapshot } = createTestLayer({
        failures: [
          {
            requestType: "CreateScene",
            phase: "after",
            message: "create response lost",
          },
        ],
      });

      return Effect.gen(function* () {
        const sceneify = yield* Sceneify;
        expect(errorTag(yield* Effect.result(Scene.sync(declaration)))).toBe(
          "OBSError"
        );
        yield* sceneify.clear();
        const retried = yield* Effect.result(Scene.sync(declaration));
        expect(retried).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "NameConflictError", name: "Main" },
        });
        expect(snapshot().scenes[0]?.privateSettings).toEqual({});
        expect(
          calls.filter(({ requestType }) => requestType === "CreateScene")
        ).toHaveLength(1);
      }).pipe(Effect.provide(layer));
    });
  });

  it("direct sceneify.sync is self-contained after the service layer is built", async () => {
    const declaration = Scene.declare({ name: "Main", items: {} });
    const { layer, snapshot } = createTestLayer();
    const context = await Effect.runPromise(
      Layer.build(layer).pipe(Effect.scoped)
    );
    const sceneify = Context.get(context, Sceneify);
    const sync = sceneify.sync(declaration);

    expectTypeOf(sync).toMatchTypeOf<Effect.Effect<unknown, unknown, never>>();
    expect(Effect.isEffect(sync)).toBe(true);
    const scene = await Effect.runPromise(sync);
    expect(scene.name).toBe("Main");
    expect(snapshot().scenes[0]?.privateSettings).toEqual(owned);
  });
});
