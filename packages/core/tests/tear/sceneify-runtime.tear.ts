/**
 * Dynamic runtime API and registry: Scene.createItem, item remove/duplicate,
 * declared-item protection, manual conflict, and runtime state accessors.
 *
 *   pnpm --filter @sceneify/core test:tear:runtime
 */
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import {
  InputType,
  MockOBSSocket,
  Scene,
  Sceneify as SceneifyModule,
} from "../../src/index.ts";
import { BrowserSource, sceneDeclaration } from "./sceneify-fixture.ts";

class ColorSource extends InputType("color_source_v3", {
  color: Schema.Number,
}) {}

interface RuntimeItem {
  readonly id: number;
  readonly declared: boolean;
  remove(): Effect.Effect<void, any>;
  duplicate(destination?: string): Effect.Effect<RuntimeItem, any>;
  getEnabled(): Effect.Effect<boolean, any>;
  setEnabled(enabled: boolean): Effect.Effect<void, any>;
  setTransform(transform: Record<string, unknown>): Effect.Effect<void, any>;
}

interface SceneHandle {
  item(key: string): RuntimeItem;
  createItem(config: {
    type: any;
    name: string;
    settings?: Record<string, unknown>;
  }): Effect.Effect<RuntimeItem, any>;
}

type Act =
  | { op: "Sync" }
  | { op: "CreateDynamic" }
  | { op: "ReuseExisting" }
  | { op: "AddManualInput" }
  | { op: "CreateManualConflict" }
  | { op: "RemoveDeclared" }
  | { op: "RemoveDynamic" }
  | { op: "DuplicateDynamic" }
  | { op: "ToggleBrowser" }
  | { op: "MoveBrowser" };

type Reply =
  | { kind: "sync"; ok: boolean; tag?: string }
  | { kind: "create"; ok: boolean; tag?: string }
  | { kind: "remove"; ok: boolean; tag?: string }
  | { kind: "remove-declared"; ok: boolean; tag?: string }
  | { kind: "manual"; ok: boolean }
  | { kind: "toggle"; ok: boolean; enabled?: boolean }
  | { kind: "move"; ok: boolean };

type Snapshot = MockOBSSocket.Snapshot & {
  dynamicCount: number;
  registry: { browser: boolean; dynamic: boolean; manual: boolean };
};

interface State {
  synced: boolean;
  dynamicCreated: boolean;
  manualAdded: boolean;
  conflictDone: boolean;
  browserEnabled: boolean;
  browserX: number;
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
    scene: undefined as SceneHandle | undefined,
    dynamicItems: [] as RuntimeItem[],
    registry: { browser: false, dynamic: false, manual: false },
  };
};

type App = ReturnType<typeof openApp>;

const describeFailure = (failure: unknown) => {
  const value = failure as { _tag?: string };
  return value?._tag ?? "Unknown";
};

const refreshRegistry = async (app: App) => {
  app.registry = await app.runtime.runPromise(
    Effect.gen(function* () {
      const sceneify = yield* SceneifyModule.Sceneify;
      return {
        browser: yield* sceneify.hasInput("Browser"),
        dynamic: yield* sceneify.hasInput("Dynamic"),
        manual: yield* sceneify.hasInput("Manual"),
      };
    })
  );
};

const obsHost = host<App, Act, Reply, Snapshot>({
  open: () => openApp(),
  async act(app, a) {
    switch (a.op) {
      case "Sync": {
        const result = await app.runtime.runPromise(
          Effect.result(Scene.sync(sceneDeclaration))
        );
        await refreshRegistry(app);
        if (result._tag === "Success") {
          app.scene = result.success as unknown as SceneHandle;
          return { kind: "sync", ok: true };
        }
        return { kind: "sync", ok: false, tag: describeFailure(result.failure) };
      }
      case "CreateDynamic": {
        if (!app.scene) return { kind: "create", ok: false, tag: "NoScene" };
        const result = await app.runtime.runPromise(
          Effect.result(
            app.scene.createItem({
              type: ColorSource,
              name: "Dynamic",
              settings: { color: 7 },
            })
          )
        );
        await refreshRegistry(app);
        if (result._tag === "Success") {
          app.dynamicItems.push(result.success);
          return { kind: "create", ok: true };
        }
        return { kind: "create", ok: false, tag: describeFailure(result.failure) };
      }
      case "ReuseExisting": {
        if (!app.scene) return { kind: "create", ok: false, tag: "NoScene" };
        const result = await app.runtime.runPromise(
          Effect.result(
            app.scene.createItem({ type: BrowserSource, name: "Browser" })
          )
        );
        await refreshRegistry(app);
        if (result._tag === "Success") {
          app.dynamicItems.push(result.success);
          return { kind: "create", ok: true };
        }
        return { kind: "create", ok: false, tag: describeFailure(result.failure) };
      }
      case "AddManualInput": {
        const result = await Effect.runPromise(
          Effect.result(
            app.mock.service.call("CreateInput", {
              sceneName: "Main",
              inputName: "Manual",
              inputKind: "color_source_v3",
              inputSettings: { color: 99 },
            })
          )
        );
        await refreshRegistry(app);
        return { kind: "manual", ok: result._tag === "Success" };
      }
      case "CreateManualConflict": {
        if (!app.scene) return { kind: "create", ok: false, tag: "NoScene" };
        const result = await app.runtime.runPromise(
          Effect.result(
            app.scene.createItem({ type: ColorSource, name: "Manual" })
          )
        );
        await refreshRegistry(app);
        if (result._tag === "Success") return { kind: "create", ok: true };
        return { kind: "create", ok: false, tag: describeFailure(result.failure) };
      }
      case "RemoveDeclared": {
        if (!app.scene) return { kind: "remove-declared", ok: false, tag: "NoScene" };
        const result = await app.runtime.runPromise(
          Effect.result(app.scene.item("browser").remove())
        );
        return result._tag === "Success"
          ? { kind: "remove-declared", ok: true }
          : { kind: "remove-declared", ok: false, tag: describeFailure(result.failure) };
      }
      case "RemoveDynamic": {
        const item = app.dynamicItems.pop();
        if (!item) return { kind: "remove", ok: false, tag: "NoDynamicItem" };
        const result = await app.runtime.runPromise(
          Effect.result(item.remove())
        );
        await refreshRegistry(app);
        return result._tag === "Success"
          ? { kind: "remove", ok: true }
          : { kind: "remove", ok: false, tag: describeFailure(result.failure) };
      }
      case "DuplicateDynamic": {
        const item = app.dynamicItems[app.dynamicItems.length - 1];
        if (!item) return { kind: "create", ok: false, tag: "NoDynamicItem" };
        const result = await app.runtime.runPromise(
          Effect.result(item.duplicate())
        );
        await refreshRegistry(app);
        if (result._tag === "Success") {
          app.dynamicItems.push(result.success);
          return { kind: "create", ok: true };
        }
        return { kind: "create", ok: false, tag: describeFailure(result.failure) };
      }
      case "ToggleBrowser": {
        if (!app.scene) return { kind: "toggle", ok: false };
        const result = await app.runtime.runPromise(
          Effect.gen(function* () {
            const item = app.scene!.item("browser");
            const current = yield* item.getEnabled();
            const next = !current;
            yield* item.setEnabled(next);
            return next;
          }).pipe(Effect.result)
        );
        return result._tag === "Success"
          ? { kind: "toggle", ok: true, enabled: result.success }
          : { kind: "toggle", ok: false };
      }
      case "MoveBrowser": {
        if (!app.scene) return { kind: "move", ok: false };
        const result = await app.runtime.runPromise(
          Effect.result(
            app.scene.item("browser").setTransform({ positionX: 42 })
          )
        );
        return { kind: "move", ok: result._tag === "Success" };
      }
    }
  },
  observe: (app) => ({
    ...app.mock.snapshot(),
    dynamicCount: app.dynamicItems.length,
    registry: app.registry,
  }),
  async close(app) {
    await app.runtime.dispose();
  },
});

export default test<Act, State, { obs: typeof obsHost }>({
  id: "sceneify-runtime",
  description: "Sceneify dynamic items, runtime accessors, and registry state",
  maxSteps: 12,
  state: () => ({
    synced: false,
    dynamicCreated: false,
    manualAdded: false,
    conflictDone: false,
    browserEnabled: true,
    browserX: 0,
  }),
  hosts: { obs: obsHost },
  choices(w) {
    const snapshot = w.snapshots.obs;
    const main = snapshot.scenes.find((scene) => scene.name === "Main");
    const hasBrowser = snapshot.inputs.some((input) => input.name === "Browser");
    const hasManual = snapshot.inputs.some((input) => input.name === "Manual");
    const options: Choice<Act>[] = [choice<Act>({ op: "Sync" }, 2)];
    if (main && hasBrowser) {
      const dynamicExists = snapshot.inputs.some((input) => input.name === "Dynamic");
      if (!dynamicExists) options.push(choice<Act>({ op: "CreateDynamic" }, 2));
      options.push(choice<Act>({ op: "ReuseExisting" }, 2));
      options.push(choice<Act>({ op: "RemoveDeclared" }));
      options.push(choice<Act>({ op: "ToggleBrowser" }));
      if (w.state.browserX === 0) options.push(choice<Act>({ op: "MoveBrowser" }));
      if (snapshot.dynamicCount > 0) {
        options.push(choice<Act>({ op: "RemoveDynamic" }, 2));
        options.push(choice<Act>({ op: "DuplicateDynamic" }, 2));
      }
      if (!hasManual) options.push(choice<Act>({ op: "AddManualInput" }, 2));
      if (hasManual && !w.state.conflictDone) {
        options.push(choice<Act>({ op: "CreateManualConflict" }, 2));
      }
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
      if (r.ok) {
        w.state.synced = true;
        w.state.browserEnabled = true;
      }
      return;
    }
    if (r.kind === "create") {
      if (sent.action.op === "CreateManualConflict") {
        expect(r.ok, "manual-conflict-fails").toEqual(false);
        expect(r.tag, "manual-conflict-tag").toEqual("NameConflictError");
        w.state.conflictDone = true;
        return;
      }
      expect(r.ok, "create-item-succeeds").toEqual(true);
      if (sent.action.op === "CreateDynamic") w.state.dynamicCreated = true;
      return;
    }
    if (r.kind === "remove-declared") {
      expect(r.ok, "declared-remove-rejected").toEqual(false);
      expect(r.tag, "declared-remove-tag").toEqual("DeclaredSceneItemRemovalError");
      return;
    }
    if (r.kind === "remove") {
      expect(r.ok, "dynamic-remove-succeeds").toEqual(true);
      return;
    }
    if (r.kind === "manual") {
      expect(r.ok, "manual-created").toEqual(true);
      w.state.manualAdded = true;
      return;
    }
    if (r.kind === "toggle") {
      expect(r.ok, "toggle-succeeds").toEqual(true);
      if (r.ok && r.enabled !== undefined) w.state.browserEnabled = r.enabled;
      return;
    }
    if (r.kind === "move") {
      expect(r.ok, "move-succeeds").toEqual(true);
      w.state.browserX = 42;
    }
  },
  check(w) {
    const snapshot = w.snapshots.obs;
    const main = snapshot.scenes.find((scene) => scene.name === "Main");
    const browserInput = snapshot.inputs.find((input) => input.name === "Browser");
    const dynamicInput = snapshot.inputs.find((input) => input.name === "Dynamic");
    const manualInput = snapshot.inputs.find((input) => input.name === "Manual");

    if (!w.state.synced) {
      assert(main === undefined, "main-absent-before-sync", "Main exists before sync");
      return;
    }

    assert(main !== undefined, "main-created", "Main is missing after sync");
    assert(browserInput !== undefined, "browser-created", "Browser is missing after sync");
    expect(
      snapshot.inputs.filter((input) => input.name === "Browser").length,
      "browser-input-single"
    ).toEqual(1);
    expect(dynamicInput !== undefined, "dynamic-input-exists").toEqual(
      w.state.dynamicCreated
    );
    if (dynamicInput !== undefined) {
      expect(dynamicInput.kind, "dynamic-kind").toEqual("color_source_v3");
      expect(dynamicInput.settings, "dynamic-settings").toEqual({ color: 7 });
    }
    expect(manualInput !== undefined, "manual-input-exists").toEqual(
      w.state.manualAdded
    );

    const declared = main.items.filter(
      (item) => Boolean(item.privateSettings.SCENEIFY)
    );
    const undeclared = main.items.filter(
      (item) => !item.privateSettings.SCENEIFY
    );
    expect(declared.length, "declared-item-count").toEqual(1);
    expect(declared[0]?.sourceName, "declared-item-source").toEqual("Browser");
    expect(
      declared[0]?.privateSettings.SCENEIFY,
      "declared-item-metadata"
    ).toEqual({ key: "browser" });
    expect(declared[0]?.enabled, "browser-enabled").toEqual(
      w.state.browserEnabled
    );
    expect(declared[0]?.transform.positionX, "browser-x").toEqual(
      w.state.browserX
    );

    expect(undeclared.length, "dynamic-item-count").toEqual(
      snapshot.dynamicCount + (w.state.manualAdded ? 1 : 0)
    );
    expect(snapshot.registry, "registry-state").toEqual({
      browser: true,
      dynamic: w.state.dynamicCreated,
      manual: false,
    });

    expect(browserInput.filters.map((filter) => filter.name), "browser-filters").toEqual([
      "ColorFix",
    ]);
    expect(main.filters.map((filter) => filter.name), "scene-filters").toEqual([
      "SceneTint",
    ]);
  },
});
