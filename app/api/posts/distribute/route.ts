import { NextRequest, NextResponse } from "next/server";
import { randomUUID, createHash } from "crypto";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getAutoCaption, getUniqueCaptions, type AutoCaptionType } from "@/lib/auto-captions";
import {
  normalizeCaptionMode, resolveCaption, captionRejectionMessage,
} from "@/lib/reel-captions";
import { fetchVideoUsage, fetchRecentVideos, fetchAllRows } from "@/lib/video-history";
import { normalizeProcessingMode } from "@/lib/video-processing";
import { fetchPausedVideoIds } from "@/lib/fila/pause";
import {
  assignVideos,
  assignRotation,
  normalizePriorityStrategy,
  computeGlobalUsage,
  rankSequence,
  type PriorityStrategy,
} from "@/lib/media-priority";
import { MAX_MIN_VIEWS, parseMinViews } from "@/lib/fila/auto";
import { AUTO_SQL_FILE, runAutoCampaign } from "@/lib/fila/auto-run";
import { isMissingSchemaError } from "@/lib/queue-insights/load";

export const runtime = "nodejs";

/**
 * P1 CORREÇÃO: Idempotência de campanha com identidade estável.
 *
 * PROBLEMA ANTERIOR: O hash incluía `start_at`, mas o formulário gera
 * `new Date().toISOString()` a cada envio no modo Ciclo/burst. Dois envios
 * da mesma intenção geravam chaves diferentes, criando duplicatas.
 *
 * SOLUÇÃO: Separar identidade de operação (estável durante retry) de
 * fingerprint de conteúdo (detecta reutilização incompatível).
 *
 * - `operationId`: gerado no cliente no início da intenção do usuário,
 *   persistido durante retries. Nova campanha intencional = novo operationId.
 * - `contentFingerprint`: hash normalizado dos parâmetros que afetam o
 *   resultado (exclui timestamps voláteis como start_at em burst mode).
 *
 * Conflito de unicidade por concorrência: consultar estado da operação
 * vencedora. Não transformar qualquer erro de banco em sucesso idempotente.
 */
function computeContentFingerprint(body: DistributeBody, userId: string): string {
  // Normaliza campos que afetam o resultado da distribuição.
  // EXCLUI start_at em burst_mode (volátil, não afeta atribuição).
  // INCLUI campos omitidos anteriormente: caption_strip_hashtags,
  // caption_strip_mentions, account_stagger_seconds.
  const normalized = {
    userId,
    accountIds: [...body.account_ids].sort(),
    folderId: body.folder_id,
    videoCount: body.video_count,
    postsPerDay: body.burst_mode ? null : body.posts_per_day,
    startAt: body.burst_mode ? null : body.start_at,
    captions: body.captions ?? [],
    autoCaptionType: body.auto_caption_type ?? null,
    captionMode: body.caption_mode ?? "custom",
    captionStripHashtags: body.caption_strip_hashtags ?? false,
    captionStripMentions: body.caption_strip_mentions ?? false,
    accountStaggerSeconds: body.account_stagger_seconds ?? null,
    burstMode: !!body.burst_mode,
    syncFolderIds: [...(body.sync_folder_ids ?? [])].sort(),
    processingMode: body.video_processing_mode ?? "original",
    shareToFeed: body.share_to_feed ?? null,
    priorityStrategy: body.priority_strategy ?? "views",
    // Fila ideal: a lista (na ordem — ela define o rodízio) entra no hash.
    // Só quando veio `video_ids`: campanhas normais continuam com o mesmo hash.
    ...(body.video_ids != null ? { videoIds: body.video_ids, assignment: "rotation" } : {}),
    ...(body.video_ids == null && !body.burst_mode ? { minViews: body.min_views ?? null } : {}),
  };
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

/** Lista de vídeos da fila ideal: 1–50, sem repetir. */
const MAX_ROTATION_VIDEOS = 50;

/**
 * SQL manual (supabase/fila_ideal.sql) ainda não aplicado: o PostgREST responde
 * 42703 ou PGRST204 citando a coluna video_ids. A campanha nasce sem ela — os
 * posts já carregam os vídeos, a coluna é só registro.
 */
function isMissingVideoIdsColumn(err: { code?: string | null; message?: string | null }): boolean {
  const msg = err.message ?? "";
  return (err.code === "42703" || err.code === "PGRST204" || /schema cache|does not exist/i.test(msg)) &&
    msg.includes("video_ids");
}

function computeOperationId(body: DistributeBody, userId: string): string {
  // P1: Identidade de operação estável durante retry.
  // Se o cliente enviar `operation_id` explícito, usa ele (gerado no início
  // da intenção do usuário). Caso contrário, deriva do conteúdo normalizado
  // para compatibilidade com clientes antigos.
  const explicitOpId = (body as unknown as Record<string, unknown>).operation_id as string | undefined;
  if (explicitOpId && typeof explicitOpId === "string" && explicitOpId.length > 0) {
    return explicitOpId;
  }
  // Fallback: hash do conteúdo (comportamento anterior, mas agora estável
  // porque exclui campos voláteis em burst mode).
  return computeContentFingerprint(body, userId);
}

interface DistributeBody {
  account_ids: string[];
  folder_id: string | null;       // opcional só com video_ids (fila ideal)
  video_ids?: string[];           // fila ideal do Raio-X: 1–50 vídeos em rodízio, na ordem do score
  video_count: number;            // -1 = todos, ou 10/20/50
  posts_per_day: number;          // 1–1440 (ignorado em burst_mode)
  start_at: string;               // ISO datetime (ignorado em burst_mode)
  captions: string[];
  auto_caption_type?: string;     // se presente, ignora captions e gera automaticamente
  caption_mode?: string;          // original | custom | none (ausente = custom)
  caption_strip_hashtags?: boolean;
  caption_strip_mentions?: boolean;
  account_stagger_seconds?: number | null; // null = cálculo automático
  burst_mode?: boolean;           // Modo Ciclo: todos os vídeos agendados para agora
  sync_folder_ids?: string[];     // pastas de contas cujas contas novas devem entrar sozinhas na campanha
  video_processing_mode?: string; // "original" (padrao) | "clean_metadata"
  share_to_feed?: boolean;        // true = Reels + grade | false = somente Reels
  min_views?: number;             // métrica obrigatória da fila automática (ignorada em burst_mode e video_ids)
  priority_strategy?: string;     // "views" | "least_usage" | "random" (default: "views")
  use_proxy_pool?: boolean;       // true = usar proxy do estoque na publicação (opt-in)
}

export async function POST(req: NextRequest) {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
    return NextResponse.json({ success: true, total_posts: 0, mock: true });
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });

  const body = await req.json() as DistributeBody;
  const { account_ids, folder_id, video_count, posts_per_day, start_at, captions, auto_caption_type, account_stagger_seconds, burst_mode, sync_folder_ids } = body;
  // Decisao de processamento congelada no momento do agendamento: mudar a
  // preferencia depois nao altera retroativamente posts ja criados.
  const processingMode = normalizeProcessingMode(body.video_processing_mode);
  // Só persiste quando veio um booleano de verdade — undefined mantém o
  // comportamento anterior (parâmetro não enviado à Meta).
  const shareToFeed = typeof body.share_to_feed === "boolean" ? body.share_to_feed : null;

  // Modo fila ideal (Raio-X da fila, docs/fila-ideal.md §12): em vez de sortear
  // da pasta, cada conta percorre uma lista fixa de vídeos em rodízio.
  const isRotation = body.video_ids != null;
  let videoIds: string[] = [];

  if (!account_ids?.length)
    return NextResponse.json({ error: "Selecione ao menos 1 conta." }, { status: 400 });
  if (isRotation) {
    const raw: unknown = body.video_ids;
    if (
      !Array.isArray(raw) || raw.length < 1 || raw.length > MAX_ROTATION_VIDEOS ||
      raw.some((id) => typeof id !== "string" || !id)
    )
      return NextResponse.json({ error: `A fila ideal precisa de 1 a ${MAX_ROTATION_VIDEOS} vídeos.` }, { status: 400 });
    if (new Set(raw).size !== raw.length)
      return NextResponse.json({ error: "A fila ideal tem vídeo repetido." }, { status: 400 });
    // Conta repetida postaria cada vídeo 2× no ciclo — quebra a regra do rodízio.
    if (new Set(account_ids).size !== account_ids.length)
      return NextResponse.json({ error: "A fila ideal tem conta repetida." }, { status: 400 });
    if (burst_mode)
      return NextResponse.json({ error: "A fila ideal não funciona com o Modo Ciclo." }, { status: 400 });
    if (Array.isArray(sync_folder_ids) && sync_folder_ids.length > 0)
      return NextResponse.json({ error: "A fila ideal não sincroniza com pasta de contas." }, { status: 400 });
    videoIds = raw as string[];
  } else if (!folder_id)
    return NextResponse.json({ error: "Selecione uma pasta de mídia." }, { status: 400 });
  if (!burst_mode && (!posts_per_day || posts_per_day < 1 || posts_per_day > 1440))
    return NextResponse.json({ error: "Posts por dia deve ser entre 1 e 1440." }, { status: 400 });
  if (!burst_mode && !start_at)
    return NextResponse.json({ error: "Informe a data e hora de início." }, { status: 400 });

  // Fila automática (docs/fila-automatica.md): toda distribuição normal do Postar.
  // Modo Ciclo e fila ideal seguem com começo e fim.
  const isAuto = !isRotation && !burst_mode;
  const minViews = isAuto ? parseMinViews(body.min_views) : null;
  if (isAuto && minViews === null)
    return NextResponse.json(
      { error: `Informe a métrica obrigatória de views (número inteiro de 1 a ${MAX_MIN_VIEWS.toLocaleString("pt-BR")}).` },
      { status: 400 },
    );
  if (isAuto && video_count !== -1 && !(Number.isInteger(video_count) && video_count >= 1))
    return NextResponse.json({ error: "Quantidade de vídeos inválida." }, { status: 400 });

  const admin = getSupabaseAdmin();

  // Valida ownership de TODAS as contas antes de agendar qualquer post — impede
  // agendar/publicar em conta de outro usuário via account_id vazado/adivinhado.
  const { data: ownedAccountRows } = await admin
    .from("instagram_accounts")
    .select("id, folder_id")
    .in("id", account_ids)
    .eq("user_id", user.id);
  const ownedAccounts = (ownedAccountRows ?? []) as { id: string; folder_id: string | null }[];
  const ownedAccountIds = new Set(ownedAccounts.map((a) => a.id));
  const notOwnedAccounts = account_ids.filter((id) => !ownedAccountIds.has(id));
  if (notOwnedAccounts.length > 0) {
    return NextResponse.json(
      { error: "Uma ou mais contas não pertencem a este usuário." },
      { status: 403 }
    );
  }

  // Modo de legenda. Ausente = "custom" = comportamento histórico desta aba
  // (pool digitado ou legenda automática) — nenhuma campanha existente muda.
  const captionMode = normalizeCaptionMode(body.caption_mode);
  const stripHashtags = body.caption_strip_hashtags === true;
  const stripMentions = body.caption_strip_mentions === true;

  const isAutoCaption = !!auto_caption_type;
  const validCaptions = isAutoCaption ? [] : (captions ?? []).map(c => c.trim()).filter(Boolean);

  // Pré-gera legendas automáticas únicas se necessário (1 por post total)
  const autoType = (auto_caption_type ?? "curiosidades-gerais") as AutoCaptionType;

  // Estratégia de prioridade: "views" (default para novas campanhas), "least_usage"
  // (compatível com campanhas existentes) ou "random". Persistida na campanha para
  // que os retries usem a mesma política.
  const priorityStrategy = normalizePriorityStrategy(
    (body as unknown as Record<string, unknown>).priority_strategy as string | undefined,
  );

  // Paginado: `.limit(10000)` não bypassa o teto de 1000 linhas do PostgREST —
  // uma pasta com mais de 1000 vídeos teria o excedente ignorado em silêncio.
  // `views` incluído para ranking por prioridade.
  let allVideos: { id: string; public_url: string; caption: string | null; views: number }[];
  // Pasta gravada na linha da campanha (video_folder_id é NOT NULL).
  let campaignFolderId = folder_id;
  if (isRotation) {
    // Fila ideal: só os vídeos pedidos, do próprio usuário e ainda existentes,
    // na ordem do pedido (ela define o rodízio). Até 50 ids — cabe numa consulta.
    const { data: picked, error: pickedErr } = await admin
      .from("videos_library")
      .select("id, public_url, caption, views, folder_id")
      .in("id", videoIds)
      .eq("user_id", user.id);
    if (pickedErr) {
      console.error(`[distribute] fila ideal: ${pickedErr.message}`);
      return NextResponse.json({ error: "Falha ao ler os vídeos da fila ideal." }, { status: 503 });
    }
    const pickedById = new Map(
      ((picked ?? []) as { id: string; public_url: string; caption: string | null; views: number; folder_id: string | null }[])
        .map((v) => [v.id, v]),
    );
    const missing = videoIds.filter((id) => !pickedById.has(id));
    if (missing.length > 0) {
      return NextResponse.json(
        {
          error: missing.length === 1
            ? "1 vídeo da fila ideal não existe mais na Biblioteca. Remova-o da lista e tente de novo."
            : `${missing.length} vídeos da fila ideal não existem mais na Biblioteca. Remova-os da lista e tente de novo.`,
        },
        { status: 400 },
      );
    }
    const ordered = videoIds.map((id) => pickedById.get(id)!);
    allVideos = ordered;

    // Pasta da fila de origem quando ainda é do usuário; senão a do 1º vídeo.
    // Sem a checagem, uma pasta apagada derrubaria o insert pela FK e uma pasta
    // alheia ficaria registrada na campanha.
    campaignFolderId = null;
    if (folder_id) {
      const { data: folderRow } = await admin
        .from("library_folders")
        .select("id")
        .eq("id", folder_id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (folderRow) campaignFolderId = folder_id;
    }
    campaignFolderId = campaignFolderId ?? ordered[0].folder_id;
    if (!campaignFolderId) {
      return NextResponse.json(
        { error: "O 1º vídeo da fila ideal está fora de qualquer pasta. Coloque-o numa pasta da Biblioteca e tente de novo." },
        { status: 400 },
      );
    }
  } else {
    try {
      allVideos = await fetchAllRows<{ id: string; public_url: string; caption: string | null; views: number }>((from, to) =>
        admin
          .from("videos_library")
          .select("id, public_url, caption, views")
          .eq("folder_id", folder_id)
          .eq("user_id", user.id)
          .order("created_at", { ascending: true })
          .range(from, to)
      );
    } catch (e) {
      console.error(`[distribute] ${(e as Error).message}`);
      return NextResponse.json({ error: "Falha ao ler a pasta de mídia." }, { status: 503 });
    }

    // Vídeo pausado na aba Fila não entra em campanha nova (lib/fila/pause).
    // A fila ideal acima é uma escolha explícita e fica como veio.
    const pausedVideoIds = await fetchPausedVideoIds(admin, { userId: user.id, folderId: folder_id });
    if (pausedVideoIds.size && allVideos.length) {
      allVideos = allVideos.filter((v) => !pausedVideoIds.has(v.id));
      if (!allVideos.length) {
        return NextResponse.json(
          { error: "Todos os vídeos dessa pasta estão pausados na aba Fila. Reative algum para criar a campanha." },
          { status: 400 },
        );
      }
    }
  }

  if (!allVideos.length)
    return NextResponse.json({ error: "Nenhum vídeo encontrado na pasta." }, { status: 400 });

  // Fila ideal: cada conta posta a lista inteira uma vez (N = nº de vídeos).
  const maxVideos = isRotation
    ? allVideos.length
    : video_count === -1
      ? allVideos.length
      : Math.min(video_count, allVideos.length);

  // Histórico por conta atravessando TODAS as origens (Postar/Clonar/Automatizar
  // via scheduled_posts + Loop via pending_containers). Antes, o subconjunto era
  // slice(0, N) fixo por created_at — toda campanha nova começava SEMPRE pelos
  // mesmos N vídeos mais antigos da pasta, repetindo o que a conta já postou.
  //
  // Lido pelo RPC agregado, NÃO por selects diretos: o PostgREST corta toda
  // resposta em 1000 linhas e o `.limit(100000)` que ficava aqui não bypassava
  // esse teto — com dezenas de milhares de linhas de histórico, a maior parte
  // (inclusive a mais recente) ficava invisível e o pool oferecia vídeos que a
  // conta já tinha postado.
  //
  // account_id → (video_id → vezes postado)
  // + últimos vídeos de cada conta antes do início da campanha (cooldown de
  // recência: o 1º post da campanha não repete o último post da conta).
  const startTime = burst_mode ? Date.now() : new Date(start_at).getTime();
  if (Number.isNaN(startTime))
    return NextResponse.json({ error: "Data e hora de início inválidas." }, { status: 400 });
  let postedCount: Map<string, Map<string, number>> = new Map();
  let recentByAccount: Map<string, string[]> = new Map();
  // Fila ideal: o rodízio ignora o histórico (repost permitido) — nada a ler.
  if (!isRotation) {
    try {
      [postedCount, recentByAccount] = await Promise.all([
        fetchVideoUsage(admin, account_ids),
        fetchRecentVideos(admin, account_ids, new Date(startTime).toISOString()),
      ]);
    } catch (e) {
      console.error(`[distribute] ${(e as Error).message}`);
      return NextResponse.json(
        { error: "Falha ao ler o histórico de vídeos das contas. Tente novamente." },
        { status: 503 }
      );
    }
  }

  // P1 CORREÇÃO: Idempotência com identidade estável durante retry.
  // Usa operation_id explícito do cliente (se fornecido) ou deriva do
  // conteúdo normalizado (exclui campos voláteis em burst mode).
  const idempotencyKey = computeOperationId(body, user.id);

  // Verifica se já existe uma campanha com esta chave (retry/duplo clique)
  const { data: existingCampaign } = await admin
    .from("distribute_campaigns")
    .select("id, status")
    .eq("idempotency_key", idempotencyKey)
    .eq("user_id", user.id)
    .maybeSingle();

  if (existingCampaign) {
    // Campanha já existe — retorna sucesso idempotente sem recriar posts
    const { count: existingPosts } = await admin
      .from("scheduled_posts")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", existingCampaign.id);

    return NextResponse.json({
      success: true,
      total_posts: existingPosts ?? 0,
      campaign_id: existingCampaign.id,
      idempotent: true,
      message: "Campanha já criada com estes parâmetros.",
    });
  }

  if (isAuto) {
    // Legendas conferidas antes de criar: cada vídeo no modo original, cada
    // legenda do pool no personalizado. Vídeo que entrar depois na pasta com
    // legenda acima do limite fica de fora da fila (aparece na aba Fila).
    const usage = computeGlobalUsage(postedCount);
    let ownAvg: Map<string, number> | undefined;
    if (priorityStrategy === "views") {
      try {
        const rows = await fetchAllRows<{ video_id: string; avg_views: number | string }>((from, to) =>
          admin
            .rpc("fila_medias_da_pasta", { p_user_id: user.id, p_folder_id: folder_id })
            .order("video_id", { ascending: true })
            .range(from, to),
        );
        ownAvg = new Map(rows.map((r) => [r.video_id, Number(r.avg_views)]));
      } catch (e) {
        console.error(`[distribute] médias da pasta: ${(e as Error).message}`);
        return NextResponse.json({ error: `Falha ao ler as views dos vídeos. Confira se ${AUTO_SQL_FILE} foi aplicado.` }, { status: 503 });
      }
    }
    const sequence = rankSequence(
      allVideos.map((v) => ({ id: v.id, views: v.views ?? 0, public_url: v.public_url, caption: v.caption })),
      priorityStrategy,
      usage,
      idempotencyKey,
      ownAvg,
    ).slice(0, maxVideos);
    const toCheck = captionMode === "original"
      ? sequence.map((v) => ({ label: `vídeo ${v.id.slice(0, 8)}`, original: v.caption, custom: "" }))
      : validCaptions.map((c, i) => ({ label: `legenda ${i + 1}`, original: null, custom: c }));
    let withoutOriginal = 0;
    for (const item of toCheck) {
      const resolucao = resolveCaption({
        mode: captionMode,
        originalCaption: item.original,
        customCaption: item.custom,
        stripHashtags,
        stripMentions,
      });
      if (!resolucao.validation.valid) {
        return NextResponse.json(
          { error: captionRejectionMessage(resolucao.validation, item.label), code: resolucao.validation.error?.code },
          { status: 400 },
        );
      }
      if (resolucao.missingOriginal) withoutOriginal++;
    }

    // Pastas inteiras: conta nova nelas entra sozinha. Fora delas, só as escolhidas.
    const requestedFolders = Array.isArray(sync_folder_ids) ? [...new Set(sync_folder_ids)] : [];
    let accountFolderIds: string[] = [];
    if (requestedFolders.length) {
      const { data: folderRows, error: folderErr } = await admin
        .from("account_folders")
        .select("id")
        .eq("user_id", user.id)
        .in("id", requestedFolders);
      if (folderErr) {
        console.error(`[distribute] pastas de contas: ${folderErr.message}`);
        return NextResponse.json({ error: "Falha ao ler as pastas de contas." }, { status: 503 });
      }
      accountFolderIds = ((folderRows ?? []) as { id: string }[]).map((f) => f.id);
      if (accountFolderIds.length !== requestedFolders.length)
        return NextResponse.json({ error: "Uma das pastas de contas não existe mais. Atualize a página." }, { status: 400 });
    }
    const pickedAccountIds = ownedAccounts
      .filter((a) => !a.folder_id || !accountFolderIds.includes(a.folder_id))
      .map((a) => a.id);

    const autoId = randomUUID();
    const { error: insertErr } = await admin.from("distribute_campaigns").insert({
      id: autoId,
      user_id: user.id,
      idempotency_key: idempotencyKey,
      status: "preparing",
      min_views: minViews,
      starts_at: new Date(startTime).toISOString(),
      account_ids: pickedAccountIds,
      account_folder_ids: accountFolderIds,
      video_folder_id: folder_id,
      video_count,
      posts_per_day,
      captions: validCaptions,
      auto_caption_enabled: isAutoCaption,
      auto_caption_type: isAutoCaption ? autoType : null,
      caption_mode: captionMode,
      caption_strip_hashtags: stripHashtags,
      caption_strip_mentions: stripMentions,
      account_stagger_seconds: account_stagger_seconds ?? null,
      burst_mode: false,
      video_processing_mode: processingMode,
      share_to_feed: shareToFeed,
      priority_strategy: priorityStrategy,
      distribution_seed: idempotencyKey,
      use_proxy_pool: body.use_proxy_pool === true,
    });
    if (insertErr) {
      const missing = isMissingSchemaError(insertErr);
      console.error(`[distribute] fila automática: ${insertErr.message}`);
      return NextResponse.json(
        { error: missing ? `Falta aplicar ${AUTO_SQL_FILE} no banco.` : `Falha ao criar a fila: ${insertErr.message}` },
        { status: missing ? 503 : 500 },
      );
    }

    let prepareError: string | null = null;
    for (let i = 0; i < sequence.length && !prepareError; i += 500) {
      const { error } = await admin
        .from("fila_videos")
        .insert(sequence.slice(i, i + 500).map((v, j) => ({ campaign_id: autoId, video_id: v.id, position: i + j })));
      if (error) prepareError = error.message;
    }
    if (!prepareError) {
      const { error } = await admin
        .from("distribute_campaigns")
        .update({ status: "active" })
        .eq("id", autoId)
        .eq("status", "preparing");
      if (error) prepareError = error.message;
    }
    if (prepareError) {
      // Some junto com a sequência (cascade): tentar de novo começa do zero.
      await admin.from("distribute_campaigns").delete().eq("id", autoId);
      return NextResponse.json({ error: `Falha ao criar a fila: ${prepareError}` }, { status: 500 });
    }

    // Primeiros posts já saem daqui. Se falhar, o cron cria em até 2 min.
    let created = 0;
    try {
      created = (await runAutoCampaign(admin, autoId, { creating: true })).created;
    } catch (e) {
      console.error(`[distribute] 1ª rodada da fila ${autoId.slice(0, 8)}: ${(e as Error).message}`);
    }

    return NextResponse.json({
      success: true,
      auto: true,
      campaign_id: autoId,
      status: "active",
      min_views: minViews,
      total_posts: created,
      accounts: account_ids.length,
      videos: sequence.length,
      videos_per_account: sequence.length,
      first_slot: new Date(Math.max(startTime, Date.now())).toISOString(),
      caption_mode: captionMode,
      videos_sem_legenda_original: withoutOriginal,
    });
  }

  const campaignId = randomUUID();
  // Seed determinística baseada na chave idempotente (não em Date.now())
  // para que retries reproduzam exatamente a mesma atribuição.
  const distributionSeed = idempotencyKey;
  // Distribui uniformemente ao longo de 24h (ignorado em burst_mode)
  const intervalMinutes = burst_mode ? 0 : Math.floor((24 * 60) / posts_per_day);
  // Modo Ciclo: `startTime` (acima) é agora — o cron publish-scheduled drena a
  // fila no ritmo máximo do pipeline (lotes por minuto, retry/backoff da Meta intactos).

  const rows: object[] = [];
  // Vídeos que o modo "original" encontrou sem legenda — publicam SEM legenda
  // (sem fallback) e o total volta na resposta para a UI poder avisar.
  const semLegendaOriginal = new Set<string>();

  // Stagger entre contas: customizável ou proporcional ao intervalo (máx. 5 min).
  // Custom: exato, sem jitter — conta[i] posta em i × stagger_s segundos.
  // Auto: proporcional ao intervalo garantindo que todas as contas postem dentro da 1ª janela.
  const autoStaggerPerAccountMs = !burst_mode && account_ids.length > 1
    ? Math.min(5 * 60_000, Math.floor((intervalMinutes * 60_000 * 0.9) / (account_ids.length - 1)))
    : 0;

  // Burst: blocos SEQUENCIAIS por conta — conta[0] posta seu lote inteiro, depois
  // conta[1], depois conta[2]... O bloco dura maxVideos × 2s; stagger custom vira
  // o espaçamento mínimo entre o início de cada conta (nunca menor que o bloco,
  // para os lotes não se intercalarem na fila).
  const burstBlockMs = burst_mode
    ? Math.max((account_stagger_seconds ?? 0) * 1_000, maxVideos * 2_000)
    : 0;

  // Atribuição centralizada via media-priority: cada conta percorre a pasta
  // pelo seu menor nível de uso (inéditos primeiro; esgotada a pasta, roda ela
  // inteira de novo antes de repetir), com cooldown de recência e diversidade
  // entre contas no lote. Seed persistida na campanha para que retries
  // reproduzam a mesma atribuição. Sem
  // windowClaims/recentGlobalCooldown aqui porque a distribuição cria
  // scheduled_posts futuros (não containers imediatos como o Loop).
  // Fila ideal: rodízio fixo (assignRotation) — na rodada k a conta da posição
  // i recebe videoIds[(i + k) mod N]; nunca o mesmo vídeo 2× na mesma conta.
  const assignments: { accountId: string; video: { id: string } }[] = isRotation
    ? assignRotation(account_ids, videoIds)
    : assignVideos({
      candidates: allVideos.map((v) => ({
        id: v.id,
        views: v.views ?? 0,
        public_url: v.public_url,
        caption: v.caption,
      })),
      accountIds: account_ids,
      usageByAccount: postedCount,
      windowClaims: new Set(),
      recentGlobalCooldown: new Set(),
      strategy: priorityStrategy,
      seed: distributionSeed,
      videosPerAccount: maxVideos,
      recentByAccount,
    });

  // Mapa rápido de vídeo por ID para resolver legenda/url durante a geração de linhas
  const videoById = new Map(allVideos.map((v) => [v.id, v]));

  // Agrupa atribuições por conta preservando a ordem devolvida pelo módulo
  const assignmentsByAccount = new Map<string, typeof assignments>();
  for (const a of assignments) {
    let list = assignmentsByAccount.get(a.accountId);
    if (!list) {
      list = [];
      assignmentsByAccount.set(a.accountId, list);
    }
    list.push(a);
  }

  for (let ai = 0; ai < account_ids.length; ai++) {
    const accountId = account_ids[ai];
    const accountAssignments = assignmentsByAccount.get(accountId) ?? [];
    const staggerMs = burst_mode
      ? ai * burstBlockMs
      : account_stagger_seconds
        ? ai * account_stagger_seconds * 1_000
        : ai * autoStaggerPerAccountMs;

    for (let vi = 0; vi < accountAssignments.length; vi++) {
      const assigned = accountAssignments[vi];
      const video = videoById.get(assigned.video.id);
      if (!video) continue; // segurança: candidato desapareceu entre fetch e atribuição

      // Burst: 2s entre vídeos só para ordenação estável na fila (scheduled_at ASC)
      const slotMs = burst_mode ? vi * 2_000 : vi * intervalMinutes * 60_000;
      const scheduledAt = new Date(startTime + slotMs + staggerMs).toISOString();
      // Legenda do mecanismo histórico (pool ou automática). Só é usada
      // quando o modo é "custom".
      const customCaption = isAutoCaption
        ? getAutoCaption(autoType)
        : validCaptions.length > 0
          ? validCaptions[Math.floor(Math.random() * validCaptions.length)]
          : "";

      // SNAPSHOT: a legenda é resolvida AQUI, com o vídeo concreto já
      // escolhido, e o texto final vai para a linha. Vídeo A recebe a legenda
      // de A porque `video` é o vídeo daquela iteração. Editar o vídeo na
      // Biblioteca depois não muda este post.
      const resolucao = resolveCaption({
        mode: captionMode,
        originalCaption: video.caption,
        customCaption,
        stripHashtags,
        stripMentions,
      });

      // Erro ANTES de agendar — comprimento, hashtags e menções. Nada é
      // truncado nem removido em silêncio.
      if (!resolucao.validation.valid) {
        return NextResponse.json(
          {
            error: captionRejectionMessage(resolucao.validation, `vídeo ${video.id.slice(0, 8)}`),
            code: resolucao.validation.error?.code,
          },
          { status: 400 }
        );
      }
      if (resolucao.missingOriginal) semLegendaOriginal.add(video.id);

      rows.push({
        user_id: user.id,
        account_id: accountId,
        video_id: video.id,
        video_url: video.public_url,
        caption: resolucao.caption,
        caption_mode: captionMode,
        scheduled_at: scheduledAt,
        status: "pending",
        campaign_id: campaignId,
        video_processing_mode: processingMode,
        share_to_feed: shareToFeed,
        use_proxy_pool: body.use_proxy_pool === true,
      });
    }
  }

  // Atomicidade: insere campanha ANTES dos posts. Se a inserção da campanha
  // falhar, nenhum post é criado. Se os posts falharem, a campanha fica sem
  // posts mas não gera trabalho duplicado — retries usam o mesmo campaignId.
  // P1: Atomicidade com estado de preparação. A campanha é inserida como
  // "preparing" antes dos posts. Só após todos os inserts bem-sucedidos ela
  // é ativada ("active"). Isso impede que workers consumam campanhas parciais.
  // A chave idempotente garante que retries não criem duplicatas.
  // P1 CORREÇÃO: Schema exige uuid[] NOT NULL DEFAULT '{}'.
  // O código anterior enviava null quando não havia pastas de sincronização,
  // causando falha de constraint no banco. Enviar array vazio explicitamente.
  const campaignRow = {
    id: campaignId,
    user_id: user.id,
    idempotency_key: idempotencyKey,
    status: "preparing", // Estado inicial: ainda montando posts
    account_folder_ids: Array.isArray(sync_folder_ids) && sync_folder_ids.length > 0 ? sync_folder_ids : [],
    video_folder_id: campaignFolderId,
    // Fila ideal: N fixo (a lista inteira por conta).
    video_count: isRotation ? videoIds.length : video_count,
    posts_per_day: burst_mode ? 1 : posts_per_day,
    captions: isAutoCaption ? [] : validCaptions,
    auto_caption_enabled: isAutoCaption,
    auto_caption_type: isAutoCaption ? autoType : null,
    caption_mode: captionMode,
    caption_strip_hashtags: stripHashtags,
    caption_strip_mentions: stripMentions,
    account_stagger_seconds: account_stagger_seconds ?? null,
    burst_mode: !!burst_mode,
    video_processing_mode: processingMode,
    share_to_feed: shareToFeed,
    priority_strategy: priorityStrategy,
    distribution_seed: distributionSeed,
    use_proxy_pool: body.use_proxy_pool === true,
  };
  const firstInsert: Record<string, unknown> = isRotation ? { ...campaignRow, video_ids: videoIds } : campaignRow;
  let { error: campaignInsertErr } = await admin.from("distribute_campaigns").insert(firstInsert);
  // Coluna video_ids ainda não existe (SQL manual pendente): tenta de novo sem
  // ela. A falha anterior não criou linha, então o mesmo id serve.
  if (campaignInsertErr && isRotation && isMissingVideoIdsColumn(campaignInsertErr)) {
    console.warn("[distribute] distribute_campaigns.video_ids ausente — campanha da fila ideal criada sem a lista (falta supabase/fila_ideal.sql).");
    ({ error: campaignInsertErr } = await admin.from("distribute_campaigns").insert(campaignRow));
  }
  if (campaignInsertErr) {
    return NextResponse.json(
      { error: `Falha ao criar campanha: ${campaignInsertErr.message}` },
      { status: 500 },
    );
  }

  // Insert em lotes de 500 — após confirmação da campanha em estado "preparing"
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.from("scheduled_posts").insert(rows.slice(i, i + 500));
    if (error) {
      // Posts parcialmente inseridos: campanha fica em "preparing" para sempre.
      // Workers não consomem campanhas nesse estado. O usuário pode recriar
      // com os mesmos parâmetros (idempotência) ou limpar manualmente.
      // O usuário pode recriar com o mesmo seed para reproduzir a atribuição.
      return NextResponse.json(
        {
          error: `Falha ao inserir posts agendados (lote ${Math.floor(i / 500) + 1}): ${error.message}`,
          campaign_id: campaignId,
          partial: true,
        },
        { status: 500 },
      );
    }
  }

  // P1 CORREÇÃO: Ativação atômica com verificação de integridade.
  // PROBLEMA ANTERIOR: Falha de ativação era apenas logada e a resposta
  // continuava sendo sucesso, deixando campanha "preparing" com posts
  // pendentes que workers não consumiriam (bloqueio silencioso).
  //
  // SOLUÇÃO: Verificar contagem de posts inseridos antes de ativar.
  // Se contagem não bater, marcar como "failed" e retornar erro explícito.
  // Retry com mesmo operation_id encontrará campanha "failed" e poderá
  // limpar/recriar, ou o usuário pode intervir manualmente.
  const { count: insertedCount, error: countErr } = await admin
    .from("scheduled_posts")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId);

  if (countErr || insertedCount !== rows.length) {
    // Integridade comprometida: marcar como failed e retornar erro.
    await admin
      .from("distribute_campaigns")
      .update({ status: "failed" })
      .eq("id", campaignId)
      .eq("status", "preparing");
    console.error(
      `[distribute] Falha de integridade: esperados ${rows.length} posts, ` +
      `encontrados ${insertedCount ?? 0}. Campanha marcada como failed.`
    );
    return NextResponse.json(
      {
        error: `Falha de integridade: esperados ${rows.length} posts, encontrados ${insertedCount ?? 0}.`,
        campaign_id: campaignId,
        status: "failed",
      },
      { status: 500 },
    );
  }

  const { error: activateErr, data: activated } = await admin
    .from("distribute_campaigns")
    .update({ status: "active" })
    .eq("id", campaignId)
    .eq("status", "preparing")
    .select("id");

  if (activateErr || !activated?.length) {
    // Falha de ativação: campanha pode já ter sido ativada por concorrência
    // ou estar em estado inesperado. Verificar estado atual.
    const { data: current } = await admin
      .from("distribute_campaigns")
      .select("status")
      .eq("id", campaignId)
      .single();
    const currentStatus = (current as { status?: string } | null)?.status ?? "unknown";
    if (currentStatus !== "active") {
      console.error(
        `[distribute] Falha ao ativar campanha ${campaignId}: status atual=${currentStatus}, erro=${activateErr?.message}`
      );
      return NextResponse.json(
        {
          error: `Falha ao ativar campanha. Status atual: ${currentStatus}.`,
          campaign_id: campaignId,
          status: currentStatus,
        },
        { status: 500 },
      );
    }
    // Já estava active (concorrência venceu) — trata como sucesso.
  }

  const times = rows.map((r) => (r as { scheduled_at: string }).scheduled_at).sort();

  return NextResponse.json({
    success: true,
    campaign_id: campaignId,
    status: "active",
    total_posts: rows.length,
    accounts: account_ids.length,
    videos_per_account: maxVideos,
    days: burst_mode ? 1 : Math.ceil(maxVideos / posts_per_day),
    first_slot: times[0],
    last_slot: times[times.length - 1],
    caption_mode: captionMode,
    videos_sem_legenda_original: semLegendaOriginal.size,
  });
}
