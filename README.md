<p align="center">
   <img src="website/public/favicon.svg" alt="Sceneify icon" width="120"/>
</p>

<h1 align="center">Sceneify</h1>
<p align="center">Configure OBS from code.</p>

<p align="center">
<a href="https://sceneify.brendonovich.dev">Website</a> ·
<a href="https://www.npmjs.com/package/@sceneify/core">npm</a> ·
<a href="https://github.com/Brendonovich/sceneify/issues">Issues</a>
</p>

<p align="center">
<a href="https://www.npmjs.com/package/@sceneify/core">
   <img src="https://img.shields.io/npm/dt/@sceneify/core?colorB=blue&colorA=black&style=flat-square" alt="Downloads">
</a>
<a href="https://www.npmjs.com/package/@sceneify/core">
   <img src="https://img.shields.io/npm/v/@sceneify/core?colorB=blue&colorA=black&style=flat-square" alt="Core Version">
</a>
<a href="https://bundlephobia.com/result?p=@sceneify/core">
   <img src="https://img.shields.io/bundlephobia/min/@sceneify/core?style=flat-square&colorA=black&colorB=blue" alt="Build Size">
</a>
</p>

Sceneify is a declarative TypeScript layer over [`obs-websocket`](https://github.com/obs-websocket-community-projects/obs-websocket-js), built on [Effect](https://effect.website).

Describe your sources, scenes, filters, and audio once. `Scene.sync` reconciles OBS with your declaration — creating what is missing and updating what has changed — then hands you live handles to move, mute, and restyle anything while you are on air.

## Quick start

Install `@sceneify/core`, `@sceneify/sources`, and the `effect` peer dependency:

```bash
pnpm add @sceneify/core @sceneify/sources effect
```

```ts
import { Effect, Layer } from "effect";
import { Input, Scene, Sceneify } from "@sceneify/core";
import * as OBSWebSocket from "@sceneify/core/obs-websocket";
import { BrowserSource, ColorSource } from "@sceneify/sources";

// 1. Declare sources once. Settings are typed per source.
const background = Input.declare(ColorSource, {
  name: "Background",
  settings: { color: 0xff101014, width: 1920, height: 1080 },
});

const chat = Input.declare(BrowserSource, {
  name: "Chat",
  settings: {
    url: "https://streamelements.com/overlay/chat",
    width: 420,
    height: 720,
  },
});

// 2. Place them in a scene with transforms and ordering.
const main = Scene.declare({
  name: "Main",
  items: {
    background: { source: background, index: 0, lock: true },
    chat: {
      source: chat,
      index: 1,
      transform: { positionX: 1480, positionY: 40 },
    },
  },
});

// 3. Sync with OBS, then work with the live scene.
const program = Effect.gen(function* () {
  const scene = yield* Scene.sync(main);
  yield* scene.makeProgramScene;
});

const OBS = OBSWebSocket.layer({ url: "ws://localhost:4455" });
const SceneifyLive = Sceneify.layer.pipe(Layer.provide(OBS));

Effect.runPromise(program.pipe(Effect.provide(SceneifyLive)));
```

## How it works

- **Declare** — Sources, filters, and scenes are plain values. Settings are checked against each input's Effect `Schema` as you type.
- **Sync** — `Scene.sync` reconciles OBS with your declaration: creating missing resources, reapplying declared settings, transforms, locks, indexes, and enabled state, and removing stale resources that Sceneify created.
- **Control** — `Scene.sync` returns a live handle. Grab items, inputs, and filters by their declaration keys and call small Effects to change OBS immediately. Dynamic items can be added and removed without re-running sync.

## Sources and filters

`@sceneify/sources` ships typed classes and schemas for OBS's built-in inputs and filters, including capture sources, browser and colour sources, colour correction, chroma key, noise suppression, gates, gain, crop, and sharpen.

Plugin or custom sources use the same API: define an `InputType` or `FilterType` with its OBS kind and Effect `Schema`. Filters attach inline to the input that owns them, and are reapplied on every sync.

```ts
import { FilterType, Input, InputType } from "@sceneify/core";
import { Schema } from "effect";
import { ColorCorrectionFilter, VideoCaptureSource } from "@sceneify/sources";

const webcam = Input.declare(VideoCaptureSource, {
  name: "Webcam",
  settings: { preset: "default", enable_audio: false },
  filters: {
    correction: {
      type: ColorCorrectionFilter,
      name: "Webcam Colour",
      settings: { saturation: 1.15, contrast: 1.08 },
    },
  },
});

class PluginSource extends InputType("my_plugin_source", {
  channel: Schema.String,
  opacity: Schema.Number,
}) {}

class BlurFilter extends FilterType("my_plugin_blur", {
  radius: Schema.Number,
}) {}
```

## Start from OBS

Already have a scene collection you like? `@sceneify/obs-to-code` reads your scenes, inputs, filters, transforms, and ordering over obs-websocket and writes the equivalent Sceneify TypeScript. Commit the result and edit from there.

```bash
# Export the current OBS scene collection to TypeScript
npx @sceneify/obs-to-code -o ./scenes.ts

# Or connect to OBS on another machine
npx @sceneify/obs-to-code --url ws://192.168.1.20:4455 --password secret -o ./scenes.ts
```

## Creation and cleanup

Sceneify records `created` metadata in OBS private settings for resources it creates.

- `declare` creates missing resources and rejects existing manually created resources.
- Scene items are tracked individually by declaration key. Manual items that reference a Sceneify-created input are not treated as created by Sceneify.
- Removing a created filter or scene item from a declaration removes it from OBS on the next sync.
- Manually created resources, which have no Sceneify `created` metadata, are never removed as stale state.
- Input and filter settings, enabled state, transforms, locks, and explicit indexes are reapplied on every sync.

## Packages

| Package | Description |
| --- | --- |
| [`@sceneify/core`](https://www.npmjs.com/package/@sceneify/core) | Declarations, reconciliation, runtime handles, and the raw OBS socket service. |
| [`@sceneify/sources`](https://www.npmjs.com/package/@sceneify/sources) | Typed classes and Effect schemas for OBS's built-in inputs and filters. |
| [`@sceneify/obs-to-code`](https://github.com/Brendonovich/sceneify/tree/main/packages/obs-to-code) | CLI and Effect API that turn an existing OBS scene collection into Sceneify code. |

All packages are MIT licensed.

> Sceneify is under active development. Back up your OBS scene collections before using it.
