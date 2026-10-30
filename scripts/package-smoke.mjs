import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packages = ["core-rewrite", "sources", "obs-to-code"];
const temporaryDirectory = mkdtempSync(
  join(tmpdir(), "sceneify-package-smoke-")
);
const packDirectory = join(temporaryDirectory, "packs");
const consumerDirectory = join(temporaryDirectory, "consumer");

const run = (command, args, options = {}) =>
  execFileSync(command, args, {
    cwd: root,
    encoding: "utf8",
    stdio: "inherit",
    ...options,
  });

try {
  mkdirSync(packDirectory);
  mkdirSync(consumerDirectory);

  for (const packageName of packages) {
    rmSync(join(root, "packages", packageName, "dist"), {
      recursive: true,
      force: true,
    });
    rmSync(join(root, "packages", packageName, "tsconfig.tsbuildinfo"), {
      force: true,
    });
  }

  run("pnpm", ["build:p0"]);

  for (const packageName of packages) {
    run("pnpm", ["pack", "--pack-destination", packDirectory], {
      cwd: join(root, "packages", packageName),
    });
  }

  const tarballs = readdirSync(packDirectory)
    .filter((file) => file.endsWith(".tgz"))
    .map((file) => join(packDirectory, file));
  assert.equal(
    tarballs.length,
    packages.length,
    "expected one tarball per package"
  );

  for (const tarball of tarballs) {
    const entries = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" })
      .trim()
      .split("\n");
    const manifest = JSON.parse(
      execFileSync("tar", ["-xOf", tarball, "package/package.json"], {
        encoding: "utf8",
      })
    );

    assert.ok(
      entries.includes("package/dist/index.js"),
      `${manifest.name} is missing dist/index.js`
    );
    assert.equal(
      manifest.scripts?.postinstall,
      undefined,
      `${manifest.name} has a postinstall script`
    );

    assert.ok(
      entries.includes("package/dist/index.d.ts"),
      `${manifest.name} is missing dist/index.d.ts`
    );

    if (manifest.name === "@sceneify/obs-to-code") {
      assert.ok(
        entries.includes("package/dist/cli.js"),
        "obs-to-code is missing dist/cli.js"
      );
      assert.equal(manifest.bin?.["obs-to-code"], "./dist/cli.js");
    }
  }

  writeFileSync(
    join(consumerDirectory, "package.json"),
    JSON.stringify({
      name: "sceneify-package-smoke-consumer",
      private: true,
      type: "module",
    })
  );
  run("npm", ["install", "--no-package-lock", ...tarballs], {
    cwd: consumerDirectory,
  });
  run(
    "node",
    [
      "--input-type=module",
      "--eval",
      'await import("@sceneify/core-rewrite"); await import("@sceneify/obs-to-code");',
    ],
    { cwd: consumerDirectory }
  );

  const cli = join(
    consumerDirectory,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "obs-to-code.cmd" : "obs-to-code"
  );
  const help = run(cli, ["--help"], { cwd: consumerDirectory, stdio: "pipe" });
  assert.match(help, /Reverse-engineer OBS scenes/);

  console.log("Packed package smoke test passed.");
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
