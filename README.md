<p align="center">
   <img src="website/static/img/logo.svg" alt="Sceneify logo" width="200"/>
</p>

<h1 align="center">Sceneify</h1>
<p align="center">The easiest way to control OBS from JavaScript</p>

<p align="center">
<a href="https://www.npmjs.com/package/@sceneify/core">
   <img src="https://img.shields.io/npm/dt/simple-obs?colorB=blue&colorA=black&style=flat-square" alt="Downloads">
</a>
<a href="https://www.npmjs.com/package/@sceneify/core">
   <img src="https://img.shields.io/npm/v/@sceneify/core/beta?colorB=blue&colorA=black&style=flat-square" alt="Core Version">
</a>
<a href="https://bundlephobia.com/result?p=@sceneify/core">
   <img src="https://img.shields.io/bundlephobia/min/@sceneify/core?style=flat-square&colorA=black&colorB=blue" alt="Build Size">
</a>
</p>

Using `obs-websocket` can be difficult. Small manipulations of scenes and scene items are manageable, but keeping track of scenes, sources, settings, filters and more can quickly become a daunting task.

Sceneify aims to fix this. By working with `Scene`, `Source`, and `SceneItem` objects, you can have unparalleled control over your OBS layouts.

# Beta Warning

This library is not well tested and is still under heavy development. Feel free to use it, but make sure you make a backup of your scene collections before doing anything with Sceneify.

## Features

- Persistence across code reloads, so scenes and items aren't deleted and recreated each time you run your code
- `Scene`, `Source` and `SceneItem` are designed to be overridden, allowing for complex layouts to be abstracted into subclasses

## Creation And Cleanup

Sceneify records `created` metadata in OBS private settings for resources it creates.

- `declare` creates missing resources and rejects existing manually created resources.
- Scene items are tracked individually by declaration key. Manual items that reference a Sceneify-created input are not treated as created by Sceneify.
- Removing a created filter or scene item from a declaration removes it from OBS on the next sync.
- Manually created resources, which have no Sceneify `created` metadata, are never removed as stale state.
- Input and filter settings, enabled state, transforms, locks, and explicit indexes are reapplied on every sync.
