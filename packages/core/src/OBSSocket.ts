import { Context, Effect } from "effect";
import type * as OBS from "obs-websocket-js";
import { OBSError } from "./errors.ts";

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

export const OBSCallTypeId: unique symbol = Symbol.for("@sceneify/OBSCall");
export const OBSBatchCallTypeId: unique symbol = Symbol.for(
  "@sceneify/OBSBatchCall"
);

export interface OBSCallVariables {
  /**
   * Batch variables substituted into request fields before the request runs.
   * Maps a request field name to a variable name.
   */
  readonly inputVariables?: Readonly<Record<string, string>>;
  /**
   * Batch variables captured from the response after the request succeeds.
   * Maps a variable name to a response field name.
   */
  readonly outputVariables?: Readonly<Record<string, string>>;
}

export interface OBSCallRequest<
  Type extends keyof RequestTypes = keyof RequestTypes
> extends OBSCallVariables {
  readonly requestType: Type;
  readonly requestData?: RequestTypes[Type];
}

/**
 * An effect that performs a single OBS request, and also carries that
 * request's data so it can be sent as part of a batch with `OBSSocket.batch`.
 */
export interface OBSCall<Type extends keyof RequestTypes>
  extends Effect.Effect<ResponseTypes[Type], OBSError> {
  readonly [OBSCallTypeId]: OBSCallRequest<Type>;
}

/**
 * A call carrying batch variables. It only describes a request for
 * `OBSSocket.batch` and is deliberately not an executable Effect.
 */
export interface OBSBatchCall<Type extends keyof RequestTypes> {
  readonly [OBSCallTypeId]: OBSCallRequest<Type>;
  readonly [OBSBatchCallTypeId]: true;
}

export type AnyOBSCall =
  | OBSCall<keyof RequestTypes>
  | OBSBatchCall<keyof RequestTypes>;

export type OBSCallResult<
  Type extends keyof RequestTypes,
  Variables extends OBSCallVariables | undefined
> = Variables extends OBSCallVariables ? OBSBatchCall<Type> : OBSCall<Type>;

const withoutInputVariables = (
  requestData: unknown,
  inputVariables: Readonly<Record<string, string>> | undefined
): unknown => {
  if (
    requestData === undefined ||
    requestData === null ||
    typeof requestData !== "object" ||
    inputVariables === undefined
  ) {
    return requestData;
  }
  const copy = { ...(requestData as Record<string, unknown>) };
  for (const field of Object.keys(inputVariables)) {
    delete copy[field];
  }
  return copy;
};

export function makeCall<
  Type extends keyof RequestTypes,
  const Variables extends OBSCallVariables | undefined = undefined
>(
  effect: Effect.Effect<ResponseTypes[Type], OBSError>,
  requestType: Type,
  requestData: RequestTypes[Type] | undefined,
  variables?: Variables
): OBSCallResult<Type, Variables>;
export function makeCall(
  effect: Effect.Effect<any, OBSError>,
  requestType: keyof RequestTypes,
  requestData: unknown,
  variables?: OBSCallVariables
): OBSCall<any> | OBSBatchCall<any> {
  const data = withoutInputVariables(requestData, variables?.inputVariables);
  const request: OBSCallRequest<keyof RequestTypes> = {
    requestType,
    ...(data === undefined ? {} : { requestData: data as any }),
    ...(variables?.inputVariables === undefined
      ? {}
      : { inputVariables: variables.inputVariables }),
    ...(variables?.outputVariables === undefined
      ? {}
      : { outputVariables: variables.outputVariables }),
  };
  const target =
    variables === undefined
      ? effect
      : Effect.fail(
          new OBSError({
            message: `OBS request "${requestType}" uses batch variables and must be run with OBSSocket.batch`,
            cause: { requestType },
          })
        );
  return Object.assign(target, {
    [OBSCallTypeId]: request,
    ...(variables === undefined ? {} : { [OBSBatchCallTypeId]: true as const }),
  });
}

export const resolveInputVariables = (
  requestData: unknown,
  inputVariables: Readonly<Record<string, string>> | undefined,
  variables: Readonly<Record<string, unknown>>
):
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly variable: string } => {
  if (inputVariables === undefined) {
    return { ok: true, data: requestData };
  }
  const data =
    requestData !== null && typeof requestData === "object"
      ? { ...(requestData as Record<string, unknown>) }
      : {};
  for (const [field, variable] of Object.entries(inputVariables)) {
    if (!(variable in variables)) {
      return { ok: false, variable };
    }
    data[field] = variables[variable];
  }
  return { ok: true, data };
};

export const captureOutputVariables = (
  outputVariables: Readonly<Record<string, string>> | undefined,
  response: unknown,
  variables: Record<string, unknown>
) => {
  if (
    outputVariables === undefined ||
    response === null ||
    typeof response !== "object"
  ) {
    return;
  }
  for (const [variable, field] of Object.entries(outputVariables)) {
    const value = (response as Record<string, unknown>)[field];
    if (value !== undefined) {
      variables[variable] = value;
    }
  }
};

export type BatchExecutionType = "SerialRealtime" | "SerialFrame" | "Parallel";

export interface BatchOptions {
  /**
   * How OBS runs the batch. Defaults to `SerialRealtime`.
   * `SerialFrame` runs requests in sync with the graphics thread.
   */
  readonly executionType?: BatchExecutionType;
  /**
   * Stop processing the batch after the first failed request.
   */
  readonly haltOnFailure?: boolean;
}

export type BatchResults<Calls extends ReadonlyArray<AnyOBSCall>> = {
  -readonly [K in keyof Calls]: Calls[K] extends {
    readonly [OBSCallTypeId]: OBSCallRequest<infer Type>;
  }
    ? Type extends keyof RequestTypes
      ? ResponseTypes[Type]
      : never
    : never;
};

export const batchExecutionTypes: Record<BatchExecutionType, number> = {
  SerialRealtime: 0,
  SerialFrame: 1,
  Parallel: 2,
};

export interface BatchResponse {
  readonly requestId: string;
  readonly requestStatus:
    | { readonly result: true; readonly code: number }
    | { readonly result: false; readonly code: number; readonly comment: string };
  readonly responseData?: unknown;
}

/**
 * Matches batch responses to their requests by `requestId` (the request's
 * index), failing with the first failed request in batch order.
 */
export const collectBatchResponses = (
  requests: ReadonlyArray<OBSCallRequest>,
  responses: ReadonlyArray<BatchResponse>
): Effect.Effect<Array<unknown>, OBSError> =>
  Effect.suspend(() => {
    const byId = new Map(responses.map((response) => [response.requestId, response]));
    const results: Array<unknown> = [];
    for (const [index, { requestType }] of requests.entries()) {
      const response = byId.get(String(index));
      if (!response) {
        return Effect.fail(
          new OBSError({
            message: `OBS batch request #${index} "${requestType}" received no response`,
            cause: { index },
          })
        );
      }
      if (!response.requestStatus.result) {
        const { code, comment } = response.requestStatus;
        return Effect.fail(
          new OBSError({
            message: `OBS batch request #${index} "${requestType}" failed: Error: ${comment}`,
            cause: { code, message: comment, index },
          })
        );
      }
      results.push(response.responseData);
    }
    return Effect.succeed(results);
  });

/**
 * OBS WebSocket service interface
 */
export interface OBSSocket {
  /**
   * Call an OBS WebSocket request
   */
  readonly call: <
    Type extends keyof RequestTypes,
    const Variables extends OBSCallVariables | undefined = undefined
  >(
    requestType: Type,
    requestData?: RequestTypes[Type],
    variables?: Variables
  ) => OBSCallResult<Type, Variables>;

  /**
   * Send several requests created with `call` as a single OBS request batch.
   * Results are returned in the same order as `calls`. Fails with the first
   * failed request.
   */
  readonly batch: <const Calls extends ReadonlyArray<AnyOBSCall>>(
    calls: Calls,
    options?: BatchOptions
  ) => Effect.Effect<BatchResults<Calls>, OBSError>;
}

/**
 * OBS WebSocket service tag
 */
export const OBSSocket = Context.Service<OBSSocket>("@sceneify/OBSSocket");

/**
 * Sends a single OBS request. Implemented by each transport.
 */
export type Send = <Type extends keyof RequestTypes>(
  requestType: Type,
  requestData: RequestTypes[Type] | undefined
) => Effect.Effect<ResponseTypes[Type], OBSError>;

/**
 * Creates an OBSSocket from a transport that sends one request at a time.
 *
 * `batch` sends its requests one after another, so the result matches an OBS
 * `SerialRealtime` batch: every request runs unless `haltOnFailure` is set,
 * and the batch fails with the first failed request.
 */
export const make = (send: Send): OBSSocket => ({
  call: <
    Type extends keyof RequestTypes,
    const Variables extends OBSCallVariables | undefined = undefined
  >(
    requestType: Type,
    requestData?: RequestTypes[Type],
    variables?: Variables
  ) =>
    makeCall(
      send(requestType, requestData),
      requestType,
      requestData,
      variables
    ),
  batch: <const Calls extends ReadonlyArray<AnyOBSCall>>(
    calls: Calls,
    options: BatchOptions = {}
  ) =>
    Effect.gen(function* () {
      const results: Array<unknown> = [];
      const variables: Record<string, unknown> = {};
      let failure: OBSError | undefined;
      for (const [index, call] of calls.entries()) {
        const { requestType, requestData, inputVariables, outputVariables } =
          call[OBSCallTypeId];
        const resolved = resolveInputVariables(
          requestData,
          inputVariables,
          variables
        );
        if (!resolved.ok) {
          failure ??= new OBSError({
            message: `OBS batch request #${index} "${requestType}" failed: Variable "${resolved.variable}" is not defined`,
            cause: { index, variable: resolved.variable },
          });
          if (options.haltOnFailure) break;
          continue;
        }
        const outcome = yield* send(requestType, resolved.data as any).pipe(
          Effect.map((value) => ({ ok: true as const, value })),
          Effect.catch((error) => Effect.succeed({ ok: false as const, error }))
        );
        if (outcome.ok) {
          results.push(outcome.value);
          captureOutputVariables(outputVariables, outcome.value, variables);
          continue;
        }
        failure ??= new OBSError({
          message: `OBS batch request #${index} "${requestType}" failed: ${outcome.error.message}`,
          cause: { index, cause: outcome.error },
        });
        if (options.haltOnFailure) break;
      }
      if (failure) return yield* failure;
      return results as BatchResults<Calls>;
    }),
});
