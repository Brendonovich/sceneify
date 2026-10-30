import { describe, expect, it, vi } from "vitest";
import { OBSFetcher } from "../src/OBSFetcher.ts";

describe("OBSFetcher", () => {
  it("fetches filters attached to scenes", async () => {
    const call = vi.fn(async (requestType: string) => {
      switch (requestType) {
        case "GetInputList":
          return { inputs: [] };
        case "GetSceneList":
          return { scenes: [{ sceneName: "Main" }] };
        case "GetSceneItemList":
          return { sceneItems: [] };
        case "GetSourceFilterList":
          return {
            filters: [
              {
                filterName: "Scene Gain",
                filterKind: "gain_filter",
                filterEnabled: false,
                filterIndex: 2,
              },
            ],
          };
        case "GetSourceFilter":
          return { filterSettings: { db: 4 } };
        default:
          throw new Error(`Unexpected request: ${requestType}`);
      }
    });
    const fetcher = new OBSFetcher();
    (fetcher as any).ws = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      call,
    };

    const data = await fetcher.fetchAllData({ url: "ws://localhost:4455" });

    expect(data.scenes[0]?.filters).toEqual([
      {
        name: "Scene Gain",
        kind: "gain_filter",
        settings: { db: 4 },
        enabled: false,
        index: 2,
      },
    ]);
    expect(call).toHaveBeenCalledWith("GetSourceFilterList", {
      sourceName: "Main",
    });
  });
});
