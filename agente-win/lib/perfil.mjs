import { readFile, writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import { join, resolve } from "path";
import { randomInt, createHash } from "crypto";

const PERFIS_DIR = join(resolve("."), "perfis");

const GPUS = [
  { vendor: "Google Inc. (NVIDIA)", renderer: "ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)" },
  { vendor: "Google Inc. (NVIDIA)", renderer: "ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)" },
  { vendor: "Google Inc. (NVIDIA)", renderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)" },
  { vendor: "Google Inc. (NVIDIA)", renderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 Direct3D11 vs_5_0 ps_5_0, D3D11)" },
  { vendor: "Google Inc. (AMD)", renderer: "ANGLE (AMD, AMD Radeon RX 580 Direct3D11 vs_5_0 ps_5_0, D3D11)" },
  { vendor: "Google Inc. (AMD)", renderer: "ANGLE (AMD, AMD Radeon RX 5700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)" },
  { vendor: "Google Inc. (Intel)", renderer: "ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)" },
  { vendor: "Google Inc. (Intel)", renderer: "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)" },
];

const VIEWPORTS = [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
  { width: 1536, height: 864 },
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
];

export function perfilDir(conta) {
  return join(PERFIS_DIR, conta);
}

export function perfilFingerprintPath(conta) {
  return join(perfilDir(conta), "fingerprint.json");
}

export function perfilDadosPath(conta) {
  return join(perfilDir(conta), "dados.json");
}

export async function carregarFingerprint(conta) {
  const path = perfilFingerprintPath(conta);
  if (existsSync(path)) {
    return JSON.parse(await readFile(path, "utf-8"));
  }
  return gerarFingerprint(conta);
}

export function gerarFingerprint(conta) {
  const seed = createHash("sha256").update(conta).digest();
  const idx = seed.readUInt32BE(0);
  const gpu = GPUS[idx % GPUS.length];
  const viewport = VIEWPORTS[(idx >> 8) % VIEWPORTS.length];
  const cores = [4, 8, 12, 16][(idx >> 16) % 4];
  const memory = [4, 8, 16][(idx >> 20) % 3];

  return {
    conta,
    canvasSeed: seed.readUInt32BE(4),
    audioSeed: seed.readUInt32BE(8),
    webglVendor: gpu.vendor,
    webglRenderer: gpu.renderer,
    hardwareConcurrency: cores,
    deviceMemory: memory,
    viewport,
    plugins: gerarPlugins(idx),
  };
}

function gerarPlugins(idx) {
  const base = [
    { name: "PDF Viewer", filename: "internal-pdf-viewer", description: "Portable Document Format" },
    { name: "Chrome PDF Viewer", filename: "internal-pdf-viewer", description: "Portable Document Format" },
    { name: "Chromium PDF Viewer", filename: "internal-pdf-viewer", description: "Portable Document Format" },
  ];
  if (idx % 3 === 0) {
    base.push({ name: "Microsoft Edge PDF Viewer", filename: "internal-pdf-viewer", description: "Portable Document Format" });
  }
  if (idx % 5 === 0) {
    base.push({ name: "WebKit built-in PDF", filename: "internal-pdf-viewer", description: "Portable Document Format" });
  }
  return base;
}

export async function salvarFingerprint(conta, fp) {
  const dir = perfilDir(conta);
  await mkdir(dir, { recursive: true });
  await writeFile(perfilFingerprintPath(conta), JSON.stringify(fp, null, 2));
}

export async function salvarDados(conta, dados) {
  const dir = perfilDir(conta);
  await mkdir(dir, { recursive: true });
  await writeFile(perfilDadosPath(conta), JSON.stringify(dados, null, 2));
}

export async function carregarDados(conta) {
  const path = perfilDadosPath(conta);
  if (!existsSync(path)) return null;
  return JSON.parse(await readFile(path, "utf-8"));
}

export function gridPosition(index, cols = 5, winW = 384, winH = 540) {
  const col = index % cols;
  const row = Math.floor(index / cols);
  return { x: col * winW, y: row * winH };
}
