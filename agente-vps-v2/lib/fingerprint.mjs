export function gerarScriptFingerprint(fp) {
  return `
(() => {
  const fp = ${JSON.stringify(fp)};

  Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => fp.hardwareConcurrency });
  Object.defineProperty(navigator, 'deviceMemory', { get: () => fp.deviceMemory });
  Object.defineProperty(navigator, 'platform', { get: () => fp.platform });
  Object.defineProperty(navigator, 'maxTouchPoints', { get: () => fp.maxTouchPoints });
  Object.defineProperty(navigator, 'languages', { get: () => fp.languages });

  const origGetParameter = WebGLRenderingContext.prototype.getParameter;
  WebGLRenderingContext.prototype.getParameter = function(param) {
    if (param === 0x9245) return fp.webglVendor;
    if (param === 0x9246) return fp.webglRenderer;
    return origGetParameter.call(this, param);
  };

  const origGetParameter2 = WebGL2RenderingContext.prototype.getParameter;
  WebGL2RenderingContext.prototype.getParameter = function(param) {
    if (param === 0x9245) return fp.webglVendor;
    if (param === 0x9246) return fp.webglRenderer;
    return origGetParameter2.call(this, param);
  };

  Object.defineProperty(screen, 'width', { get: () => fp.viewport.width });
  Object.defineProperty(screen, 'height', { get: () => fp.viewport.height });
  Object.defineProperty(screen, 'availWidth', { get: () => fp.viewport.width });
  Object.defineProperty(screen, 'availHeight', { get: () => fp.viewport.height - 40 });

  Object.defineProperty(navigator, 'webdriver', { get: () => false });

  const origQuery = window.navigator.permissions?.query;
  if (origQuery) {
    window.navigator.permissions.query = (params) =>
      params.name === 'notifications'
        ? Promise.resolve({ state: Notification.permission })
        : origQuery.call(window.navigator.permissions, params);
  }

  delete window.cdc_adoQpoasnfa76pfcZLmcfl_Array;
  delete window.cdc_adoQpoasnfa76pfcZLmcfl_Promise;
  delete window.cdc_adoQpoasnfa76pfcZLmcfl_Symbol;
})();
`;
}
