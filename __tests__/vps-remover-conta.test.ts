import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./helpers/fake-supabase";

vi.mock("@/lib/encrypt", () => ({ encrypt: (s: string) => s, decrypt: (s: string) => s }));

const { removerContaVps } = await import("../lib/vps/remover-conta");
const { syncDeletes } = await import("../lib/emulador/sync-jobs");

/**
 * Órfãos (10/12, item F): com container criado, job e vps_devices ficam até o
 * delete do agente voltar `done`. vps_devices.job_id é ON DELETE CASCADE (o
 * fake reproduz), então quem apaga é syncDeletes, e só com o comando done.
 */

const STEPS_CRIADO = [
  { key: "copiar", status: "done", message: null },
  { key: "nome", status: "done", message: "ig-7" },
];

const input = {
  proxy: "http://u:p@h:1",
  pais: "BR",
  versaoIg: "x",
  perfil: "aleatorio",
  conta: { email: "", senha: "", nome: "", usuario: "u", nascimento: "" },
  imap: { host: "", porta: 0, usuario: "", senha: "" },
  device: { container: "ig-7", volume: "scalemaster-ig-7", index: 7 },
} as never;

let f: ReturnType<typeof fakeSupabase>;

function conta(status = "done", steps: unknown = STEPS_CRIADO) {
  f.tabela("emulator_jobs").push({ id: "c1", user_id: "u1", agent_id: "ag1", status, instance_index: 7, steps });
  f.tabela("vps_devices").push({ id: "d1", user_id: "u1", job_id: "c1", container: "ig-7", status: "ativo" });
  return { id: "c1", userId: "u1", agentId: "ag1", steps, input };
}

/** O que o sync do agente faz com o resultado: grava o status e passa só os done para syncDeletes. */
async function agenteResponde(status: "done" | "error") {
  const cmd = f.tabela("emulator_commands")[0];
  cmd.status = status;
  await syncDeletes(f.client, "ag1", status === "done" ? [cmd.id as string] : []);
}

beforeEach(() => {
  f = fakeSupabase({ emulator_jobs: [], vps_devices: [], emulator_commands: [] });
});

describe("removerContaVps + syncDeletes", () => {
  it("container criado: manda o delete, marca removendo e NÃO apaga job nem device", async () => {
    expect(await removerContaVps(f.client, conta())).toEqual({ ok: true });
    expect(f.tabela("emulator_commands")).toHaveLength(1);
    expect(f.tabela("emulator_commands")[0]).toMatchObject({ action: "delete", instance_index: 7 });
    expect(f.tabela("emulator_jobs")).toHaveLength(1);
    expect(f.tabela("vps_devices")).toEqual([expect.objectContaining({ job_id: "c1", status: "removendo" })]);
  });

  it("delete falhando no agente mantém a linha de vps_devices (e o job)", async () => {
    await removerContaVps(f.client, conta());
    await agenteResponde("error");
    expect(f.tabela("vps_devices")).toHaveLength(1);
    expect(f.tabela("emulator_jobs")).toHaveLength(1);
  });

  it("delete done: syncDeletes apaga o job e a linha de vps_devices sai junto", async () => {
    await removerContaVps(f.client, conta());
    await agenteResponde("done");
    expect(f.tabela("emulator_jobs")).toHaveLength(0);
    expect(f.tabela("vps_devices")).toHaveLength(0);
  });

  it("Remover de novo com o delete ainda pendente não manda outro comando", async () => {
    const c = conta();
    await removerContaVps(f.client, c);
    f.tabela("emulator_commands")[0].status = "queued";
    await removerContaVps(f.client, c);
    expect(f.tabela("emulator_commands")).toHaveLength(1);
  });

  it("job na fila com container: vira error REMOVENDO (o agente não pega) e syncDeletes acha ele", async () => {
    await removerContaVps(f.client, conta("queued"));
    expect(f.tabela("emulator_jobs")[0]).toMatchObject({ status: "error", error: "REMOVENDO" });
    await agenteResponde("done");
    expect(f.tabela("vps_devices")).toHaveLength(0);
  });

  it("falha ao gravar o comando: nada muda e devolve erro", async () => {
    f.falhar["emulator_commands.insert"] = "boom";
    expect(await removerContaVps(f.client, conta())).toEqual({ erro: "boom", status: 500 });
    expect(f.tabela("vps_devices")[0].status).toBe("ativo");
  });

  it("sem `copiar` done (nunca virou container): job e device saem na hora", async () => {
    expect(await removerContaVps(f.client, conta("error", [{ key: "copiar", status: "error", message: null }]))).toEqual({ ok: true });
    expect(f.tabela("emulator_commands")).toHaveLength(0);
    expect(f.tabela("emulator_jobs")).toHaveLength(0);
    expect(f.tabela("vps_devices")).toHaveLength(0);
  });
});
