import { getSupabaseAdmin } from "@/lib/supabase";

export interface LoteResumo {
  id: string;
  user_id: string;
  app_id: string;
  modelo_id: string;
  quantidade: number;
  modo: string;
  status: string;
  criado_em: string;
  contas: ContaResumo[];
}

export interface ContaResumo {
  id: string;
  status: string;
  etapa: string | null;
  usuario: string | null;
  nome: string | null;
  erro: string | null;
  proxy_id: string | null;
  criado_em: string;
  atualizado_em: string;
}

export async function listarLotes(userId: string): Promise<LoteResumo[]> {
  const admin = getSupabaseAdmin();

  const { data: lotes, error } = await admin
    .from("contas_lotes")
    .select("*")
    .eq("user_id", userId)
    .order("criado_em", { ascending: false })
    .limit(50);

  if (error || !lotes || lotes.length === 0) return [];

  const loteIds = lotes.map((l) => l.id);
  const { data: contas } = await admin
    .from("contas")
    .select("id, lote_id, status, etapa, usuario, nome, erro, proxy_id, criado_em, atualizado_em")
    .in("lote_id", loteIds);

  const porLote = new Map<string, ContaResumo[]>();
  for (const c of contas ?? []) {
    const arr = porLote.get(c.lote_id) ?? [];
    arr.push(c);
    porLote.set(c.lote_id, arr);
  }

  return lotes.map((l) => ({
    ...l,
    contas: porLote.get(l.id) ?? [],
  }));
}

export function contarStatus(contas: ContaResumo[]) {
  const counts = {
    rodando: 0,
    criadas: 0,
    conectadas: 0,
    falhas: 0,
    pendentes: 0,
    total: contas.length,
  };

  for (const c of contas) {
    switch (c.status) {
      case "cadastrando":
      case "perfil":
      case "convidando":
      case "aceitando":
      case "oauth":
      case "aquecendo":
        counts.rodando++;
        break;
      case "aguardando_aceite":
        counts.rodando++;
        break;
      case "cadastrada":
        counts.criadas++;
        break;
      case "conectada":
      case "pronta":
        counts.conectadas++;
        break;
      case "falha":
        counts.falhas++;
        break;
      case "pendente":
        counts.pendentes++;
        break;
    }
  }

  return counts;
}
