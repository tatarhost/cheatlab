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
