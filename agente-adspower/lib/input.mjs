/**
 * Input helpers para Puppeteer conectado ao AdsPower.
 */
import { randomInt } from "crypto";

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function humanType(page, text) {
  const client = await page.createCDPSession();
  for (const ch of text) {
    await client.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      text: ch,
      key: ch,
      code: `Key${ch.toUpperCase()}`,
      unmodifiedText: ch,
    });
    await client.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: ch,
      code: `Key${ch.toUpperCase()}`,
    });
    await new Promise((r) => setTimeout(r, randomInt(15, 46)));
  }
  await client.detach();
}

export async function digitar(page, el, texto) {
  await el.click({ clickCount: 3 });
  await page.keyboard.type(texto, { delay: 20 + Math.floor(Math.random() * 30) });
  const lido = await el.evaluate((e) => e.value);
  if (lido !== texto) {
    await el.evaluate((e) => { e.value = ""; });
    await safeType(page, el, texto);
  }
}

export async function safeType(page, el, text) {
  await el.evaluate((inp, val) => {
    inp.focus();
    const proto = Object.getPrototypeOf(inp);
    const setter = Object.getOwnPropertyDescriptor(proto, "value");
    const last = inp.value;
    if (setter && setter.set) setter.set.call(inp, val);
    else inp.value = val;
    if (inp._valueTracker) inp._valueTracker.setValue(last);
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
  }, text);
}

export async function clickText(page, padrao, { exato = false } = {}) {
  const fonte = padrao instanceof RegExp ? padrao.source : escapar(String(padrao));
  for (const frame of page.frames()) {
    const caixa = await frame
      .evaluate((src, ex) => {
        const rx = new RegExp(src, "i");
        const alvos = [...document.querySelectorAll("button, a, [role='button'], [role='link'], [role='option'], [role='radio'], [role='tab'], label")];
        const el = alvos.find((e) => {
          if (e.disabled) return false;
          if (!(e.offsetParent !== null || e.offsetHeight > 0)) return false;
          const t = (e.textContent || "").trim();
          return ex ? t.toLowerCase() === rx.source.toLowerCase() : rx.test(t);
        });
        if (!el) return null;
        el.scrollIntoView({ block: "center" });
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      }, fonte, exato)
      .catch(() => null);
    if (caixa) { await page.mouse.click(caixa.x, caixa.y); return true; }
  }
  return false;
}

export async function clickTextOrThrow(page, padrao, opcoes) {
  if (!(await clickText(page, padrao, opcoes))) throw new Error(`Nada com o texto: ${padrao}`);
}

export async function waitText(page, padrao, timeoutMs = 20000) {
  const fonte = padrao instanceof RegExp ? padrao.source : escapar(String(padrao));
  const fim = Date.now() + timeoutMs;
  while (Date.now() < fim) {
    for (const frame of page.frames()) {
      const achou = await frame.evaluate((src) => new RegExp(src, "i").test(document.body?.innerText || ""), fonte).catch(() => false);
      if (achou) return true;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

export async function clickCenter(page, selector) {
  const el = await page.$(selector);
  if (!el) throw new Error(`Elemento não encontrado: ${selector}`);
  const box = await el.boundingBox();
  if (!box) throw new Error(`Elemento sem boundingBox: ${selector}`);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.click(x, y);
}

export async function clickXY(page, x, y) {
  await page.mouse.click(x, y);
}

export async function enableFocusEmulation(page) {
  try {
    const client = await page.createCDPSession();
    await client.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await client.detach();
  } catch {}
}

export async function dismissCookieConsent(page) {
  try {
    const dismissed = await page.evaluate(() => {
      const btns = [...document.querySelectorAll("button")];
      const decline = btns.find((b) =>
        /decline|recusar|reject|only.*essential|apenas.*essenciais/i.test(b.textContent)
      );
      if (decline) { decline.click(); return true; }
      const allow = btns.find((b) =>
        /allow.*essential|permitir.*essenciais|accept.*necessary/i.test(b.textContent)
      );
      if (allow) { allow.click(); return true; }
      return false;
    });
    if (dismissed) await new Promise((r) => setTimeout(r, 1000));
  } catch {}
}

export async function waitForSelector(page, selector, timeoutMs = 30000) {
  return page.waitForSelector(selector, { visible: true, timeout: timeoutMs });
}

export async function waitForSpa(page, checkFn, timeoutMs = 16000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ready = await page.evaluate(checkFn).catch(() => false);
    if (ready) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
