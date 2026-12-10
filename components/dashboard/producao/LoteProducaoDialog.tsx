"use client";

import * as React from "react";
import { Send } from "lucide-react";
import { Banner, Button, Dialog, Input, Select, Textarea } from "@/components/ui";
import { contagensDe, fotosLivres, previaDaPool, validarLote, type ErrosLote, type PreviaLote } from "@/lib/producao/lote";
import { BIO_MAX, DESTAQUE_MAX, STICKER_MAX, type AppMeta, type Modelo } from "@/lib/producao/types";
import { appsDoLote, rotuloDoApp, vagasDoApp } from "@/lib/producao/apps";

/**
 * "Enviar lote" da aba Produção (itens 10–13 e 17–18): modelo, app, Códigos OTP
 * (quantidade derivada), Proxies (uma por conta, contadores ao vivo), prévia
 * editável da pool e Testar proxies. Bloqueado até tudo bater; erro embaixo do
 * campo correspondente.
 */
export function LoteProducaoDialog({
  open,
  onClose,
  modelos,
  apps,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  modelos: Modelo[];
  apps: AppMeta[];
  onSaved: () => void;
}) {
  const ativos = modelos.filter((m) => m.ativo);
  // Item B: app no limite de testers não entra no select (aviso embaixo).
  const { disponiveis: appsAtivos, noLimite } = appsDoLote(apps);
  const [modeloId, setModeloId] = React.useState("");
  const [appId, setAppId] = React.useState("");
  const [codigos, setCodigos] = React.useState("");
  const [proxies, setProxies] = React.useState("");
  const [previa, setPrevia] = React.useState<PreviaLote>({ bio: "", linkStory: "", legendaSticker: "", legendaDestaque: "" });
  const [erros, setErros] = React.useState<ErrosLote>({});
  const [enviando, setEnviando] = React.useState(false);
  const [testando, setTestando] = React.useState(false);
  const [testeResumo, setTesteResumo] = React.useState<string | null>(null);
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  const modelo = ativos.find((m) => m.id === modeloId) ?? null;
  const app = appsAtivos.find((a) => a.id === appId) ?? null;

  React.useEffect(() => {
    if (!open) return;
    // Pré-preenche da pool do modelo e do app (item 12) sempre que abre ou troca.
    const m = ativos.find((x) => x.id === modeloId) ?? null;
    const a = appsAtivos.find((x) => x.id === appId) ?? null;
    setPrevia(previaDaPool(m, a));
    setErros({});
    setSubmitError(null);
    setTesteResumo(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recalcula ao abrir/trocar seleção.
  }, [open, modeloId, appId]);

  const c = contagensDe(codigos, proxies);
  const divergente = c.quantidade > 0 && c.proxiesCount !== c.quantidade;
  const errosAtuais = validarLote({ modelo, app, codigos, proxies, previa });
  const podeEnviar = Object.keys(errosAtuais).length === 0 && c.quantidade > 0;

  const setCampo = (chave: keyof PreviaLote) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setPrevia((p) => ({ ...p, [chave]: e.target.value }));

  const testarProxies = async () => {
    setTestando(true);
    setTesteResumo(null);
    try {
      const res = await fetch("/api/vps/proxies/testar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proxies }),
      });
      const data = (await res.json().catch(() => null)) as { resultados?: Array<{ entra: boolean }> } | null;
      const rs = data?.resultados;
      setTesteResumo(rs ? `${rs.filter((r) => r.entra).length} de ${rs.length} proxies vivas.` : "Teste concluído.");
    } catch {
      setTesteResumo("Não deu para testar as proxies agora.");
    } finally {
      setTestando(false);
    }
  };

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    const falhas = validarLote({ modelo, app, codigos, proxies, previa });
    setErros(falhas);
    if (Object.keys(falhas).length > 0) return;
    setEnviando(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/producao/lote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modeloId: modelo!.id,
          appId: app!.id,
          codigos,
          proxies,
          bio: previa.bio,
          linkStory: previa.linkStory,
          legendaSticker: previa.legendaSticker,
          legendaDestaque: previa.legendaDestaque,
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(body?.error ?? "Não foi possível enviar o lote.");
      setCodigos("");
      setProxies("");
      onSaved();
      onClose();
    } catch (err) {
      setSubmitError((err as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const erroDe = (campo: keyof ErrosLote) =>
    erros[campo] ?? errosAtuais[campo] ?? null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Enviar lote"
      description="Quantidade = linhas de OTP válidas. Uma proxy por conta, na ordem. Prévia pré-preenchida da pool do modelo e do app; editável."
      className="flex max-h-[90vh] max-w-3xl flex-col overflow-hidden"
    >
      <form className="flex min-h-0 flex-1 flex-col gap-4" onSubmit={(e) => void enviar(e)}>
        {submitError && <Banner tone="danger">{submitError}</Banner>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Modelo"
            value={modeloId}
            onChange={(e) => setModeloId(e.target.value)}
            options={ativos.map((m) => ({ value: m.id, label: m.nome }))}
            placeholder="nenhum modelo ativo"
            hint={erroDe("modelo") ?? undefined}
            required
          />
          <Select
            label="App Meta"
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            options={appsAtivos.map((a) => ({ value: a.id, label: rotuloDoApp(a) }))}
            placeholder="nenhum app ativo"
            hint={erroDe("app") ?? (app ? `destaque: @${app.perfilDestaque ?? "—"}${app.nomeDestaque ? ` · “${app.nomeDestaque}”` : ""} · ${vagasDoApp(app)} vaga(s)` : undefined)}
            required
          />
        </div>
        {app?.modo === "dev" && (
          <Banner tone="warning">
            App em dev: convite e aceite de testador são obrigatórios. Sem a sessão da Meta no navegador do operador, cada conta para no convite.
          </Banner>
        )}
        {noLimite.length > 0 && (
          <Banner tone="info">
            {noLimite.map((a) => `“${a.nome}” (${a.contasConectadas}/${a.limiteTesters})`).join(", ")}: app no limite de testadores, fora da lista.
          </Banner>
        )}
        <Textarea
          label={`Códigos OTP (${c.quantidade} conta${c.quantidade === 1 ? "" : "s"})`}
          rows={Math.min(8, Math.max(3, c.quantidade))}
          placeholder={"https://portalapi.shop/mail | SUDXHRAY\nhttps://portalapi.shop/mail | OUTROCOD"}
          hint={erroDe("codigos") ?? `${c.otpInvalidas} inválida(s) · ${c.otpRepetidas} repetida(s)`}
          value={codigos}
          onChange={(e) => setCodigos(e.target.value)}
          className="font-mono text-xs"
          required
        />
        <Textarea
          label={`Proxies (${c.proxiesCount}/${c.quantidade || "—"})`}
          rows={Math.min(8, Math.max(3, c.quantidade))}
          placeholder={"host:porta:usuário:senha\nhost:porta:usuário:senha"}
          hint={
            erroDe("proxies") ??
            (divergente ? `Divergente: ${c.proxiesCount} para ${c.quantidade} contas.` : `${c.proxiesRepetidas} repetida(s)`)
          }
          value={proxies}
          onChange={(e) => setProxies(e.target.value)}
          className={divergente ? "font-mono text-xs text-danger" : "font-mono text-xs"}
          required
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="secondary" size="sm" loading={testando} disabled={c.proxiesCount === 0 || enviando} onClick={() => void testarProxies()}>
            Testar proxies
          </Button>
          {testeResumo && <span className="text-xs text-ink-2">{testeResumo}</span>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Textarea label={`Bio (${previa.bio.length}/${BIO_MAX})`} rows={2} value={previa.bio} maxLength={BIO_MAX} onChange={setCampo("bio")} hint={erroDe("bio") ?? "Prévia da pool; editável."} />
          <Input label="Link do story" type="url" value={previa.linkStory} onChange={setCampo("linkStory")} hint={erroDe("linkStory") ?? "Vem do app Meta; editável."} autoComplete="off" />
          <Input label={`Legenda do sticker (${previa.legendaSticker.length}/${STICKER_MAX})`} maxLength={STICKER_MAX} value={previa.legendaSticker} onChange={setCampo("legendaSticker")} hint={erroDe("legendaSticker") ?? undefined} autoComplete="off" />
          <Input label={`Legenda do destaque (${previa.legendaDestaque.length}/${DESTAQUE_MAX})`} maxLength={DESTAQUE_MAX} value={previa.legendaDestaque} onChange={setCampo("legendaDestaque")} hint={erroDe("legendaDestaque") ?? undefined} autoComplete="off" />
        </div>
        {(errosAtuais.poolPerfil || errosAtuais.poolStory) && (
          <Banner tone="warning">
            {[errosAtuais.poolPerfil, errosAtuais.poolStory].filter(Boolean).join(" ")}
          </Banner>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={enviando} disabled={!podeEnviar || testando} icon={<Send size={14} />}>
            {c.quantidade > 0 ? `Enviar ${c.quantidade} conta${c.quantidade === 1 ? "" : "s"}` : "Enviar lote"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
