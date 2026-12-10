/**
 * Item C.2 (10/12): story com sticker de link + destaque na conta hospedeira do app, pela sessão web do
 * Instagram no navegador do operador. Mesmo caminho da extensão Scale Master Story (extensao-story/instagram.js,
 * 1.0.2): arte 1080×1920 desenhada no canvas com o adesivo → rupload_igphoto em i.instagram.com (página, origem
 * www) → configure_to_story com story_link_stickers no formato do app → highlights_tray: junta ao destaque de
 * mesmo nome (normalizado) ou cria um novo.
 *
 * `scriptDaPagina` roda DENTRO da página (pagina.evaluate): nada de import, só o que o navegador tem.
 */

/** Nome do destaque comparável: sem acento, emoji, espaço nem caixa (mesma regra da extensão). */
export function normalizarTitulo(t) {
  return String(t ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .toLowerCase();
}

/**
 * Passos dentro da página. `passo` decide o que fazer (para o agente fotografar entre um e outro):
 *   "sessao"   → { uid, username }
 *   "story"    → { mediaId, linkOk }
 *   "destaque" → { acao: "juntado" | "criado", id, titulo }
 * @param {{ passo: "sessao" | "story" | "destaque", link?: string, titulo?: string, mediaId?: string }} pedido
 */
export async function scriptDaPagina(pedido) {
  const BASE = "https://www.instagram.com";
  const APP_ID = "936619743392459";
  const ASBD_ID = "129477";
  const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const lerCookie = (nome) => {
    const par = document.cookie.split("; ").find((c) => c.startsWith(`${nome}=`));
    return par ? decodeURIComponent(par.slice(nome.length + 1)) : "";
  };
  const normalizar = (t) =>
    String(t || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^\p{L}\p{N}]/gu, "")
      .toLowerCase();
  const uid = lerCookie("ds_user_id");
  const csrf = lerCookie("csrftoken");
  if (!uid || !csrf) throw new Error("OPERADOR_DESLOGADO_IG: nenhuma conta do Instagram logada no navegador do operador");
  const cabecalhos = (extra = {}) => ({
    "X-CSRFToken": csrf,
    "X-IG-App-ID": APP_ID,
    "X-ASBD-ID": ASBD_ID,
    "X-Requested-With": "XMLHttpRequest",
    "X-IG-WWW-Claim": sessionStorage.getItem("www-claim-v2") || "0",
    ...extra,
  });
  const chamar = async (caminho, { metodo = "GET", form } = {}) => {
    const opcoes = { method: metodo, credentials: "include", headers: cabecalhos() };
    if (form) {
      opcoes.body = new URLSearchParams(form);
      opcoes.headers["Content-Type"] = "application/x-www-form-urlencoded";
    }
    const r = await fetch(BASE + caminho, opcoes);
    const claim = r.headers.get("x-ig-set-www-claim");
    if (claim) sessionStorage.setItem("www-claim-v2", claim);
    const texto = await r.text();
    let dados = null;
    try {
      dados = JSON.parse(texto);
    } catch {}
    if (!r.ok || dados?.status === "fail") {
      const m = (dados && (dados.feedback_message || dados.message || dados.error_type)) || texto.replace(/\s+/g, " ").slice(0, 160);
      throw new Error(`HTTP ${r.status} em ${caminho}: ${m}`);
    }
    return { dados: dados ?? {}, texto };
  };
  const sessao = () => ({ _csrftoken: csrf, _uid: uid, _uuid: crypto.randomUUID() });

  if (pedido.passo === "sessao") {
    let username = "";
    try {
      username = (await chamar("/api/v1/accounts/current_user/?edit=true")).dados.user?.username || "";
    } catch {
      username = (await chamar(`/api/v1/users/${uid}/info/`)).dados.user?.username || "";
    }
    return { uid, username };
  }

  if (pedido.passo === "story") {
    const link = String(pedido.link || "");
    const host = new URL(link).host;
    // Arte: fundo escuro da marca + adesivo branco com o host do link, no ponto marcado em story_link_stickers.
    const L = 1080;
    const A = 1920;
    const canvas = document.createElement("canvas");
    canvas.width = L;
    canvas.height = A;
    const g = canvas.getContext("2d");
    const grad = g.createLinearGradient(0, 0, 0, A);
    grad.addColorStop(0, "#001244");
    grad.addColorStop(1, "#00498D");
    g.fillStyle = grad;
    g.fillRect(0, 0, L, A);
    const st = { x: 0.5, y: 0.62, width: 0.62, height: 0.075 };
    const w = st.width * L;
    const h = st.height * A;
    const x0 = st.x * L - w / 2;
    const y0 = st.y * A - h / 2;
    g.fillStyle = "#ffffff";
    g.beginPath();
    g.roundRect(x0, y0, w, h, h / 2);
    g.fill();
    g.fillStyle = "#00498D";
    g.font = "600 52px sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(`🔗 ${host.toUpperCase()}`, st.x * L, st.y * A);
    const b64 = canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

    // Upload (página → i.instagram.com; senão www, como a extensão).
    let uploadId = "";
    const erros = [];
    for (const hostUp of ["i.instagram.com", "www.instagram.com"]) {
      const id = String(Date.now());
      const nome = `fb_uploader_${id}`;
      try {
        const r = await fetch(`https://${hostUp}/rupload_igphoto/${nome}`, {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "image/jpeg",
            Offset: "0",
            "X-Entity-Name": nome,
            "X-Entity-Type": "image/jpeg",
            "X-Entity-Length": String(bytes.byteLength),
            "X-IG-App-ID": APP_ID,
            "X-ASBD-ID": ASBD_ID,
            "X-CSRFToken": csrf,
            "X-Instagram-Rupload-Params": JSON.stringify({ upload_id: id, media_type: 1, upload_media_width: L, upload_media_height: A }),
          },
          body: bytes,
        });
        const texto = await r.text();
        let j = null;
        try {
          j = JSON.parse(texto);
        } catch {}
        if (!r.ok || j?.status === "fail") throw new Error(`HTTP ${r.status}`);
        uploadId = String(j?.upload_id || id);
        break;
      } catch (e) {
        erros.push(`${hostUp}: ${e.message}`);
      }
    }
    if (!uploadId) throw new Error(`o Instagram recusou a foto do story (${erros.join(" | ")})`);
    await esperar(2000);

    const agora = String(Math.floor(Date.now() / 1000));
    const form = {
      ...sessao(),
      upload_id: uploadId,
      configure_mode: "1",
      source_type: "4",
      capture_type: "normal",
      audience: "default",
      client_shared_at: agora,
      client_timestamp: agora,
      edits: JSON.stringify({ crop_original_size: [L, A], crop_center: [0, 0], crop_zoom: 1 }),
      extra: JSON.stringify({ source_width: L, source_height: A }),
      story_link_stickers: JSON.stringify([
        { x: st.x, y: st.y, z: 0, width: st.width, height: st.height, rotation: 0, type: "story_link", is_sticker: true, selected_index: 0, tap_state: 0, link_type: "web", url: link, tap_state_str_id: "link_sticker_default" },
      ]),
      story_sticker_ids: "link_sticker_default",
    };
    let resposta = null;
    for (let tentativa = 1; tentativa <= 4 && !resposta; tentativa++) {
      try {
        resposta = await chamar("/api/v1/media/configure_to_story/", { metodo: "POST", form });
      } catch (e) {
        if (tentativa >= 4) throw e;
        await esperar(tentativa * 3000);
      }
    }
    const media = resposta.dados.media || {};
    // IDs passam de 2^53: media.id vem como texto exato; senão o pk do texto cru.
    let mediaId = typeof media.id === "string" && /^\d+_\d+$/.test(media.id) ? media.id : "";
    if (!mediaId) {
      const pk = /"pk"\s*:\s*"?(\d{6,})/.exec(resposta.texto)?.[1];
      if (pk) mediaId = `${pk}_${uid}`;
    }
    if (!mediaId) throw new Error("o Instagram publicou sem devolver o ID do story");
    const linkOk = !!(media.story_link_stickers?.length || media.story_cta?.length || JSON.stringify(media).includes(host));
    return { mediaId, linkOk };
  }

  if (pedido.passo === "destaque") {
    const titulo = String(pedido.titulo || "").trim().slice(0, 30);
    const mediaId = String(pedido.mediaId || "");
    const bandeja = ((await chamar(`/api/v1/highlights/${uid}/highlights_tray/`)).dados.tray || []).map((h) => ({ id: String(h.id || ""), titulo: h.title || "" }));
    const existente = bandeja.find((h) => normalizar(h.titulo) === normalizar(titulo)) || null;
    let ultimo = null;
    for (let tentativa = 1; tentativa <= 3; tentativa++) {
      try {
        if (existente) {
          const id = existente.id.replace(/^highlight:/, "");
          const r = await chamar(`/api/v1/highlights/highlight:${id}/edit_reel/`, {
            metodo: "POST",
            form: { ...sessao(), source: "story_viewer", title: existente.titulo, added_media_ids: JSON.stringify([mediaId]), removed_media_ids: "[]" },
          });
          return { acao: "juntado", id: r.dados.reel?.id || `highlight:${id}`, titulo: existente.titulo };
        }
        for (const source of ["self_profile", "story_viewer_profile"]) {
          try {
            const r = await chamar("/api/v1/highlights/create_reel/", {
              metodo: "POST",
              form: {
                ...sessao(),
                source,
                creation_id: String(Date.now()),
                title: titulo,
                cover: JSON.stringify({ media_id: mediaId, crop_rect: JSON.stringify([0, 0.21830457, 1, 0.78094524]) }),
                media_ids: JSON.stringify([mediaId]),
              },
            });
            return { acao: "criado", id: r.dados.reel?.id || "", titulo };
          } catch (e) {
            ultimo = e;
          }
        }
      } catch (e) {
        ultimo = e;
      }
      if (tentativa < 3) await esperar(tentativa * 4000);
    }
    throw ultimo || new Error("o destaque recusou o story");
  }

  throw new Error(`passo desconhecido: ${pedido.passo}`);
}
