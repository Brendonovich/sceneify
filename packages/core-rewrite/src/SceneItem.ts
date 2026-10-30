import { Effect } from "effect";
import * as Input from "./Input.ts";
import { DeclaredSceneItemRemovalError, type OBSError } from "./errors.ts";
import { OBSSocket } from "./OBSSocket.ts";
import type { InputType } from "./InputType.ts";
import type { FilterType } from "./FilterType.ts";

export const Alignment = {
  centerLeft: 1,
  center: 0,
  centerRight: 2,
  topLeft: 5,
  top: 4,
  topRight: 6,
  bottomLeft: 9,
  bottom: 8,
  bottomRight: 10,
};

export interface Transform {
  positionX?: number;
  positionY?: number;
  scaleX?: number;
  scaleY?: number;
  rotation?: number;
  cropLeft?: number;
  cropRight?: number;
  cropTop?: number;
  cropBottom?: number;
  alignment?: number;
  boundsType?: string;
  boundsAlignment?: number;
  boundsWidth?: number;
  boundsHeight?: number;
  sourceWidth?: number;
  sourceHeight?: number;
}

/**
 * A declared scene item - a source (input or scene) placed in a scene with optional
 * transform, index, enabled, and lock properties.
 */
export type SceneItemDecl<
  TSource extends Input.Declaration<any, any> = Input.Declaration<any, any>
> = {
  readonly source: TSource;
  readonly index?: number;
  readonly enabled?: boolean;
  readonly lock?: boolean;
  readonly transform?: Transform;
};

/**
 * Runtime representation of a scene item in OBS.
 * OBSSocket is captured at creation time - methods return Effects
 * that do not require OBSSocket in context.
 */
export interface SceneItem<
  TSource extends Input.Declaration<any, any> = Input.Declaration<any, any>
> {
  /** The OBS scene item ID */
  readonly id: number;
  /** The scene name this item belongs to */
  readonly sceneName: string;
  /** The runtime input this item references */
  readonly input: Input.Input<
    Input.DeclarationType<TSource>,
    Input.DeclarationFilters<TSource>
  >;
  /** Whether this item was part of a scene declaration (cannot be removed) */
  readonly declared: boolean;

  /** Get the current transform */
  readonly getTransform: () => Effect.Effect<Transform, OBSError>;
  /** Set the transform */
  readonly setTransform: (
    transform: Partial<Transform>
  ) => Effect.Effect<void, OBSError>;
  /** Get enabled/visible state */
  readonly getEnabled: () => Effect.Effect<boolean, OBSError>;
  /** Set enabled/visible */
  readonly setEnabled: (enabled: boolean) => Effect.Effect<void, OBSError>;
  /** Get locked state */
  readonly getLocked: () => Effect.Effect<boolean, OBSError>;
  /** Set locked */
  readonly setLocked: (locked: boolean) => Effect.Effect<void, OBSError>;
  /** Get the index/order in the scene */
  readonly getIndex: () => Effect.Effect<number, OBSError>;
  /** Set the index/order in the scene */
  readonly setIndex: (index: number) => Effect.Effect<void, OBSError>;
  /** Get the OBS blend mode */
  readonly getBlendMode: () => Effect.Effect<string, OBSError>;
  /** Set the OBS blend mode */
  readonly setBlendMode: (blendMode: string) => Effect.Effect<void, OBSError>;
  /** Duplicate into this scene or another destination scene */
  readonly duplicate: (
    destinationSceneName?: string
  ) => Effect.Effect<SceneItem<TSource>, OBSError>;
  /** Remove from scene (fails if declared) */
  readonly remove: () => Effect.Effect<
    void,
    OBSError | DeclaredSceneItemRemovalError
  >;
}

/**
 * Creates a SceneItem runtime from an ID, scene name, and Input.
 * The OBSSocket is captured at creation and used for all subsequent calls.
 */
export const make = Effect.fnUntraced(function* <
  TType extends InputType<string, any>,
  TFilters extends Record<string, FilterType>
>(
  id: number,
  sceneName: string,
  input: Input.Input<TType, TFilters>,
  declared: boolean
) {
  const obs = yield* OBSSocket;

  const sceneItem: SceneItem<Input.Declaration<TType, TFilters>> = {
    id,
    sceneName,
    input,
    declared,

    getTransform: () =>
      Effect.gen(function* () {
        const result = yield* obs.call("GetSceneItemTransform", {
          sceneName,
          sceneItemId: id,
        });
        return result.sceneItemTransform;
      }),

    setTransform: (transform) =>
      Effect.gen(function* () {
        yield* obs.call("SetSceneItemTransform", {
          sceneName,
          sceneItemId: id,
          sceneItemTransform: transform,
        });
      }),

    getEnabled: () =>
      Effect.gen(function* () {
        const result = yield* obs.call("GetSceneItemEnabled", {
          sceneName,
          sceneItemId: id,
        });
        return result.sceneItemEnabled;
      }),

    setEnabled: (enabled) =>
      Effect.gen(function* () {
        yield* obs.call("SetSceneItemEnabled", {
          sceneName,
          sceneItemId: id,
          sceneItemEnabled: enabled,
        });
      }),

    getLocked: () =>
      Effect.gen(function* () {
        const result = yield* obs.call("GetSceneItemLocked", {
          sceneName,
          sceneItemId: id,
        });
        return result.sceneItemLocked;
      }),

    setLocked: (locked) =>
      Effect.gen(function* () {
        yield* obs.call("SetSceneItemLocked", {
          sceneName,
          sceneItemId: id,
          sceneItemLocked: locked,
        });
      }),

    getIndex: () =>
      Effect.gen(function* () {
        const result = yield* obs.call("GetSceneItemIndex", {
          sceneName,
          sceneItemId: id,
        });
        return result.sceneItemIndex;
      }),

    setIndex: (index) =>
      Effect.gen(function* () {
        yield* obs.call("SetSceneItemIndex", {
          sceneName,
          sceneItemId: id,
          sceneItemIndex: index,
        });
      }),

    getBlendMode: () =>
      Effect.gen(function* () {
        const result = yield* obs.call("GetSceneItemBlendMode", {
          sceneName,
          sceneItemId: id,
        });
        return result.sceneItemBlendMode;
      }),

    setBlendMode: (blendMode) =>
      Effect.gen(function* () {
        yield* obs.call("SetSceneItemBlendMode", {
          sceneName,
          sceneItemId: id,
          sceneItemBlendMode: blendMode,
        });
      }),

    duplicate: (destinationSceneName) =>
      Effect.gen(function* () {
        const result = yield* obs.call("DuplicateSceneItem", {
          sceneName,
          sceneItemId: id,
          ...(destinationSceneName === undefined
            ? {}
            : { destinationSceneName }),
        });
        const destination = destinationSceneName ?? sceneName;
        yield* obs.call("SetSceneItemPrivateSettings", {
          sceneName: destination,
          sceneItemId: result.sceneItemId,
          sceneItemSettings: { SCENEIFY: null },
        });
        return yield* make(result.sceneItemId, destination, input, false).pipe(
          Effect.provideService(OBSSocket, obs)
        );
      }),

    remove: () =>
      Effect.gen(function* () {
        if (declared) {
          return yield* new DeclaredSceneItemRemovalError({
            sceneName,
            sceneItemId: id,
          });
        }
        yield* obs.call("RemoveSceneItem", {
          sceneName,
          sceneItemId: id,
        });
      }),
  };
  return sceneItem;
});
