import { describe, it, expect } from "vitest";
import { randomName, randomUsername, randomPassword, randomBirthday, hashSeed, maskEmail } from "../lib/util.mjs";

describe("util", () => {
  it("randomName retorna nome, sobrenome e full", () => {
    const n = randomName();
    expect(n.nome).toBeTruthy();
    expect(n.sobrenome).toBeTruthy();
    expect(n.full).toBe(`${n.nome} ${n.sobrenome}`);
  });

  it("randomUsername gera string lowercase com dígitos", () => {
    const u = randomUsername("Ana", "Silva");
    expect(u).toMatch(/^anasilva\d{3}$/);
  });

  it("randomUsername retry: nomes diferentes geram usernames diferentes (alta prob)", () => {
    const u1 = randomUsername("Ana", "Silva");
    const u2 = randomUsername("Beatriz", "Santos");
    // Podem colidir nos dígitos, mas os prefixos diferem
    expect(u1.slice(0, 5)).not.toBe(u2.slice(0, 5));
  });

  it("randomPassword tem >= 14 chars e inclui maiúscula, minúscula, número e símbolo", () => {
    for (let i = 0; i < 20; i++) {
      const pwd = randomPassword();
      expect(pwd.length).toBeGreaterThanOrEqual(14);
      expect(/[A-Z]/.test(pwd)).toBe(true);
      expect(/[a-z]/.test(pwd)).toBe(true);
      expect(/[0-9]/.test(pwd)).toBe(true);
      expect(/[!@#$%&*]/.test(pwd)).toBe(true);
    }
  });

  it("randomBirthday retorna dia/mês/ano em faixas válidas", () => {
    for (let i = 0; i < 20; i++) {
      const b = randomBirthday();
      expect(b.day).toBeGreaterThanOrEqual(1);
      expect(b.day).toBeLessThanOrEqual(28);
      expect(b.month).toBeGreaterThanOrEqual(1);
      expect(b.month).toBeLessThanOrEqual(12);
      expect(b.year).toBeGreaterThanOrEqual(1980);
      expect(b.year).toBeLessThanOrEqual(2007);
    }
  });

  it("hashSeed retorna Buffer de 32 bytes", () => {
    const h = hashSeed("teste");
    expect(h.length).toBe(32);
  });

  it("maskEmail mascara emails em URLs", () => {
    expect(maskEmail("proxy://user@host")).toBe("proxy://***@host");
    expect(maskEmail("texto sem email")).toBe("texto sem email");
  });
});
