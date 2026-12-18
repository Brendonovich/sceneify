import { describe, expect, it } from "vitest";
import { Effect } from "effect";
import { OBSError } from "../src/errors.js";
import { OBSSocket } from "../src/index.js";

const makeSocket = (failing: ReadonlyArray<string> = []) => {
  const sent: Array<{ requestType: string; requestData: unknown }> = [];
  const socket = OBSSocket.make((requestType, requestData) =>
    Effect.suspend(() => {
      sent.push({ requestType, requestData });
      return failing.includes(requestType)
        ? Effect.fail(new OBSError({ message: `${requestType} broke` }))
        : Effect.succeed({ echo: requestType } as any);
    })
  );
  return { socket, sent };
};

describe("OBSSocket.make", () => {
  it("sends each call through the transport", async () => {
    const { socket, sent } = makeSocket();
    const result = await Effect.runPromise(
      socket.call("GetInputSettings", { inputName: "Chat" })
    );
    expect(result).toEqual({ echo: "GetInputSettings" });
    expect(sent).toEqual([
      { requestType: "GetInputSettings", requestData: { inputName: "Chat" } },
    ]);
  });

  it("runs a batch in order and returns results in call order", async () => {
    const { socket, sent } = makeSocket();
    const results = await Effect.runPromise(
      socket.batch([
        socket.call("GetSceneList"),
        socket.call("GetInputList", {}),
      ])
    );
    expect(results).toEqual([{ echo: "GetSceneList" }, { echo: "GetInputList" }]);
    expect(sent.map((r) => r.requestType)).toEqual(["GetSceneList", "GetInputList"]);
  });

  it("keeps running after a failure and fails with the first one", async () => {
    const { socket, sent } = makeSocket(["CreateScene", "RemoveScene"]);
    const error = await Effect.runPromise(
      socket
        .batch([
          socket.call("CreateScene", { sceneName: "A" }),
          socket.call("RemoveScene", { sceneName: "B" }),
          socket.call("GetSceneList"),
        ])
        .pipe(Effect.flip)
    );
    expect(error.message).toBe('OBS batch request #0 "CreateScene" failed: CreateScene broke');
    expect(sent.map((r) => r.requestType)).toEqual(["CreateScene", "RemoveScene", "GetSceneList"]);
  });

  it("substitutes input variables and captures output variables in a batch", async () => {
    const sent: Array<{ requestType: string; requestData: unknown }> = [];
    const socket = OBSSocket.make((requestType, requestData) =>
      Effect.suspend(() => {
        sent.push({ requestType, requestData });
        return Effect.succeed(
          (requestType === "CreateSceneItem"
            ? { sceneItemId: 42 }
            : {}) as any
        );
      })
    );

    await Effect.runPromise(
      socket.batch(
        [
          socket.call(
            "CreateSceneItem",
            { sceneName: "Scene", sourceName: "Source" },
            { outputVariables: { itemId: "sceneItemId" } }
          ),
          socket.call(
            "SetSceneItemPrivateSettings",
            {
              sceneName: "Scene",
              sceneItemId: 0,
              sceneItemSettings: { SCENEIFY: { key: "source" } },
            },
            { inputVariables: { sceneItemId: "itemId" } }
          ),
        ],
        { haltOnFailure: true }
      )
    );

    expect(sent).toEqual([
      {
        requestType: "CreateSceneItem",
        requestData: { sceneName: "Scene", sourceName: "Source" },
      },
      {
        requestType: "SetSceneItemPrivateSettings",
        requestData: {
          sceneName: "Scene",
          sceneItemId: 42,
          sceneItemSettings: { SCENEIFY: { key: "source" } },
        },
      },
    ]);
  });

  it("prevents batch-variable calls from being executed directly", async () => {
    const { socket } = makeSocket();
    const batchOnly = socket.call(
      "SetSceneItemPrivateSettings",
      {
        sceneName: "Scene",
        sceneItemId: 0,
        sceneItemSettings: { SCENEIFY: { key: "source" } },
      },
      { inputVariables: { sceneItemId: "itemId" } }
    );

    if (false) {
      // @ts-expect-error batch-variable calls are descriptions, not executable effects
      void Effect.runPromise(batchOnly);
      function* cannotYield() {
        // @ts-expect-error batch-variable calls are not Effects
        yield* batchOnly;
      }
      void cannotYield;
    }

    const result = await Effect.runPromise(
      Effect.result(
        batchOnly as unknown as Effect.Effect<unknown, OBSError>
      )
    );
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: {
        _tag: "OBSError",
        message:
          'OBS request "SetSceneItemPrivateSettings" uses batch variables and must be run with OBSSocket.batch',
      },
    });

    const outputOnly = socket.call(
      "GetSceneList",
      undefined,
      { outputVariables: { items: "scenes" } }
    );
    if (false) {
      // @ts-expect-error output variables also make a call batch-only
      void Effect.runPromise(outputOnly);
    }
    await expect(
      Effect.runPromise(
        socket.batch([socket.call("GetSceneList"), outputOnly])
      )
    ).resolves.toEqual([{ echo: "GetSceneList" }, { echo: "GetSceneList" }]);
  });

  it("stops at the first failure with haltOnFailure", async () => {
    const { socket, sent } = makeSocket(["CreateScene"]);
    await Effect.runPromise(
      socket
        .batch(
          [socket.call("CreateScene", { sceneName: "A" }), socket.call("GetSceneList")],
          { haltOnFailure: true }
        )
        .pipe(Effect.flip)
    );
    expect(sent.map((r) => r.requestType)).toEqual(["CreateScene"]);
  });
});
