import { Context, Effect, Layer } from "effect";
import OBSWebSocket, * as OBS from "obs-websocket-js";
import { ConnectionError, OBSError } from "./errors.ts";

/**
 * Configuration for OBS WebSocket connection
 */
export interface OBSSocketConfig {
  readonly url: string;
  readonly password?: string;
}

/**
 * Metadata stored by Sceneify in OBS private settings to track ownership.
 */
export interface SceneifyFilterData {
  readonly key: string;
  readonly name: string;
}

/**
 * Shape of the SCENEIFY key stored in source private settings.
 */
export type SceneifySourceData = {
  readonly filters?: ReadonlyArray<SceneifyFilterData>;
};

export type SceneifySceneItemData = {
  readonly key: string;
};

export interface SceneifySourcePrivateSettings {
  readonly SCENEIFY?: SceneifySourceData | null;
  readonly [key: string]: unknown;
}

export interface SceneifySceneItemPrivateSettings {
  readonly SCENEIFY?: SceneifySceneItemData | null;
  readonly [key: string]: unknown;
}

export interface RequestTypes extends OBS.OBSRequestTypes {
  GetSourcePrivateSettings: {
    sourceName?: string;
    sourceUuid?: string;
  };
  SetSourcePrivateSettings: {
    sourceName?: string;
    sourceUuid?: string;
    sourceSettings: SceneifySourcePrivateSettings;
  };
  GetSceneItemPrivateSettings: {
    sceneName: string;
    sceneItemId: number;
  };
  SetSceneItemPrivateSettings: {
    sceneName: string;
    sceneItemId: number;
    sceneItemSettings: SceneifySceneItemPrivateSettings;
  };
}

export type OBSJsonObject = NonNullable<
  RequestTypes["SetInputSettings"]["inputSettings"]
>;

export interface ResponseTypes extends OBS.OBSResponseTypes {
  GetInputList: Omit<OBS.OBSResponseTypes["GetInputList"], "inputs"> & {
    inputs: Array<{ inputName: string; inputKind: string }>;
  };
  GetSceneList: Omit<OBS.OBSResponseTypes["GetSceneList"], "scenes"> & {
    scenes: Array<{ sceneName: string }>;
  };
  GetSceneItemList: Omit<
    OBS.OBSResponseTypes["GetSceneItemList"],
    "sceneItems"
  > & {
    sceneItems: Array<{
      sceneItemId: number;
      sceneItemIndex: number;
      sourceName: string;
    }>;
  };
  GetSourceFilterList: Omit<
    OBS.OBSResponseTypes["GetSourceFilterList"],
    "filters"
  > & {
    filters: Array<{
      filterEnabled: boolean;
      filterIndex: number;
      filterKind: string;
      filterName: string;
      filterSettings: OBSJsonObject;
    }>;
  };
  GetInputPropertiesListPropertyItems: Omit<
    OBS.OBSResponseTypes["GetInputPropertiesListPropertyItems"],
    "propertyItems"
  > & {
    propertyItems: Array<{
      itemName: string;
      itemEnabled: boolean;
      itemValue?: string | number;
    }>;
  };
  GetSourcePrivateSettings: {
    sourceSettings: SceneifySourcePrivateSettings;
  };
  SetSourcePrivateSettings: void;
  GetSceneItemPrivateSettings: {
    sceneItemSettings: SceneifySceneItemPrivateSettings;
  };
  SetSceneItemPrivateSettings: void;
}

/**
 * OBS WebSocket service interface
 */
export interface OBSSocket {
  /**
   * Call an OBS WebSocket request
   */
  readonly call: <Type extends keyof RequestTypes>(
    requestType: Type,
    requestData?: RequestTypes[Type]
  ) => Effect.Effect<ResponseTypes[Type], OBSError>;

  /**
   * Get the underlying OBS WebSocket instance (for advanced usage)
   */
  readonly ws: OBSWebSocket;
}

/**
 * OBS WebSocket service tag
 */
export const OBSSocket = Context.Service<OBSSocket>("@sceneify/OBSSocket");

/**
 * Create an OBS WebSocket layer from configuration
 */
export const layer = (
  config: OBSSocketConfig
): Layer.Layer<OBSSocket, ConnectionError> => {
  return Layer.effect(
    OBSSocket,
    Effect.gen(function* () {
      const ws = new OBSWebSocket();
      const call = ws.call.bind(ws) as <Type extends keyof RequestTypes>(
        requestType: Type,
        requestData?: RequestTypes[Type]
      ) => Promise<ResponseTypes[Type]>;

      // Connect to OBS
      yield* Effect.tryPromise({
        try: () => ws.connect(config.url, config.password),
        catch: (error) =>
          new ConnectionError({ url: config.url, cause: error }),
      });

      // Add finalizer to disconnect on scope cleanup
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          ws.disconnect();
        })
      );

      // Create the service implementation
      const service: OBSSocket = {
        call: (requestType, requestData) =>
          Effect.logDebug(`OBS.call: ${requestType}`).pipe(
            Effect.andThen(
              Effect.tryPromise({
                try: () => call(requestType, requestData),
                catch: (error) =>
                  new OBSError({
                    message: `OBS request "${requestType}" failed: ${error}`,
                    cause: error,
                  }),
              })
            )
          ),
        ws,
      };

      return service;
    })
  );
};
