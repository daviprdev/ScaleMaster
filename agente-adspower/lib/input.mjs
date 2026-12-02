/**
 * Input helpers para Puppeteer conectado ao AdsPower.
 *
 * - humanType: CDP keystroke char-by-char (60-140ms), simula digitação humana
 * - safeType: set value via React _valueTracker (fallback quando humanType não preenche)
 * - clickCenter: clique no centro do bounding box
 * - enableFocusEmulation: CDP Emulation.setFocusEmulationEnabled — cliques funcionam com janela em background
 * - dismissCookieConsent: fecha banner de cookies do Instagram
 */
import { randomInt } from "crypto";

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
    await new Promise((r) => setTimeout(r, randomInt(60, 141)));
  }
  await client.detach();
}

export async function safeType(page, selector, text) {
  await page.evaluate((sel, val) => {
    const inp = document.querySelector(sel);
    if (!inp) return;
    inp.focus();
    const proto = Object.getPrototypeOf(inp);
    const setter = Object.getOwnPropertyDescriptor(proto, "value");
    const last = inp.value;
    if (setter && setter.set) setter.set.call(inp, val);
    else inp.value = val;
    if (inp._valueTracker) inp._valueTracker.setValue(last);
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
  }, selector, text);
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
