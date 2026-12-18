import { describe, expect, it } from "vitest";
import { Effect, Layer, Schema } from "effect";
import { FilterType } from "../src/FilterType.js";
import * as Input from "../src/Input.js";
import { InputType } from "../src/InputType.js";
import { MockOBSSocket } from "../src/index.js";
import * as Scene from "../src/Scene.js";
import * as Sceneify from "../src/Sceneify.js";

const runCall = (
  mock: ReturnType<typeof MockOBSSocket.make>,
  requestType: string,
  requestData?: Record<string, unknown>
) =>
  Effect.runPromise(
    mock.service.call(requestType as any, requestData as any) as Effect.Effect<
      any,
      any
    >
  );

describe("MockOBSSocket", () => {
  it("uses immutable snapshots with structural sharing", async () => {
    const mock = MockOBSSocket.make({
      inputs: [
        { name: "Chat", kind: "browser_source", settings: { width: 640 } },
        { name: "Camera", kind: "av_capture_input_v2" },
      ],
      scenes: [
        { name: "Main", items: [{ sourceName: "Chat" }] },
        { name: "Other" },
      ],
    });
    const initial = mock.snapshot();

    const response = await runCall(mock, "GetInputSettings", {
      inputName: "Chat",
    });
    expect(mock.snapshot()).toBe(initial);
    expect(Object.isFrozen(initial)).toBe(true);
    expect(Object.isFrozen(initial.inputs[0]?.settings)).toBe(true);
    expect(() => {
      response.inputSettings.width = 900;
    }).toThrow(TypeError);

    await runCall(mock, "SetInputSettings", {
      inputName: "Chat",
      inputSettings: { width: 800 },
    });
    const updated = mock.snapshot();

    expect(updated).not.toBe(initial);
    expect(updated.scenes).toBe(initial.scenes);
    expect(updated.inputs[1]).toBe(initial.inputs[1]);
    expect(updated.inputs[0]).not.toBe(initial.inputs[0]);
    expect(initial.inputs[0]?.settings).toEqual({ width: 640 });
    expect(updated.inputs[0]?.settings).toEqual({ width: 800 });

    const unaffectedScene = updated.scenes[1];
    await runCall(mock, "RemoveInput", { inputName: "Chat" });
    expect(mock.snapshot().scenes[1]).toBe(unaffectedScene);
    expect(Object.isFrozen(mock.calls)).toBe(true);
    expect(Object.isFrozen(mock.calls[0]?.requestData)).toBe(true);
  });

  it("seeds scenes and inputs without connecting to OBS", async () => {
    const mock = MockOBSSocket.make({
      inputs: [
        {
          name: "Chat",
          kind: "browser_source",
          settings: { url: "https://example.com", width: 1920, height: 1080 },
        },
      ],
      scenes: [{ name: "Main", items: [{ sourceName: "Chat" }] }],
    });

    const sceneList = await runCall(mock, "GetSceneList");
    const itemList = await runCall(mock, "GetSceneItemList", {
      sceneName: "Main",
    });

    expect(sceneList.scenes).toMatchObject([{ sceneName: "Main" }]);
    expect(itemList.sceneItems).toMatchObject([
      {
        inputKind: "browser_source",
        sceneItemId: 1,
        sceneItemIndex: 0,
        sourceName: "Chat",
        sceneItemTransform: {
          sourceWidth: 1920,
          sourceHeight: 1080,
          width: 1920,
          height: 1080,
        },
      },
    ]);
    expect(mock.calls).toHaveLength(2);
  });

  it("persists request mutations in memory", async () => {
    const mock = MockOBSSocket.make();

    await runCall(mock, "CreateScene", { sceneName: "Main" });
    const created = await runCall(mock, "CreateInput", {
      sceneName: "Main",
      inputName: "Chat",
      inputKind: "browser_source",
      inputSettings: { width: 640, height: 360 },
    });
    await runCall(mock, "SetInputSettings", {
      inputName: "Chat",
      inputSettings: { width: 800 },
    });
    await runCall(mock, "SetInputMute", {
      inputName: "Chat",
      inputMuted: true,
    });
    await runCall(mock, "SetInputVolume", {
      inputName: "Chat",
      inputVolumeMul: 0.5,
    });
    await runCall(mock, "SetSourcePrivateSettings", {
      sourceName: "Chat",
      sourceSettings: { SCENEIFY: {} },
    });
    await runCall(mock, "SetSceneItemPrivateSettings", {
      sceneName: "Main",
      sceneItemId: created.sceneItemId,
      sceneItemSettings: { SCENEIFY: { key: "chat" } },
    });
    await runCall(mock, "SetSceneItemTransform", {
      sceneName: "Main",
      sceneItemId: created.sceneItemId,
      sceneItemTransform: { positionX: 20, scaleX: 0.5 },
    });
    await runCall(mock, "CreateSourceFilter", {
      sourceName: "Chat",
      filterName: "Color",
      filterKind: "color_filter_v2",
      filterSettings: { brightness: 0.1 },
    });
    await runCall(mock, "SetSourceFilterSettings", {
      sourceName: "Chat",
      filterName: "Color",
      filterSettings: { contrast: 0.2 },
    });
    await runCall(mock, "SetSourceFilterEnabled", {
      sourceName: "Chat",
      filterName: "Color",
      filterEnabled: false,
    });

    expect(
      await runCall(mock, "GetInputSettings", { inputName: "Chat" })
    ).toMatchObject({
      inputKind: "browser_source",
      inputSettings: { width: 800, height: 360 },
    });
    expect(await runCall(mock, "GetInputMute", { inputName: "Chat" })).toEqual({
      inputMuted: true,
    });
    expect(
      await runCall(mock, "GetInputVolume", { inputName: "Chat" })
    ).toMatchObject({ inputVolumeMul: 0.5 });
    expect(
      await runCall(mock, "GetSourceFilter", {
        sourceName: "Chat",
        filterName: "Color",
      })
    ).toMatchObject({
      filterEnabled: false,
      filterKind: "color_filter_v2",
      filterSettings: { brightness: 0.1, contrast: 0.2 },
    });

    const state = mock.snapshot();
    expect(state.inputs[0]?.privateSettings).toEqual({
      SCENEIFY: {},
    });
    expect(state.scenes[0]?.items[0]).toMatchObject({
      id: created.sceneItemId,
      transform: { positionX: 20, scaleX: 0.5 },
      privateSettings: { SCENEIFY: { key: "chat" } },
    });
  });

  it("reproduces OBS conflicts and missing-resource failures", async () => {
    const mock = MockOBSSocket.make({ scenes: [{ name: "Main" }] });
    const either = (
      requestType: string,
      requestData?: Record<string, unknown>
    ) =>
      Effect.runPromise(
        Effect.result(
          mock.service.call(
            requestType as any,
            requestData as any
          ) as Effect.Effect<any, any>
        )
      );

    expect(await either("CreateScene", { sceneName: "Main" })).toMatchObject({
      _tag: "Failure",
      failure: {
        _tag: "OBSError",
        message: expect.stringContaining(
          "A source already exists by that scene name."
        ),
        cause: { code: 601 },
      },
    });

    expect(
      await either("GetInputSettings", { inputName: "Missing" })
    ).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "OBSError", cause: { code: 600 } },
    });

    expect(await either("UnsupportedRequest")).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "OBSError", cause: { code: 204 } },
    });
  });

  it("backs the exposed ws.call method with the same memory state", async () => {
    const mock = MockOBSSocket.make();

    await (mock.ws as any).call("CreateScene", { sceneName: "Main" });
    const scenes = await (mock.ws as any).call("GetSceneList");

    expect(scenes.scenes).toMatchObject([{ sceneName: "Main" }]);
    expect(mock.calls.map((call) => call.requestType)).toEqual([
      "CreateScene",
      "GetSceneList",
    ]);
  });

  it("supports a complete Scene.sync without request handlers", async () => {
    class BrowserSource extends InputType("browser_source", {
      url: Schema.String,
      width: Schema.Number,
      height: Schema.Number,
    }) {}
    class ColorCorrection extends FilterType("color_filter_v2", {
      brightness: Schema.Number,
    }) {}

    const chat = Input.declare(BrowserSource, {
      name: "Chat",
      settings: { url: "https://example.com", width: 800, height: 600 },
      filters: {
        color: {
          type: ColorCorrection,
          name: "Color",
          settings: { brightness: 0.1 },
          enabled: false,
        },
      },
    });
    const declaration = Scene.declare({
      name: "Main",
      items: {
        chat: {
          source: chat,
          enabled: false,
          lock: true,
          transform: { positionX: 100 },
        },
      },
    });
    const mock = MockOBSSocket.make();
    const layer = Sceneify.layer.pipe(Layer.provide(mock.layer));

    const runtime = await Effect.runPromise(
      Scene.sync(declaration).pipe(Effect.scoped, Effect.provide(layer))
    );

    expect(runtime.item("chat").input.name).toBe("Chat");
    expect(mock.snapshot()).toMatchObject({
      scenes: [
        {
          name: "Main",
          privateSettings: { SCENEIFY: {} },
          items: [
            {
              sourceName: "Chat",
              enabled: false,
              locked: true,
              transform: { positionX: 100 },
            },
          ],
        },
      ],
      inputs: [
        {
          name: "Chat",
          kind: "browser_source",
          privateSettings: {
            SCENEIFY: { filters: [{ key: "color", name: "Color" }] },
          },
          filters: [
            {
              name: "Color",
              kind: "color_filter_v2",
              enabled: false,
              settings: { brightness: 0.1 },
            },
          ],
        },
      ],
    });
  });

  describe("batch", () => {
    const seeded = () =>
      MockOBSSocket.make({
        inputs: [{ name: "Chat", kind: "browser_source" }],
        scenes: [{ name: "Main", items: [{ sourceName: "Chat" }] }],
      });

    it("does not send a call until it runs", () => {
      const mock = seeded();
      mock.service.call("GetSceneList");
      expect(mock.calls).toEqual([]);
    });

    it("sends calls as one batch and returns typed results in order", async () => {
      const mock = seeded();
      const obs = mock.service;

      const [, items, sleep] = await Effect.runPromise(
        obs.batch(
          [
            obs.call("SetSceneItemEnabled", {
              sceneName: "Main",
              sceneItemId: 1,
              sceneItemEnabled: false,
            }),
            obs.call("GetSceneItemList", { sceneName: "Main" }),
            obs.call("Sleep", { sleepFrames: 1 }),
          ],
          { executionType: "SerialFrame" }
        )
      );

      expect(items.sceneItems.map((item) => item.sourceName)).toEqual(["Chat"]);
      expect(sleep).toBeUndefined();
      expect(mock.snapshot().scenes[0]?.items[0]?.enabled).toBe(false);
      expect(mock.calls.map(({ requestType, batch }) => [requestType, batch])).toEqual([
        ["SetSceneItemEnabled", 0],
        ["GetSceneItemList", 0],
        ["Sleep", 0],
      ]);
      expect(mock.batches).toEqual([
        {
          requests: [
            {
              requestType: "SetSceneItemEnabled",
              requestData: { sceneName: "Main", sceneItemId: 1, sceneItemEnabled: false },
            },
            { requestType: "GetSceneItemList", requestData: { sceneName: "Main" } },
            { requestType: "Sleep", requestData: { sleepFrames: 1 } },
          ],
          options: { executionType: "SerialFrame" },
        },
      ]);
    });

    it("does not send an empty batch", async () => {
      const mock = seeded();
      expect(await Effect.runPromise(mock.service.batch([]))).toEqual([]);
      expect(mock.batches).toEqual([]);
    });

    it("fails with the first failed request and keeps processing by default", async () => {
      const mock = seeded();
      const obs = mock.service;

      const error = await Effect.runPromise(
        Effect.flip(
          obs.batch([
            obs.call("GetInputSettings", { inputName: "Missing" }),
            obs.call("CreateScene", { sceneName: "Other" }),
          ])
        )
      );

      expect(error.message).toContain('batch request #0 "GetInputSettings" failed');
      expect(error.cause).toMatchObject({ code: 600, index: 0 });
      expect(mock.snapshot().scenes.map(({ name }) => name)).toEqual([
        "Main",
        "Other",
      ]);
    });

    it("stops processing after a failure with haltOnFailure", async () => {
      const mock = seeded();
      const obs = mock.service;

      const error = await Effect.runPromise(
        Effect.flip(
          obs.batch(
            [
              obs.call("GetInputSettings", { inputName: "Missing" }),
              obs.call("CreateScene", { sceneName: "Other" }),
            ],
            { haltOnFailure: true }
          )
        )
      );

      expect(error.cause).toMatchObject({ index: 0 });
      expect(mock.snapshot().scenes.map(({ name }) => name)).toEqual(["Main"]);
      expect(mock.calls.map(({ requestType }) => requestType)).toEqual([
        "GetInputSettings",
      ]);
    });

    it("substitutes input variables and captures output variables in a batch", async () => {
      const mock = seeded();
      const obs = mock.service;

      const [created] = await Effect.runPromise(
        obs.batch(
          [
            obs.call(
              "CreateInput",
              {
                sceneName: "Main",
                inputName: "Ad",
                inputKind: "color_source_v3",
                inputSettings: {},
              },
              { outputVariables: { itemId: "sceneItemId" } }
            ),
            obs.call("SetSourcePrivateSettings", {
              sourceName: "Ad",
              sourceSettings: { SCENEIFY: {} },
            }),
            obs.call(
              "SetSceneItemPrivateSettings",
              {
                sceneName: "Main",
                sceneItemId: 0,
                sceneItemSettings: { SCENEIFY: { key: "ad" } },
              },
              { inputVariables: { sceneItemId: "itemId" } }
            ),
          ],
          { haltOnFailure: true }
        )
      );

      expect(created.sceneItemId).toBe(2);
      expect(
        mock.batches[0]?.requests[2]
      ).toMatchObject({
        inputVariables: { sceneItemId: "itemId" },
        requestData: {
          sceneName: "Main",
          sceneItemSettings: { SCENEIFY: { key: "ad" } },
        },
      });
      expect(
        mock.calls.find(
          ({ requestType }) => requestType === "SetSceneItemPrivateSettings"
        )?.requestData
      ).toEqual({
        sceneName: "Main",
        sceneItemId: 2,
        sceneItemSettings: { SCENEIFY: { key: "ad" } },
      });
      expect(
        mock.snapshot().scenes[0]?.items.find(
          (item) => item.privateSettings.SCENEIFY?.key === "ad"
        )?.id
      ).toBe(2);
    });

    it("fails a request whose input variable is missing", async () => {
      const mock = seeded();
      const obs = mock.service;

      const error = await Effect.runPromise(
        Effect.flip(
          obs.batch(
            [
              obs.call(
                "SetSceneItemPrivateSettings",
                {
                  sceneName: "Main",
                  sceneItemId: 0,
                  sceneItemSettings: {},
                },
                { inputVariables: { sceneItemId: "missingVariable" } }
              ),
            ],
            { haltOnFailure: true }
          )
        )
      );

      expect(error.message).toContain('Variable "missingVariable" is not defined');
    });

    it("fails after applying every request when a batch response is lost", async () => {
      const mock = MockOBSSocket.make({
        batchFailures: [
          { occurrence: 1, phase: "after", message: "batch response lost" },
        ],
      });
      const obs = mock.service;

      const error = await Effect.runPromise(
        Effect.flip(
          obs.batch(
            [
              obs.call("CreateScene", { sceneName: "Main" }),
              obs.call("SetSourcePrivateSettings", {
                sourceName: "Main",
                sourceSettings: { SCENEIFY: {} },
              }),
            ],
            { haltOnFailure: true }
          )
        )
      );

      expect(error.message).toContain("batch response lost");
      expect(mock.snapshot().scenes[0]?.privateSettings).toEqual({
        SCENEIFY: {},
      });
      expect(mock.calls.map(({ requestType }) => requestType)).toEqual([
        "CreateScene",
        "SetSourcePrivateSettings",
      ]);
    });

    it("rejects effects that are not single calls", () => {
      const obs = seeded().service;
      // @ts-expect-error mapped calls lose their request data
      void obs.batch([obs.call("GetSceneList").pipe(Effect.map((r) => r.scenes))]);
    });
  });

  it("reports the current program and preview scenes", async () => {
    const mock = MockOBSSocket.make({ scenes: [{ name: "Main" }, { name: "Other" }] });

    // Before a program scene is set, OBS reports the first scene.
    expect(await runCall(mock, "GetCurrentProgramScene")).toMatchObject({
      sceneName: "Main",
      currentProgramSceneName: "Main",
    });
    await runCall(mock, "SetCurrentProgramScene", { sceneName: "Other" });
    expect(await runCall(mock, "GetCurrentProgramScene")).toMatchObject({ sceneName: "Other" });

    await expect(runCall(mock, "GetCurrentPreviewScene")).rejects.toThrow("Studio mode is not active");
    await runCall(mock, "SetCurrentPreviewScene", { sceneName: "Main" });
    expect(await runCall(mock, "GetCurrentPreviewScene")).toMatchObject({ sceneName: "Main" });
  });
});
