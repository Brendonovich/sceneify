import { describe, expect } from "vitest";
import { it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { MockOBSSocket } from "../src/index.js";
import * as Scene from "../src/Scene.js";
import * as SceneifyModule from "../src/Sceneify.js";

const mock = MockOBSSocket.make();
const SceneifyLive = SceneifyModule.layer.pipe(Layer.provide(mock.layer));

describe("Sceneify service", () => {
  it("delegates Scene.sync to the Sceneify service", () => {
    const declaration = Scene.declare({ name: "Main", items: {} });
    const runtime = {
      name: "Main",
      item: () => undefined as never,
      filter: () => undefined as never,
      createItem: () => Effect.die("unused"),
      getTransitionOverride: () => Effect.die("unused"),
      setTransitionOverride: () => Effect.die("unused"),
      makeProgramScene: Effect.void,
      makePreviewScene: Effect.void,
    };
    let received: unknown;
    const service: SceneifyModule.Sceneify = {
      getInput: () => Effect.succeed(undefined),
      registerInput: () => Effect.void,
      hasInput: () => Effect.succeed(false),
      clear: () => Effect.void,
      sync: ((value: unknown) => {
        received = value;
        return Effect.succeed(runtime);
      }) as SceneifyModule.Sceneify["sync"],
    };

    return Effect.gen(function* () {
      expect(yield* Scene.sync(declaration)).toBe(runtime);
      expect(received).toBe(declaration);
    }).pipe(Effect.provideService(SceneifyModule.Sceneify, service));
  });

  it.scoped("should start with no registered inputs", () =>
    Effect.gen(function* () {
      const sceneify = yield* SceneifyModule.Sceneify;
      expect(yield* sceneify.hasInput("test")).toBe(false);
    }).pipe(Effect.provide(SceneifyLive))
  );

  it.scoped("should register and retrieve an input", () =>
    Effect.gen(function* () {
      const sceneify = yield* SceneifyModule.Sceneify;

      yield* sceneify.registerInput({ name: "Chat Browser" });

      const input = yield* sceneify.getInput("Chat Browser");
      expect(input).toEqual({ name: "Chat Browser" });
    }).pipe(Effect.provide(SceneifyLive))
  );

  it.scoped("should return undefined for unregistered inputs", () =>
    Effect.gen(function* () {
      const sceneify = yield* SceneifyModule.Sceneify;
      const result = yield* sceneify.getInput("nonexistent");
      expect(result).toBeUndefined();
    }).pipe(Effect.provide(SceneifyLive))
  );

  it.scoped("should report hasInput correctly", () =>
    Effect.gen(function* () {
      const sceneify = yield* SceneifyModule.Sceneify;

      const before = yield* sceneify.hasInput("Chat Browser");
      yield* sceneify.registerInput({ name: "Chat Browser" });
      const after = yield* sceneify.hasInput("Chat Browser");

      expect(before).toBe(false);
      expect(after).toBe(true);
    }).pipe(Effect.provide(SceneifyLive))
  );

  it.scoped("should clear all registered inputs", () =>
    Effect.gen(function* () {
      const sceneify = yield* SceneifyModule.Sceneify;

      yield* sceneify.registerInput({ name: "Input 1" });
      yield* sceneify.registerInput({ name: "Input 2" });
      yield* sceneify.clear();

      const has1 = yield* sceneify.hasInput("Input 1");
      const has2 = yield* sceneify.hasInput("Input 2");

      expect(has1).toBe(false);
      expect(has2).toBe(false);
    }).pipe(Effect.provide(SceneifyLive))
  );

  it.scoped("should overwrite an input with the same name", () =>
    Effect.gen(function* () {
      const sceneify = yield* SceneifyModule.Sceneify;

      yield* sceneify.registerInput({ name: "Chat Browser" });
      yield* sceneify.registerInput({ name: "Chat Browser" });

      const input = yield* sceneify.getInput("Chat Browser");
      expect(input).toEqual({ name: "Chat Browser" });
    }).pipe(Effect.provide(SceneifyLive))
  );
});
