import type { SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, unknown>;

/**
 * Supabase em memória para testes de rota/lib: select/insert/update/delete com
 * eq/neq/in/gte/not/order/limit/single/maybeSingle. Reproduz o
 * `vps_devices.job_id ON DELETE CASCADE` do banco real. `falhar["tabela.op"]`
 * faz a operação devolver erro.
 */
export function fakeSupabase(inicial: Record<string, Row[]> = {}) {
  const db: Record<string, Row[]> = {};
  for (const [t, rows] of Object.entries(inicial)) db[t] = rows.map((r) => ({ ...r }));
  const falhar: Record<string, string> = {};
  let seq = 0;
  const tabela = (t: string) => (db[t] ??= []);

  function from(t: string) {
    let op: "select" | "insert" | "update" | "delete" = "select";
    let payload: Row[] = [];
    let patch: Row = {};
    const filtros: Array<(r: Row) => boolean> = [];
    let unico: "single" | "maybe" | null = null;
    let limite: number | null = null;

    const exec = () => {
      const msg = falhar[`${t}.${op}`];
      if (msg) return Promise.resolve({ data: null, error: { message: msg, code: "XX000" } });
      let data: Row[];
      if (op === "insert") {
        data = payload.map((r) => ({ id: r.id ?? `${t}-${++seq}`, status: t === "vps_devices" ? "criado" : r.status, ...r }));
        tabela(t).push(...data);
      } else {
        const alvo = tabela(t).filter((r) => filtros.every((f) => f(r)));
        if (op === "update") alvo.forEach((r) => Object.assign(r, patch));
        if (op === "delete") {
          db[t] = tabela(t).filter((r) => !alvo.includes(r));
          if (t === "emulator_jobs") {
            const ids = new Set(alvo.map((r) => r.id));
            db.vps_devices = tabela("vps_devices").filter((d) => !ids.has(d.job_id));
          }
        }
        data = limite === null ? alvo : alvo.slice(0, limite);
      }
      if (unico) {
        const primeira = data[0] ?? null;
        if (unico === "single" && !primeira) return Promise.resolve({ data: null, error: { message: "nenhuma linha", code: "PGRST116" } });
        return Promise.resolve({ data: primeira, error: null });
      }
      return Promise.resolve({ data, error: null });
    };

    const b: Record<string, unknown> = {
      select: () => b,
      insert: (rows: Row | Row[]) => {
        op = "insert";
        payload = Array.isArray(rows) ? rows : [rows];
        return b;
      },
      update: (p: Row) => {
        op = "update";
        patch = p;
        return b;
      },
      delete: () => {
        op = "delete";
        return b;
      },
      eq: (c: string, v: unknown) => (filtros.push((r) => r[c] === v), b),
      neq: (c: string, v: unknown) => (filtros.push((r) => r[c] !== v), b),
      in: (c: string, vs: unknown[]) => (filtros.push((r) => vs.includes(r[c])), b),
      gte: (c: string, v: unknown) => (filtros.push((r) => String(r[c]) >= String(v)), b),
      not: (c: string) => (filtros.push((r) => r[c] !== null && r[c] !== undefined), b),
      is: (c: string, v: unknown) => (filtros.push((r) => (r[c] ?? null) === v), b),
      lt: (c: string, v: unknown) => (filtros.push((r) => String(r[c]) < String(v)), b),
      // decisão: `.or()` do PostgREST não é interpretado aqui (os testes não dependem dele).
      or: () => b,
      order: () => b,
      limit: (n: number) => ((limite = n), b),
      single: () => ((unico = "single"), exec()),
      maybeSingle: () => ((unico = "maybe"), exec()),
      then: (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) => exec().then(ok, erro),
    };
    return b;
  }

  // RPCs do banco real reproduzidas aqui.
  const chamadasRpc: Array<{ nome: string; args: Row }> = [];
  function rpc(nome: string, args: Row = {}) {
    chamadasRpc.push({ nome, args });
    const msg = falhar[`rpc.${nome}`];
    if (msg) return Promise.resolve({ data: null, error: { message: msg, code: "XX000" } });
    if (nome === "prod_app_conectada") {
      const app = tabela("prod_apps_meta").find((r) => r.id === args.p_app && r.user_id === args.p_user);
      if (!app) return Promise.resolve({ data: null, error: null });
      app.contas_conectadas = Number(app.contas_conectadas ?? 0) + 1;
      return Promise.resolve({ data: app.contas_conectadas, error: null });
    }
    return Promise.resolve({ data: null, error: { message: `função ${nome} não existe`, code: "42883" } });
  }

  return { client: { from, rpc } as unknown as SupabaseClient, db, falhar, tabela, chamadasRpc };
}
