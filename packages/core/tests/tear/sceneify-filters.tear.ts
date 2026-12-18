/**
 * Declared filter evolution: switching declarations renames or removes owned
 * filters, while manually created filters on the same sources survive every
 * sync and restart.
 *
 *   pnpm --filter @sceneify/core test:tear:filters
 */
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import {
  FilterType,
  Input,
  MockOBSSocket,
  Scene,
  Sceneify as SceneifyModule,
} from "../../src/index.ts";
import {
  BrowserSource,
  ColorCorrection,
  SceneTint,
  CREATE_REQUEST_TYPES,
} from "./sceneify-fixture.ts";

class Warmth extends FilterType("color_filter_v2", {
  brightness: Schema.Number,
}) {}

const browserA = Input.declare(BrowserSource, {
  name: "Browser",
  settings: { url: "https://example.com", width: 640, height: 360 },
  filters: {
    colorFix: {
      type: ColorCorrection,
      name: "ColorFix",
      settings: { brightness: 0.25 },
      enabled: false,
    },
  },
});

const browserB = Input.declare(BrowserSource, {
  name: "Browser",
  settings: { url: "https://example.com", width: 640, height: 360 },
  filters: {
    warmth: {
      type: Warmth,
      name: "Warmth",
      settings: { brightness: 0.75 },
    },
  },
});

const declarationA = Scene.declare({
  name: "Main",
  items: { browser: { source: browserA } },
  filters: {
    tint: {
      type: SceneTint,
      name: "SceneTint",
      settings: { brightness: 0.5 },
    },
  },
});

const declarationB = Scene.declare({
  name: "Main",
  items: { browser: { source: browserB } },
  filters: {},
});

type Mode = "A" | "B";

type Act =
  | { op: "SyncA" }
  | { op: "SyncB" }
  | { op: "Restart" }
  | { op: "AddManualFilter" };

type Reply =
  | { kind: "sync"; mode: Mode; ok: boolean; creates: string[]; tag?: string }
  | { kind: "restart" }
  | { kind: "manual" };

type Snapshot = MockOBSSocket.Snapshot;

interface State {
  mode: Mode | null;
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

const isCreate = (requestType: string) =>
  (CREATE_REQUEST_TYPES as ReadonlyArray<string>).includes(requestType);

const obsHost = host<App, Act, Reply, Snapshot>({
  open: () => openApp(),
  async act(app, a) {
    switch (a.op) {
      case "Restart": {
        await app.runtime.dispose();
        app.runtime = makeRuntime(app.mock);
        return { kind: "restart" };
      }
      case "AddManualFilter": {
        await Effect.runPromise(
          app.mock.service.call("CreateSourceFilter", {
            sourceName: "Main",
            filterName: "ManualFilter",
            filterKind: "color_filter_v2",
            filterSettings: { brightness: 9 },
          })
        );
        return { kind: "manual" };
      }
      case "SyncA":
      case "SyncB": {
        const mode: Mode = a.op === "SyncA" ? "A" : "B";
        const before = app.mock.calls.length;
        const result = await app.runtime.runPromise(
          Effect.result(
            mode === "A"
              ? Scene.sync(declarationA)
              : Scene.sync(declarationB)
          )
        );
        const creates = app.mock.calls
          .slice(before)
          .map((call) => call.requestType)
          .filter(isCreate);
        if (result._tag === "Success") {
          return { kind: "sync", mode, ok: true, creates };
        }
        const failure = result.failure as { _tag?: string };
        return {
          kind: "sync",
          mode,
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

const filterSummary = (filter: {
  name: string;
  kind: string;
  enabled: boolean;
  settings: Record<string, unknown>;
}) => ({
  name: filter.name,
  kind: filter.kind,
  enabled: filter.enabled,
  settings: filter.settings,
});

export default test<Act, State, { obs: typeof obsHost }>({
  id: "sceneify-filters",
  description: "Sceneify reconciles renamed and removed filters without touching manual filters",
  maxSteps: 10,
  state: () => ({ mode: null }),
  hosts: { obs: obsHost },
  choices(w) {
    const snapshot = w.snapshots.obs;
    const hasMain = snapshot.scenes.some((scene) => scene.name === "Main");
    const hasManualFilter = snapshot.scenes
      .find((scene) => scene.name === "Main")
      ?.filters.some((filter) => filter.name === "ManualFilter");
    const options: Choice<Act>[] = [
      choice<Act>({ op: "SyncA" }, 2),
      choice<Act>({ op: "SyncB" }, 2),
      choice<Act>({ op: "Restart" }),
    ];
    if (hasMain && !hasManualFilter) {
      options.push(choice<Act>({ op: "AddManualFilter" }));
    }
    return options;
  },
  act(w, a) {
    w.hosts.obs.send(a);
  },
  reply(w, _sent, reply) {
    const r = reply as Reply;
    if (r.kind !== "sync") return;
    expect(r.ok, "sync-succeeds").toEqual(true);
    if (!r.ok) return;
    if (w.state.mode === r.mode) {
      expect(r.creates, "sync-reuses-resources").toEqual([]);
    }
    w.state.mode = r.mode;
  },
  check(w) {
    const snapshot = w.snapshots.obs;
    const main = snapshot.scenes.find((scene) => scene.name === "Main");
    const browser = snapshot.inputs.find((input) => input.name === "Browser");

    if (w.state.mode === null) {
      assert(main === undefined, "scene-absent-before-sync", "Main exists before any sync");
      assert(
        browser === undefined,
        "input-absent-before-sync",
        "Browser exists before any sync"
      );
      return;
    }

    assert(main !== undefined, "scene-created", "Main is missing after sync");
    assert(browser !== undefined, "input-created", "Browser is missing after sync");

    const manualFilter = main.filters.find(
      (filter) => filter.name === "ManualFilter"
    );
    const declaredSceneFilterNames = main.filters
      .map((filter) => filter.name)
      .filter((name) => name !== "ManualFilter");
    const declaredInputFilters = browser.filters.filter(
      (filter) => filter.name !== "ManualFilter"
    );

    if (w.state.mode === "A") {
      expect(declaredSceneFilterNames, "scene-filters").toEqual(["SceneTint"]);
      expect(declaredInputFilters.map(filterSummary), "input-filters").toEqual([
        {
          name: "ColorFix",
          kind: "color_filter_v2",
          enabled: false,
          settings: { brightness: 0.25 },
        },
      ]);
      expect(
        main.privateSettings.SCENEIFY?.filters,
        "scene-filter-metadata"
      ).toEqual([{ key: "tint", name: "SceneTint" }]);
      expect(
        browser.privateSettings.SCENEIFY?.filters,
        "input-filter-metadata"
      ).toEqual([{ key: "colorFix", name: "ColorFix" }]);
    } else {
      expect(declaredSceneFilterNames, "scene-filters").toEqual([]);
      expect(declaredInputFilters.map(filterSummary), "input-filters").toEqual([
        {
          name: "Warmth",
          kind: "color_filter_v2",
          enabled: true,
          settings: { brightness: 0.75 },
        },
      ]);
      expect(
        main.privateSettings.SCENEIFY?.filters,
        "scene-filter-metadata"
      ).toEqual(undefined);
      expect(
        browser.privateSettings.SCENEIFY?.filters,
        "input-filter-metadata"
      ).toEqual([{ key: "warmth", name: "Warmth" }]);
    }

    if (manualFilter !== undefined) {
      expect(filterSummary(manualFilter), "manual-filter-unchanged").toEqual({
        name: "ManualFilter",
        kind: "color_filter_v2",
        enabled: true,
        settings: { brightness: 9 },
      });
      const owned = main.privateSettings.SCENEIFY?.filters ?? [];
      assert(
        !owned.some((filter) => filter.name === "ManualFilter"),
        "manual-filter-unowned",
        "ManualFilter was recorded in Sceneify metadata"
      );
    }
  },
});
