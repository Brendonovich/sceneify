/**
 * Failure recovery: a CreateInput whose response is lost fails the sync, then a
 * retry on the same Sceneify runtime recovers the already-created input instead
 * of treating it as a manual conflict or creating duplicates.
 *
 *   pnpm --filter @sceneify/core test:tear:recovery
 */
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { Effect, Layer, ManagedRuntime } from "effect";
import { MockOBSSocket, Scene, Sceneify as SceneifyModule } from "../../src/index.ts";
import { sceneDeclaration as declaration } from "./sceneify-fixture.ts";

type FailureSeed = NonNullable<MockOBSSocket.Options["failures"]>[number];

type Act = { op: "Sync" } | { op: "FailNextInput" };

type Reply =
  | { kind: "sync"; ok: boolean; creates: string[]; tag?: string }
  | { kind: "fail-queued" };

type Snapshot = MockOBSSocket.Snapshot & { queuedFailure: boolean };

interface State {
  synced: boolean;
  expectFailure: boolean;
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
    if (a.op === "FailNextInput") {
      app.failures.push({
        requestType: "CreateInput",
        occurrence: 1,
        phase: "after",
        code: 500,
        message: "injected lost CreateInput response",
      });
      app.queuedFailure = true;
      return { kind: "fail-queued" };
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
        /^(CreateScene|CreateInput|CreateSceneItem|CreateSourceFilter)$/.test(
          requestType
        )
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
  id: "sceneify-recovery",
  description: "Sceneify recovers from a lost CreateInput response on retry",
  maxSteps: 8,
  state: () => ({ synced: false, expectFailure: false }),
  hosts: { obs: obsHost },
  choices(w) {
    const snapshot = w.snapshots.obs;
    const hasBrowser = snapshot.inputs.some((input) => input.name === "Browser");
    const options: Choice<Act>[] = [choice<Act>({ op: "Sync" }, 3)];
    if (!hasBrowser && !snapshot.queuedFailure) {
      options.push(choice<Act>({ op: "FailNextInput" }));
    }
    return options;
  },
  act(w, a) {
    w.hosts.obs.send(a);
  },
  reply(w, _sent, reply) {
    const r = reply as Reply;
    if (r.kind === "fail-queued") {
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
    const snapshot = w.snapshots.obs;
    const main = snapshot.scenes.find((scene) => scene.name === "Main");
    const browserInput = snapshot.inputs.find((input) => input.name === "Browser");

    if (!w.state.synced) {
      if (browserInput !== undefined) {
        expect(
          browserInput.privateSettings.SCENEIFY,
          "unclaimed-after-failure"
        ).toEqual(undefined);
      }
      return;
    }

    assert(main !== undefined, "scene-created", "Main is missing after sync");
    assert(browserInput !== undefined, "input-created", "Browser is missing after sync");
    expect(snapshot.inputs.map((input) => input.name), "input-list").toEqual([
      "Browser",
    ]);
    expect(snapshot.scenes.map((scene) => scene.name), "scene-list").toEqual([
      "Main",
    ]);
    expect(browserInput.kind, "input-kind").toEqual("browser_source");
    expect(browserInput.settings, "input-settings").toEqual({
      url: "https://example.com",
      width: 640,
      height: 360,
    });
    expect(
      browserInput.privateSettings.SCENEIFY,
      "input-metadata"
    ).toEqual({ filters: [{ key: "colorFix", name: "ColorFix" }] });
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
