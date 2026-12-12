const LiquidGlassEngine = (() => {
  const THEMES = [
    { name: 'ЛЁД',     bg: 0x030816, c1: 0x071a3d, c2: 0x0284c7, c3: 0xbae6fd, hex1: '#7dd3fc', hex2: '#a5b4fc' },
    { name: 'АМЕТИСТ', bg: 0x090416, c1: 0x220a45, c2: 0x9333ea, c3: 0xf5d0fe, hex1: '#e879f9', hex2: '#818cf8' },
    { name: 'АВРОРА',  bg: 0x020f0e, c1: 0x062925, c2: 0x10b981, c3: 0xa7f3d0, hex1: '#6ee7b7', hex2: '#38bdf8' },
    { name: 'ЯНТАРЬ',  bg: 0x110703, c1: 0x331605, c2: 0xea580c, c3: 0xfef08a, hex1: '#fde047', hex2: '#fb7185' }
  ];

  let renderer, scene, camera, bgRT, canvas;
  let uiGroup, hudGroup, waveMesh, particles;
  let curTheme = 0, activeStation = 0;
  let stationsZ = [0];
  let navWidgets = [], navLabels = [], logoWidget = null, fpsWidget = null, themeDrops = [];
  let interactiveMeshes = [], allGlassItems = [], animatedBlobs = [];
  let targetCamZ = 7.0, curCamZ = 7.0, pulsePower = 0;
  let hoveredMesh = null, isPaused = false, audioCtx = null;
  let lastT = performance.now(), fCnt = 0, fTimer = 0;

  const drawSize = new THREE.Vector2();
  const pointerNDC = new THREE.Vector2(0, 0);
  const raycaster = new THREE.Raycaster();
  const rtScale = 0.65; // Оптимизация FPS для буфера преломления

  const brandLogo = new Image();
  brandLogo.src = 'assets/logo.png';
  brandLogo.onload = () => {
    if (logoWidget && logoWidget.userData && logoWidget.userData.redraw) logoWidget.userData.redraw();
  };

  const sharedUniforms = {
    uTime: { value: 0 },
    uPulse: { value: 0 },
    uMouse: { value: new THREE.Vector2(0, 0) },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uBgTex: { value: null },
    uColor1: { value: new THREE.Color(THEMES[0].c1) },
    uColor2: { value: new THREE.Color(THEMES[0].c2) },
    uColor3: { value: new THREE.Color(THEMES[0].c3) },
    uDispersion: { value: 1.0 }
  };

  // --- Звук жидкого стекла (опционально) ---
  function playDropSound(freq = 620, dur = 0.08, vol = 0.045) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(freq, audioCtx.currentTime);
      o.frequency.exponentialRampToValueAtTime(freq * 1.45, audioCtx.currentTime + dur);
      g.gain.setValueAtTime(vol, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + dur + 0.01);
    } catch (e) {}
  }

  // --- Процедурная геометрия выпуклой 3D-линзы (без швов) ---
  function createLiquidLensGeo(w, h, thickness, squirclePow = 0.34, segs = 56, rings = 14) {
    const verts = [], uvs = [], sides = [], indices = [];
    function pushPt(x, y, z, side) {
      verts.push(x, y, z);
      uvs.push(x / w + 0.5, y / h + 0.5);
      sides.push(side);
    }
    pushPt(0, 0, thickness * 0.5, 1.0);
    pushPt(0, 0, -thickness * 0.5, -1.0);

    const fStartArr = [], bStartArr = [];
    for (let rIdx = 1; rIdx <= rings; rIdx++) {
      const r = rIdx / rings;
      const zMag = (thickness * 0.5) * Math.sqrt(Math.max(0, 1.0 - Math.pow(r, 3.2)));
      const isEq = (rIdx === rings);
      const fS = verts.length / 3;
      fStartArr.push(fS);

      for (let s = 0; s <= segs; s++) {
        const th = (s / segs) * Math.PI * 2;
        const c = Math.cos(th), sn = Math.sin(th);
        const sx = Math.sign(c) * Math.pow(Math.abs(c), squirclePow);
        const sy = Math.sign(sn) * Math.pow(Math.abs(sn), squirclePow);
        pushPt((w * 0.5) * r * sx, (h * 0.5) * r * sy, zMag, isEq ? 0.0 : 1.0);
      }
      if (!isEq) {
        const bS = verts.length / 3;
        bStartArr.push(bS);
        for (let s = 0; s <= segs; s++) {
          const th = (s / segs) * Math.PI * 2;
          const c = Math.cos(th), sn = Math.sin(th);
          const sx = Math.sign(c) * Math.pow(Math.abs(c), squirclePow);
          const sy = Math.sign(sn) * Math.pow(Math.abs(sn), squirclePow);
          pushPt((w * 0.5) * r * sx, (h * 0.5) * r * sy, -zMag, -1.0);
        }
      } else {
        bStartArr.push(fS);
      }
    }

    for (let s = 0; s < segs; s++) {
      indices.push(0, fStartArr[0] + s, fStartArr[0] + s + 1);
      indices.push(1, bStartArr[0] + s + 1, bStartArr[0] + s);
    }
    for (let rIdx = 0; rIdx < rings - 1; rIdx++) {
      const f0 = fStartArr[rIdx], f1 = fStartArr[rIdx + 1];
      const b0 = bStartArr[rIdx], b1 = bStartArr[rIdx + 1];
      for (let s = 0; s < segs; s++) {
        indices.push(f0 + s, f1 + s, f1 + s + 1, f0 + s, f1 + s + 1, f0 + s + 1);
        indices.push(b0 + s, b1 + s + 1, b1 + s, b0 + s, b0 + s + 1, b1 + s + 1);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('aSide', new THREE.Float32BufferAttribute(sides, 1));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  // --- GLSL Шейдеры жидкого стекла ---
  const LIQUID_VERT = `
    attribute float aSide;
    uniform float uTime;
    uniform float uHover;
    uniform float uRipple;
    varying vec2 vUv;
    varying float vSide;
    varying vec3 vNView;
    varying vec3 vVPos;
    void main() {
      vUv = uv;
      vSide = aSide;
      vec3 p = position;
      float wob = (0.012 + uHover * 0.035 + uRipple * 0.095)
                * sin(p.x * 2.8 + uTime * 3.2) * cos(p.y * 3.1 - uTime * 2.7);
      p.z += wob * abs(aSide);
      p.x += wob * 0.25;
      vNView = normalize(normalMatrix * normal);
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      vVPos = -mv.xyz;
      gl_Position = projectionMatrix * mv;
    }
  `;

  const LIQUID_FRAG = `
    uniform sampler2D uBgTex;
    uniform sampler2D uTex;
    uniform sampler2D uBackTex;
    uniform float uHasBack;
    uniform vec2 uResolution;
    uniform vec3 uColor3;
    uniform float uHover;
    uniform float uDispersion;
    uniform float uTintAlpha;
    varying vec2 vUv;
    varying float vSide;
    varying vec3 vNView;
    varying vec3 vVPos;

    void main() {
      vec3 N = normalize(vNView);
      if (!gl_FrontFacing) N = -N;
      vec3 V = normalize(vVPos);

      vec2 screenUV = gl_FragCoord.xy / uResolution;
      float refractAmt = 0.055 + uHover * 0.025;
      float disp = 0.012 * uDispersion;

      vec2 uvR = clamp(screenUV + N.xy * (refractAmt + disp), 0.002, 0.998);
      vec2 uvG = clamp(screenUV + N.xy * refractAmt, 0.002, 0.998);
      vec2 uvB = clamp(screenUV + N.xy * (refractAmt - disp), 0.002, 0.998);

      vec2 px = vec2(2.2) / uResolution;
      vec3 bgRefract;
      bgRefract.r = (texture2D(uBgTex, uvR).r + texture2D(uBgTex, uvR + px).r * 0.5) / 1.5;
      bgRefract.g = (texture2D(uBgTex, uvG).g + texture2D(uBgTex, uvG - px).g * 0.5) / 1.5;
      bgRefract.b = (texture2D(uBgTex, uvB).b + texture2D(uBgTex, uvB + vec2(px.x, -px.y)).b * 0.5) / 1.5;

      float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.4);
      float spec1 = pow(max(dot(reflect(-normalize(vec3(0.55, 0.8, 0.75)), N), V), 0.0), 42.0);
      float spec2 = pow(max(dot(reflect(-normalize(vec3(-0.7, -0.4, 0.6)), N), V), 0.0), 18.0);

      vec3 prismRim = vec3(
        0.5 + 0.5 * sin(N.x * 4.0),
        0.5 + 0.5 * sin(N.x * 4.0 + 2.1),
        0.5 + 0.5 * sin(N.x * 4.0 + 4.2)
      );

      vec3 glassCol = bgRefract * (1.06 + uHover * 0.25);
      glassCol = mix(glassCol, uColor3 * 0.35, uTintAlpha);
      glassCol += mix(uColor3, prismRim, 0.45 * uDispersion) * fresnel * (0.68 + uHover * 0.45);
      glassCol += vec3(1.0) * spec1 * 0.95 + uColor3 * spec2 * 0.35;

      vec2 uiUV = vUv - N.xy * 0.018;
      float edgeMask = smoothstep(0.15, 0.42, abs(vSide));
      if (vSide > 0.1) {
        vec4 tCol = texture2D(uTex, clamp(uiUV, 0.0, 1.0));
        glassCol = mix(glassCol, tCol.rgb, tCol.a * edgeMask);
      } else if (vSide < -0.1 && uHasBack > 0.5) {
        vec4 bCol = texture2D(uBackTex, clamp(vec2(1.0 - uiUV.x, uiUV.y), 0.0, 1.0));
        glassCol = mix(glassCol, bCol.rgb, bCol.a * edgeMask);
      }
      gl_FragColor = vec4(glassCol, 0.96);
    }
  `;

  function makeCanvasTex(wPx, hPx, drawFn) {
    const c = document.createElement('canvas');
    c.width = wPx; c.height = hPx;
    const ctx = c.getContext('2d');
    if (drawFn) drawFn(ctx, wPx, hPx, THEMES[curTheme]);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.needsUpdate = true;
    return { tex, canvas: c, ctx };
  }

  function drawWrappedText(ctx, text, x, y, maxW, lineH) {
    const words = String(text).split(' ');
    let line = '';
    for (let i = 0; i < words.length; i++) {
      const test = line + words[i] + ' ';
      if (ctx.measureText(test).width > maxW && i > 0) {
        ctx.fillText(line, x, y);
        line = words[i] + ' ';
        y += lineH;
      } else line = test;
    }
    ctx.fillText(line, x, y);
  }

  // --- Инициализация 3D-сцены и фона ---
  function init(canvasEl) {
    canvas = canvasEl;
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.getDrawingBufferSize(drawSize);
    sharedUniforms.uResolution.value.copy(drawSize);

    bgRT = new THREE.WebGLRenderTarget(
      Math.max(256, Math.floor(window.innerWidth * rtScale)),
      Math.max(256, Math.floor(window.innerHeight * rtScale)),
      { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }
    );
    sharedUniforms.uBgTex.value = bgRT.texture;

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 140);
    camera.position.set(0, 0.15, 7.0);
    scene.add(camera);
    scene.background = new THREE.Color(THEMES[0].bg);
    scene.fog = new THREE.FogExp2(THEMES[0].bg, 0.014);

    uiGroup = new THREE.Group();
    scene.add(uiGroup);
    hudGroup = new THREE.Group();
    hudGroup.position.set(0, 2.26, -5.85);
    camera.add(hudGroup);

    // Фоновые волны авроры (GLSL)
    waveMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 110, 90, 120),
      new THREE.ShaderMaterial({
        uniforms: sharedUniforms,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        vertexShader: `
          uniform float uTime; uniform float uPulse;
          varying float vElev; varying float vFade; varying vec3 vN; varying vec3 vV;
          void main() {
            vec3 p = position;
            float t = uTime * 0.72;
            float boost = 1.0 + uPulse * 1.5;
            float h = (1.35 * sin(p.x * 0.34 + t) * cos(p.y * 0.28 - t * 0.6) + 0.52 * sin(p.x * 0.72 - p.y * 0.55 + t * 1.25)) * boost;
            float dx = (1.35 * 0.34 * cos(p.x * 0.34 + t) * cos(p.y * 0.28 - t * 0.6) + 0.52 * 0.72 * cos(p.x * 0.72 - p.y * 0.55 + t * 1.25)) * boost;
            float dy = (-1.35 * 0.28 * sin(p.x * 0.34 + t) * sin(p.y * 0.28 - t * 0.6) - 0.52 * 0.55 * cos(p.x * 0.72 - p.y * 0.55 + t * 1.25)) * boost;
            p.z += h; vElev = p.z;
            vFade = 1.0 - smoothstep(15.0, 29.0, abs(p.x));
            vN = normalize(normalMatrix * normalize(vec3(-dx, -dy, 1.0)));
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            vV = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          uniform vec3 uColor1; uniform vec3 uColor2; uniform vec3 uColor3;
          varying float vElev; varying float vFade; varying vec3 vN; varying vec3 vV;
          void main() {
            vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
            float fr = pow(1.0 - max(dot(N, normalize(vV)), 0.0), 2.3);
            float hn = clamp((vElev + 1.6) / 3.2, 0.0, 1.0);
            vec3 col = mix(uColor1, uColor2, hn * 0.9);
            col = mix(col, uColor3, fr * 0.92 + pow(hn, 2.8) * 0.45);
            col += uColor3 * smoothstep(0.92, 1.0, abs(sin(vElev * 4.8))) * 0.32;
            gl_FragColor = vec4(col, vFade * (0.35 + fr * 0.65));
          }
        `
      })
    );
    waveMesh.rotation.x = -Math.PI * 0.42;
    waveMesh.position.set(0, -3.8, -32);
    scene.add(waveMesh);

    // 1000 светящихся частиц
    const pCount = 1000;
    const pPos = new Float32Array(pCount * 3), pPh = new Float32Array(pCount);
    for (let i = 0; i < pCount; i++) {
      pPos[i * 3] = (Math.random() - 0.5) * 34;
      pPos[i * 3 + 1] = (Math.random() - 0.5) * 18;
      pPos[i * 3 + 2] = 6 - Math.random() * 78;
      pPh[i] = Math.random() * Math.PI * 2;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
    pGeo.setAttribute('aPh', new THREE.BufferAttribute(pPh, 1));
    particles = new THREE.Points(pGeo, new THREE.ShaderMaterial({
      uniforms: sharedUniforms,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute float aPh; uniform float uTime; varying float vA;
        void main() {
          vec3 p = position;
          p.y += sin(uTime * 0.55 + aPh) * 0.45;
          p.x += cos(uTime * 0.35 + aPh) * 0.25;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = (1.6 + sin(aPh) * 0.7) * (105.0 / max(1.0, -mv.z));
          vA = 0.45 + 0.5 * sin(uTime * 1.4 + aPh);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor3; varying float vA;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          if (d > 0.5) discard;
          gl_FragColor = vec4(uColor3, (smoothstep(0.45, 0.25, d) * 0.65 + exp(-d * 6.5) * 0.6) * vA * 0.85);
        }
      `
    }));
    scene.add(particles);

    bindEvents();
    requestAnimationFrame(animate);
  }

  // --- Создание 3D-виджета из жидкого стекла ---
  function createWidget({
    w, h, thickness = 0.38, squircle = 0.34, pxScale = 175,
    drawFront, drawBack = null, isButton = false, onClick = null, tintAlpha = 0.14
  }) {
    const geo = createLiquidLensGeo(w, h, thickness, squircle);
    const cw = Math.round(w * pxScale), ch = Math.round(h * pxScale);
    const frontData = makeCanvasTex(cw, ch, drawFront);
    const backData = drawBack ? makeCanvasTex(cw, ch, drawBack) : null;

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uBgTex: sharedUniforms.uBgTex,
        uResolution: sharedUniforms.uResolution,
        uTime: sharedUniforms.uTime,
        uColor3: sharedUniforms.uColor3,
        uDispersion: sharedUniforms.uDispersion,
        uTex: { value: frontData.tex },
        uBackTex: { value: backData ? backData.tex : frontData.tex },
        uHasBack: { value: backData ? 1.0 : 0.0 },
        uHover: { value: 0.0 },
        uRipple: { value: 0.0 },
        uTintAlpha: { value: tintAlpha }
      },
      vertexShader: LIQUID_VERT,
      fragmentShader: LIQUID_FRAG,
      transparent: true
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData = {
      isInteractive: isButton || !!onClick,
      onClick,
      targetHover: 0, curHover: 0, ripple: 0,
      baseZ: null, baseRotY: null, targetFlipY: 0, curFlipY: 0,
      drawFrontFn: drawFront,
      drawBackFn: drawBack,
      redraw: (fn) => {
        if (fn) mesh.userData.drawFrontFn = fn;
        frontData.ctx.clearRect(0, 0, cw, ch);
        if (mesh.userData.drawFrontFn) mesh.userData.drawFrontFn(frontData.ctx, cw, ch, THEMES[curTheme]);
        frontData.tex.needsUpdate = true;
      },
      redrawBack: (fn) => {
        if (!backData) return;
        if (fn) mesh.userData.drawBackFn = fn;
        backData.ctx.clearRect(0, 0, cw, ch);
        if (mesh.userData.drawBackFn) mesh.userData.drawBackFn(backData.ctx, cw, ch, THEMES[curTheme]);
        backData.tex.needsUpdate = true;
      },
      flip: () => {
        mesh.userData.targetFlipY = mesh.userData.targetFlipY === 0 ? Math.PI : 0;
        mesh.userData.ripple = 1.0;
        playDropSound(mesh.userData.targetFlipY > 0 ? 680 : 500, 0.1);
      }
    };

    if (mesh.userData.isInteractive) interactiveMeshes.push(mesh);
    allGlassItems.push(mesh);
    return mesh;
  }


  function removeWidget(mesh) {
    if (!mesh) return;
    if (hoveredMesh === mesh) hoveredMesh = null;
    interactiveMeshes = interactiveMeshes.filter(item => item !== mesh);
    allGlassItems = allGlassItems.filter(item => item !== mesh);
    if (mesh.parent) mesh.parent.remove(mesh);
    if (mesh.geometry) mesh.geometry.dispose();
    if (mesh.material) {
      const uniforms = mesh.material.uniforms || {};
      const textures = new Set([uniforms.uTex && uniforms.uTex.value, uniforms.uBackTex && uniforms.uBackTex.value]);
      textures.forEach(texture => {
        if (texture && texture !== sharedUniforms.uBgTex.value && typeof texture.dispose === 'function') texture.dispose();
      });
      mesh.material.dispose();
    }
  }

  // --- Живая морфинг-капля из жидкого стекла ---
  function createMorphBlob(radius = 1.35, onClick = null) {
    const geo = new THREE.SphereGeometry(radius, 64, 64);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uBgTex: sharedUniforms.uBgTex,
        uResolution: sharedUniforms.uResolution,
        uTime: sharedUniforms.uTime,
        uColor3: sharedUniforms.uColor3,
        uDispersion: sharedUniforms.uDispersion,
        uVisc: { value: 1.0 }
      },
      vertexShader: `
        uniform float uTime; uniform float uVisc; varying vec3 vNView; varying vec3 vVPos;
        void main() {
          float t = uTime * (1.2 * uVisc);
          vec3 p = position + normal * (0.22 * sin(position.x * 2.7 + t) * cos(position.y * 2.5 - t * 0.8) + 0.14 * sin(position.z * 3.3 + t * 1.3));
          vec3 nPerturb = normalize(normal + vec3(0.35 * cos(position.x * 2.7 + t), 0.35 * sin(position.y * 2.5 - t * 0.8), 0.25 * cos(position.z * 3.3 + t * 1.3)));
          vNView = normalize(normalMatrix * nPerturb);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vVPos = -mv.xyz;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform sampler2D uBgTex; uniform vec2 uResolution; uniform vec3 uColor3; uniform float uDispersion;
        varying vec3 vNView; varying vec3 vVPos;
        void main() {
          vec3 N = normalize(vNView), V = normalize(vVPos);
          vec2 suv = gl_FragCoord.xy / uResolution;
          float d = 0.018 * uDispersion;
          vec3 refr = vec3(
            texture2D(uBgTex, clamp(suv + N.xy * (0.09 + d), 0.002, 0.998)).r,
            texture2D(uBgTex, clamp(suv + N.xy * 0.09, 0.002, 0.998)).g,
            texture2D(uBgTex, clamp(suv + N.xy * (0.09 - d), 0.002, 0.998)).b
          );
          float fr = pow(1.0 - max(dot(N, V), 0.0), 2.3);
          float spec = pow(max(dot(reflect(-normalize(vec3(0.5, 0.8, 0.8)), N), V), 0.0), 48.0);
          gl_FragColor = vec4(refr * 1.15 + uColor3 * fr * 0.8 + vec3(1.0) * spec, 0.98);
        }
      `
    });
    const mesh = new THREE.Mesh(geo, mat);
    if (onClick) {
      mesh.userData = { isInteractive: true, onClick };
      interactiveMeshes.push(mesh);
    }
    animatedBlobs.push(mesh);
    return mesh;
  }

  // --- Станции и верхний 3D HUD-визор ---
  function addStation(zPos) {
    const g = new THREE.Group();
    g.position.set(0, 0, zPos);
    uiGroup.add(g);
    if (!stationsZ.includes(zPos)) stationsZ.push(zPos);
    stationsZ.sort((a, b) => b - a); // 0, -13, -26...
    return g;
  }

  function setupHUD(brandTitle, navItems) {
    navLabels = navItems;
    logoWidget = createWidget({
      w: 1.6, h: 0.44, thickness: 0.22, squircle: 0.72, pxScale: 170,
      isButton: true, onClick: () => flyTo(0),
      drawFront: (ctx, w, h) => {
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 24px Segoe UI';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        if (brandLogo.complete && brandLogo.naturalWidth) {
          const s = Math.min(h * 0.66, w * 0.22);
          ctx.drawImage(brandLogo, w * 0.10, (h - s) * 0.5, s, s);
          ctx.textAlign = 'left';
          ctx.fillText(brandTitle, w * 0.34, h / 2);
        } else {
          ctx.fillText(brandTitle, w / 2, h / 2);
        }
      }
    });
    const compactHUD = window.innerWidth < 760;
    const narrowHUD = window.innerWidth / Math.max(1, window.innerHeight) < 0.82;
    const wideNav = navItems.length > 4;
    if (narrowHUD) logoWidget.scale.setScalar(0.58);
    else if (compactHUD) logoWidget.scale.setScalar(wideNav ? 0.46 : 0.56);
    else if (wideNav) logoWidget.scale.setScalar(0.84);
    logoWidget.position.set(
      narrowHUD ? 0 : (compactHUD ? (wideNav ? -1.98 : -1.78) : (wideNav ? -4.05 : -3.1)),
      narrowHUD ? 0.92 : (compactHUD ? 0.34 : 0),
      0
    );
    hudGroup.add(logoWidget);

    navItems.forEach((lbl, idx) => {
      const b = createWidget({
        w: 1.24, h: 0.42, thickness: 0.2, squircle: 0.78, pxScale: 170,
        isButton: true, onClick: () => flyTo(idx),
        drawFront: (ctx, w, h) => {
          if (idx === activeStation) {
            ctx.fillStyle = 'rgba(255,255,255,0.28)';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = '#ffffff';
          } else ctx.fillStyle = 'rgba(241,245,249,0.85)';
          ctx.font = 'bold 20px Segoe UI';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(lbl, w / 2, h / 2);
        }
      });
      if (narrowHUD) b.scale.setScalar(0.46);
      else if (wideNav) b.scale.setScalar(compactHUD ? 0.46 : 0.80);
      else if (compactHUD) b.scale.setScalar(0.54);
      const navX = narrowHUD
        ? -0.91 + idx * 0.455
        : (compactHUD
          ? (wideNav ? -1.12 + idx * 0.56 : -0.91 + idx * 0.61)
          : (wideNav ? -2.18 + idx * 1.08 : -1.4 + idx * 1.32));
      b.position.set(navX, narrowHUD ? 0.43 : (compactHUD ? 0.34 : 0), 0);
      b.rotation.y = (idx - (navItems.length - 1) / 2) * -0.04;
      hudGroup.add(b);
      navWidgets.push(b);
    });

    fpsWidget = createWidget({
      w: 0.85, h: 0.38, thickness: 0.18, squircle: 0.8, pxScale: 160,
      drawFront: (ctx, w, h) => {
        ctx.fillStyle = '#86efac'; ctx.font = 'bold 21px Consolas';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('60 FPS', w / 2, h / 2);
      }
    });
    if (narrowHUD) fpsWidget.scale.setScalar(0.48);
    else if (compactHUD) fpsWidget.scale.setScalar(0.58);
    fpsWidget.position.set(narrowHUD ? 0 : (compactHUD ? 1.40 : 3.55), narrowHUD ? -0.02 : (compactHUD ? 0.34 : 0), 0);
    hudGroup.add(fpsWidget);

    THEMES.forEach((th, idx) => {
      const drop = createWidget({
        w: 0.3, h: 0.3, thickness: 0.28, squircle: 1.0, pxScale: 120,
        isButton: true, tintAlpha: 0.45, onClick: () => setTheme(idx),
        drawFront: (ctx, w, h) => {
          ctx.fillStyle = th.hex1;
          ctx.beginPath(); ctx.arc(w / 2, h / 2, w * 0.24, 0, Math.PI * 2); ctx.fill();
        }
      });
      if (narrowHUD) drop.scale.setScalar(0.62);
      else if (compactHUD) drop.scale.setScalar(0.62);
      const dropX = narrowHUD
        ? -0.48 + idx * 0.32
        : (compactHUD ? (wideNav ? 2.12 + idx * 0.32 : -0.42 + idx * 0.28) : 4.18 + idx * 0.33);
      const dropY = narrowHUD ? -0.50 : (compactHUD ? (wideNav ? 0.34 : -0.34) : 0);
      drop.position.set(dropX, dropY, 0.04);
      hudGroup.add(drop);
      themeDrops.push(drop);
    });
  }

  function flyTo(idx) {
    if (idx < 0 || idx >= stationsZ.length) return;
    activeStation = idx;
    targetCamZ = stationsZ[idx] + 7.0;
    navWidgets.forEach(w => w.userData.redraw());
    window.dispatchEvent(new CustomEvent('cheatlab:glass-station', { detail: { index: idx } }));
    playDropSound(600, 0.08);
  }

  function setTheme(idx) {
    curTheme = ((idx % THEMES.length) + THEMES.length) % THEMES.length;
    const th = THEMES[curTheme];
    const themeKeys = ['ice', 'amethyst', 'aurora', 'amber'];
    document.documentElement.dataset.glassTheme = themeKeys[curTheme];
    window.dispatchEvent(new CustomEvent('cheatlab:glass-theme', { detail: { index: curTheme, key: themeKeys[curTheme], name: th.name } }));
    scene.background.setHex(th.bg);
    scene.fog.color.setHex(th.bg);
    sharedUniforms.uColor1.value.setHex(th.c1);
    sharedUniforms.uColor2.value.setHex(th.c2);
    sharedUniforms.uColor3.value.setHex(th.c3);
    allGlassItems.forEach(m => {
      if (m.userData.drawFrontFn && m !== fpsWidget && !themeDrops.includes(m)) m.userData.redraw();
      if (m.userData.drawBackFn) m.userData.redrawBack();
    });
    playDropSound(780, 0.1);
  }

  function triggerWave(power = 1.2) {
    pulsePower = power;
    allGlassItems.forEach(m => m.userData.ripple = 1.1);
    playDropSound(820, 0.14, 0.07);
  }

  function setDispersion(val) { sharedUniforms.uDispersion.value = val; }

  // --- События мыши, скролла, ресайза и паузы ---
  function bindEvents() {
    window.addEventListener('pointermove', (e) => {
      if (e.target instanceof Element && e.target.closest('.liquid-content-shell, .liquid-standalone-content, .liquid-mobile-nav, .liquid-access-nav, .topbar')) {
        pointerNDC.set(0, 0);
        sharedUniforms.uMouse.value.set(0, 0);
        return;
      }
      pointerNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointerNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;
      sharedUniforms.uMouse.value.copy(pointerNDC);
    }, { passive: true });

    window.addEventListener('wheel', (e) => {
      if (e.target instanceof Element && e.target.closest('.liquid-content-shell, .liquid-standalone-content, .liquid-mobile-nav, .liquid-access-nav, .topbar')) return;
      const minZ = stationsZ[stationsZ.length - 1] + 7.0;
      targetCamZ = Math.max(minZ, Math.min(7.0, targetCamZ - e.deltaY * 0.015));
      let best = 0, dist = 999;
      stationsZ.forEach((sz, i) => {
        const d = Math.abs((targetCamZ - 7.0) - sz);
        if (d < dist) { dist = d; best = i; }
      });
      if (best !== activeStation) {
        activeStation = best;
        navWidgets.forEach(w => w.userData.redraw());
        window.dispatchEvent(new CustomEvent('cheatlab:glass-station', { detail: { index: best } }));
      }
    }, { passive: true });

    let touchY = 0;
    let touchInsideContent = false;
    window.addEventListener('touchstart', (e) => {
      touchY = e.touches[0].clientY;
      touchInsideContent = e.target instanceof Element && Boolean(e.target.closest('.liquid-content-shell, .liquid-standalone-content, .liquid-mobile-nav, .liquid-access-nav, .topbar'));
    }, { passive: true });
    window.addEventListener('touchend', () => { touchInsideContent = false; }, { passive: true });
    window.addEventListener('touchcancel', () => { touchInsideContent = false; }, { passive: true });
    window.addEventListener('touchmove', (e) => {
      if (touchInsideContent) return;
      const dy = e.touches[0].clientY - touchY;
      touchY = e.touches[0].clientY;
      const minZ = stationsZ[stationsZ.length - 1] + 7.0;
      targetCamZ = Math.max(minZ, Math.min(7.0, targetCamZ + dy * 0.045));
      let best = 0, dist = Infinity;
      stationsZ.forEach((sz, index) => {
        const distance = Math.abs((targetCamZ - 7.0) - sz);
        if (distance < dist) { dist = distance; best = index; }
      });
      if (best !== activeStation) {
        activeStation = best;
        navWidgets.forEach(w => w.userData.redraw());
        window.dispatchEvent(new CustomEvent('cheatlab:glass-station', { detail: { index: best } }));
      }
    }, { passive: true });

    window.addEventListener('click', (e) => {
      if (e.target instanceof Element && e.target.closest('.liquid-content-shell, .liquid-standalone-content, .liquid-mobile-nav, .liquid-access-nav, .topbar')) return;
      raycaster.setFromCamera(pointerNDC, camera);
      const hits = raycaster.intersectObjects(interactiveMeshes, false);
      if (hits.length > 0 && hits[0].object.userData.onClick) {
        hits[0].object.userData.onClick.call(hits[0].object);
      }
    });

    window.addEventListener('resize', () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
      renderer.getDrawingBufferSize(drawSize);
      sharedUniforms.uResolution.value.copy(drawSize);
      bgRT.setSize(
        Math.max(256, Math.floor(window.innerWidth * rtScale)),
        Math.max(256, Math.floor(window.innerHeight * rtScale))
      );
    });

    document.addEventListener('visibilitychange', () => {
      isPaused = document.hidden;
      if (!isPaused) lastT = performance.now();
    });
  }

  // --- Главный цикл рендера (2 прохода: FBO -> Экран) ---
  function animate(now) {
    requestAnimationFrame(animate);
    if (isPaused) return;

    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    sharedUniforms.uTime.value += dt;
    pulsePower = Math.max(0, pulsePower - dt * 0.9);
    sharedUniforms.uPulse.value = pulsePower;

    curCamZ += (targetCamZ - curCamZ) * Math.min(1, dt * 6.5);
    camera.position.z = curCamZ;
    camera.position.x += (pointerNDC.x * 0.5 - camera.position.x) * Math.min(1, dt * 5);
    camera.position.y += (0.15 + pointerNDC.y * 0.32 - camera.position.y) * Math.min(1, dt * 5);
    camera.lookAt(camera.position.x * 0.2, camera.position.y * 0.2, curCamZ - 10);

    raycaster.setFromCamera(pointerNDC, camera);
    const hits = raycaster.intersectObjects(interactiveMeshes, false);
    const newHover = hits.length > 0 ? hits[0].object : null;
    if (hoveredMesh !== newHover) {
      if (hoveredMesh && hoveredMesh.userData.targetHover !== undefined) hoveredMesh.userData.targetHover = 0;
      hoveredMesh = newHover;
      if (hoveredMesh) {
        if (hoveredMesh.userData.targetHover !== undefined) hoveredMesh.userData.targetHover = 1;
        canvas.style.cursor = 'pointer';
        playDropSound(480, 0.04, 0.02);
      } else canvas.style.cursor = 'default';
    }

    allGlassItems.forEach(m => {
      const ud = m.userData;
      if (ud.baseZ === null) ud.baseZ = m.position.z;
      if (ud.baseRotY === null) ud.baseRotY = m.rotation.y;

      ud.curHover += (ud.targetHover - ud.curHover) * 0.16;
      ud.ripple = Math.max(0, ud.ripple - dt * 1.6);
      m.material.uniforms.uHover.value = ud.curHover;
      m.material.uniforms.uRipple.value = ud.ripple;

      if (ud.isInteractive) {
        m.position.z = ud.baseZ + ud.curHover * 0.22;
        ud.curFlipY += (ud.targetFlipY - ud.curFlipY) * 0.14;
        m.rotation.y = ud.baseRotY + ud.curFlipY;
      }
    });

    fCnt++; fTimer += dt;
    if (fTimer >= 0.6 && fpsWidget) {
      const fps = Math.round(fCnt / fTimer);
      fpsWidget.userData.redraw((ctx, w, h) => {
        ctx.fillStyle = fps >= 50 ? '#86efac' : '#fde047';
        ctx.font = 'bold 21px Consolas';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(fps + ' FPS', w / 2, h / 2);
      });
      fCnt = 0; fTimer = 0;
    }

    uiGroup.visible = false;
    hudGroup.visible = false;
    renderer.setRenderTarget(bgRT);
    renderer.render(scene, camera);

    uiGroup.visible = true;
    hudGroup.visible = true;
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
  }

  return {
    init, setupHUD, addStation, createWidget, removeWidget, createMorphBlob,
    flyTo, setTheme, triggerWave, setDispersion, drawWrappedText, playDropSound
  };
})();

// Expose the engine to the site integration loaded by the next classic script.
window.LiquidGlassEngine = LiquidGlassEngine;
