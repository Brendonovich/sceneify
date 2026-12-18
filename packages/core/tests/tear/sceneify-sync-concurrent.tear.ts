/**
 * Concurrent Sceneify syncs in the same tick. Each OBS call yields once so two
 * fibers interleave the way they do across a socket; sync must serialize so
 * only one set of resources is ever created.
 *
 *   pnpm --filter @sceneify/core test:tear:concurrent
 */
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import { Effect, Layer, ManagedRuntime } from "effect";
import {
  MockOBSSocket,
  OBSSocket,
  Scene,
  Sceneify as SceneifyModule,
} from "../../src/index.ts";
import {
  countCreates,
  sceneDeclaration as declaration,
  type CreateCounts,
} from "./sceneify-fixture.ts";

type Act = { op: "Sync" };

type Reply = { kind: "sync"; ok: boolean; tag?: string };

type Snapshot = MockOBSSocket.Snapshot & { creates: CreateCounts };

interface State {
  synced: boolean;
}

const makeAsyncService = (
  mock: ReturnType<typeof MockOBSSocket.make>
): OBSSocket.OBSSocket => ({
  call: (requestType, requestData, variables) =>
    OBSSocket.makeCall(
      Effect.yieldNow.pipe(
        Effect.andThen(mock.service.call(requestType, requestData))
      ),
      requestType,
      requestData,
      variables
    ),
  batch: (calls, options) =>
    Effect.yieldNow.pipe(Effect.andThen(mock.service.batch(calls, options))),
});

const makeRuntime = (mock: ReturnType<typeof MockOBSSocket.make>) =>
  ManagedRuntime.make(
    SceneifyModule.layer.pipe(
      Layer.provide(Layer.succeed(OBSSocket.OBSSocket, makeAsyncService(mock)))
    )
  );

const openApp = () => {
  const mock = MockOBSSocket.make();
  return { mock, runtime: makeRuntime(mock) };
};

type App = ReturnType<typeof openApp>;

const obsHost = host<App, Act, Reply, Snapshot>({
  open: () => openApp(),
  async act(app, _a) {
    const result = await app.runtime.runPromise(
      Effect.result(Scene.sync(declaration))
    );
    if (result._tag === "Success") {
      return { kind: "sync", ok: true };
    }
    const failure = result.failure as { _tag?: string };
    return { kind: "sync", ok: false, tag: failure?._tag ?? "Unknown" };
  },
  observe: (app) => ({
    ...app.mock.snapshot(),
    creates: countCreates(app.mock.calls),
  }),
  async close(app) {
    await app.runtime.dispose();
  },
});

export default test<Act, State, { obs: typeof obsHost }>({
  id: "sceneify-sync-concurrent",
  description: "concurrent Sceneify syncs create each declared resource exactly once",
  maxSteps: 8,
  concurrency: 2,
  state: () => ({ synced: false }),
  hosts: { obs: obsHost },
  choices() {
    return [
      choice<Act>({ op: "Sync" }, 3),
      choice<Act>({ op: "Sync" }, 2),
    ];
  },
  act(w, a) {
    w.hosts.obs.send(a);
  },
  reply(w, _sent, reply) {
    const r = reply as Reply;
    expect(r.ok, "sync-succeeds").toEqual(true);
    if (r.ok) w.state.synced = true;
  },
  check(w) {
    const snapshot = w.snapshots.obs;
    const main = snapshot.scenes.find((scene) => scene.name === "Main");
    const browserInput = snapshot.inputs.find((input) => input.name === "Browser");

    if (!w.state.synced) {
      assert(main === undefined, "scene-absent-before-sync", "Main exists before any sync");
      assert(
        browserInput === undefined,
        "input-absent-before-sync",
        "Browser exists before any sync"
      );
      return;
    }

    assert(main !== undefined, "scene-created", "Main is missing after sync");
    assert(browserInput !== undefined, "input-created", "Browser is missing after sync");

    const totalFilters =
      snapshot.scenes.reduce((count, scene) => count + scene.filters.length, 0) +
      snapshot.inputs.reduce((count, input) => count + input.filters.length, 0);
    expect(snapshot.creates.CreateScene, "scene-created-once").toEqual(
      snapshot.scenes.length
    );
    expect(snapshot.creates.CreateInput, "input-created-once").toEqual(
      snapshot.inputs.length
    );
    expect(snapshot.creates.CreateSourceFilter, "filters-created-once").toEqual(
      totalFilters
    );
    const markedItems = snapshot.scenes.reduce(
      (count, scene) =>
        count +
        scene.items.filter((item) => item.privateSettings.SCENEIFY !== undefined)
          .length,
      0
    );
    assert(
      snapshot.creates.CreateSceneItem <= markedItems,
      "scene-item-creates-bounded",
      `CreateSceneItem ran ${snapshot.creates.CreateSceneItem} times for ${markedItems} marked item(s)`
    );

    expect(browserInput.kind, "input-kind").toEqual("browser_source");
    expect(
      browserInput.filters.map((filter) => filter.name),
      "input-filters"
    ).toEqual(["ColorFix"]);
    expect(
      main.filters.map((filter) => filter.name),
      "scene-filters"
    ).toEqual(["SceneTint"]);
    const declaredItems = main.items.filter(
      (item) => item.sourceName === "Browser"
    );
    expect(declaredItems.length, "declared-item-count").toEqual(1);
    expect(
      declaredItems[0]?.privateSettings.SCENEIFY,
      "declared-item-metadata"
    ).toEqual({ key: "browser" });
  },
});
