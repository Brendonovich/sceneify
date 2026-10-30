import { describe, expect } from "vitest";
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { CodeGenerator } from "../src/CodeGenerator.ts";
import { TypeRegistry } from "../src/TypeRegistry.ts";
import type { OBSData } from "../src/OBSFetcher.ts";

describe("CodeGenerator", () => {
  const mockData: OBSData = {
    inputs: [
      {
        name: "Chat Browser",
        kind: "browser_source",
        settings: {
          url: "https://example.com/chat",
          width: 400,
          height: 600,
        },
        filters: [],
      },
      {
        name: "Background",
        kind: "color_source_v3",
        settings: {
          color: 0xff2d2d3a,
          width: 1920,
          height: 1080,
        },
        filters: [],
      },
    ],
    scenes: [
      {
        name: "Main Scene",
        filters: [],
        items: [
          {
            sceneItemId: 1,
            sourceName: "Background",
            sourceKind: "color_source_v3",
            sceneItemEnabled: true,
            sceneItemLocked: false,
            sceneItemIndex: 0,
            transform: {
              positionX: 0,
              positionY: 0,
            },
          },
          {
            sceneItemId: 2,
            sourceName: "Chat Browser",
            sourceKind: "browser_source",
            sceneItemEnabled: true,
            sceneItemLocked: false,
            sceneItemIndex: 1,
            transform: {
              positionX: 100,
              positionY: 100,
              scaleX: 0.5,
              scaleY: 0.5,
            },
          },
          {
            sceneItemId: 3,
            sourceName: "Chat Browser",
            sourceKind: "browser_source",
            sceneItemEnabled: false,
            sceneItemLocked: true,
            sceneItemIndex: 2,
            transform: {},
          },
        ],
      },
    ],
  };

  it.effect("should generate known inputs and scenes", () =>
    Effect.gen(function* () {
      const registry = new TypeRegistry();
      const generator = new CodeGenerator(registry);
      const code = yield* generator.generate(mockData);

      expect(code).not.toContain(".link(");
      expect(code).not.toContain("sceneItemId");
      expect(code).toMatchSnapshot();
    })
  );

  it.effect("should handle input and scene filters with unique keys", () => {
    const dataWithFilters: OBSData = {
      inputs: [
        {
          name: "Webcam",
          kind: "image_source",
          settings: { file: "/path/to/webcam.png" },
          filters: [
            {
              name: "Color Correction",
              kind: "color_filter_v2",
              settings: { brightness: 1.1, contrast: 1.2 },
              enabled: true,
              index: 0,
            },
            {
              name: "Color-Correction",
              kind: "color_filter_v2",
              settings: {},
              enabled: false,
              index: 1,
            },
          ],
        },
      ],
      scenes: [
        {
          name: "Filtered Scene",
          filters: [
            {
              name: "Audio Gain",
              kind: "gain_filter",
              settings: { db: 3 },
              enabled: true,
              index: 0,
            },
            {
              name: "Audio-Gain",
              kind: "gain_filter",
              settings: { db: -2 },
              enabled: true,
              index: 1,
            },
          ],
          items: [],
        },
      ],
    };

    return Effect.gen(function* () {
      const registry = new TypeRegistry();
      const generator = new CodeGenerator(registry);
      const code = yield* generator.generate(dataWithFilters);

      expect(code).not.toContain("Filter.link");
      expect(code).toMatchSnapshot();
    });
  });

  it.effect("should fail for unknown types when not allowed", () =>
    Effect.gen(function* () {
      const dataWithUnknown: OBSData = {
        inputs: [
          {
            name: "Unknown Input",
            kind: "custom_unknown_kind",
            settings: {},
            filters: [],
          },
        ],
        scenes: [],
      };

      const registry = new TypeRegistry();
      const generator = new CodeGenerator(registry, {
        allowInlineDefinitions: false,
      });

      const result = yield* Effect.result(generator.generate(dataWithUnknown));

      expect(result._tag).toBe("Failure");
    })
  );

  it.effect(
    "should generate inline definitions for unknown types when allowed",
    () =>
      Effect.gen(function* () {
        const dataWithUnknown: OBSData = {
          inputs: [
            {
              name: "Unknown Input",
              kind: "custom_unknown_kind",
              settings: { custom_prop: "value" },
              filters: [
                {
                  name: "Unknown Filter",
                  kind: "custom_unknown_filter",
                  settings: { strength: 0.5 },
                  enabled: true,
                  index: 0,
                },
              ],
            },
          ],
          scenes: [],
        };

        const registry = new TypeRegistry();
        const generator = new CodeGenerator(registry, {
          allowInlineDefinitions: true,
        });
        const code = yield* generator.generate(dataWithUnknown);

        expect(code).toMatchSnapshot();
      })
  );

  it.effect("should reset state between generations", () =>
    Effect.gen(function* () {
      const registry = new TypeRegistry();
      const generator = new CodeGenerator(registry);

      yield* generator.generate({
        inputs: [
          ...mockData.inputs,
          {
            name: "Unknown Input",
            kind: "custom_unknown_kind",
            settings: {},
            filters: [],
          },
        ],
        scenes: mockData.scenes,
      });
      const code = yield* generator.generate({
        inputs: [mockData.inputs[0]],
        scenes: [],
      });

      expect(code).toContain("const chatBrowser = Input.declare");
      expect(code).not.toContain("ColorSource");
      expect(code).not.toContain("CustomUnknownKindInput");
      expect(code).not.toContain("chatBrowser1");
    })
  );
});

describe("TypeRegistry", () => {
  it("should map known input kinds correctly", () => {
    const registry = new TypeRegistry();

    expect(registry.getInputTypeName("browser_source")).toBe("BrowserSource");
    expect(registry.getInputTypeName("color_source_v3")).toBe("ColorSource");
    expect(registry.getInputTypeName("image_source")).toBe("ImageSource");
  });

  it("should map known filter kinds correctly", () => {
    const registry = new TypeRegistry();

    expect(registry.getFilterTypeName("chroma_key_filter_v2")).toBe(
      "ChromaKeyFilter"
    );
    expect(registry.getFilterTypeName("color_filter_v2")).toBe(
      "ColorCorrectionFilter"
    );
    expect(registry.getFilterTypeName("gain_filter")).toBe("GainFilter");
  });

  it("should return undefined for unknown kinds", () => {
    const registry = new TypeRegistry();

    expect(registry.getInputTypeName("unknown_kind")).toBeUndefined();
    expect(registry.getFilterTypeName("unknown_filter")).toBeUndefined();
  });

  it("should track used types", () => {
    const registry = new TypeRegistry();

    registry.markInputTypeUsed("browser_source");
    registry.markFilterTypeUsed("chroma_key_filter_v2");

    expect(registry.getUsedInputTypes()).toContain("BrowserSource");
    expect(registry.getUsedFilterTypes()).toContain("ChromaKeyFilter");
  });
});
