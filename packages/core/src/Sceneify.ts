import { Context, Effect, Layer, HashMap, Ref, Option } from "effect";
import type {
  InvalidDeclarationError,
  NameConflictError,
  OBSError,
} from "./errors.ts";
import type { FilterType } from "./FilterType.ts";
import type * as InputDeclaration from "./Input.ts";
import type { InputType } from "./InputType.ts";
import { OBSSocket, type OBSSocket as OBSSocketService } from "./OBSSocket.ts";
import type * as Scene from "./Scene.ts";
import { makeSceneSync } from "./SceneSync.ts";

/**
 * Placeholder for Input type (will be implemented in Phase 2)
 */
export interface Input {
  readonly name: string;
}

/**
 * Sceneify service interface
 * Tracks instantiated inputs to prevent duplicate creation
 */
export interface Sceneify {
  /**
   * Get an input by name if it has been instantiated
   */
  readonly getInput: (name: string) => Effect.Effect<Input | undefined, never>;

  /**
   * Register an instantiated input
   */
  readonly registerInput: (input: Input) => Effect.Effect<void, never>;

  /**
   * Check if an input has been instantiated
   */
  readonly hasInput: (name: string) => Effect.Effect<boolean, never>;

  /**
   * Clear all registered inputs (mainly for testing)
   */
  readonly clear: () => Effect.Effect<void, never>;

  readonly sync: <
    TItems extends Record<
      string,
      InputDeclaration.Declaration<InputType<string, any>>
    >,
    TFilters extends Record<string, FilterType>
  >(
    declaration: Scene.SceneDeclaration<TItems, TFilters>
  ) => Effect.Effect<
    Scene.Scene<TItems, TFilters>,
    InvalidDeclarationError | NameConflictError | OBSError
  >;
}

/**
 * Sceneify service tag
 */
export const Sceneify = Context.Service<Sceneify>("@sceneify/Sceneify");

/**
 * Create a Sceneify service for the OBSSocket in context
 */
export const make: Effect.Effect<Sceneify, never, OBSSocketService> =
  Effect.gen(function* () {
    // Create a Ref to hold the map of instantiated inputs
    const inputsRef = yield* Ref.make(HashMap.empty<string, Input>());
    const obs = yield* OBSSocket;
    const registerInput = (input: Input) =>
      Ref.update(inputsRef, (inputs) =>
        HashMap.set(inputs, input.name, input)
      );
    const sceneSync = yield* makeSceneSync({ registerInput }, obs);

    // Create the service implementation
    const service: Sceneify = {
      getInput: (name) =>
        Ref.get(inputsRef).pipe(
          Effect.map((inputs) =>
            Option.getOrUndefined(HashMap.get(inputs, name))
          )
        ),

      registerInput,

      hasInput: (name) =>
        Ref.get(inputsRef).pipe(
          Effect.map((inputs) => HashMap.has(inputs, name))
        ),

      clear: () =>
        Ref.set(inputsRef, HashMap.empty()).pipe(
          Effect.andThen(sceneSync.clear)
        ),
      sync: sceneSync.sync,
    };

    return service;
  });

/**
 * Create a Sceneify layer
 */
export const layer: Layer.Layer<Sceneify, never, OBSSocketService> =
  Layer.effect(Sceneify, make);
