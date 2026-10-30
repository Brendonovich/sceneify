import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import * as Filters from "../src/Filters.ts";
import * as Inputs from "../src/Inputs.ts";

const types = (module: Record<string, unknown>) =>
  Object.entries(module).filter(
    (entry): entry is [string, { kind: string; schema: Schema.Top }] =>
      typeof entry[1] === "function" && "kind" in entry[1]
  );

describe.each([
  ["inputs", types(Inputs)],
  ["filters", types(Filters)],
])("bundled %s", (_, entries) => {
  it("exposes a kind and settings schema for every type", () => {
    expect(entries.length).toBeGreaterThan(0);
    for (const [, type] of entries) {
      expect(typeof type.kind).toBe("string");
      expect(Schema.isSchema(type.schema)).toBe(true);
    }
  });

  it("uses unique OBS kinds", () => {
    const kinds = entries.map(([, type]) => type.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
  });
});
