/**
 * Sceneify's declared-scene sync as a Tear model: repeated syncs and restarts
 * must reconcile the same OBS resources without recreating them or touching
 * manually created inputs. Runs in-process against the stateful MockOBSSocket.
 *
 *   pnpm --filter @sceneify/core test:tear
 */
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { Effect, Layer, ManagedRuntime } from "effect";
import { MockOBSSocket, Scene, Sceneify as SceneifyModule } from "../../src/index.ts";
import { sceneDeclaration as declaration } from "./sceneify-fixture.ts";

type Act =
  | { op: "Sync" }
  | { op: "Restart" }
  | { op: "AddManual" };

type Reply =
  | { kind: "sync"; ok: true; creates: string[] }
  | { kind: "sync"; ok: false; creates: string[]; tag: string }
  | { kind: "restart" }
  | { kind: "manual"; ok: true };

type Snapshot = MockOBSSocket.Snapshot;

interface State {
  synced: boolean;
}

const makeRuntime = (mock: ReturnType<typeof MockOBSSocket.make>) =>
  ManagedRuntime.make(
    SceneifyModule.layer.pipe(Layer.provide(mock.layer))
  );

const openApp = () => {
  const mock = MockOBSSocket.make();
  return {
    mock,
    runtime: makeRuntime(mock),
  };
};

type App = ReturnType<typeof openApp>;

const obsHost = host<App, Act, Reply, Snapshot>({
  open: () => openApp(),
  async act(app, a) {
    switch (a.op) {
      case "Restart": {
        await app.runtime.dispose();
        app.runtime = makeRuntime(app.mock);
        return { kind: "restart" };
      }
      case "AddManual": {
        await Effect.runPromise(
          app.mock.service.call("CreateInput", {
            sceneName: "Main",
            inputName: "Manual",
            inputKind: "color_source_v3",
            inputSettings: { color: 42 },
          })
        );
        return { kind: "manual", ok: true };
      }
      case "Sync": {
        const before = app.mock.calls.length;
        const result = await app.runtime.runPromise(
          Effect.result(Scene.sync(declaration))
        );
        const creates = app.mock.calls
          .slice(before)
          .map((call) => call.requestType)
          .filter((requestType) => /^(CreateScene|CreateInput|CreateSceneItem|CreateSourceFilter)$/.test(requestType));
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
      }
    }
  },
  observe: (app) => app.mock.snapshot(),
  async close(app) {
    await app.runtime.dispose();
  },
});

export default test<Act, State, { obs: typeof obsHost }>({
  id: "sceneify-sync",
  description: "Sceneify reconciles declared scenes idempotently across syncs and restarts",
  maxSteps: 10,
  state: () => ({ synced: false }),
  hosts: { obs: obsHost },
  choices(w) {
    const snapshot = w.snapshots.obs;
    const hasMain = snapshot.scenes.some((scene) => scene.name === "Main");
    const hasManual = snapshot.inputs.some((input) => input.name === "Manual");
    const options: Choice<Act>[] = [
      choice<Act>({ op: "Sync" }, 3),
      choice<Act>({ op: "Restart" }),
    ];
    if (hasMain && !hasManual) {
      options.push(choice<Act>({ op: "AddManual" }));
    }
    return options;
  },
  act(w, a) {
    w.hosts.obs.send(a);
  },
  reply(w, sent, reply) {
    const r = reply as Reply;
    if (r.kind === "sync") {
      expect(r.ok, "sync-succeeds").toEqual(true);
      if (!r.ok) return;
      if (w.state.synced) {
        expect(r.creates, "sync-reuses-resources").toEqual([]);
      }
      w.state.synced = true;
    }
    if (r.kind === "manual") {
      expect(r.ok, "manual-created").toEqual(true);
    }
  },
  check(w) {
    const snapshot = w.snapshots.obs;
    const main = snapshot.scenes.find((scene) => scene.name === "Main");
    const browserInput = snapshot.inputs.find((input) => input.name === "Browser");
    const manual = snapshot.inputs.find((input) => input.name === "Manual");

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
      (item) => item.sourceName === "Browser"
    );
    expect(declaredItems.length, "declared-item-count").toEqual(1);
    expect(
      declaredItems[0]?.privateSettings.SCENEIFY,
      "declared-item-metadata"
    ).toEqual({ key: "browser" });

    if (manual !== undefined) {
      expect(manual.kind, "manual-kind").toEqual("color_source_v3");
      expect(manual.settings, "manual-settings").toEqual({ color: 42 });
      expect(
        manual.privateSettings.SCENEIFY,
        "manual-input-unmarked"
      ).toEqual(undefined);
      const manualItem = main.items.find(
        (item) => item.sourceName === "Manual"
      );
      assert(
        manualItem !== undefined,
        "manual-item-present",
        "Manual scene item was removed by sync"
      );
      expect(
        manualItem.privateSettings.SCENEIFY,
        "manual-item-unmarked"
      ).toEqual(undefined);
    }
  },
});
