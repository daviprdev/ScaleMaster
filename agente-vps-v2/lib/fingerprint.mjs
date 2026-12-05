export function gerarScriptFingerprint(fp) {
  return `
(() => {
  const fp = ${JSON.stringify(fp)};

  // ── Navigator ────────────────────────────────────────────────
  Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => fp.hardwareConcurrency });
  Object.defineProperty(navigator, 'deviceMemory', { get: () => fp.deviceMemory });
  Object.defineProperty(navigator, 'platform', { get: () => fp.platform });
  Object.defineProperty(navigator, 'maxTouchPoints', { get: () => fp.maxTouchPoints });
  Object.defineProperty(navigator, 'languages', { get: () => fp.languages });
  Object.defineProperty(navigator, 'webdriver', { get: () => false });

  if (fp.userAgent) {
    Object.defineProperty(navigator, 'userAgent', { get: () => fp.userAgent });
  }

  // ── WebGL ────────────────────────────────────────────────────
  const patchGL = (proto) => {
    const orig = proto.getParameter;
    proto.getParameter = function(param) {
      if (param === 0x9245) return fp.webglVendor;
      if (param === 0x9246) return fp.webglRenderer;
      return orig.call(this, param);
    };
    const origExt = proto.getExtension;
    proto.getExtension = function(name) {
      const ext = origExt.call(this, name);
      if (name === 'WEBGL_debug_renderer_info') return ext;
      return ext;
    };
  };
  if (typeof WebGLRenderingContext !== 'undefined') patchGL(WebGLRenderingContext.prototype);
  if (typeof WebGL2RenderingContext !== 'undefined') patchGL(WebGL2RenderingContext.prototype);

  // ── Screen ───────────────────────────────────────────────────
  Object.defineProperty(screen, 'width', { get: () => fp.viewport.width });
  Object.defineProperty(screen, 'height', { get: () => fp.viewport.height });
  Object.defineProperty(screen, 'availWidth', { get: () => fp.viewport.width });
  Object.defineProperty(screen, 'availHeight', { get: () => fp.viewport.height - 40 });
  Object.defineProperty(screen, 'colorDepth', { get: () => 24 });
  Object.defineProperty(screen, 'pixelDepth', { get: () => 24 });

  // ── Canvas noise (seeded) ────────────────────────────────────
  if (fp.canvasSeed) {
    let si = 0;
    const seedBytes = [];
    for (let i = 0; i < fp.canvasSeed.length; i += 2) {
      seedBytes.push(parseInt(fp.canvasSeed.substr(i, 2), 16));
    }
    const nextByte = () => seedBytes[si++ % seedBytes.length];

    const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function(type) {
      try {
        const ctx = this.getContext('2d');
        if (ctx && this.width > 0 && this.height > 0) {
          const img = ctx.getImageData(0, 0, Math.min(this.width, 16), 1);
          for (let i = 0; i < img.data.length; i += 4) {
            img.data[i] = (img.data[i] + nextByte()) & 0xff;
          }
          ctx.putImageData(img, 0, 0);
        }
      } catch {}
      return origToDataURL.call(this, type);
    };

    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function(cb, type, quality) {
      try {
        const ctx = this.getContext('2d');
        if (ctx && this.width > 0 && this.height > 0) {
          const img = ctx.getImageData(0, 0, Math.min(this.width, 16), 1);
          for (let i = 0; i < img.data.length; i += 4) {
            img.data[i] = (img.data[i] + nextByte()) & 0xff;
          }
          ctx.putImageData(img, 0, 0);
        }
      } catch {}
      return origToBlob.call(this, cb, type, quality);
    };
  }

  // ── AudioContext noise (seeded) ──────────────────────────────
  if (fp.audioSeed) {
    const audioNoise = parseInt(fp.audioSeed.slice(0, 8), 16) / 0xffffffff * 0.0001;
    const OrigAC = window.AudioContext || window.webkitAudioContext;
    if (OrigAC) {
      const origCreateOsc = OrigAC.prototype.createOscillator;
      OrigAC.prototype.createOscillator = function() {
        const osc = origCreateOsc.call(this);
        const origConnect = osc.connect.bind(osc);
        osc.connect = (dest) => {
          if (dest instanceof AnalyserNode) {
            const gain = this.createGain();
            gain.gain.value = 1 + audioNoise;
            origConnect(gain);
            gain.connect(dest);
            return dest;
          }
          return origConnect(dest);
        };
        return osc;
      };
    }
  }

  // ── Fonts ────────────────────────────────────────────────────
  if (fp.fonts && fp.fonts.length > 0) {
    const allowedFonts = new Set(fp.fonts.map(f => f.toLowerCase()));
    if (document.fonts && document.fonts.check) {
      const origCheck = document.fonts.check.bind(document.fonts);
      document.fonts.check = (font, text) => {
        const fam = font.replace(/^[\\d.]+[a-z]+\\s+/i, '').replace(/["']/g, '').trim().toLowerCase();
        if (allowedFonts.has(fam) || ['serif', 'sans-serif', 'monospace'].includes(fam)) {
          return origCheck(font, text);
        }
        return false;
      };
    }
  }

  // ── Plugins ──────────────────────────────────────────────────
  Object.defineProperty(navigator, 'plugins', {
    get: () => {
      const list = [
        { name: 'Chrome PDF Plugin', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
        { name: 'Chrome PDF Viewer', filename: 'mhjfbmdgcfjbbpaeojofohoefgiehjai', description: '' },
        { name: 'Native Client', filename: 'internal-nacl-plugin', description: '' },
      ];
      list.length = 3;
      list.item = (i) => list[i];
      list.namedItem = (n) => list.find(p => p.name === n) || null;
      list.refresh = () => {};
      return list;
    },
  });

  // ── Permissions ──────────────────────────────────────────────
  const origQuery = window.navigator.permissions?.query;
  if (origQuery) {
    window.navigator.permissions.query = (params) =>
      params.name === 'notifications'
        ? Promise.resolve({ state: Notification.permission })
        : origQuery.call(window.navigator.permissions, params);
  }

  // ── Chrome automation artifacts ──────────────────────────────
  delete window.cdc_adoQpoasnfa76pfcZLmcfl_Array;
  delete window.cdc_adoQpoasnfa76pfcZLmcfl_Promise;
  delete window.cdc_adoQpoasnfa76pfcZLmcfl_Symbol;
})();
`;
}
