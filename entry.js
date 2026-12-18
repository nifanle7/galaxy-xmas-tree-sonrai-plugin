export const manifest = {
    id: 'official.galaxy-xmas-tree',
    name: '星河圣诞树',
    description: '随音乐呼吸的 3D 粒子圣诞树',
    version: '1.0.0',
    author: 'Sonrai',
    license: 'MIT',
    sdk: '^1.0.0',
    engine: { webgl: 'webgl2' },
    capabilities: ['assets', 'raf', 'audio-analysis', 'lyrics'],
    slots: ['stage'],
    media: 'music',
    icon: 'sparkle',
};
// ---------- shader ----------
const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec4 aTree;    // xyz=树坐标 w=色相(0..1)
layout(location=1) in vec4 aSeed;    // x=螺旋角 y=星系散点半径 z=延迟 w=闪烁相位
layout(location=2) in vec4 aGalaxy;  // xyz=星系散点
uniform mat4 uProj; uniform mat4 uView; uniform mat4 uModel;
uniform float uTime; uniform float uGrow; uniform float uSpread; uniform float uBeat;
uniform float uPointScale;
out vec3 vColor; out float vAlpha;
const float PI = 3.14159265;
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }
vec3 palette(float h){
  // 圣诞色板：暖金→松绿→冰白→珊瑚红→粉紫，颜色更丰富但保持节日调性
  vec3 gold=vec3(1.0,0.78,0.34), green=vec3(0.18,0.86,0.55),
       ice=vec3(0.80,0.94,1.0), red=vec3(1.0,0.36,0.36), pink=vec3(0.95,0.52,0.78);
  if(h<0.42) return mix(gold,green,h/0.42);
  if(h<0.68) return mix(green,ice,(h-0.42)/0.26);
  if(h<0.86) return mix(ice,red,(h-0.68)/0.18);
  return mix(red,pink,(h-0.86)/0.14);
}
void main(){
  float delay = aSeed.z;
  float g = clamp((uGrow - delay*0.55)/0.45, 0.0, 1.0);
  g = g*g*(3.0-2.0*g); // smoothstep
  vec3 tree = aTree.xyz;
  // 螺旋汇聚：散点绕 Y 轴旋转后收拢到树位
  float ang = aSeed.x + (1.0-g)*9.0;
  vec3 swirl = vec3(aGalaxy.x*cos(ang)-aGalaxy.z*sin(ang), aGalaxy.y, aGalaxy.x*sin(ang)+aGalaxy.z*cos(ang));
  vec3 p = mix(swirl, tree, g);
  // 散开态（预留：星云）——本需求不暴露按钮，但保留平滑插值钩子
  p = mix(p, swirl*2.2, uSpread);
  // 整体缓慢自转 + 呼吸
  float spin = uTime*0.12;
  p.xz = rot(spin)*p.xz;
  p *= 1.0 + uBeat*0.025*g;
  vec4 world = uModel*vec4(p,1.0);
  vec4 vp = uView*world;
  gl_Position = uProj*vp;
  float twinkle = 0.82 + 0.18*sin(uTime*0.85 + aSeed.w*6.2831); // 慢速柔和闪烁（约 7.4s 一周期，粒子间仅一圈相位差）
  float decoBoost = 1.0 + aSeed.y*0.35; // 彩球/礼物盒粒子略微放大（避免加法混合下过曝成白块）
  gl_PointSize = uPointScale*(0.55+0.45*aTree.w)*twinkle*(1.0+uBeat*0.35)*decoBoost * (30.0/max(6.0,-vp.z));
  vColor = palette(aTree.w);
  vAlpha = g * twinkle * (0.65+0.35*uBeat) * (1.0 - aSeed.y*0.25); // 装饰粒子降透明度，防止加法混合过曝
}`;
const FRAG = `#version 300 es
precision mediump float;
in vec3 vColor; in float vAlpha; out vec4 outColor;
void main(){
  vec2 d = gl_PointCoord-0.5;
  float r = length(d);
  if(r>0.5) discard;
  float glow = pow(1.0-r*2.0, 2.2);
  outColor = vec4(vColor*(0.8+glow*0.8), vAlpha*glow);
}`;
function perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}
function lookAt(eye, center, up) {
    const z = norm(sub(eye, center)), x = norm(cross(up, z)), y = cross(z, x);
    return new Float32Array([
        x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
        -dot(x, eye), -dot(y, eye), -dot(z, eye), 1,
    ]);
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
// 确定性伪随机（同一实例每次生成一致，避免 resize 时画面跳动）
function mulberry(seed) {
    let s = seed >>> 0;
    return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function buildGeom(count) {
    const rnd = mulberry(20251225);
    const tree = new Float32Array(count * 4);
    const seed = new Float32Array(count * 4);
    const galaxy = new Float32Array(count * 3);
    const BASE = -3.6, TOP = 5.2, TIERS = 6;
    for (let i = 0; i < count; i++) {
        const k = i / count;
        let x = 0, y = 0, z = 0, hue = 0, deco = 0;
        if (k < 0.62) {
            // 树体：6 层圣诞树枝冠——每层是一片向下张开的锥形裙，层层收窄，形成清晰的锯齿轮廓
            const tier = Math.min(TIERS - 1, Math.floor(rnd() * TIERS)); // 0=底层 … 5=顶层
            const tierT = tier / (TIERS - 1);
            const tierBaseY = BASE + 0.5 + tierT * 6.6; // 每层底部高度
            const tierH = 1.9 - tierT * 0.5; // 层高（上层略短）
            const tierR = 3.9 * (1 - tierT * 0.78); // 层底半径（越上越窄）
            const t = rnd(); // 0=层顶 1=层底
            const sy = tierBaseY + tierH * (1 - t);
            const r = tierR * t * (0.93 + 0.07 * Math.sin(t * 18));
            const ang = rnd() * Math.PI * 2;
            x = Math.cos(ang) * r;
            z = Math.sin(ang) * r;
            y = sy;
            const strand = Math.sin(t * 22 + ang * 2.0 + tier);
            // 灯带更多彩：金/绿为主，穿插红/粉/冰
            hue = strand > 0.78
                ? (rnd() < 0.5 ? 0.02 + rnd() * 0.16 : rnd() < 0.5 ? 0.72 + rnd() * 0.16 : 0.9 + rnd() * 0.1)
                : 0.05 + tierT * 0.16 + rnd() * 0.1;
            if (rnd() > 0.985) {
                hue = 0.6 + rnd() * 0.08;
                y += 0.05;
            } // 冰白灯点
        }
        else if (k < 0.68) {
            // 树干
            const ang = rnd() * Math.PI * 2;
            x = Math.cos(ang) * (0.32 + rnd() * 0.12);
            z = Math.sin(ang) * (0.32 + rnd() * 0.12);
            y = BASE + rnd() * 0.85;
            hue = 0.03 + rnd() * 0.05;
        }
        else if (k < 0.80) {
            // 底座星辉（小一圈的旋臂盘，仅作氛围，不抢树形）
            const arm = Math.floor(rnd() * 4) * Math.PI / 2;
            const r = 0.5 + Math.pow(rnd(), 0.6) * 2.6;
            const a = arm + r * 0.5 + (rnd() - 0.5) * 0.3;
            x = Math.cos(a) * r;
            z = Math.sin(a) * r;
            y = BASE - 0.15 + (rnd() - 0.5) * 0.12;
            hue = 0.02 + rnd() * 0.16;
        }
        else if (k < 0.87) {
            // 螺旋绸带（沿树缠绕的灯带）
            const t = rnd(), turns = 6;
            const a = t * Math.PI * 2 * turns;
            const r = 3.7 * (1 - t) * 1.02;
            x = Math.cos(a) * r + (rnd() - 0.5) * 0.18;
            z = Math.sin(a) * r + (rnd() - 0.5) * 0.18;
            y = BASE + 0.5 + t * 6.5;
            hue = 0.0 + t * 0.12 + rnd() * 0.08;
        }
        else if (k < 0.90) {
            // 飘雪
            x = (rnd() - 0.5) * 15;
            z = (rnd() - 0.5) * 15;
            y = -4 + rnd() * 12;
            hue = 0.55 + rnd() * 0.1;
        }
        else if (k < 0.945) {
            // 挂饰彩球/铃铛：挂在树枝末梢的小球，红/金/粉多色
            const tier = Math.floor(rnd() * 5);
            const tt = tier / 5;
            const baseY = BASE + 0.6 + tt * 6.2;
            const rr = 3.7 * (1 - tt) * (0.55 + rnd() * 0.4);
            const a = rnd() * Math.PI * 2;
            const cy = baseY + rnd() * 0.8 - 0.2;
            const rad = 0.3 + rnd() * 0.22; // 球/铃铛半径（加大以便可见）
            const u = rnd() * 2 - 1, aa = rnd() * Math.PI * 2, s = Math.sqrt(1 - u * u);
            const br = Math.cbrt(rnd()) * rad;
            x = Math.cos(a) * rr + Math.cos(aa) * s * br;
            z = Math.sin(a) * rr + Math.sin(aa) * s * br;
            y = cy + u * br;
            const c = rnd();
            hue = c < 0.45 ? 0.72 + rnd() * 0.14 : c < 0.75 ? 0.02 + rnd() * 0.1 : 0.9 + rnd() * 0.1; // 红/金/粉
            deco = 1;
        }
        else if (k < 0.972) {
            // 礼物盒：摆在树冠外圈底部（不在树体内部），彼此分开，避免加法混合糊成白团
            const box = Math.floor(rnd() * 6);
            const ba = box * Math.PI / 3 + 0.35;
            const bdist = 3.1 + (box % 2) * 0.55; // 移到树脚下外圈
            const bx = Math.cos(ba) * bdist, bz = Math.sin(ba) * bdist;
            const size = 0.5 + (box % 3) * 0.13;
            // 只采样立方体的 5 个外露面（跳过底面），粒子不堆在内部
            const face = Math.floor(rnd() * 5), sign = rnd() < 0.5 ? -1 : 1, q = (rnd() - 0.5) * 2 * size;
            let lx = q, ly = q, lz = sign * size;
            if (face === 1) {
                lx = q;
                ly = sign * size;
                lz = q;
            }
            if (face === 2) {
                lx = sign * size;
                ly = q;
                lz = q;
            }
            if (face === 3) {
                lx = q;
                ly = q;
                lz = size;
            } // 前面
            if (face === 4) {
                lx = size;
                ly = q;
                lz = q;
            } // 右面
            x = bx + lx;
            z = bz + lz;
            y = BASE - 0.15 + size + ly;
            const giftHue = [0.74, 0.03, 0.9, 0.62, 0.8, 0.1][box]; // 红/金/粉/冰/珊瑚/橙
            // 金色丝带：盒面纵向十字亮边
            const ribbon = Math.abs(lx) < 0.06 || Math.abs(lz) < 0.06 || Math.abs(ly - size) < 0.06;
            hue = ribbon ? 0.02 : giftHue;
            deco = ribbon ? 1 : 0.7; // 盒体略暗，丝带稍亮，轮廓清晰
        }
        else {
            // 树顶星辉：球状星核 + 多向星芒（3D 各方向都有），旋转到任意角度都不会退化成一条线
            if (rnd() < 0.5) {
                // 星核：小球体，密集明亮
                const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, rr = Math.cbrt(rnd()) * 0.4;
                const s = Math.sqrt(1 - u * u);
                x = Math.cos(a) * s * rr;
                z = Math.sin(a) * s * rr;
                y = TOP + u * rr;
                hue = 0.02 + rnd() * 0.05;
            }
            else {
                // 星芒：沿 6 个轴向外发射的短刺（含前后深度）
                const dir = Math.floor(rnd() * 6);
                const len = 0.45 + rnd() * 0.65;
                const j = (rnd() - 0.5) * 0.12;
                const ax = [1, -1, 0, 0, 0.7, -0.7][dir];
                const ay = [0, 0, 1, -1, 0.7, -0.7][dir];
                const az = [0, 0, 0, 0, 0.7, -0.7][dir];
                x = ax * len + j;
                z = az * len + j;
                y = TOP + ay * len + (rnd() - 0.5) * 0.1;
                hue = 0.02 + rnd() * 0.06; // 星芒也用暖金（新色板里 0.9 偏粉，不适合顶星）
            }
        }
        tree[i * 4] = x;
        tree[i * 4 + 1] = y;
        tree[i * 4 + 2] = z;
        tree[i * 4 + 3] = hue;
        seed[i * 4] = rnd() * Math.PI * 2;
        seed[i * 4 + 1] = deco; // 1=装饰粒子（彩球/礼物），shader 中放大字号
        seed[i * 4 + 2] = rnd(); // 生长延迟
        seed[i * 4 + 3] = rnd(); // 闪烁相位
        const ga = rnd() * Math.PI * 2, gr = 4 + rnd() * 9;
        galaxy[i * 3] = Math.cos(ga) * gr;
        galaxy[i * 3 + 1] = (rnd() - 0.5) * 7;
        galaxy[i * 3 + 2] = Math.sin(ga) * gr;
    }
    return { tree, seed, galaxy, count };
}
// 跨 stage 重挂保留开场状态（切歌词页会 unmount/remount PluginStage）
const introState = new Map();
// ---------- controller ----------
export const create = (ctx) => new XmasTreeController(ctx);
class XmasTreeController {
    ctx;
    host = null;
    wrap = null;
    canvas = null;
    cover = null; // 2D 叠层：飘雪 + 流星 + 点击星光
    lyricsPanel = null;
    lyricLines = null;
    toolbar = null;
    gl = null;
    program = null;
    vao = null;
    geom = null;
    bufTree = null;
    bufSeed = null;
    bufGalaxy = null;
    uni = {};
    offFns = [];
    ro = null;
    w = 0;
    h = 0;
    dpr = 1;
    yaw = 0;
    pitch = 0;
    dist = 22;
    dragging = false;
    lastX = 0;
    lastY = 0;
    motion = 'full';
    view = 'play';
    tier = 'desktop';
    visible = true;
    time = 0;
    lastT = 0;
    beat = 0;
    introStart = 0;
    lyricIndex = -1;
    lyricKey = '';
    sparks = [];
    flakes = [];
    constructor(ctx) { this.ctx = ctx; }
    mount(container, ctx) {
        this.ctx = ctx;
        this.motion = ctx.motion();
        this.view = ctx.getState().view;
        this.tier = this.pickTier();
        const wrap = document.createElement('div');
        wrap.className = 'srp-xmas';
        wrap.dataset.view = this.view;
        wrap.dataset.tier = this.tier;
        const stage = document.createElement('div');
        stage.className = 'srp-xmas-stage';
        const canvas = document.createElement('canvas');
        canvas.className = 'srp-xmas-canvas';
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', '3D 星河粒子圣诞树');
        const cover = document.createElement('canvas');
        cover.className = 'srp-xmas-cover';
        const info = document.createElement('div');
        info.className = 'srp-xmas-info';
        stage.append(canvas, cover, info);
        const lyrics = document.createElement('div');
        lyrics.className = 'srp-xmas-lyrics';
        const lyricLines = document.createElement('div');
        lyricLines.className = 'srp-xmas-lyric-lines';
        lyrics.append(lyricLines);
        const toolbar = document.createElement('div');
        toolbar.className = 'srp-xmas-toolbar';
        const replay = document.createElement('button');
        replay.className = 'srp-xmas-btn';
        replay.setAttribute('aria-label', '重播开场动画');
        replay.title = '重播开场';
        replay.textContent = '✦ 重播开场';
        replay.addEventListener('click', () => this.replay());
        toolbar.append(replay);
        stage.append(toolbar); // 工具条归属舞台而非整页，避免有歌词布局时压到歌词列
        wrap.append(stage, lyrics);
        container.append(wrap);
        this.host = container;
        this.wrap = wrap;
        this.canvas = canvas;
        this.cover = cover;
        this.lyricsPanel = lyrics;
        this.lyricLines = lyricLines;
        this.toolbar = toolbar;
        try {
            this.initGL(canvas);
        }
        catch (e) {
            this.ctx.log('error', `WebGL2 初始化失败: ${e}`);
            throw e; // 交给宿主 onFatal 回退
        }
        this.buildParticles();
        this.initFlakes();
        const st = introState.get(ctx.manifest.id);
        const now = performance.now();
        if (st && now - st.startedAt < 45000)
            this.introStart = st.startedAt; // 切歌词页快速重挂：续上开场
        else {
            this.introStart = now;
            introState.set(ctx.manifest.id, { startedAt: now });
        }
        this.offFns.push(ctx.raf((t) => this.frame(t)));
        this.offFns.push(ctx.on('visibilitychange', (v) => { this.visible = v !== false; }));
        this.offFns.push(ctx.subscribe(() => this.applyState()));
        this.applyState();
        this.renderInfo();
        this.renderLyrics();
        this.resize(container.clientWidth || 800, container.clientHeight || 600, ctx);
        this.ro = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver((es) => { const r = es[0]?.contentRect; if (r)
                this.resize(r.width, r.height, this.ctx); })
            : null;
        this.ro?.observe(container);
        canvas.addEventListener('pointerdown', this.onDown);
        canvas.addEventListener('pointermove', this.onMove);
        canvas.addEventListener('pointerup', this.onUp);
        canvas.addEventListener('pointercancel', this.onUp);
        canvas.addEventListener('wheel', this.onWheel, { passive: false });
        this.offFns.push(() => {
            canvas.removeEventListener('pointerdown', this.onDown);
            canvas.removeEventListener('pointermove', this.onMove);
            canvas.removeEventListener('pointerup', this.onUp);
            canvas.removeEventListener('pointercancel', this.onUp);
            canvas.removeEventListener('wheel', this.onWheel);
        });
    }
    pickTier(_w, _h) {
        // 档位只依赖「设备视口 + 动效策略」，绝不能用 canvas/stage 宽度：
        // 歌词布局会把 canvas 压缩，若据此判档会导致 desktop/mobile 来回跳，歌词位置不稳。
        if (this.motion === 'static' || this.motion === 'reduced')
            return 'low';
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
        return vw < 1024 ? 'mobile' : 'desktop';
    }
    initGL(canvas) {
        const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: false });
        if (!gl)
            throw new Error('浏览器不支持 WebGL2');
        this.gl = gl;
        const sh = (type, src) => {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
                throw new Error(gl.getShaderInfoLog(s) || 'shader 编译失败');
            return s;
        };
        const p = gl.createProgram();
        gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT));
        gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAG));
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS))
            throw new Error(gl.getProgramInfoLog(p) || 'program 链接失败');
        this.program = p;
        for (const n of ['uProj', 'uView', 'uModel', 'uTime', 'uGrow', 'uSpread', 'uBeat', 'uPointScale']) {
            this.uni[n] = gl.getUniformLocation(p, n);
        }
        this.vao = gl.createVertexArray();
    }
    buildParticles() {
        const gl = this.gl;
        const counts = { desktop: 36000, mobile: 22000, low: 10000 };
        this.geom = buildGeom(counts[this.tier]);
        const g = this.geom;
        const bind = (loc, data, size) => {
            const b = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, b);
            gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
            return b;
        };
        gl.bindVertexArray(this.vao);
        this.bufTree = bind(0, g.tree, 4);
        this.bufSeed = bind(1, g.seed, 4);
        this.bufGalaxy = bind(2, g.galaxy, 3);
        gl.bindVertexArray(null);
    }
    initFlakes() {
        const rnd = mulberry(777);
        this.flakes = Array.from({ length: this.tier === 'desktop' ? 90 : 40 }, () => ({
            x: rnd(), y: rnd(), r: 0.6 + rnd() * 1.6, s: 0.008 + rnd() * 0.02,
        }));
    }
    replay() {
        this.introStart = performance.now();
        introState.set(this.ctx.manifest.id, { startedAt: this.introStart });
    }
    // ---------- 状态 ----------
    applyState() {
        const s = this.ctx.getState();
        if (s.view !== this.view) {
            this.view = s.view;
            this.applyLayout();
        }
        // 档位随设备视口变化（如窗口缩放/旋转屏幕）才重算，不随布局压缩变化
        const tier = this.pickTier();
        if (tier !== this.tier) {
            this.tier = tier;
            this.applyLayout();
            this.rebuildForTier();
        }
    }
    applyLayout() {
        if (!this.wrap)
            return;
        this.wrap.dataset.view = this.view;
        this.wrap.dataset.tier = this.tier;
        if (this.view === 'lyrics')
            this.renderLyrics();
    }
    rebuildForTier() {
        if (!this.gl || !this.vao)
            return;
        const gl = this.gl;
        gl.deleteBuffer(this.bufTree);
        gl.deleteBuffer(this.bufSeed);
        gl.deleteBuffer(this.bufGalaxy);
        gl.deleteVertexArray(this.vao);
        this.buildParticles();
        this.initFlakes();
        if (this.wrap)
            this.wrap.dataset.tier = this.tier;
    }
    renderInfo() {
        if (!this.host)
            return;
        const info = this.host.querySelector('.srp-xmas-info');
        if (!info)
            return;
        const s = this.ctx.getState();
        info.replaceChildren();
        if (!s.title && !s.artist)
            return;
        const t = document.createElement('div');
        t.className = 'srp-xmas-title';
        t.textContent = s.title;
        const a = document.createElement('div');
        a.className = 'srp-xmas-artist';
        a.textContent = s.artist;
        info.append(t, a);
    }
    currentLyricIndex(s) {
        const ly = this.ctx.lyrics();
        if (!ly?.synced || !ly.lines.length)
            return -1;
        const eff = s.positionSec * 1000 - ly.offsetMs;
        let idx = -1;
        for (const l of ly.lines) {
            if (l.startMs <= eff)
                idx++;
        }
        return idx;
    }
    renderLyrics() {
        if (!this.lyricsPanel || !this.lyricLines)
            return;
        const s = this.ctx.getState();
        if (this.view !== 'lyrics') {
            this.lyricsPanel.style.visibility = 'hidden';
            return;
        }
        this.lyricsPanel.style.visibility = 'visible';
        const key = s.contentKey;
        if (key !== this.lyricKey) {
            this.lyricKey = key;
            this.lyricLines.replaceChildren();
            const ly = this.ctx.lyrics();
            if (!ly) {
                const e = document.createElement('div');
                e.className = 'srp-xmas-lyric-empty';
                e.textContent = '此曲目暂无歌词';
                this.lyricLines.append(e);
            }
            else if (!ly.synced) {
                const e = document.createElement('div');
                e.className = 'srp-xmas-lyric-plain';
                e.textContent = ly.plain || '此曲目暂无歌词';
                this.lyricLines.append(e);
            }
            else {
                ly.lines.forEach((l) => {
                    const e = document.createElement('div');
                    e.className = 'srp-xmas-lyric-line';
                    e.textContent = l.text || '·';
                    this.lyricLines.append(e);
                });
            }
        }
        const idx = this.currentLyricIndex(s);
        if (idx !== this.lyricIndex) {
            this.lyricIndex = idx;
            const rows = this.lyricLines.querySelectorAll('.srp-xmas-lyric-line');
            rows.forEach((el, i) => { el.classList.toggle('cur', i === idx); el.classList.toggle('past', i < idx); });
            const cur = rows[idx];
            if (cur) {
                const target = cur.offsetTop - this.lyricLines.clientHeight / 2 + cur.clientHeight / 2;
                this.lyricLines.scrollTo({ top: Math.max(0, target), behavior: this.motion === 'reduced' ? 'auto' : 'smooth' });
            }
        }
    }
    update(_ctx, changed) {
        if (changed.has('contentKey') || changed.has('title') || changed.has('artist'))
            this.renderInfo();
        if (changed.has('lyricsReady') || changed.has('positionSec') || changed.has('contentKey') || changed.has('view'))
            this.renderLyrics();
    }
    onEvent() { }
    resize(width, height, ctx) {
        this.w = width;
        this.h = height;
        const cap = this.tier === 'desktop' ? 2 : 1.5;
        const dpr = Math.min(cap, window.devicePixelRatio || 1);
        this.dpr = dpr;
        if (this.canvas) {
            this.canvas.width = Math.max(1, Math.floor(width * dpr));
            this.canvas.height = Math.max(1, Math.floor(height * dpr));
        }
        if (this.cover) {
            this.cover.width = Math.max(1, Math.floor(width * dpr));
            this.cover.height = Math.max(1, Math.floor(height * dpr));
        }
        // 档位由视口决定，不因宿主容器尺寸变化而重判（避免歌词布局抖动）
    }
    /** 用 canvas 自身实际渲染尺寸同步后备缓冲：歌词布局下 stage 被 CSS 压缩，按 host 尺寸会横向拉伸。 */
    syncCanvasSize() {
        if (!this.canvas)
            return;
        const w = this.canvas.clientWidth || this.canvas.parentElement?.clientWidth || this.w;
        const h = this.canvas.clientHeight || this.canvas.parentElement?.clientHeight || this.h;
        const cap = this.tier === 'desktop' ? 2 : 1.5;
        const dpr = Math.min(cap, window.devicePixelRatio || 1);
        if (w === this.w && h === this.h && dpr === this.dpr)
            return;
        this.w = w;
        this.h = h;
        this.dpr = dpr;
        this.canvas.width = Math.max(1, Math.floor(w * dpr));
        this.canvas.height = Math.max(1, Math.floor(h * dpr));
        if (this.cover) {
            this.cover.width = this.canvas.width;
            this.cover.height = this.canvas.height;
        }
    }
    // ---------- 交互 ----------
    onDown = (e) => {
        this.dragging = true;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.canvas?.setPointerCapture?.(e.pointerId);
    };
    onMove = (e) => {
        if (!this.dragging)
            return;
        this.yaw += (e.clientX - this.lastX) * 0.006;
        this.pitch = clamp(this.pitch + (e.clientY - this.lastY) * 0.004, -0.5, 0.6);
        this.lastX = e.clientX;
        this.lastY = e.clientY;
    };
    onUp = (e) => {
        if (this.dragging && this.canvas && Math.hypot(e.clientX - this.lastX, e.clientY - this.lastY) < 4)
            this.spawnSpark(e);
        this.dragging = false;
        this.canvas?.releasePointerCapture?.(e.pointerId);
    };
    onWheel = (e) => { e.preventDefault(); this.dist = clamp(this.dist + e.deltaY * 0.012, 12, 38); };
    spawnSpark(e) {
        const r = this.canvas.getBoundingClientRect();
        const x = e.clientX - r.left, y = e.clientY - r.top;
        const n = this.tier === 'desktop' ? 26 : 14;
        for (let i = 0; i < n; i++) {
            const a = Math.random() * Math.PI * 2, sp = 0.4 + Math.random() * 2.4;
            this.sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 1, life: 1 });
        }
    }
    // ---------- 帧 ----------
    frame(t) {
        if (!this.gl || !this.canvas || !this.visible)
            return;
        this.syncCanvasSize();
        this.motion = this.ctx.motion();
        const s = this.ctx.getState();
        const dt = Math.min(0.05, (t - (this.lastT || t)) / 1000);
        this.lastT = t;
        const speed = this.motion === 'static' ? 0 : (s.playing ? s.rate || 1 : 0.12);
        this.time += dt * speed;
        const rawAmp = s.playing && this.motion !== 'static' ? this.ctx.amplitude() : 0;
        this.beat += (clamp(rawAmp * 1.6, 0, 1) - this.beat) * Math.min(1, dt * 8);
        // 开场：移动端缩短到 ~4.5s，让树尽快完整成形（桌面保留 ~7s 的完整螺旋编排）
        const introMs = this.tier === 'desktop' ? 7200 : 4500;
        const intro = clamp((t - this.introStart) / (this.motion === 'static' ? 1 : introMs), 0, 1);
        const grow = intro < 1 ? intro : 1;
        const aspect = Math.max(0.1, this.w / Math.max(1, this.h));
        // 相机：竖屏水平视野窄，按宽高比自适应拉远 + 放大垂直 FOV，确保树顶与星盘完整入镜
        const framing = aspect < 0.85 ? (0.85 / aspect) * 0.92 : 1;
        const camZ = lerp(34, this.dist * framing, grow * grow * (3 - 2 * grow));
        const eye = [Math.sin(this.yaw) * camDist(camZ, this.pitch), Math.sin(this.pitch) * camZ + 1.2, Math.cos(this.yaw) * camDist(camZ, this.pitch)];
        const fov = (aspect < 0.85 ? 46 : 38) * Math.PI / 180;
        const proj = perspective(fov, aspect, 0.1, 120);
        const view = lookAt(eye, [0, 0.4, 0], [0, 1, 0]);
        const model = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
        const gl = this.gl;
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE); // 加法混合：星辉
        gl.useProgram(this.program);
        gl.bindVertexArray(this.vao);
        gl.uniformMatrix4fv(this.uni.uProj, false, proj);
        gl.uniformMatrix4fv(this.uni.uView, false, view);
        gl.uniformMatrix4fv(this.uni.uModel, false, model);
        gl.uniform1f(this.uni.uTime, this.time);
        gl.uniform1f(this.uni.uGrow, grow);
        gl.uniform1f(this.uni.uSpread, 0);
        gl.uniform1f(this.uni.uBeat, this.beat);
        gl.uniform1f(this.uni.uPointScale, this.tier === 'desktop' ? 5.2 : 4.4);
        gl.drawArrays(gl.POINTS, 0, this.geom.count);
        gl.bindVertexArray(null);
        this.drawCover(dt, s.playing);
        if (this.wrap)
            this.wrap.style.setProperty('--srp-xmas-glow', String(0.15 + this.beat * 0.5));
    }
    drawCover(dt, playing) {
        const c = this.cover?.getContext('2d');
        if (!c || !this.cover)
            return;
        const W = this.w, H = this.h, d = this.dpr;
        c.setTransform(d, 0, 0, d, 0, 0);
        c.clearRect(0, 0, W, H);
        const flow = this.motion === 'static' ? 0 : dt;
        // 舞台柔光：半径取 min(W,H)/2，保证到画布上下边缘时恰好衰减为全透明，
        // 与下方页面底色无缝衔接，不在 stage 底边形成亮暗分界线。
        const R = Math.min(W, H) * 0.5;
        const glow = c.createRadialGradient(W * 0.5, H * 0.5, 0, W * 0.5, H * 0.5, R);
        glow.addColorStop(0, 'rgba(73,230,163,0.10)');
        glow.addColorStop(0.45, 'rgba(255,198,92,0.045)');
        glow.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = glow;
        c.fillRect(0, 0, W, H);
        // 飘雪
        c.fillStyle = 'rgba(224,244,255,0.5)';
        for (const f of this.flakes) {
            if (flow)
                f.y = (f.y + f.s * flow * (playing ? 1.6 : 0.6)) % 1;
            c.beginPath();
            c.arc(f.x * W, f.y * H, f.r, 0, Math.PI * 2);
            c.fill();
        }
        // 流星（偶发）
        if (flow && Math.random() < 0.004) {
            this.sparks.push({ x: Math.random() * W, y: Math.random() * H * 0.4, vx: 3, vy: 1.6, life: 1 });
        }
        // 点击星光
        c.globalCompositeOperation = 'lighter';
        for (let i = this.sparks.length - 1; i >= 0; i--) {
            const p = this.sparks[i];
            p.x += p.vx * dt * 60;
            p.y += p.vy * dt * 60;
            p.vy += 0.02 * dt * 60;
            p.life -= dt * 0.9;
            if (p.life <= 0) {
                this.sparks.splice(i, 1);
                continue;
            }
            c.globalAlpha = clamp(p.life, 0, 1);
            c.fillStyle = '#ffe3a0';
            c.beginPath();
            c.arc(p.x, p.y, 2.2 * p.life + 0.4, 0, Math.PI * 2);
            c.fill();
        }
        c.globalAlpha = 1;
        c.globalCompositeOperation = 'source-over';
    }
    destroy() {
        this.offFns.forEach((f) => f());
        this.offFns = [];
        this.ro?.disconnect();
        this.ro = null;
        if (this.gl) {
            const gl = this.gl;
            gl.deleteBuffer(this.bufTree);
            gl.deleteBuffer(this.bufSeed);
            gl.deleteBuffer(this.bufGalaxy);
            gl.deleteVertexArray(this.vao);
            if (this.program)
                gl.deleteProgram(this.program);
            const ext = gl.getExtension('WEBGL_lose_context');
            ext?.loseContext();
        }
        this.gl = null;
        this.program = null;
        this.vao = null;
        this.geom = null;
        this.wrap?.remove();
        this.canvas = null;
        this.cover = null;
        this.wrap = null;
        this.host = null;
        this.lyricsPanel = null;
        this.lyricLines = null;
        this.toolbar = null;
        this.sparks = [];
        this.flakes = [];
    }
}
function camDist(z, pitch) { return z * Math.cos(pitch); }
