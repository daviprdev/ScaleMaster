/**
 * Digitação por CDP (Input.dispatchKeyEvent), 60-140 ms por caractere.
 * Nunca usa page.keyboard.type: o AdsPower tem fingerprint que intercepta.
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
