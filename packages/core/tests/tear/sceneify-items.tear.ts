/**
 * Scene-item evolution and shared inputs: reordering, removing, duplicating
 * sources across items and scenes, and preserving a manual item in the scene.
 *
 *   pnpm --filter @sceneify/core test:tear:items
 */
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { Effect, Layer, ManagedRuntime } from "effect";
import { MockOBSSocket, Scene, Sceneify as SceneifyModule } from "../../src/index.ts";
import { browser } from "./sceneify-fixture.ts";

const mainA = Scene.declare({
  name: "Main",
  items: {
    browser: { source: browser, index: 0 },
    second: { source: browser, index: 1 },
  },
  filters: {},
});

const mainB = Scene.declare({
  name: "Main",
  items: {
    browser: { source: browser },
  },
  filters: {},
});

const alt = Scene.declare({
  name: "Alt",
  items: {
    browser: { source: browser },
  },
  filters: {},
});

type Act =
  | { op: "SyncMainA" }
  | { op: "SyncMainB" }
  | { op: "SyncAlt" }
  | { op: "AddManualItem" }
  | { op: "Restart" };

type Reply =
  | { kind: "sync"; scene: "Main" | "Alt"; mode: "A" | "B"; ok: boolean; creates: string[]; tag?: string }
  | { kind: "manual"; ok: boolean }
  | { kind: "restart" };

type Snapshot = MockOBSSocket.Snapshot;

interface State {
  mainMode: "A" | "B" | null;
  altMode: "A" | null;
  manualAdded: boolean;
}

const makeRuntime = (mock: ReturnType<typeof MockOBSSocket.make>) =>
  ManagedRuntime.make(
    SceneifyModule.layer.pipe(Layer.provide(mock.layer))
  );

const openApp = () => {
  const mock = MockOBSSocket.make();
  return { mock, runtime: makeRuntime(mock) };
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
      case "AddManualItem": {
        const result = await Effect.runPromise(
          Effect.result(
            app.mock.service.call("CreateSceneItem", {
              sceneName: "Main",
              sourceName: "Browser",
              sceneItemEnabled: false,
            })
          )
        );
        return { kind: "manual", ok: result._tag === "Success" };
      }
      case "SyncMainA":
      case "SyncMainB": {
        const mode = a.op === "SyncMainA" ? "A" : "B";
        const before = app.mock.calls.length;
        const result = await app.runtime.runPromise(
          Effect.result(
            mode === "A" ? Scene.sync(mainA) : Scene.sync(mainB)
          )
        );
        const creates = app.mock.calls
          .slice(before)
          .map((call) => call.requestType)
          .filter((requestType) =>
            /^(CreateScene|CreateInput|CreateSceneItem|CreateSourceFilter)$/.test(requestType)
          );
        if (result._tag === "Success") {
          return { kind: "sync", scene: "Main", mode, ok: true, creates };
        }
        const failure = result.failure as { _tag?: string };
        return {
          kind: "sync",
          scene: "Main",
          mode,
          ok: false,
          creates,
          tag: failure?._tag ?? "Unknown",
        };
      }
      case "SyncAlt": {
        const before = app.mock.calls.length;
        const result = await app.runtime.runPromise(
          Effect.result(Scene.sync(alt))
        );
        const creates = app.mock.calls
          .slice(before)
          .map((call) => call.requestType)
          .filter((requestType) =>
            /^(CreateScene|CreateInput|CreateSceneItem|CreateSourceFilter)$/.test(requestType)
          );
        if (result._tag === "Success") {
          return { kind: "sync", scene: "Alt", mode: "A", ok: true, creates };
        }
        const failure = result.failure as { _tag?: string };
        return {
          kind: "sync",
          scene: "Alt",
          mode: "A",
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

const sortedKeys = (items: Snapshot["scenes"][number]["items"]) =>
  items
    .filter((item) => item.privateSettings.SCENEIFY !== undefined)
    .sort((a, b) => a.index - b.index)
    .map((item) => (item.privateSettings.SCENEIFY as { key: string }).key);

export default test<Act, State, { obs: typeof obsHost }>({
  id: "sceneify-items",
  description: "Sceneify reconciles scene items across declarations and shared input scenes",
  maxSteps: 12,
  state: () => ({ mainMode: null, altMode: null, manualAdded: false }),
  hosts: { obs: obsHost },
  choices(w) {
    const snapshot = w.snapshots.obs;
    const main = snapshot.scenes.find((scene) => scene.name === "Main");
    const hasBrowser = snapshot.inputs.some((input) => input.name === "Browser");
    const hasManualItem = main?.items.some(
      (item) => item.privateSettings.SCENEIFY === undefined
    );
    const options: Choice<Act>[] = [
      choice<Act>({ op: "SyncMainA" }, 2),
      choice<Act>({ op: "SyncMainB" }, 2),
      choice<Act>({ op: "SyncAlt" }, 2),
      choice<Act>({ op: "Restart" }),
    ];
    if (main !== undefined && hasBrowser && !hasManualItem) {
      options.push(choice<Act>({ op: "AddManualItem" }));
    }
    return options;
  },
  act(w, a) {
    w.hosts.obs.send(a);
  },
  reply(w, sent, reply) {
    const r = reply as Reply;
    if (r.kind === "restart") return;
    if (r.kind === "manual") {
      expect(r.ok, "manual-item-created").toEqual(true);
      w.state.manualAdded = true;
      return;
    }
    expect(r.ok, "sync-succeeds").toEqual(true);
    if (!r.ok) return;
    const previous = r.scene === "Main" ? w.state.mainMode : w.state.altMode;
    if (previous === r.mode) {
      expect(r.creates, "sync-reuses-resources").toEqual([]);
    }
    if (r.scene === "Main") w.state.mainMode = r.mode;
    else w.state.altMode = "A";
  },
  check(w) {
    const snapshot = w.snapshots.obs;
    const main = snapshot.scenes.find((scene) => scene.name === "Main");
    const altScene = snapshot.scenes.find((scene) => scene.name === "Alt");
    const browserInputs = snapshot.inputs.filter((input) => input.name === "Browser");

    if (w.state.mainMode === null && w.state.altMode === null) {
      assert(main === undefined, "main-absent-before-sync", "Main exists before any sync");
      assert(altScene === undefined, "alt-absent-before-sync", "Alt exists before any sync");
      assert(browserInputs.length === 0, "browser-absent-before-sync", "Browser exists before any sync");
      return;
    }

    assert(browserInputs.length === 1, "shared-input-single", `expected one Browser input, saw ${browserInputs.length}`);

    if (w.state.mainMode !== null) {
      assert(main !== undefined, "main-created", "Main is missing after sync");
      const declared = main.items.filter(
        (item) => item.privateSettings.SCENEIFY !== undefined
      );
      const manual = main.items.filter(
        (item) => item.privateSettings.SCENEIFY === undefined
      );
      expect(sortedKeys(main.items), "main-item-keys").toEqual(
        w.state.mainMode === "A" ? ["browser", "second"] : ["browser"]
      );
      assert(
        declared.every((item) => item.sourceName === "Browser"),
        "declared-items-use-browser",
        "a declared Main item references an unexpected source"
      );
      assert(
        manual.length === (w.state.manualAdded ? 1 : 0),
        "manual-item-preserved",
        `expected ${w.state.manualAdded ? 1 : 0} manual Main item(s), saw ${manual.length}`
      );
      if (w.state.manualAdded) {
        expect(manual[0]?.sourceName, "manual-item-source").toEqual("Browser");
        expect(manual[0]?.enabled, "manual-item-unchanged").toEqual(false);
      }
    } else {
      assert(main === undefined, "main-still-absent", "Main exists without being synced");
    }

    if (w.state.altMode !== null) {
      assert(altScene !== undefined, "alt-created", "Alt is missing after sync");
      expect(sortedKeys(altScene.items), "alt-item-keys").toEqual(["browser"]);
      assert(
        altScene.items.every(
          (item) =>
            item.sourceName === "Browser" &&
            item.privateSettings.SCENEIFY !== undefined
        ),
        "alt-items-use-browser",
        "an Alt item references an unexpected source or is unmarked"
      );
    } else {
      assert(altScene === undefined, "alt-still-absent", "Alt exists without being synced");
    }
  },
});
