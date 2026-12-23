#!/usr/bin/env node
/**
 * empacotar-extensao.mjs — Empacota extensao/ em dist/scalemaster-agent-<versao>.zip
 */
import { readFileSync, createWriteStream, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { createGzip } from "node:zlib";

const ROOT = resolve(import.meta.dirname, "..");
const EXT_DIR = join(ROOT, "extensao");
const DIST_DIR = join(ROOT, "dist");

const manifest = JSON.parse(readFileSync(join(EXT_DIR, "manifest.json"), "utf8"));
const versao = manifest.version;

mkdirSync(DIST_DIR, { recursive: true });

const ZIP_NAME = `scalemaster-agent-${versao}.zip`;
const ZIP_PATH = join(DIST_DIR, ZIP_NAME);

async function main() {
  const archiver = await import("archiver").catch(() => null);

  if (!archiver) {
    console.log("archiver nao instalado. Usando PowerShell Compress-Archive...");
    const { execSync } = await import("node:child_process");
    try {
      execSync(
        `powershell -NoProfile -Command "Compress-Archive -Path '${EXT_DIR}\\*' -DestinationPath '${ZIP_PATH}' -Force"`,
        { stdio: "inherit" }
      );
      console.log(`OK: ${ZIP_PATH}`);
    } catch {
      console.error("Falha ao empacotar. Instale archiver ou use Compress-Archive manualmente.");
      process.exit(1);
    }
    return;
  }

  const output = createWriteStream(ZIP_PATH);
  const archive = archiver.default("zip", { zlib: { level: 9 } });
  archive.pipe(output);

  function addDir(dir) {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const rel = relative(EXT_DIR, full);
      if (statSync(full).isDirectory()) {
        addDir(full);
      } else {
        archive.file(full, { name: rel });
      }
    }
  }

  addDir(EXT_DIR);
  await archive.finalize();

  output.on("close", () => {
    console.log(`OK: ${ZIP_PATH} (${archive.pointer()} bytes)`);
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
