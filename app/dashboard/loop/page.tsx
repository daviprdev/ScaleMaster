import { redirect } from "next/navigation";

// A aba Loop saiu em 25/12/2026: a fila automática do Postar roda sem fim.
// Mantido só para links antigos.
export default function LoopRedirect() {
  redirect("/dashboard/postar");
}
