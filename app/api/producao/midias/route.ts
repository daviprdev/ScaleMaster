import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { randomUUID } from "crypto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BUCKET = "prod-midias";
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 8 * 1024 * 1024;

// POST — upload múltiplo numa pool de foto do modelo (perfil ou story).
// O lote consome do arquivo do modelo; mídia usada não volta: estado='usada' até o Liberar.
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const formData = await req.formData();
  const modeloId = String(formData.get("modeloId") ?? "");
  const pool = String(formData.get("pool") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(modeloId)) return NextResponse.json({ error: "Modelo não informado." }, { status: 400 });
  if (!["perfil", "story"].includes(pool)) return NextResponse.json({ error: "Pool deve ser 'perfil' ou 'story'." }, { status: 400 });

  const files = formData.getAll("files") as File[];
  if (!files.length) return NextResponse.json({ error: "Nenhum arquivo enviado." }, { status: 400 });
  if (files.length > 20) return NextResponse.json({ error: "Máximo 20 arquivos por upload." }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { data: modelo } = await admin.from("prod_modelos").select("id").eq("id", modeloId).eq("user_id", user.id).maybeSingle();
  if (!modelo) return NextResponse.json({ error: "Modelo não encontrado." }, { status: 404 });

  await admin.storage.createBucket(BUCKET, { public: true, allowedMimeTypes: ALLOWED_TYPES, fileSizeLimit: MAX_BYTES });

  const results: string[] = [];
  const errors: string[] = [];
  for (const file of files) {
    if (!ALLOWED_TYPES.includes(file.type)) { errors.push(`${file.name}: tipo inválido (${file.type})`); continue; }
    if (file.size > MAX_BYTES) { errors.push(`${file.name}: passa de 8 MB`); continue; }
    const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const storagePath = `${user.id}/${modeloId}/${pool}/${randomUUID()}.${ext}`;
    const buffer = Buffer.from(await file.arrayBuffer());
    const { error: upErr } = await admin.storage.from(BUCKET).upload(storagePath, buffer, { contentType: file.type, upsert: false });
    if (upErr) { errors.push(`${file.name}: ${upErr.message}`); continue; }
    const { data: { publicUrl } } = admin.storage.from(BUCKET).getPublicUrl(storagePath);
    const { error: dbErr } = await admin.from("prod_modelo_midias").insert({
      user_id: user.id, modelo_id: modeloId, pool, storage_path: storagePath, public_url: publicUrl, estado: "livre",
    });
    if (dbErr) { errors.push(`${file.name}: ${dbErr.message}`); continue; }
    results.push(file.name);
  }

  if (results.length === 0 && errors.length) return NextResponse.json({ error: errors.join(" ") }, { status: 400 });
  return NextResponse.json({ uploaded: results.length, errors });
}
