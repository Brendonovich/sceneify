import { Context, Effect, Layer } from "effect";
import { OBSSocket } from "@sceneify/core-rewrite";
import type {
  OBSData,
  OBSFilter,
  OBSInput,
  OBSScene,
} from "./OBSFetcher.ts";
import {
  readOBSBoolean,
  readOBSNumber,
  readOBSString,
  readSceneItemTransform,
} from "./OBSFetcher.ts";
import type { OBSError } from "@sceneify/core-rewrite";

// Core is currently emitted against a distinct Effect type identity. Keep the
// compatibility cast at this package boundary instead of leaking it into use sites.
const fromCoreEffect = <A, E = OBSError, R = never>(
  effect: unknown
): Effect.Effect<A, E, R> => effect as Effect.Effect<A, E, R>;

export interface OBSService {
  readonly fetchAllData: Effect.Effect<OBSData, OBSError, OBSSocket.OBSSocket>;
}

export const OBSService = Context.GenericTag<OBSService>(
  "@sceneify/obs-to-code/OBSService"
);

const fetchInputsEffect = (
  obs: OBSSocket.OBSSocket
): Effect.Effect<OBSInput[], OBSError> =>
  Effect.gen(function* () {
    const { inputs } = yield* fromCoreEffect<{ inputs: unknown[] }>(
      obs.call("GetInputList")
    );

    const inputsWithDetails = yield* Effect.all(
      inputs.map((input) => {
        const inputName = readOBSString(input, "inputName");
        return Effect.gen(function* () {
          const [settingsResult, filters] = yield* Effect.all([
            fromCoreEffect<{ inputSettings: Record<string, unknown> }>(
              obs.call("GetInputSettings", { inputName })
            ),
            fetchFiltersEffect(obs, inputName),
          ]);

          return {
            name: inputName,
            kind: readOBSString(input, "inputKind"),
            settings: settingsResult.inputSettings,
            filters,
          };
        });
      })
    );

    return inputsWithDetails;
  });

const fetchScenesEffect = (
  obs: OBSSocket.OBSSocket
): Effect.Effect<OBSScene[], OBSError> =>
  Effect.gen(function* () {
    const { scenes } = yield* fromCoreEffect<{ scenes: unknown[] }>(
      obs.call("GetSceneList")
    );

    const scenesWithItems = yield* Effect.all(
      scenes.map((scene) => {
        const sceneName = readOBSString(scene, "sceneName");
        return Effect.gen(function* () {
          const [{ sceneItems }, filters] = yield* Effect.all([
            fromCoreEffect<{ sceneItems: unknown[] }>(
              obs.call("GetSceneItemList", {
                sceneName,
              })
            ),
            fetchFiltersEffect(obs, sceneName),
          ]);

          const items = yield* Effect.all(
            sceneItems.map((item) => {
              const sceneItemId = readOBSNumber(item, "sceneItemId");
              return Effect.gen(function* () {
                const { sceneItemTransform } = yield* fromCoreEffect<{
                  sceneItemTransform: unknown;
                }>(
                  obs.call("GetSceneItemTransform", {
                    sceneName,
                    sceneItemId,
                  })
                );

                return {
                  sceneItemId,
                  sourceName: readOBSString(item, "sourceName"),
                  sourceKind: readOBSString(item, "sourceKind"),
                  sceneItemEnabled: readOBSBoolean(item, "sceneItemEnabled"),
                  sceneItemLocked: readOBSBoolean(item, "sceneItemLocked"),
                  sceneItemIndex: readOBSNumber(item, "sceneItemIndex"),
                  transform: readSceneItemTransform(sceneItemTransform),
                };
              });
            })
          );

          items.sort((a, b) => a.sceneItemIndex - b.sceneItemIndex);

          return {
            name: sceneName,
            filters,
            items,
          };
        });
      })
    );

    return scenesWithItems;
  });

const fetchFiltersEffect = (
  obs: OBSSocket.OBSSocket,
  sourceName: string
): Effect.Effect<OBSFilter[], OBSError> =>
  Effect.gen(function* () {
    const { filters } = yield* fromCoreEffect<{ filters: unknown[] }>(
      obs.call("GetSourceFilterList", { sourceName })
    );

    return yield* Effect.all(
      filters.map((filter) => {
        const filterName = readOBSString(filter, "filterName");
        return Effect.gen(function* () {
          const { filterSettings } = yield* fromCoreEffect<{
            filterSettings: Record<string, unknown>;
          }>(
            obs.call("GetSourceFilter", {
              sourceName,
              filterName,
            })
          );

          return {
            name: filterName,
            kind: readOBSString(filter, "filterKind"),
            settings: filterSettings,
            enabled: readOBSBoolean(filter, "filterEnabled"),
            index: readOBSNumber(filter, "filterIndex"),
          };
        });
      })
    );
  });

export const OBSServiceLive = Layer.succeed(
  OBSService,
  OBSService.of({
    fetchAllData: Effect.gen(function* () {
      const obs = yield* fromCoreEffect<
        OBSSocket.OBSSocket,
        never,
        OBSSocket.OBSSocket
      >(OBSSocket.OBSSocket);

      const [inputs, scenes] = yield* Effect.all([
        fetchInputsEffect(obs),
        fetchScenesEffect(obs),
      ]);

      return { inputs, scenes };
    }),
  })
);
