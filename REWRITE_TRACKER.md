# Sceneify Rewrite Tracker

This tracks the work needed to make `@sceneify/core-rewrite` safe, complete, and publishable.

## P0: Safe Reconciliation

- [x] Propagate non-conflict `CreateInput` failures instead of swallowing them.
  - `packages/core-rewrite/src/Scene.ts:177`
  - Sync must stop without registering an input or using an undefined scene item ID.
- [x] Reject existing inputs whose OBS kind differs from the declared input type.
  - `packages/core-rewrite/src/Scene.ts:157`
  - `packages/core-rewrite/src/errors.ts:46`
- [x] Do not adopt or mutate manually created sources during sync.
  - `packages/core-rewrite/src/Scene.ts:205`
  - Existing manually created sources should produce a conflict.
- [x] Track creation status per scene item, not only per source.
  - Add support for OBS scene-item private settings.
  - Stale cleanup must not remove manually created scene items.
- [x] Make input-filter reconciliation idempotent.
  - `packages/core-rewrite/src/Scene.ts:269`
  - Create missing filters.
  - Validate existing filter kinds and creation status.
  - Reapply declared settings and enabled state.
  - Remove stale Sceneify-created filters without touching manually created filters.
- [x] Make scene-filter reconciliation idempotent.
  - `packages/core-rewrite/src/Scene.ts:127`
  - Repeated sync must not recreate existing filters or fail.
- [x] Apply declared scene-item indexes.
  - `packages/core-rewrite/src/SceneItem.ts:48`
  - `packages/core-rewrite/src/Scene.ts:242`
- [x] Support declarative filter indexes.
  - Add `index` to `Filter.Config` and apply it during sync.
- [x] Correctly reconcile multiple scene items that reference the same source.
  - Match declarations by scene-item creation metadata or identity rather than only source name.
- [x] Make sync concurrency-safe and retry-safe.
  - Prevent concurrent syncs from racing input creation.
  - Avoid poisoned registry state after partial failures.

## P0: Packaging

- [x] Emit executable JavaScript for `@sceneify/core-rewrite`.
  - `packages/core-rewrite/tsconfig.json:31` currently uses `emitDeclarationOnly`.
  - `packages/core-rewrite/package.json:14` publishes `dist/index.js`.
- [x] Define correct `main`, `types`, and `exports` entries for development and publication.
- [x] Add a clean-package smoke test that installs and imports the packed artifact.
- [x] Emit an executable JavaScript CLI for `@sceneify/obs-to-code`.
  - Its package currently points the bin entry at TypeScript source.

## P1: Runtime Registry

- [ ] Replace the Phase 2 placeholder registry with real runtime input records.
  - `packages/core-rewrite/src/Sceneify.ts:3`
- [ ] Store input kind, created/manual status, and runtime identity instead of only the name.
- [ ] Initialize or reconcile registry state from OBS after startup/reconnection.
- [ ] Handle source deletion, rename, and external OBS changes.
- [ ] Ensure shared inputs return a consistent runtime input instance.
- [ ] Remove stale registry entries when dynamically created inputs disappear.

## P1: Scene Composition

- [ ] Support scenes as scene-item sources.
- [ ] Decide and implement group support.
- [ ] Expose runtime access to declared scene-level filters.
- [ ] Expose scene item inspection/listing at the high-level API.
- [ ] Preserve nested scenes and groups in `obs-to-code` output.

## P1: Dynamic Runtime APIs

- [ ] Let `Scene.createItem` configure initial transform, index, enabled, and locked state.
- [ ] Let dynamically created inputs declare or create filters.
- [ ] Safely reuse an existing Sceneify-created source when dynamically creating a scene item.
- [ ] Add a high-level runtime filter creation/removal API.
- [ ] Align `Scene.createItem` documentation with its registry and deduplication behavior.
- [ ] Remove the unnecessary `Sceneify` requirement from the returned `createItem` effect.

## P1: Settings And Type Safety

- [ ] Expose OBS default settings for input and filter types.
- [ ] Restore settings overlay/replacement control for input and filter updates.
- [ ] Use input and filter schemas for runtime decoding rather than unchecked casts.
- [ ] Define whether `getSettings` returns complete settings, partial settings, or settings merged with defaults.
- [ ] Strengthen `OBSSocket.call` so required request data cannot be omitted.
- [ ] Replace `any` in private-settings request and response types.
- [ ] Restore key-specific value typing for property-list results.
- [ ] Tighten transform typing for alignment and bounds types.
- [ ] Include all returned transform fields, including width and height.
- [ ] Return typed failures for missing scene items and filters instead of undefined values or synchronous throws.

## P2: OBS Convenience And Lifecycle

- [ ] Add current program and preview scene getters.
- [ ] Add start, stop, and toggle streaming helpers if they remain in scope.
- [ ] Add filter-kind discovery if it remains in scope.
- [ ] Add connection-state and error reporting.
- [ ] Decide and document reconnection behavior.
- [ ] Synchronize registry state after reconnects and relevant OBS events.
- [x] Replace unconditional OBS call logging with configurable logging.
  - OBS calls are logged with `Effect.logDebug`.

## P1: Sources Package

- [x] Complete the Color Correction filter schema.
  - `packages/sources/src/Filters.ts`
- [x] Fix the Crop/Pad `rop` setting typo.
  - `packages/sources/src/Filters.ts`
- [ ] Verify input schemas against current OBS platform-specific settings.
- [ ] Add tests for all bundled input and filter schemas.
- [ ] Decide how schemas represent plugin-defined and dynamic setting keys.

## P1: OBS-To-Code

- [ ] Ensure generated settings typecheck against `@sceneify/sources`.
- [ ] Merge settings observed across every instance of an unknown input/filter kind.
- [ ] Preserve nested scenes and groups.
- [ ] Preserve complete scene-item transforms and ordering.
- [x] Preserve scene filters.
- [ ] Preserve relevant audio state such as mute, volume, sync offset, and monitoring.
- [x] Reset generator state between `generate` calls.
- [x] Return a non-zero CLI exit code on operational failure.
- [ ] Compile generated fixtures in tests instead of testing strings only.

## Tests Required Before Release

- [x] Generic `CreateInput` failure propagation.
- [x] Existing manually created input conflict.
- [x] Existing input kind mismatch.
- [x] Restart with an empty process-local registry.
- [x] Repeated sync and idempotency.
- [x] Scene-level filter reconciliation.
- [x] Existing, missing, changed, and stale input filters.
- [x] Declared scene-item and filter indexes.
- [x] Duplicate source instances in one scene.
- [x] Concurrent sync.
- [x] Partial failure followed by retry.
- [ ] Missing scene-item and filter lookup behavior.
- [ ] Schema decoding of OBS responses.
- [ ] OBS connection, finalizer, and error behavior.
- [x] Packed package import and CLI execution.

## Current Verification

- [x] Core rewrite typecheck passes.
- [x] Core rewrite test suite passes: 146 tests across 11 files.
- [x] All packages run on Effect 4 (`effect@^4.1.0`) and vitest 5.
- [x] Existing tests cover the reconciliation and created/manual cleanup cases listed above.
- [x] Core rewrite build produces executable JavaScript.
