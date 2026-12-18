/**
 * Failure matrix: one injected OBS failure at each mutation boundary, followed
 * by a retry on the same Sceneify runtime that must converge to the declared
 * scene without duplicates or lost ownership metadata.
 *
 *   pnpm --filter @sceneify/core test:tear:failures
 */
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { Effect, Layer, ManagedRuntime } from "effect";
import { MockOBSSocket, Scene, Sceneify as SceneifyModule } from "../../src/index.ts";
import { sceneDeclaration as declaration } from "./sceneify-fixture.ts";

type FailureSeed = NonNullable<MockOBSSocket.Options["failures"]>[number];
type Phase = "before" | "after";

const FAILURE_SPECS: ReadonlyArray<{ requestType: string; phase: Phase }> = [
  { requestType: "CreateScene", phase: "before" },
  { requestType: "CreateScene", phase: "after" },
  { requestType: "CreateSourceFilter", phase: "before" },
  { requestType: "CreateSourceFilter", phase: "after" },
  { requestType: "CreateInput", phase: "before" },
  { requestType: "CreateInput", phase: "after" },
  { requestType: "SetSourcePrivateSettings", phase: "before" },
  { requestType: "SetSourcePrivateSettings", phase: "after" },
  { requestType: "SetSourceFilterSettings", phase: "before" },
  { requestType: "SetSourceFilterSettings", phase: "after" },
  { requestType: "SetSourceFilterEnabled", phase: "before" },
  { requestType: "SetSourceFilterEnabled", phase: "after" },
  { requestType: "SetSceneItemPrivateSettings", phase: "before" },
  { requestType: "SetSceneItemPrivateSettings", phase: "after" },
  { requestType: "SetSceneItemEnabled", phase: "before" },
  { requestType: "SetSceneItemEnabled", phase: "after" },
  { requestType: "SetSceneItemLocked", phase: "before" },
  { requestType: "SetSceneItemLocked", phase: "after" },
];

type Act =
  | { op: "Sync" }
  | { op: "InjectFailure"; requestType: string; phase: Phase };

type Reply =
  | { kind: "sync"; ok: boolean; creates: string[]; tag?: string }
  | { kind: "failure-queued" };

type Snapshot = MockOBSSocket.Snapshot & { queuedFailure: boolean };

interface State {
  injected: boolean;
  expectFailure: boolean;
  synced: boolean;
}

const makeRuntime = (mock: ReturnType<typeof MockOBSSocket.make>) =>
  ManagedRuntime.make(
    SceneifyModule.layer.pipe(Layer.provide(mock.layer))
  );

const openApp = () => {
  const failures: FailureSeed[] = [];
  const mock = MockOBSSocket.make({ failures });
  return {
    mock,
    failures,
    runtime: makeRuntime(mock),
    queuedFailure: false,
  };
};

type App = ReturnType<typeof openApp>;

const obsHost = host<App, Act, Reply, Snapshot>({
  open: () => openApp(),
  async act(app, a) {
    if (a.op === "InjectFailure") {
      app.failures.push({
        requestType: a.requestType,
        occurrence: 1,
        phase: a.phase,
        code: 500,
        message: `injected ${a.phase} failure for ${a.requestType}`,
      });
      app.queuedFailure = true;
      return { kind: "failure-queued" };
    }
    const before = app.mock.calls.length;
    const result = await app.runtime.runPromise(
      Effect.result(Scene.sync(declaration))
    );
    app.queuedFailure = false;
    const creates = app.mock.calls
      .slice(before)
      .map((call) => call.requestType)
      .filter((requestType) =>
        /^(CreateScene|CreateInput|CreateSceneItem|CreateSourceFilter)$/.test(requestType)
      );
    if (result._tag === "Success") {
      return { kind: "sync", ok: true, creates };
    }
    const failure = result.failure as { _tag?: string };
    return {
      kind: "sync",
      ok: false,
      creates,
      tag: failure?._tag ?? "Unknown",
    };
  },
  observe: (app) => ({
    ...app.mock.snapshot(),
    queuedFailure: app.queuedFailure,
  }),
  async close(app) {
    await app.runtime.dispose();
  },
});

export default test<Act, State, { obs: typeof obsHost }>({
  id: "sceneify-failures",
  description: "Sceneify converges after a failure at any sync mutation boundary",
  maxSteps: 8,
  state: () => ({ injected: false, expectFailure: false, synced: false }),
  hosts: { obs: obsHost },
  choices(w) {
    const snapshot = w.snapshots.obs;
    const fresh = snapshot.scenes.length === 0 && snapshot.inputs.length === 0;
    const options: Choice<Act>[] = [choice<Act>({ op: "Sync" }, 3)];
    if (fresh && !snapshot.queuedFailure && !w.state.injected) {
      for (const spec of FAILURE_SPECS) {
        options.push(
          choice<Act>({ op: "InjectFailure", ...spec }, 2)
        );
      }
    }
    return options;
  },
  act(w, a) {
    w.hosts.obs.send(a);
  },
  reply(w, _sent, reply) {
    const r = reply as Reply;
    if (r.kind === "failure-queued") {
      w.state.injected = true;
      w.state.expectFailure = true;
      return;
    }
    if (w.state.expectFailure) {
      expect(r.ok, "failure-propagates").toEqual(false);
      expect(r.tag, "failure-tag").toEqual("OBSError");
      w.state.expectFailure = false;
      return;
    }
    expect(r.ok, "sync-succeeds").toEqual(true);
    if (!r.ok) return;
    if (w.state.synced) {
      expect(r.creates, "sync-reuses-resources").toEqual([]);
    }
    w.state.synced = true;
  },
  check(w) {
    if (!w.state.synced) return;
    const snapshot = w.snapshots.obs;
    const main = snapshot.scenes.find((scene) => scene.name === "Main");
    const browserInput = snapshot.inputs.find((input) => input.name === "Browser");

    assert(main !== undefined, "scene-created", "Main is missing after sync");
    assert(browserInput !== undefined, "input-created", "Browser is missing after sync");
    expect(snapshot.scenes.map((scene) => scene.name), "scene-list").toEqual(["Main"]);
    expect(snapshot.inputs.map((input) => input.name), "input-list").toEqual(["Browser"]);
    expect(browserInput.kind, "input-kind").toEqual("browser_source");
    expect(browserInput.settings, "input-settings").toEqual({
      url: "https://example.com",
      width: 640,
      height: 360,
    });
    expect(
      browserInput.filters.map((filter) => ({
        name: filter.name,
        kind: filter.kind,
        enabled: filter.enabled,
        settings: filter.settings,
      })),
      "input-filters"
    ).toEqual([
      {
        name: "ColorFix",
        kind: "color_filter_v2",
        enabled: false,
        settings: { brightness: 0.25 },
      },
    ]);
    expect(
      main.filters.map((filter) => ({
        name: filter.name,
        kind: filter.kind,
        enabled: filter.enabled,
        settings: filter.settings,
      })),
      "scene-filters"
    ).toEqual([
      {
        name: "SceneTint",
        kind: "color_filter_v2",
        enabled: true,
        settings: { brightness: 0.5 },
      },
    ]);
    const declaredItems = main.items.filter(
      (item) => item.privateSettings.SCENEIFY !== undefined
    );
    expect(declaredItems.length, "declared-item-count").toEqual(1);
    expect(declaredItems[0]?.sourceName, "declared-item-source").toEqual("Browser");
    expect(
      declaredItems[0]?.privateSettings.SCENEIFY,
      "declared-item-metadata"
    ).toEqual({ key: "browser" });
  },
});
