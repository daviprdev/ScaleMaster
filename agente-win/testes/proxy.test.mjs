import { describe, it, expect } from "vitest";
import { derivarSessao, parseProxy, proxyDoPool, paisConfig } from "../lib/proxy.mjs";

describe("proxy", () => {
  it("derivarSessao é determinística por conta", () => {
    const url = "http://user:pass@proxy.example.com:8080";
    const s1 = derivarSessao("conta_a", url);
    const s2 = derivarSessao("conta_a", url);
    expect(s1).toBe(s2);
  });

  it("derivarSessao varia por conta", () => {
    const url = "http://user:pass@proxy.example.com:8080";
    const s1 = derivarSessao("conta_a", url);
    const s2 = derivarSessao("conta_b", url);
    expect(s1).not.toBe(s2);
  });

  it("derivarSessao insere sessão no username", () => {
    const url = "http://user:pass@proxy.example.com:8080";
    const result = derivarSessao("conta_x", url);
    expect(result).toContain("session-");
    expect(result).toContain("proxy.example.com");
  });

  it("parseProxy extrai server, username, password", () => {
    const p = parseProxy("http://usr:pwd@host.com:3128");
    expect(p.server).toBe("http://host.com:3128");
    expect(p.username).toBe("usr");
    expect(p.password).toBe("pwd");
  });

  it("parseProxy sem credenciais", () => {
    const p = parseProxy("http://host.com:3128");
    expect(p.server).toBe("http://host.com:3128");
    expect(p.username).toBeUndefined();
  });

  it("proxyDoPool retorna null sem pool", () => {
    expect(proxyDoPool([], "conta")).toBeNull();
    expect(proxyDoPool(null, "conta")).toBeNull();
  });

  it("proxyDoPool é determinístico", () => {
    const pool = ["http://a:b@p1:80", "http://a:b@p2:80", "http://a:b@p3:80"];
    const r1 = proxyDoPool(pool, "conta_fixa");
    const r2 = proxyDoPool(pool, "conta_fixa");
    expect(r1).toBe(r2);
  });

  it("paisConfig retorna timezone e locale", () => {
    const br = paisConfig("BR");
    expect(br.timezone).toBe("America/Sao_Paulo");
    expect(br.locale).toBe("pt-BR");

    const us = paisConfig("US");
    expect(us.timezone).toBe("America/New_York");
    expect(us.locale).toBe("en-US");
  });

  it("paisConfig fallback para BR", () => {
    const unknown = paisConfig("ZZ");
    expect(unknown.timezone).toBe("America/Sao_Paulo");
  });
});
