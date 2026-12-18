/**
 * Lost batch responses: creation + ownership metadata travel in one batch, so a
 * dropped response leaves marked resources and a sync (even after restart)
 * converges without conflicts or duplicate scene items.
 *
 *   pnpm --filter @sceneify/core test:tear
 */
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { Effect, Layer, ManagedRuntime } from "effect";
import { MockOBSSocket, Scene, Sceneify as SceneifyModule } from "../../src/index.ts";
import { sceneDeclaration as declaration } from "./sceneify-fixture.ts";

type BatchFailureSeed = NonNullable<MockOBSSocket.Options["batchFailures"]>[number];

type Act =
  | { op: "Sync" }
  | { op: "Restart" }
  | { op: "LoseBatchResponse"; offset: number };

type Reply =
  | {
      kind: "sync";
      ok: boolean;
      failureTriggered: boolean;
      tag?: string;
    }
  | { kind: "restart" }
  | { kind: "batch-failure-queued" };

type Snapshot = MockOBSSocket.Snapshot & { queuedBatchFailure: boolean };

interface State {
  synced: boolean;
}

const makeRuntime = (mock: ReturnType<typeof MockOBSSocket.make>) =>
  ManagedRuntime.make(SceneifyModule.layer.pipe(Layer.provide(mock.layer)));

const openApp = () => {
  const batchFailures: BatchFailureSeed[] = [];
  const mock = MockOBSSocket.make({ batchFailures });
  return {
    mock,
    batchFailures,
    runtime: makeRuntime(mock),
    queuedOccurrence: undefined as number | undefined,
  };
};

type App = ReturnType<typeof openApp>;

const obsHost = host<App, Act, Reply, Snapshot>({
  open: () => openApp(),
  async act(app, a) {
    if (a.op === "Restart") {
      await app.runtime.dispose();
      app.runtime = makeRuntime(app.mock);
      return { kind: "restart" };
    }
    if (a.op === "LoseBatchResponse") {
      const occurrence = app.mock.batches.length + 1 + a.offset;
      app.batchFailures.push({
        occurrence,
        phase: "after",
        code: 500,
        message: "injected lost batch response",
      });
      app.queuedOccurrence = occurrence;
      return { kind: "batch-failure-queued" };
    }
    const beforeBatches = app.mock.batches.length;
    const result = await app.runtime.runPromise(
      Effect.result(Scene.sync(declaration))
    );
    const afterBatches = app.mock.batches.length;
    const failureTriggered =
      app.queuedOccurrence !== undefined &&
      app.queuedOccurrence > beforeBatches &&
      app.queuedOccurrence <= afterBatches;
    app.batchFailures.length = 0;
    app.queuedOccurrence = undefined;
    if (result._tag === "Success") {
      return { kind: "sync", ok: true, failureTriggered };
    }
    const failure = result.failure as { _tag?: string };
    return {
      kind: "sync",
      ok: false,
      failureTriggered,
      tag: failure?._tag ?? "Unknown",
    };
  },
  observe: (app) => ({
    ...app.mock.snapshot(),
    queuedBatchFailure: app.queuedOccurrence !== undefined,
  }),
  async close(app) {
    await app.runtime.dispose();
  },
});

export default test<Act, State, { obs: typeof obsHost }>({
  id: "sceneify-batch-recovery",
  description: "Sceneify recovers from lost batch responses across restarts",
  maxSteps: 12,
  state: () => ({ synced: false }),
  hosts: { obs: obsHost },
  choices(w) {
    const snapshot = w.snapshots.obs;
    const options: Choice<Act>[] = [
      choice<Act>({ op: "Sync" }, 3),
      choice<Act>({ op: "Restart" }),
    ];
    if (!snapshot.queuedBatchFailure && !w.state.synced) {
      for (let offset = 0; offset <= 4; offset += 1) {
        options.push(choice<Act>({ op: "LoseBatchResponse", offset }, 2));
      }
    }
    return options;
  },
  act(w, a) {
    w.hosts.obs.send(a);
  },
  reply(w, _sent, reply) {
    const r = reply as Reply;
    if (r.kind === "restart" || r.kind === "batch-failure-queued") return;
    if (r.failureTriggered) {
      expect(r.ok, "failure-propagates").toEqual(false);
      expect(r.tag, "failure-tag").toEqual("OBSError");
      return;
    }
    expect(r.ok, "sync-succeeds").toEqual(true);
    if (r.ok) w.state.synced = true;
  },
  check(w) {
    if (!w.state.synced) return;
    const snapshot = w.snapshots.obs;
    const main = snapshot.scenes.find((scene) => scene.name === "Main");
    const browser = snapshot.inputs.find((input) => input.name === "Browser");
    assert(main !== undefined, "scene-created", "Main is missing after sync");
    assert(browser !== undefined, "input-created", "Browser is missing after sync");
    expect(snapshot.scenes.map((scene) => scene.name), "scene-list").toEqual(["Main"]);
    expect(snapshot.inputs.map((input) => input.name), "input-list").toEqual(["Browser"]);
    expect(
      browser.filters.map((filter) => filter.name),
      "input-filters"
    ).toEqual(["ColorFix"]);
    expect(
      main.filters.map((filter) => filter.name),
      "scene-filters"
    ).toEqual(["SceneTint"]);
    const declared = main.items.filter(
      (item) => item.privateSettings.SCENEIFY !== undefined
    );
    expect(declared.length, "declared-item-count").toEqual(1);
    expect(declared[0]?.sourceName, "declared-item-source").toEqual("Browser");
    expect(
      declared[0]?.privateSettings.SCENEIFY,
      "declared-item-metadata"
    ).toEqual({ key: "browser" });
    expect(main.items.length, "main-item-count").toEqual(1);
  },
});
