/**
 * captcha.mjs — Resolve captcha Arkose (FunCaptcha) via CapSolver ou 2Captcha.
 *
 * Prioridade: CAPSOLVER_API_KEY → TWOCAPTCHA_API_KEY.
 * Timeout configurável (default 120s).
 * Retorna token ou null em falha.
 */
import { log } from "../sync.mjs";

const POLL_INTERVAL = 5_000;

export async function resolverCaptcha({ tipo, sitekey, url, timeout = 120_000 }) {
  const capsolverKey = process.env.CAPSOLVER_API_KEY;
  const twoCaptchaKey = process.env.TWOCAPTCHA_API_KEY;

  if (capsolverKey) {
    return resolverCapSolver({ tipo, sitekey, url, timeout, apiKey: capsolverKey });
  }

  if (twoCaptchaKey) {
    return resolver2Captcha({ tipo, sitekey, url, timeout, apiKey: twoCaptchaKey });
  }

  log("[captcha] nenhum solver configurado (CAPSOLVER_API_KEY ou TWOCAPTCHA_API_KEY)");
  return null;
}

async function resolverCapSolver({ tipo, sitekey, url, timeout, apiKey }) {
  const inicio = Date.now();

  try {
    const createRes = await fetch("https://api.capsolver.com/createTask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientKey: apiKey,
        task: {
          type: "FunCaptchaTaskProxyLess",
          websiteURL: url,
          websitePublicKey: sitekey,
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const createData = await createRes.json();
    if (createData.errorId !== 0) {
      log(`[captcha] CapSolver createTask falhou: ${createData.errorDescription}`);
      return null;
    }

    const taskId = createData.taskId;
    log(`[captcha] CapSolver task ${taskId} criada`);

    while (Date.now() - inicio < timeout) {
      await new Promise((r) => setTimeout(r, POLL_INTERVAL));

      const resultRes = await fetch("https://api.capsolver.com/getTaskResult", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientKey: apiKey, taskId }),
        signal: AbortSignal.timeout(15_000),
      });

      const resultData = await resultRes.json();

      if (resultData.status === "ready") {
        log("[captcha] CapSolver resolvido");
        return resultData.solution?.token ?? null;
      }

      if (resultData.errorId !== 0) {
        log(`[captcha] CapSolver erro: ${resultData.errorDescription}`);
        return null;
      }
    }

    log("[captcha] CapSolver timeout");
    return null;
  } catch (e) {
    log(`[captcha] CapSolver exceção: ${e.message}`);
    return null;
  }
}

async function resolver2Captcha({ tipo, sitekey, url, timeout, apiKey }) {
  const inicio = Date.now();

  try {
    const inUrl = `https://2captcha.com/in.php?key=${apiKey}&method=funcaptcha&publickey=${sitekey}&pageurl=${encodeURIComponent(url)}&json=1`;
    const inRes = await fetch(inUrl, { signal: AbortSignal.timeout(15_000) });
    const inData = await inRes.json();

    if (inData.status !== 1) {
      log(`[captcha] 2Captcha in.php falhou: ${inData.request}`);
      return null;
    }

    const reqId = inData.request;
    log(`[captcha] 2Captcha request ${reqId} criado`);

    // esperar 20s antes de pollar
    await new Promise((r) => setTimeout(r, 20_000));

    while (Date.now() - inicio < timeout) {
      const resUrl = `https://2captcha.com/res.php?key=${apiKey}&action=get&id=${reqId}&json=1`;
      const resRes = await fetch(resUrl, { signal: AbortSignal.timeout(15_000) });
      const resData = await resRes.json();

      if (resData.status === 1) {
        log("[captcha] 2Captcha resolvido");
        return resData.request ?? null;
      }

      if (resData.request !== "CAPCHA_NOT_READY") {
        log(`[captcha] 2Captcha erro: ${resData.request}`);
        return null;
      }

      await new Promise((r) => setTimeout(r, POLL_INTERVAL));
    }

    log("[captcha] 2Captcha timeout");
    return null;
  } catch (e) {
    log(`[captcha] 2Captcha exceção: ${e.message}`);
    return null;
  }
}
