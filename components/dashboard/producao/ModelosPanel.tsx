"use client";

import * as React from "react";
import { Plus, RefreshCw, Sparkles, Trash2, Upload, Unlock } from "lucide-react";
import { Banner, Button, Card, ConfirmDialog, Dialog, EmptyState, Input, Select, Textarea } from "@/components/ui";
import { cn } from "@/lib/utils";
import { BIO_MAX, DESTAQUE_MAX, STICKER_MAX, NORMALIZACAO, type AppMeta, type Modelo, type ModeloMidia, type PoolMidia, type PoolTexto } from "@/lib/producao/types";
import { normalizarFoto } from "@/lib/producao/normalizar";
import { appNoLimite, LIMITE_TESTERS_PADRAO, validarLinkAdd } from "@/lib/producao/apps";

const POOL_FOTO: ReadonlyArray<{ key: PoolMidia; label: string }> = [
  { key: "perfil", label: "Fotos de perfil (1080×1080)" },
  { key: "story", label: "Fotos de story (1080×1920)" },
];

const POOL_TEXTO: ReadonlyArray<{ key: PoolTexto; label: string; max: number; placeholder: string }> = [
  { key: "bio", label: "Bios", max: BIO_MAX, placeholder: "Texto da bio (uma por envio)" },
  { key: "legendaSticker", label: "Legendas do sticker", max: STICKER_MAX, placeholder: "Legenda do sticker do story" },
  { key: "legendaDestaque", label: "Legendas do destaque", max: DESTAQUE_MAX, placeholder: "Nome do destaque" },
];

const POOL_ROTULO: Record<string, string> = {
  perfil: "foto perfil",
  story: "foto story",
  bio: "bio",
  legenda_sticker: "legenda sticker",
  legenda_destaque: "legenda destaque",
};

export function ModelosPanel({
  modelos,
  apps,
  available,
  onChanged,
}: {
  modelos: Modelo[];
  apps: AppMeta[];
  available: boolean;
  onChanged: () => void;
}) {
  const [novoNome, setNovoNome] = React.useState("");
  const [criando, setCriando] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [apagando, setApagando] = React.useState<Modelo | null>(null);
  const [appAberto, setAppAberto] = React.useState(false);
  const [appEditando, setAppEditando] = React.useState<AppMeta | null>(null);
  const [aviso, setAviso] = React.useState<string | null>(null);

  if (!available) {
    return (
      <Banner tone="warning">
        Para usar esta aba falta aplicar o SQL <span className="font-mono">supabase/producao.sql</span> no Supabase (SQL Editor).
      </Banner>
    );
  }

  const criar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!novoNome.trim()) return;
    setCriando(true);
    setError(null);
    try {
      const res = await fetch("/api/producao/modelos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nome: novoNome }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(body?.error ?? "Não foi possível criar o modelo.");
      setNovoNome("");
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCriando(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {error && <Banner tone="danger" onClose={() => setError(null)}>{error}</Banner>}

      <Card
        title="Modelos"
        description="Pools de mídia e texto por modelo; o lote da aba Contas VPS consome daqui."
        actions={
          <Button size="sm" icon={<Plus size={14} />} onClick={() => setAppAberto(true)}>
            Novo app Meta
          </Button>
        }
      >
        <form className="flex gap-2" onSubmit={(e) => void criar(e)}>
          <Input label="" value={novoNome} onChange={(e) => setNovoNome(e.target.value)} placeholder="Nome do modelo novo" className="flex-1" autoComplete="off" />
          <div className="flex items-end">
            <Button type="submit" loading={criando} disabled={!novoNome.trim()}>Criar modelo</Button>
          </div>
        </form>
      </Card>

      {modelos.length === 0 ? (
        <EmptyState icon={<Plus size={18} />} title="Nenhum modelo" description="Crie um modelo e encha as pools de foto e de texto." />
      ) : (
        modelos.map((m) => <ModeloCard key={m.id} modelo={m} onChanged={onChanged} onError={setError} onExcluir={setApagando} />)
      )}

      <Card title="Apps Meta" description="Link /add/&lt;token&gt;, perfil que hospeda o destaque e nome do destaque. O lote só escolhe o app.">
        {aviso && <Banner tone="success" onClose={() => setAviso(null)} className="mb-3">{aviso}</Banner>}
        {apps.length === 0 ? (
          <EmptyState icon={<Plus size={18} />} title="Nenhum app" description="Cadastre o app Meta para o lote derivar link e destaque."
            action={<Button size="sm" onClick={() => setAppAberto(true)}>Novo app Meta</Button>} />
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {apps.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 first:pt-0 last:pb-0">
                <span className="text-sm font-medium text-ink">{a.nome}</span>
                <span className="font-mono text-xs text-ink-3">{a.linkAdd}</span>
                {a.perfilDestaque && <span className="text-xs text-ink-2">destaque: @{a.perfilDestaque}{a.nomeDestaque ? ` · “${a.nomeDestaque}”` : ""}</span>}
                <span className={cn("text-xs font-semibold", a.modo === "live" ? "text-success" : "text-warning")}>{a.modo === "live" ? "Live" : "Dev"}</span>
                <span className={cn("font-mono text-xs", appNoLimite(a) ? "font-semibold text-danger" : "text-ink-2")} title="contas conectadas / limite de testers">
                  {a.contasConectadas} / {a.limiteTesters}{appNoLimite(a) ? " · app no limite de testadores" : ""}
                </span>
                <span className={cn("text-xs font-semibold", a.ativo ? "text-success" : "text-ink-3")}>{a.ativo ? "ativo" : "inativo"}</span>
                <span className="ml-auto flex gap-2">
                  <Button variant="secondary" size="sm" icon={<Sparkles size={14} />} disabled={!a.perfilDestaque || !a.nomeDestaque} onClick={() => void refazerDestaque(a, setError, setAviso)}>Refazer destaque</Button>
                  <Button variant="secondary" size="sm" onClick={() => setAppEditando(a)}>Editar</Button>
                  <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={() => void apagarApp(a.id, onChanged, setError)}>Apagar</Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <AppMetaDialog open={appAberto} app={null} onClose={() => setAppAberto(false)} onSaved={() => { setAppAberto(false); onChanged(); }} />
      <AppMetaDialog open={!!appEditando} app={appEditando} onClose={() => setAppEditando(null)} onSaved={() => { setAppEditando(null); onChanged(); }} />

      <ConfirmDialog
        open={!!apagando}
        onClose={() => setApagando(null)}
        onConfirm={() => { if (apagando) void apagarModelo(apagando.id, onChanged, setError); setApagando(null); }}
        title={`Apagar o modelo “${apagando?.nome ?? ""}”?`}
        description="As pools de foto e texto dele são apagadas junto. Não dá para desfazer."
        confirmLabel="Apagar"
      />
    </div>
  );
}

async function apagarModelo(id: string, onChanged: () => void, setError: (e: string) => void) {
  const res = await fetch(`/api/producao/modelos?id=${encodeURIComponent(id)}`, { method: "DELETE" });
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) setError(body?.error ?? "Não foi possível apagar o modelo.");
  onChanged();
}

/** Item C.3: enfileira a tarefa destaque-do-app no agente da VPS (navegador do operador, conta hospedeira). */
async function refazerDestaque(app: AppMeta, setError: (e: string) => void, setAviso: (a: string) => void) {
  const res = await fetch("/api/producao/apps/destaque", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: app.id }),
  });
  const body = (await res.json().catch(() => null)) as { error?: string; comandoId?: string } | null;
  if (!res.ok) setError(body?.error ?? "Não foi possível pedir o destaque.");
  else setAviso(`Destaque de “${app.nome}” pedido ao agente (tarefa destaque-do-app${body?.comandoId ? `, comando ${body.comandoId.slice(0, 8)}` : ""}). Prints em /opt/scalemaster/otp/prints.`);
}

async function apagarApp(id: string, onChanged: () => void, setError: (e: string) => void) {
  const res = await fetch(`/api/producao/apps?id=${encodeURIComponent(id)}`, { method: "DELETE" });
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) setError(body?.error ?? "Não foi possível apagar o app.");
  onChanged();
}

function ModeloCard({ modelo, onChanged, onError, onExcluir }: { modelo: Modelo; onChanged: () => void; onError: (e: string) => void; onExcluir: (m: Modelo) => void }) {
  const contagem = (pool: string) => {
    const da = modelo.midias.filter((x) => x.pool === pool);
    return { livres: da.filter((x) => x.estado === "livre").length, usadas: da.filter((x) => x.estado === "usada").length };
  };

  const alternarAtivo = async () => {
    await fetch("/api/producao/modelos", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: modelo.id, ativo: !modelo.ativo }),
    });
    onChanged();
  };

  return (
    <Card
      title={modelo.nome}
      description={`${modelo.midias.length} item(ns) nas pools`}
      actions={
        <>
          <Button variant="secondary" size="sm" onClick={() => void alternarAtivo()}>{modelo.ativo ? "Inativar" : "Ativar"}</Button>
          <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={() => onExcluir(modelo)}>Apagar</Button>
        </>
      }
    >
      <div className={cn("flex flex-col gap-4", !modelo.ativo && "opacity-60")}>
        <div className="grid gap-4 sm:grid-cols-2">
          {POOL_FOTO.map((p) => <PoolFoto key={p.key} modeloId={modelo.id} pool={p.key} label={p.label} contagem={contagem(p.key)} midias={modelo.midias} onChanged={onChanged} onError={onError} />)}
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {POOL_TEXTO.map((p) => <PoolTextoCampo key={p.key} modeloId={modelo.id} pool={p.key} label={p.label} max={p.max} placeholder={p.placeholder} midias={modelo.midias} onChanged={onChanged} onError={onError} />)}
        </div>
      </div>
    </Card>
  );
}

function PoolFoto({
  modeloId, pool, label, contagem, midias, onChanged, onError,
}: {
  modeloId: string; pool: PoolMidia; label: string; contagem: { livres: number; usadas: number };
  midias: ModeloMidia[]; onChanged: () => void; onError: (e: string) => void;
}) {
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [subindo, setSubindo] = React.useState(false);
  const fotos = midias.filter((x) => x.pool === pool);

  const enviar = async (files: FileList | null) => {
    if (!files?.length) return;
    setSubindo(true);
    try {
      const alvo = NORMALIZACAO[pool];
      const fd = new FormData();
      fd.append("modeloId", modeloId);
      fd.append("pool", pool);
      for (const f of Array.from(files)) fd.append("files", await normalizarFoto(f, alvo.largura, alvo.altura));
      const res = await fetch("/api/producao/midias", { method: "POST", body: fd });
      const body = (await res.json().catch(() => null)) as { error?: string; errors?: string[] } | null;
      if (!res.ok) throw new Error(body?.error ?? "Falhou o upload.");
      if (body?.errors?.length) onError(body.errors.join(" "));
      onChanged();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSubindo(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="glass-tile flex flex-col gap-2 p-3">
      <div className="flex items-center justify-between">
        <p className="text-[13px] font-medium text-ink-2">{label}</p>
        <span className="text-xs text-ink-3">{contagem.livres} livres · {contagem.usadas} usadas</span>
      </div>
      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => void enviar(e.target.files)} />
      <Button variant="secondary" size="sm" icon={<Upload size={14} />} loading={subindo} onClick={() => fileRef.current?.click()}>
        Enviar fotos
      </Button>
      {fotos.length === 0 ? (
        <p className="text-xs text-ink-3">Pool vazia.</p>
      ) : (
        <div className="grid grid-cols-4 gap-2">
          {fotos.map((f) => (
            <div key={f.id} className="group relative">
              {f.publicUrl && <img src={f.publicUrl} alt={POOL_ROTULO[f.pool] ?? pool} className={cn("aspect-square w-full rounded-lg object-cover", f.estado === "usada" && "opacity-40 grayscale")} />}
              {f.estado === "usada" && (
                <button
                  type="button"
                  title="Liberar para a pool"
                  onClick={() => void liberar(f.id, onChanged, onError)}
                  className="absolute right-1 top-1 rounded-full bg-black/70 p-1 text-white hover:bg-black"
                >
                  <Unlock size={12} />
                </button>
              )}
              <button
                type="button"
                title="Apagar"
                onClick={() => void apagar(f.id, onChanged, onError)}
                className="absolute bottom-1 left-1 rounded-full bg-black/70 p-1 text-white hover:bg-black"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

async function liberar(id: string, onChanged: () => void, onError: (e: string) => void) {
  const res = await fetch("/api/producao/midias/[id]".replace("[id]", id), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) onError(body?.error ?? "Não foi possível liberar.");
  onChanged();
}

async function apagar(id: string, onChanged: () => void, onError: (e: string) => void) {
  const res = await fetch(`/api/producao/midias/${id}`, { method: "DELETE" });
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) onError(body?.error ?? "Não foi possível apagar.");
  onChanged();
}

function PoolTextoCampo({
  modeloId, pool, label, max, placeholder, midias, onChanged, onError,
}: {
  modeloId: string; pool: PoolTexto; label: string; max: number; placeholder: string;
  midias: ModeloMidia[]; onChanged: () => void; onError: (e: string) => void;
}) {
  const chave = pool === "bio" ? "bio" : pool === "legendaSticker" ? "legenda_sticker" : "legenda_destaque";
  const textos = midias.filter((x) => x.pool === chave);
  const [valor, setValor] = React.useState("");
  const [salvando, setSalvando] = React.useState(false);

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valor.trim()) return;
    setSalvando(true);
    try {
      const res = await fetch("/api/producao/textos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ modeloId, pool: chave, texto: valor }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(body?.error ?? "Não foi possível salvar.");
      setValor("");
      onChanged();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="glass-tile flex flex-col gap-2 p-3">
      <p className="text-[13px] font-medium text-ink-2">{label} <span className="text-xs font-normal text-ink-3">({textos.length})</span></p>
      <form className="flex flex-col gap-2" onSubmit={(e) => void salvar(e)}>
        <Textarea label="" rows={2} value={valor} maxLength={max} placeholder={placeholder} onChange={(e) => setValor(e.target.value)} className="text-xs" />
        <Button type="submit" size="sm" loading={salvando} disabled={!valor.trim()}>Adicionar</Button>
      </form>
      {textos.length > 0 && (
        <ul className="flex flex-col gap-1">
          {textos.map((t) => (
            <li key={t.id} className="flex items-start gap-2 text-xs text-ink-2">
              <span className={cn("min-w-0 flex-1 truncate", t.estado === "usada" && "line-through opacity-50")}>{t.texto}</span>
              <button type="button" title="Apagar" onClick={() => void apagar(t.id, onChanged, onError)} className="text-ink-3 hover:text-danger">
                <Trash2 size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AppMetaDialog({ open, app, onClose, onSaved }: { open: boolean; app: AppMeta | null; onClose: () => void; onSaved: () => void }) {
  const [nome, setNome] = React.useState("");
  const [linkAdd, setLinkAdd] = React.useState("");
  const [perfil, setPerfil] = React.useState("");
  const [nomeDestaque, setNomeDestaque] = React.useState("");
  const [igAppId, setIgAppId] = React.useState("");
  const [modo, setModo] = React.useState<"dev" | "live">("dev");
  const [limite, setLimite] = React.useState(String(LIMITE_TESTERS_PADRAO));
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setNome(app?.nome ?? "");
    setLinkAdd(app?.linkAdd ?? "");
    setPerfil(app?.perfilDestaque ?? "");
    setNomeDestaque(app?.nomeDestaque ?? "");
    setIgAppId(app?.igAppId ?? "");
    setModo(app?.modo ?? "dev");
    setLimite(String(app?.limiteTesters ?? LIMITE_TESTERS_PADRAO));
    setError(null);
  }, [open, app]);

  // Item C.1: link de encurtador bloqueia o cadastro já no formulário (a rota recusa igual).
  const erroLink = linkAdd.trim() ? validarLinkAdd(linkAdd) : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (erroLink) {
      setError(erroLink);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/producao/apps", {
        method: app ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: app?.id, nome, linkAdd, perfilDestaque: perfil, nomeDestaque, igAppId, modo, limiteTesters: Number(limite) }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(body?.error ?? "Não foi possível salvar o app.");
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title={app ? "Editar app Meta" : "Novo app Meta"} description="Link permanente /add/&lt;token&gt;, perfil que hospeda o destaque, nome do destaque, modo e limite de testers." className="max-w-lg">
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
        {error && <Banner tone="danger">{error}</Banner>}
        <Input label="Nome do app" value={nome} onChange={(e) => setNome(e.target.value)} required autoComplete="off" />
        <Input label="Link do convite" placeholder="https://scalemaster.tech/add/&lt;token&gt;" value={linkAdd} onChange={(e) => setLinkAdd(e.target.value)} className="font-mono text-xs" hint={erroLink ?? "Só o link permanente do Scale Master; encurtador é recusado."} required autoComplete="off" />
        <Input label="ID do app na Meta" inputMode="numeric" value={igAppId} onChange={(e) => setIgAppId(e.target.value)} className="font-mono text-xs" hint="Vazio = NEXT_PUBLIC_META_CLIENT_ID." autoComplete="off" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Modo do app"
            value={modo}
            onChange={(e) => setModo(e.target.value === "live" ? "live" : "dev")}
            options={[{ value: "dev", label: "Dev (convite obrigatório)" }, { value: "live", label: "Live (convite dispensado)" }]}
          />
          <Input label="Limite de testers" type="number" min={1} max={10000} value={limite} onChange={(e) => setLimite(e.target.value)} hint={app ? `${app.contasConectadas} conectada(s)` : undefined} required />
        </div>
        <Input label="Perfil do destaque (sem @)" value={perfil} onChange={(e) => setPerfil(e.target.value)} autoComplete="off" />
        <Input label="Nome do destaque" value={nomeDestaque} onChange={(e) => setNomeDestaque(e.target.value)} autoComplete="off" />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button type="submit" loading={saving} disabled={!!erroLink}>Salvar</Button>
        </div>
      </form>
    </Dialog>
  );
}
