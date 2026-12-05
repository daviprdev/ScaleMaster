import { readFile, writeFile, mkdir } from "fs/promises";
import { join, resolve } from "path";
import { randomInt } from "crypto";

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

function gerarFingerprint() {
  const vp = VP_POOL[randomInt(VP_POOL.length)];
  const cores = [4, 8][randomInt(2)];
  const ram = [4, 8, 16][randomInt(3)];
  const platforms = ["Win32", "Linux x86_64"];
  return {
    viewport: vp,
    hardwareConcurrency: cores,
    deviceMemory: ram,
    platform: platforms[randomInt(platforms.length)],
    webglVendor: "Google Inc. (NVIDIA)",
    webglRenderer: `ANGLE (NVIDIA, NVIDIA GeForce GTX ${[1060, 1070, 1650, 1660, 2060, 3060][randomInt(6)]})`,
    languages: ["pt-BR", "pt", "en-US", "en"],
    maxTouchPoints: 0,
  };
}

export async function carregarFingerprint(conta) {
  const fp_path = join(perfilDir(conta), "fingerprint.json");
  try {
    return JSON.parse(await readFile(fp_path, "utf-8"));
  } catch {
    return gerarFingerprint();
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
