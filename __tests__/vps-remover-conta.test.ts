import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { removerContaVps } from "../lib/vps/remover-conta";

/**
 * remover-conta (09/12, item C): quando a conta já tem container criado
 * (step `copiar` done), a linha de vps_devices NÃO some na hora. Vira
 * `status='removendo'` e só é apagada pelo syncDeletes quando o delete do
 * agente voltar como `done`. Se o agente falhar / nunca responder, a linha
 * fica — e protege o container contra o limparOrfaosAntigos.
 */

/** Builder que encadeia eq/neq/select/update/delete/in e termina em maybeSingle (device) ou thenable (jobs/devices). */
function tabela({ device = null as unknown as Record<string, unknown> | null, jobsSelect = [{ id: "c-1" }], insertError = null as null | { message: string } } = {}) {
  const update = vi.fn();
  const del = vi.fn();
  const selectCalls: unknown[] = [];
  const builder: Record<string, unknown> = {};
  const chain = (): Record<string, unknown> => builder;
  Object.assign(builder, {
    select: (...args: unknown[]) => {
      selectCalls.push(args);
      return thenable();
    },
    update: (patch: unknown) => {
      update(patch);
      return thenable();
    },
    delete: () => {
      del();
      return thenable();
    },
    insert: (row: unknown) => {
      lastInsert.row = row;
      return Promise.resolve({ error: insertError });
    },
    eq: chain,
    neq: chain,
    in: chain,
  });
  function thenable() {
    const obj: Record<string, unknown> = {
      eq: () => thenable(),
      neq: () => thenable(),
      in: () => thenable(),
      select: () => thenable(),
      maybeSingle: () => Promise.resolve({ data: device, error: null }),
      then: (onOk: (v: unknown) => unknown) => Promise.resolve({ data: jobsSelect, error: null }).then(onOk),
    };
    return obj;
  }
  const lastInsert: { row: unknown | null } = { row: null };
  return { builder, update, del, selectCalls, lastInsert };
}

function admin(tabelas: Record<string, ReturnType<typeof tabela>>) {
  return ({ from: (nome: string) => tabelas[nome]?.builder ?? tabela().builder }) as unknown as SupabaseClient;
}

const base = {
  id: "c-1",
  userId: "u-1",
  agentId: "a-1",
  steps: [
    { key: "copiar", status: "done" as const, message: null },
    { key: "nome", status: "done" as const, message: "ig-7" },
  ],
  input: {
    proxy: "http://u:p@h:1",
    pais: "BR",
    versaoIg: "x",
    perfil: "aleatorio" as const,
    conta: { email: "", senha: "", nome: "", usuario: "u", nascimento: "" },
    imap: { host: "", porta: 0, usuario: "", senha: "" },
    device: { container: "ig-7", volume: "v-7", index: 7 } as unknown as never,
  },
};

describe("removerContaVps (item C)", () => {
  it("container criado: vps_devices vira `status:removendo` (NÃO é apagado agora)", async () => {
    const devices = tabela({ device: { container: "ig-7", docker_created: null } });
    const commands = tabela();
    const jobs = tabela();
    const r = await removerContaVps(admin({ vps_devices: devices, emulator_commands: commands, emulator_jobs: jobs }), base);

    expect(r).toEqual({ ok: true });
    expect(devices.update).toHaveBeenCalledWith({ status: "removendo" });
    expect(devices.del).not.toHaveBeenCalled();
  });

  it("delete do agente falha (emulator_commands insert erro): mantém a linha e devolve erro", async () => {
    const devices = tabela({ device: { container: "ig-7", docker_created: null } });
    const commands = tabela({ insertError: { message: "boom" } });
    const jobs = tabela();
    const r = await removerContaVps(admin({ vps_devices: devices, emulator_commands: commands, emulator_jobs: jobs }), base);

    expect(r).toEqual({ erro: "boom", status: 500 });
    expect(devices.update).not.toHaveBeenCalled();
    expect(devices.del).not.toHaveBeenCalled();
  });

  it("sem step `copiar` done (nunca virou container): vps_devices some aqui mesmo (artefato antigo)", async () => {
    const devices = tabela();
    const commands = tabela();
    const jobs = tabela();
    const r = await removerContaVps(admin({ vps_devices: devices, emulator_commands: commands, emulator_jobs: jobs }), { ...base, steps: [{ key: "copiar", status: "error", message: null }] });

    expect(r).toEqual({ ok: true });
    expect(devices.del).toHaveBeenCalled();
    expect(devices.update).not.toHaveBeenCalled();
  });
});
