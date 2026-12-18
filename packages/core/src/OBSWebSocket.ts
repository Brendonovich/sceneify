import { Effect, Layer } from "effect";
import OBSWebSocket, * as OBS from "obs-websocket-js";
import { ConnectionError, OBSError } from "./errors.ts";
import {
  OBSCallTypeId,
  OBSSocket,
  batchExecutionTypes,
  collectBatchResponses,
  makeCall,
  type BatchOptions,
  type BatchResults,
  type AnyOBSCall,
  type OBSCallVariables,
  type RequestTypes,
  type ResponseTypes,
} from "./OBSSocket.ts";

/**
 * Configuration for OBS WebSocket connection
 */
export interface OBSSocketConfig {
  readonly url: string;
  readonly password?: string;
}

/**
 * Create an OBSSocket layer that connects to OBS directly with obs-websocket-js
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
        call: <
          Type extends keyof RequestTypes,
          const Variables extends OBSCallVariables | undefined = undefined
        >(
          requestType: Type,
          requestData?: RequestTypes[Type],
          variables?: Variables
        ) =>
          makeCall(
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
            requestType,
            requestData,
            variables
          ),
        batch: <const Calls extends ReadonlyArray<AnyOBSCall>>(
          calls: Calls,
          options: BatchOptions = {}
        ) =>
          Effect.gen(function* () {
            const requests = calls.map((call) => call[OBSCallTypeId]);
            if (requests.length === 0) return [] as BatchResults<Calls>;
            yield* Effect.logDebug(
              `OBS.batch: ${requests.map((r) => r.requestType).join(", ")}`
            );
            const responses = yield* Effect.tryPromise({
              try: () =>
                ws.callBatch(
                  requests.map((request, index) => ({
                    ...request,
                    requestId: String(index),
                  })) as Array<OBS.RequestBatchRequest>,
                  {
                    ...(options.executionType === undefined
                      ? {}
                      : {
                          executionType: batchExecutionTypes[
                            options.executionType
                          ] as OBS.RequestBatchExecutionType,
                        }),
                    ...(options.haltOnFailure === undefined
                      ? {}
                      : { haltOnFailure: options.haltOnFailure }),
                  }
                ),
              catch: (error) =>
                new OBSError({
                  message: `OBS batch request failed: ${error}`,
                  cause: error,
                }),
            });
            const results = yield* collectBatchResponses(requests, responses);
            return results as BatchResults<Calls>;
          }),
      };

      return service;
    })
  );
};
