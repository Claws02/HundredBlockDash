// A graphics card that draws nothing, for the page tests (page.mjs): enough of WebGL 2 for three.js to start and run. (From Snarlwood's qa/fakegl.mjs.)
export function flatGL() {
    const own = {
        getContextAttributes: () => ({ alpha: true, antialias: true, depth: true, stencil: false }), isContextLost: () => false, getExtension: k => (/lose_context/i.test(k) ? { loseContext() {}, restoreContext() {} } : /anisotropic|debug_renderer|float|half|draw_buffers|multi|provoking|parallel/i.test(k) ? null : {}), getSupportedExtensions: () => [],
        getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }), getParameter: k => (k === 7938 ? 'WebGL 2.0' : k === 35724 ? 'WebGL GLSL ES 3.00' : k === 3088 || k === 2978 ? new Int32Array([0, 0, 393, 852]) : k === 36347 || k === 36348 || k === 36349 ? 1024 : k === 36183 ? 4 : k === 34930 || k === 35660 || k === 35661 ? 16 : 4096),
        getShaderParameter: () => true, getProgramParameter: (p, k) => (k === 35718 || k === 35721 || k === 35382 ? 0 : true), getShaderInfoLog: () => '', getProgramInfoLog: () => '', getError: () => 0, checkFramebufferStatus: () => 36053, getUniformBlockIndex: () => 0, getUniformLocation: () => ({}), getAttribLocation: () => 0,
    };
    const K = { VERSION: 7938, SHADING_LANGUAGE_VERSION: 35724, SCISSOR_BOX: 3088, VIEWPORT: 2978, ACTIVE_UNIFORMS: 35718, ACTIVE_ATTRIBUTES: 35721, FRAMEBUFFER_COMPLETE: 36053, MAX_VERTEX_UNIFORM_VECTORS: 36347, MAX_VARYING_VECTORS: 36348, MAX_FRAGMENT_UNIFORM_VECTORS: 36349, MAX_SAMPLES: 36183, MAX_TEXTURE_IMAGE_UNITS: 34930, MAX_VERTEX_TEXTURE_IMAGE_UNITS: 35660, MAX_COMBINED_TEXTURE_IMAGE_UNITS: 35661 }; let id = 1e5;
    return new Proxy(own, { get: (t, k) => { if (k in t) return t[k]; if (typeof k !== 'string') return undefined; if (/^[A-Z0-9_]+$/.test(k)) return (t[k] = K[k] ?? id++); return (t[k] = /^create/.test(k) ? () => ({}) : () => null); } });
}
