import { readFile, writeFile, mkdir } from "fs/promises";
import { join, resolve } from "path";
import { randomInt, createHash } from "crypto";

const BASE_DIR = join(resolve("."), "perfis");

export function perfilDir(conta) {
  return join(BASE_DIR, conta);
}

const VP_POOL = [
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1536, height: 864 },
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
];

const GPU_POOL = [
  "ANGLE (NVIDIA, NVIDIA GeForce GTX 1060)",
  "ANGLE (NVIDIA, NVIDIA GeForce GTX 1070)",
  "ANGLE (NVIDIA, NVIDIA GeForce GTX 1650)",
  "ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER)",
  "ANGLE (NVIDIA, NVIDIA GeForce RTX 2060)",
  "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060)",
  "ANGLE (Intel, Intel(R) UHD Graphics 630)",
  "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics)",
  "ANGLE (AMD, AMD Radeon RX 580)",
  "ANGLE (AMD, AMD Radeon RX 6600)",
];

const VENDOR_FOR_GPU = (gpu) =>
  gpu.includes("NVIDIA") ? "Google Inc. (NVIDIA)" :
  gpu.includes("Intel") ? "Google Inc. (Intel)" :
  "Google Inc. (AMD)";

const FONT_SETS = [
  ["Arial", "Verdana", "Times New Roman", "Courier New", "Georgia", "Trebuchet MS"],
  ["Arial", "Helvetica", "Times New Roman", "Courier New", "Lucida Console", "Tahoma"],
  ["Arial", "Verdana", "Georgia", "Palatino Linotype", "Courier New", "Impact"],
  ["Arial", "Times New Roman", "Courier New", "Comic Sans MS", "Trebuchet MS", "Lucida Sans Unicode"],
];

export function gerarFingerprint(perfilId) {
  const seed = perfilId
    ? createHash("sha256").update(perfilId).digest("hex")
    : randomInt(0, 0xffffffff).toString(16).padStart(8, "0").repeat(8);

  const seedInt = (offset) => parseInt(seed.slice(offset, offset + 8), 16);

  const vp = VP_POOL[seedInt(0) % VP_POOL.length];
  const cores = [4, 6, 8, 12][seedInt(8) % 4];
  const ram = [4, 8, 16][seedInt(16) % 3];
  const platforms = ["Win32", "Linux x86_64"];
  const gpu = GPU_POOL[seedInt(24) % GPU_POOL.length];
  const fonts = FONT_SETS[seedInt(32) % FONT_SETS.length];

  const canvasSeed = seed.slice(0, 16);
  const audioSeed = seed.slice(16, 32);

  return {
    viewport: vp,
    hardwareConcurrency: cores,
    deviceMemory: ram,
    platform: platforms[seedInt(40) % platforms.length],
    webglVendor: VENDOR_FOR_GPU(gpu),
    webglRenderer: gpu,
    languages: ["pt-BR", "pt", "en-US", "en"],
    maxTouchPoints: 0,
    canvasSeed,
    audioSeed,
    fonts,
    userAgent: null,
  };
}

export async function carregarFingerprint(conta) {
  const fp_path = join(perfilDir(conta), "fingerprint.json");
  try {
    return JSON.parse(await readFile(fp_path, "utf-8"));
  } catch {
    return null;
  }
}

export async function salvarFingerprint(conta, fp) {
  const dir = perfilDir(conta);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "fingerprint.json"), JSON.stringify(fp, null, 2));
}

export async function salvarDados(conta, dados) {
  const dir = perfilDir(conta);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "dados.json"), JSON.stringify(dados, null, 2));
}

export function gridPosition(slotIndex) {
  const col = slotIndex % 3;
  const row = Math.floor(slotIndex / 3);
  return { x: col * 520, y: row * 420 };
}
