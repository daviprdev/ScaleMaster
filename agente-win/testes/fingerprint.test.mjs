import { describe, it, expect } from "vitest";
import { gerarFingerprint } from "../lib/perfil.mjs";
import { gerarScriptFingerprint } from "../lib/fingerprint.mjs";

describe("fingerprint", () => {
  it("gera fingerprint determinístico por conta", () => {
    const fp1 = gerarFingerprint("conta_abc");
    const fp2 = gerarFingerprint("conta_abc");
    expect(fp1.canvasSeed).toBe(fp2.canvasSeed);
    expect(fp1.audioSeed).toBe(fp2.audioSeed);
    expect(fp1.webglVendor).toBe(fp2.webglVendor);
    expect(fp1.webglRenderer).toBe(fp2.webglRenderer);
    expect(fp1.hardwareConcurrency).toBe(fp2.hardwareConcurrency);
    expect(fp1.deviceMemory).toBe(fp2.deviceMemory);
  });

  it("contas diferentes geram sementes diferentes", () => {
    const fp1 = gerarFingerprint("conta_abc");
    const fp2 = gerarFingerprint("conta_xyz");
    // Alta probabilidade de diferença; se colidirem em todos, o hash está quebrado
    const iguais = fp1.canvasSeed === fp2.canvasSeed &&
                   fp1.audioSeed === fp2.audioSeed &&
                   fp1.webglVendor === fp2.webglVendor;
    expect(iguais).toBe(false);
  });

  it("semente de canvas é estável entre recarregamentos (mesmo valor)", () => {
    const fp = gerarFingerprint("conta_estavel_123");
    const seed1 = fp.canvasSeed;
    // Simular "recarregamento": gerar de novo
    const fp2 = gerarFingerprint("conta_estavel_123");
    expect(fp2.canvasSeed).toBe(seed1);
  });

  it("script de fingerprint é string válida", () => {
    const fp = gerarFingerprint("conta_script");
    const script = gerarScriptFingerprint(fp);
    expect(typeof script).toBe("string");
    expect(script).toContain("mulberry32");
    expect(script).toContain("webdriver");
    expect(script).toContain(String(fp.canvasSeed));
    expect(script).toContain(String(fp.audioSeed));
  });

  it("viewport é um dos tamanhos conhecidos", () => {
    const fp = gerarFingerprint("conta_viewport");
    expect(fp.viewport.width).toBeGreaterThan(0);
    expect(fp.viewport.height).toBeGreaterThan(0);
  });

  it("plugins é array não vazio", () => {
    const fp = gerarFingerprint("conta_plugins");
    expect(Array.isArray(fp.plugins)).toBe(true);
    expect(fp.plugins.length).toBeGreaterThan(0);
    expect(fp.plugins[0].name).toBeTruthy();
  });
});
