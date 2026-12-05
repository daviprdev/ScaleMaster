/**
 * Gera o script de injeção de fingerprint para addInitScript.
 * Ruído de canvas e áudio determinístico por perfil (semente fixa).
 */
export function gerarScriptFingerprint(fp) {
  return `
(function() {
  // ── PRNG determinístico (mulberry32) ─────────────────────────
  function mulberry32(seed) {
    return function() {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  const canvasRng = mulberry32(${fp.canvasSeed});
  const audioRng = mulberry32(${fp.audioSeed});

  // ── navigator.webdriver ──────────────────────────────────────
  Object.defineProperty(navigator, "webdriver", {
    get: () => false, configurable: true,
  });

  // ── hardwareConcurrency ──────────────────────────────────────
  Object.defineProperty(navigator, "hardwareConcurrency", {
    get: () => ${fp.hardwareConcurrency}, configurable: true,
  });

  // ── deviceMemory ─────────────────────────────────────────────
  Object.defineProperty(navigator, "deviceMemory", {
    get: () => ${fp.deviceMemory}, configurable: true,
  });

  // ── plugins ──────────────────────────────────────────────────
  const fakePlugins = ${JSON.stringify(fp.plugins)};
  const pluginArray = fakePlugins.map(p => {
    const pl = { name: p.name, filename: p.filename, description: p.description, length: 1 };
    pl[0] = { type: "application/pdf", suffixes: "pdf", description: p.description };
    return pl;
  });
  Object.defineProperty(navigator, "plugins", {
    get: () => {
      const arr = pluginArray;
      arr.item = (i) => arr[i];
      arr.namedItem = (n) => arr.find(p => p.name === n);
      arr.refresh = () => {};
      return arr;
    },
    configurable: true,
  });

  // ── WebGL vendor/renderer ────────────────────────────────────
  const webglVendor = ${JSON.stringify(fp.webglVendor)};
  const webglRenderer = ${JSON.stringify(fp.webglRenderer)};

  const origGetParam = WebGLRenderingContext.prototype.getParameter;
  WebGLRenderingContext.prototype.getParameter = function(param) {
    if (param === 0x9245) return webglVendor;   // UNMASKED_VENDOR_WEBGL
    if (param === 0x9246) return webglRenderer;  // UNMASKED_RENDERER_WEBGL
    return origGetParam.call(this, param);
  };

  if (typeof WebGL2RenderingContext !== "undefined") {
    const origGetParam2 = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function(param) {
      if (param === 0x9245) return webglVendor;
      if (param === 0x9246) return webglRenderer;
      return origGetParam2.call(this, param);
    };
  }

  // ── Canvas noise (determinístico) ────────────────────────────
  const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
  const origToBlob = HTMLCanvasElement.prototype.toBlob;
  const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;

  function noisePixels(imageData) {
    const data = imageData.data;
    for (let i = 0; i < data.length; i += 4) {
      const noise = (canvasRng() * 2 - 1) * 1.5;
      data[i] = Math.max(0, Math.min(255, data[i] + noise));
      data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + noise));
      data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + noise));
    }
    return imageData;
  }

  CanvasRenderingContext2D.prototype.getImageData = function(...args) {
    const imageData = origGetImageData.apply(this, args);
    return noisePixels(imageData);
  };

  HTMLCanvasElement.prototype.toDataURL = function(...args) {
    const ctx = this.getContext("2d");
    if (ctx) {
      try {
        const imgData = origGetImageData.call(ctx, 0, 0, this.width, this.height);
        noisePixels(imgData);
        ctx.putImageData(imgData, 0, 0);
      } catch {}
    }
    return origToDataURL.apply(this, args);
  };

  HTMLCanvasElement.prototype.toBlob = function(cb, ...args) {
    const ctx = this.getContext("2d");
    if (ctx) {
      try {
        const imgData = origGetImageData.call(ctx, 0, 0, this.width, this.height);
        noisePixels(imgData);
        ctx.putImageData(imgData, 0, 0);
      } catch {}
    }
    return origToBlob.call(this, cb, ...args);
  };

  // ── Audio noise (determinístico) ─────────────────────────────
  if (typeof OfflineAudioContext !== "undefined") {
    const origCopyFrom = AudioBuffer.prototype.copyFromChannel;
    const origGetData = AudioBuffer.prototype.getChannelData;

    AudioBuffer.prototype.getChannelData = function(ch) {
      const data = origGetData.call(this, ch);
      for (let i = 0; i < data.length; i++) {
        data[i] += (audioRng() * 2 - 1) * 0.0001;
      }
      return data;
    };

    AudioBuffer.prototype.copyFromChannel = function(dest, ch, start) {
      origCopyFrom.call(this, dest, ch, start);
      for (let i = 0; i < dest.length; i++) {
        dest[i] += (audioRng() * 2 - 1) * 0.0001;
      }
    };
  }

  // ── Notification permission denied ───────────────────────────
  const origQuery = Notification.requestPermission;
  Notification.requestPermission = async () => "denied";
  if (navigator.permissions) {
    const origPermQuery = navigator.permissions.query;
    navigator.permissions.query = async function(desc) {
      if (desc.name === "notifications") {
        return { state: "denied", onchange: null };
      }
      return origPermQuery.call(this, desc);
    };
  }

  // ── chrome.runtime ───────────────────────────────────────────
  if (!window.chrome) window.chrome = {};
  if (!window.chrome.runtime) {
    window.chrome.runtime = {
      connect: () => {},
      sendMessage: () => {},
      id: undefined,
    };
  }

})();
`;
}
