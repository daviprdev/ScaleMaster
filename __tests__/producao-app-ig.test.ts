import { describe, expect, it } from "vitest";
import { APP_AUSENTE, resolverIgAppId } from "../lib/vps/estruturacao";

/**
 * resolverIgAppId (09/12): prefere `prod_apps_meta.ig_app_id`; cai no env
 * global `NEXT_PUBLIC_META_CLIENT_ID`; `APP_AUSENTE` quando nenhum dos dois
 * existe (o app do lote fica sem ig_app_id e o convite não roda).
 */

describe("resolverIgAppId", () => {
  it("usa ig_app_id da linha quando presente (ignora o env)", () => {
    const r = resolverIgAppId({ ig_app_id: "123DALINHA", nome: "App A" }, "999DOENV");
    expect(r).toEqual({ igAppId: "123DALINHA" });
  });

  it("linha sem ig_app_id cai no env", () => {
    const r = resolverIgAppId({ ig_app_id: null, nome: "App B" }, "999DOENV");
    expect(r).toEqual({ igAppId: "999DOENV" });
  });

  it("linha com string em branco também cai no env", () => {
    const r = resolverIgAppId({ ig_app_id: "   ", nome: "App C" }, "999DOENV");
    expect(r).toEqual({ igAppId: "999DOENV" });
  });

  it("nenhum dos dois: APP_AUSENTE com o nome do app na mensagem", () => {
    const r = resolverIgAppId({ ig_app_id: null, nome: "App D" }, undefined);
    expect(r).toHaveProperty("error");
    if ("error" in r) {
      expect(r.error.startsWith(APP_AUSENTE)).toBe(true);
      expect(r.error).toContain("App D");
    }
  });

  it("row null + env vazio também devolve APP_AUSENTE", () => {
    expect(resolverIgAppId(null, "")).toHaveProperty("error");
  });
});
