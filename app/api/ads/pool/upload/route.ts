import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { randomUUID } from "crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BUCKET = "ads-midias";
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 8 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const formData = await req.formData();
  const tipo = formData.get("tipo") as string | null;
  if (!tipo || !["perfil", "story"].includes(tipo)) {
    return NextResponse.json({ error: "tipo deve ser 'perfil' ou 'story'" }, { status: 400 });
  }

  const files = formData.getAll("files") as File[];
  if (!files.length) {
    return NextResponse.json({ error: "Nenhum arquivo enviado" }, { status: 400 });
  }
  if (files.length > 20) {
    return NextResponse.json({ error: "Máximo 20 arquivos por upload" }, { status: 400 });
  }

  const admin = getSupabaseAdmin();

  await admin.storage.createBucket(BUCKET, {
    public: true,
    allowedMimeTypes: ALLOWED_TYPES,
    fileSizeLimit: MAX_BYTES,
  });

  const results: Array<{ id: string; publicUrl: string }> = [];
  const errors: string[] = [];

  for (const file of files) {
    if (!ALLOWED_TYPES.includes(file.type)) {
      errors.push(`${file.name}: tipo inválido (${file.type})`);
      continue;
    }
    if (file.size > MAX_BYTES) {
      errors.push(`${file.name}: muito grande (${(file.size / 1024 / 1024).toFixed(1)} MB)`);
      continue;
    }

    const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const storagePath = `${user.id}/${tipo}/${randomUUID()}.${ext}`;
    const buffer = Buffer.from(await file.arrayBuffer());

    const { error: uploadErr } = await admin.storage
      .from(BUCKET)
      .upload(storagePath, buffer, { contentType: "image/jpeg", upsert: false });

    if (uploadErr) {
      errors.push(`${file.name}: ${uploadErr.message}`);
      continue;
    }

    const { data: { publicUrl } } = admin.storage.from(BUCKET).getPublicUrl(storagePath);

    const { data: row, error: dbErr } = await admin
      .from("ads_midias")
      .insert({
        user_id: user.id,
        tipo,
        storage_path: storagePath,
        public_url: publicUrl,
        estado: "livre",
      })
      .select("id, public_url")
      .single();

    if (dbErr) {
      errors.push(`${file.name}: ${dbErr.message}`);
      continue;
    }

    results.push({ id: row.id, publicUrl: row.public_url });
  }

  return NextResponse.json({ uploaded: results, errors });
}
