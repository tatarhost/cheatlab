/* CHEATLAB Liquid Glass: lightweight WebGL metaball/refraction background.
   No external rendering library is loaded; the original GLSL idea is adapted
   to remain behind the real CHEATLAB interface. */
(() => {
  const root = document.documentElement;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let canvas = null;
  let gl = null;
  let program = null;
  let raf = 0;
  let active = false;
  let lastTime = 0;
  let elapsed = 0;
  let pointerStrength = 0;
  let pointer = { x: 0.5, y: 0.5 };
  let locations = null;
  let buffer = null;

  const vertexSource = `
    attribute vec2 aPosition;
    void main() { gl_Position = vec4(aPosition, 0.0, 1.0); }
  `;

  const fragmentSource = `
    precision highp float;
    uniform vec2 uResolution;
    uniform vec2 uPointer;
    uniform float uTime;
    uniform float uPointerStrength;
    uniform float uLight;

    float smin(float a, float b, float k) {
      float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
      return mix(b, a, h) - k * h * (1.0 - h);
    }

    float sceneDistance(vec2 p) {
      float t = uTime;
      vec2 a = vec2(-0.42 + sin(t * 0.27) * 0.16, 0.18 + cos(t * 0.22) * 0.13);
      vec2 b = vec2( 0.38 + cos(t * 0.23 + 1.8) * 0.15, -0.12 + sin(t * 0.31) * 0.17);
      vec2 c = vec2(-0.08 + sin(t * 0.19 + 2.2) * 0.27, -0.36 + cos(t * 0.25) * 0.10);
      vec2 e = vec2( 0.12 + cos(t * 0.21 + 2.4) * 0.26,  0.34 + sin(t * 0.28) * 0.11);
      float d = length(p - a) - 0.19;
      d = smin(d, length(p - b) - 0.17, 0.16);
      d = smin(d, length(p - c) - 0.135, 0.15);
      d = smin(d, length(p - e) - 0.13, 0.15);
      if (uPointerStrength > 0.005) {
        vec2 m = vec2((uPointer.x - 0.5) * (uResolution.x / uResolution.y), (0.5 - uPointer.y));
        d = smin(d, length(p - m) - (0.105 * uPointerStrength), 0.13);
      }
      return d;
    }

    vec3 backgroundColor(vec2 uv) {
      if (uLight > 0.5) {
        vec3 base = mix(vec3(0.96, 0.97, 0.99), vec3(0.84, 0.88, 0.95), smoothstep(0.0, 1.0, uv.y));
        float blue = exp(-length(uv - vec2(0.17, 0.19)) * 3.4);
        float violet = exp(-length(uv - vec2(0.83, 0.25)) * 3.2);
        float cyan = exp(-length(uv - vec2(0.53, 0.91)) * 3.0);
        return base + vec3(0.035, 0.10, 0.16) * blue + vec3(0.10, 0.055, 0.13) * violet + vec3(0.025, 0.12, 0.13) * cyan;
      }
      vec3 base = mix(vec3(0.018, 0.024, 0.040), vec3(0.035, 0.043, 0.072), smoothstep(0.0, 1.0, uv.y));
      float blue = exp(-length(uv - vec2(0.17, 0.18)) * 3.1);
      float violet = exp(-length(uv - vec2(0.84, 0.24)) * 3.0);
      float cyan = exp(-length(uv - vec2(0.48, 0.88)) * 2.7);
      return base + vec3(0.025, 0.085, 0.14) * blue + vec3(0.115, 0.035, 0.13) * violet + vec3(0.018, 0.105, 0.11) * cyan;
    }

    void main() {
      vec2 uv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
      float aspect = uResolution.x / max(uResolution.y, 1.0);
      vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
      float d = sceneDistance(p);
      float inside = 1.0 - smoothstep(-0.025, 0.018, d);

      vec2 eps = vec2(0.0025, 0.0);
      float dx = sceneDistance(p + eps.xy) - sceneDistance(p - eps.xy);
      float dy = sceneDistance(p + eps.yx) - sceneDistance(p - eps.yx);
      vec2 normal = normalize(vec2(dx, dy) + vec2(0.00001));
      vec2 warpedUv = clamp(uv - normal * inside * 0.032, 0.001, 0.999);

      vec3 base = backgroundColor(uv);
      vec3 refracted = backgroundColor(warpedUv);
      float gx = abs(fract(warpedUv.x * 44.0) - 0.5);
      float gy = abs(fract(warpedUv.y * 44.0) - 0.5);
      float gridLine = 1.0 - smoothstep(0.0, 0.018, min(gx, gy));
      vec3 gridColor = uLight > 0.5 ? vec3(0.28, 0.36, 0.48) : vec3(0.47, 0.62, 0.82);
      refracted += gridColor * gridLine * 0.075;

      float rim = exp(-abs(d) * 68.0);
      float shadow = exp(-max(d, 0.0) * 20.0);
      vec3 tint = uLight > 0.5 ? vec3(0.98, 0.99, 1.0) : vec3(0.80, 0.89, 1.0);
      vec3 color = mix(base, refracted, inside * 0.82);
      color = mix(color, tint, inside * 0.09);
      color += rim * (uLight > 0.5 ? vec3(0.13, 0.18, 0.23) : vec3(0.12, 0.24, 0.39)) * 0.72;
      color -= shadow * (1.0 - inside) * 0.012;
      gl_FragColor = vec4(color, 1.0);
    }
  `;

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const error = gl.getShaderInfoLog(shader) || 'GLSL compilation failed';
      gl.deleteShader(shader);
      throw new Error(error);
    }
    return shader;
  }

  function createRenderer() {
    canvas = document.createElement('canvas');
    canvas.id = 'cl-liquid-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.setAttribute('role', 'presentation');
    document.body.prepend(canvas);
    gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
    if (!gl) return false;
    try {
      const vertex = compile(gl.VERTEX_SHADER, vertexSource);
      const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
      program = gl.createProgram();
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'WebGL program link failed');
      gl.useProgram(program);

      buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const position = gl.getAttribLocation(program, 'aPosition');
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

      locations = {
        resolution: gl.getUniformLocation(program, 'uResolution'),
        pointer: gl.getUniformLocation(program, 'uPointer'),
        time: gl.getUniformLocation(program, 'uTime'),
        pointerStrength: gl.getUniformLocation(program, 'uPointerStrength'),
        light: gl.getUniformLocation(program, 'uLight')
      };
      resize();
      return true;
    } catch (error) {
      console.warn('[CHEATLAB Liquid Glass] WebGL disabled:', error);
      return false;
    }
  }

  function resize() {
    if (!canvas || !gl) return;
    const ratio = Math.min(window.devicePixelRatio || 1, window.innerWidth < 700 ? 1.15 : 1.45);
    const width = Math.max(1, Math.floor(window.innerWidth * ratio));
    const height = Math.max(1, Math.floor(window.innerHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
  }

  function draw(now) {
    raf = 0;
    if (!active || document.hidden || !gl || !program) return;
    const delta = lastTime ? Math.min((now - lastTime) / 1000, 0.05) : 0;
    lastTime = now;
    if (!reducedMotion.matches) elapsed += delta;
    pointerStrength = reducedMotion.matches ? 0 : Math.max(0, pointerStrength - delta * 0.1);

    gl.useProgram(program);
    gl.uniform2f(locations.resolution, canvas.width, canvas.height);
    gl.uniform2f(locations.pointer, pointer.x, pointer.y);
    gl.uniform1f(locations.time, elapsed);
    gl.uniform1f(locations.pointerStrength, pointerStrength);
    gl.uniform1f(locations.light, root.dataset.theme === 'light' ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (!reducedMotion.matches) raf = requestAnimationFrame(draw);
  }

  function start() {
    active = true;
    if (!canvas && !createRenderer()) {
      root.classList.add('cl-liquid-no-webgl');
      if (canvas) canvas.hidden = true;
      return;
    }
    if (canvas) canvas.hidden = false;
    resize();
    lastTime = 0;
    if (!raf) raf = requestAnimationFrame(draw);
    else if (reducedMotion.matches) draw(performance.now());
  }

  function stop() {
    active = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    lastTime = 0;
    if (canvas) canvas.hidden = true;
  }

  function sync() {
    if (root.dataset.visualStyle === 'liquid') start();
    else stop();
  }

  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('pointermove', (event) => {
    if (reducedMotion.matches) return;
    pointer.x = event.clientX / Math.max(1, window.innerWidth);
    pointer.y = event.clientY / Math.max(1, window.innerHeight);
    pointerStrength = 1;
  }, { passive: true });
  window.addEventListener('cheatlab:visual-style-change', sync);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else sync();
  });
  reducedMotion.addEventListener?.('change', sync);
  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-visual-style', 'data-theme'] });
  sync();
})();


/* CHEATLAB Liquid Glass module bridge.
   This extends the existing WebGL background renderer instead of installing a
   second theme engine. The app's existing data-visual-style/localStorage keys
   remain the source of truth. */
(() => {
  "use strict";

  const root = document.documentElement;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
  const PRESERVE = [
    "pre", "code", "svg", "path", "img", "picture", "video", "canvas", "iframe",
    "input[type='color']", "input[type='checkbox']", "input[type='radio']",
    "button", "a", "[data-lg-preserve]", ".brand-logo", ".brand-bitmap", ".avatar",
    ".jp-model-tile", ".jp-brand-icon", ".jp-company-logo", ".jp-company-logo-image",
    ".jp-prompt-text", ".ph-provider-mark", ".ph-beta-mark"
  ].join(",");

  let observer = null;
  let scanTimer = 0;
  let pointerFrame = 0;
  let lastPointer = null;

  function isActive() {
    return root.dataset.visualStyle === "liquid";
  }

  function motionIsOff() {
    let storedOff = false;
    try { storedOff = localStorage.getItem("cheatlab.motion") === "off"; } catch (_) {}
    return reducedMotion.matches || storedOff || root.dataset.lgMotion === "off";
  }

  function setMotionAttribute() {
    root.dataset.lgMotion = motionIsOff() ? "off" : "on";
  }

  function parseColor(value) {
    if (!value) return null;
    const rgb = value.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i);
    if (rgb) {
      return {
        r: Number(rgb[1]),
        g: Number(rgb[2]),
        b: Number(rgb[3]),
        a: rgb[4] === undefined ? 1 : Number(rgb[4])
      };
    }
    const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hex) {
      const raw = hex[1].length === 3 ? hex[1].split("").map(c => c + c).join("") : hex[1];
      return {
        r: parseInt(raw.slice(0, 2), 16),
        g: parseInt(raw.slice(2, 4), 16),
        b: parseInt(raw.slice(4, 6), 16),
        a: 1
      };
    }
    return null;
  }

  function isOpaqueDark(value) {
    const c = parseColor(value);
    if (!c || c.a < 0.88) return false;
    const luminance = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    return luminance <= 36;
  }

  function surfaceKind(el, rect) {
    const tag = el.tagName.toLowerCase();
    const cls = typeof el.className === "string" ? el.className.toLowerCase() : "";
    const role = el.getAttribute("role") || "";
    if (tag === "dialog" || role === "dialog" || /modal|sheet|popover|dropdown|dialog/.test(cls)) return "modal";
    if (tag === "aside" || /sidebar|prompt-hub|drawer/.test(cls)) return "sidebar";
    if (/hero|banner/.test(cls) || (rect.width >= Math.min(600, window.innerWidth * 0.72) && rect.height >= 120 && rect.height <= 430)) return "hero";
    if (tag === "article" || /card|prompt|post|tile|item/.test(cls)) return "card";
    return "panel";
  }

  function scan(rootNode = document) {
    if (!isActive() || !document.body) return;
    const selector = "section, article, aside, main > div, .view > div, div, form, dialog, [role='dialog'], header, nav";
    const candidates = [];
    if (rootNode instanceof Element && rootNode.matches(selector)) candidates.push(rootNode);
    if (rootNode.querySelectorAll) candidates.push(...rootNode.querySelectorAll(selector));

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    for (const el of candidates) {
      if (!el.isConnected || el === document.body || el === root) continue;
      if (el.hasAttribute("data-lg-surface")) continue;
      if (el.matches(PRESERVE) || el.closest(PRESERVE)) continue;
      if (el.closest("pre, code, svg, [data-lg-preserve]")) continue;
      if (el.closest(".jp-model-tile, .jp-brand-icon, .jp-company-logo, .jp-prompt-text")) continue;

      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) < 0.08) continue;
      if (!isOpaqueDark(style.backgroundColor)) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < 96 || rect.height < 40) continue;
      if (rect.width >= viewportWidth * 0.985 && rect.height >= viewportHeight * 0.96) continue;
      if (el.matches(".app, .main, .view, .rail, .topbar, .mobile-floating-nav")) continue;

      el.setAttribute("data-lg-surface", surfaceKind(el, rect));
      el.setAttribute("data-lg-runtime-surface", "1");
    }
  }

  function clearRuntimeSurfaces() {
    document.querySelectorAll('[data-lg-runtime-surface="1"]').forEach(el => {
      el.removeAttribute("data-lg-runtime-surface");
      el.removeAttribute("data-lg-surface");
    });
  }

  function scheduleScan() {
    if (!isActive() || scanTimer) return;
    scanTimer = window.setTimeout(() => {
      scanTimer = 0;
      scan();
    }, 160);
  }

  function stopObserver() {
    if (observer) observer.disconnect();
    observer = null;
    if (scanTimer) window.clearTimeout(scanTimer);
    scanTimer = 0;
  }

  function startObserver() {
    if (observer || !document.body) return;
    observer = new MutationObserver(scheduleScan);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "hidden", "open"]
    });
  }

  function sync() {
    setMotionAttribute();
    if (isActive()) {
      startObserver();
      scan();
    } else {
      stopObserver();
      clearRuntimeSurfaces();
    }
  }

  function setTheme(theme) {
    const next = theme === "liquid" || theme === "liquid-glass" ? "liquid" : "classic";
    root.dataset.visualStyle = next;
    try { localStorage.setItem("cheatlab.visualStyle", next); } catch (_) {}
    window.dispatchEvent(new CustomEvent("cheatlab:visual-style-change", { detail: { style: next } }));
    sync();
  }

  function setMotion(enabled) {
    try { localStorage.setItem("cheatlab.motion", enabled ? "on" : "off"); } catch (_) {}
    root.dataset.lgMotion = enabled && !reducedMotion.matches ? "on" : "off";
    window.dispatchEvent(new CustomEvent("cheatlab:settings-change"));
    scheduleScan();
  }

  if (finePointer.matches) {
    document.addEventListener("pointermove", event => {
      if (!isActive() || motionIsOff()) return;
      const target = event.target instanceof Element ? event.target.closest("[data-lg-surface]") : null;
      if (!target) return;
      lastPointer = { target, x: event.clientX, y: event.clientY };
      if (pointerFrame) return;
      pointerFrame = requestAnimationFrame(() => {
        pointerFrame = 0;
        if (!lastPointer || !lastPointer.target.isConnected) return;
        const rect = lastPointer.target.getBoundingClientRect();
        lastPointer.target.style.setProperty("--lg-mx", (lastPointer.x - rect.left).toFixed(1) + "px");
        lastPointer.target.style.setProperty("--lg-my", (lastPointer.y - rect.top).toFixed(1) + "px");
      });
    }, { passive: true });
  }

  window.addEventListener("cheatlab:visual-style-change", sync);
  window.addEventListener("cheatlab:settings-change", setMotionAttribute);
  window.addEventListener("resize", scheduleScan, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopObserver();
    else sync();
  });
  reducedMotion.addEventListener?.("change", sync);
  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ["data-visual-style", "data-theme"] });
  window.addEventListener("storage", event => {
    if (event.key === "cheatlab.visualStyle" || event.key === "cheatlab.motion") sync();
  });

  window.CheatlabGlass = {
    setTheme,
    setMotion,
    rescan: () => scan(),
    isActive
  };

  sync();
})();


/* CHEATLAB Liquid Glass module bridge.
   This extends the existing WebGL background renderer instead of installing a
   second theme engine. The app's existing data-visual-style/localStorage keys
   remain the source of truth. */
(() => {
  "use strict";

  const root = document.documentElement;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
  const PRESERVE = [
    "pre", "code", "svg", "path", "img", "picture", "video", "canvas", "iframe",
    "input[type='color']", "input[type='checkbox']", "input[type='radio']",
    "button", "a", "[data-lg-preserve]", ".brand-logo", ".brand-bitmap", ".avatar",
    ".jp-model-tile", ".jp-brand-icon", ".jp-company-logo", ".jp-company-logo-image",
    ".jp-prompt-text", ".ph-provider-mark", ".ph-beta-mark"
  ].join(",");

  let observer = null;
  let scanTimer = 0;
  let pointerFrame = 0;
  let lastPointer = null;

  function isActive() {
    return root.dataset.visualStyle === "liquid";
  }

  function motionIsOff() {
    let storedOff = false;
    try { storedOff = localStorage.getItem("cheatlab.motion") === "off"; } catch (_) {}
    return reducedMotion.matches || storedOff || root.dataset.lgMotion === "off";
  }

  function setMotionAttribute() {
    root.dataset.lgMotion = motionIsOff() ? "off" : "on";
  }

  function parseColor(value) {
    if (!value) return null;
    const rgb = value.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i);
    if (rgb) {
      return {
        r: Number(rgb[1]),
        g: Number(rgb[2]),
        b: Number(rgb[3]),
        a: rgb[4] === undefined ? 1 : Number(rgb[4])
      };
    }
    const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hex) {
      const raw = hex[1].length === 3 ? hex[1].split("").map(c => c + c).join("") : hex[1];
      return {
        r: parseInt(raw.slice(0, 2), 16),
        g: parseInt(raw.slice(2, 4), 16),
        b: parseInt(raw.slice(4, 6), 16),
        a: 1
      };
    }
    return null;
  }

  function isOpaqueDark(value) {
    const c = parseColor(value);
    if (!c || c.a < 0.88) return false;
    const luminance = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    return luminance <= 36;
  }

  function surfaceKind(el, rect) {
    const tag = el.tagName.toLowerCase();
    const cls = typeof el.className === "string" ? el.className.toLowerCase() : "";
    const role = el.getAttribute("role") || "";
    if (tag === "dialog" || role === "dialog" || /modal|sheet|popover|dropdown|dialog/.test(cls)) return "modal";
    if (tag === "aside" || /sidebar|prompt-hub|drawer/.test(cls)) return "sidebar";
    if (/hero|banner/.test(cls) || (rect.width >= Math.min(600, window.innerWidth * 0.72) && rect.height >= 120 && rect.height <= 430)) return "hero";
    if (tag === "article" || /card|prompt|post|tile|item/.test(cls)) return "card";
    return "panel";
  }

  function scan(rootNode = document) {
    if (!isActive() || !document.body) return;
    const selector = "section, article, aside, main > div, .view > div, div, form, dialog, [role='dialog'], header, nav";
    const candidates = [];
    if (rootNode instanceof Element && rootNode.matches(selector)) candidates.push(rootNode);
    if (rootNode.querySelectorAll) candidates.push(...rootNode.querySelectorAll(selector));

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    for (const el of candidates) {
      if (!el.isConnected || el === document.body || el === root) continue;
      if (el.hasAttribute("data-lg-surface")) continue;
      if (el.matches(PRESERVE) || el.closest(PRESERVE)) continue;
      if (el.closest("pre, code, svg, [data-lg-preserve]")) continue;
      if (el.closest(".jp-model-tile, .jp-brand-icon, .jp-company-logo, .jp-prompt-text")) continue;

      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) < 0.08) continue;
      if (!isOpaqueDark(style.backgroundColor)) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < 96 || rect.height < 40) continue;
      if (rect.width >= viewportWidth * 0.985 && rect.height >= viewportHeight * 0.96) continue;
      if (el.matches(".app, .main, .view, .rail, .topbar, .mobile-floating-nav")) continue;

      el.setAttribute("data-lg-surface", surfaceKind(el, rect));
      el.setAttribute("data-lg-runtime-surface", "1");
    }
  }

  function clearRuntimeSurfaces() {
    document.querySelectorAll('[data-lg-runtime-surface="1"]').forEach(el => {
      el.removeAttribute("data-lg-runtime-surface");
      el.removeAttribute("data-lg-surface");
    });
  }

  function scheduleScan() {
    if (!isActive() || scanTimer) return;
    scanTimer = window.setTimeout(() => {
      scanTimer = 0;
      scan();
    }, 160);
  }

  function stopObserver() {
    if (observer) observer.disconnect();
    observer = null;
    if (scanTimer) window.clearTimeout(scanTimer);
    scanTimer = 0;
  }

  function startObserver() {
    if (observer || !document.body) return;
    observer = new MutationObserver(scheduleScan);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "hidden", "open"]
    });
  }

  function sync() {
    setMotionAttribute();
    if (isActive()) {
      startObserver();
      scan();
    } else {
      stopObserver();
      clearRuntimeSurfaces();
    }
  }

  function setTheme(theme) {
    const next = theme === "liquid" || theme === "liquid-glass" ? "liquid" : "classic";
    root.dataset.visualStyle = next;
    try { localStorage.setItem("cheatlab.visualStyle", next); } catch (_) {}
    window.dispatchEvent(new CustomEvent("cheatlab:visual-style-change", { detail: { style: next } }));
    sync();
  }

  function setMotion(enabled) {
    try { localStorage.setItem("cheatlab.motion", enabled ? "on" : "off"); } catch (_) {}
    root.dataset.lgMotion = enabled && !reducedMotion.matches ? "on" : "off";
    window.dispatchEvent(new CustomEvent("cheatlab:settings-change"));
    scheduleScan();
  }

  if (finePointer.matches) {
    document.addEventListener("pointermove", event => {
      if (!isActive() || motionIsOff()) return;
      const target = event.target instanceof Element ? event.target.closest("[data-lg-surface]") : null;
      if (!target) return;
      lastPointer = { target, x: event.clientX, y: event.clientY };
      if (pointerFrame) return;
      pointerFrame = requestAnimationFrame(() => {
        pointerFrame = 0;
        if (!lastPointer || !lastPointer.target.isConnected) return;
        const rect = lastPointer.target.getBoundingClientRect();
        lastPointer.target.style.setProperty("--lg-mx", (lastPointer.x - rect.left).toFixed(1) + "px");
        lastPointer.target.style.setProperty("--lg-my", (lastPointer.y - rect.top).toFixed(1) + "px");
      });
    }, { passive: true });
  }

  window.addEventListener("cheatlab:visual-style-change", sync);
  window.addEventListener("cheatlab:settings-change", setMotionAttribute);
  window.addEventListener("resize", scheduleScan, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopObserver();
    else sync();
  });
  reducedMotion.addEventListener?.("change", sync);
  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ["data-visual-style", "data-theme"] });
  window.addEventListener("storage", event => {
    if (event.key === "cheatlab.visualStyle" || event.key === "cheatlab.motion") sync();
  });

  window.CheatlabGlass = {
    setTheme,
    setMotion,
    rescan: () => scan(),
    isActive
  };

  sync();
})();
