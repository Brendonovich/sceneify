import { Schema } from "effect";
import {
  FilterType,
  Input,
  InputType,
  Scene,
} from "../../src/index.ts";

export class BrowserSource extends InputType("browser_source", {
  url: Schema.String,
  width: Schema.Number,
  height: Schema.Number,
}) {}

export class ColorCorrection extends FilterType("color_filter_v2", {
  brightness: Schema.Number,
}) {}

export class SceneTint extends FilterType("color_filter_v2", {
  brightness: Schema.Number,
}) {}

export const browser = Input.declare(BrowserSource, {
  name: "Browser",
  settings: { url: "https://example.com", width: 640, height: 360 },
  filters: {
    colorFix: {
      type: ColorCorrection,
      name: "ColorFix",
      settings: { brightness: 0.25 },
      enabled: false,
    },
  },
});

export const sceneDeclaration = Scene.declare({
  name: "Main",
  items: { browser: { source: browser } },
  filters: {
    tint: {
      type: SceneTint,
      name: "SceneTint",
      settings: { brightness: 0.5 },
    },
  },
});

export const CREATE_REQUEST_TYPES = [
  "CreateScene",
  "CreateInput",
  "CreateSceneItem",
  "CreateSourceFilter",
] as const;

export type CreateRequestType = (typeof CREATE_REQUEST_TYPES)[number];

export type CreateCounts = Record<CreateRequestType, number>;

export const EMPTY_CREATE_COUNTS: CreateCounts = {
  CreateScene: 0,
  CreateInput: 0,
  CreateSceneItem: 0,
  CreateSourceFilter: 0,
};

export function countCreates(
  calls: ReadonlyArray<{ readonly requestType: string }>
): CreateCounts {
  const counts = { ...EMPTY_CREATE_COUNTS };
  for (const call of calls) {
    if (call.requestType in counts) {
      counts[call.requestType as CreateRequestType] += 1;
    }
  }
  return counts;
}
