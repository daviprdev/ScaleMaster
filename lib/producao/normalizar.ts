/**
 * Normalização das fotos da pool (item 5), no navegador: perfil 1080×1080 e
 * story 1080×1920, crop central (cover), saída jpg qualidade 85.
 */

export async function normalizarFoto(file: File, largura: number, altura: number): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const escala = Math.max(largura / bitmap.width, altura / bitmap.height);
  const w = Math.round(bitmap.width * escala);
  const h = Math.round(bitmap.height * escala);
  const canvas = document.createElement("canvas");
  canvas.width = largura;
  canvas.height = altura;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas indisponível neste navegador.");
  ctx.drawImage(bitmap, Math.round((largura - w) / 2), Math.round((altura - h) / 2), w, h);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", 0.85));
  if (!blob) throw new Error("Não deu para normalizar a foto.");
  const nome = file.name.replace(/\.[^.]+$/, "") + "-1080.jpg";
  return new File([blob], nome, { type: "image/jpeg" });
}
