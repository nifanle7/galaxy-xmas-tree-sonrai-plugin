// 内置插件：星河粒子圣诞树（official.galaxy-xmas-tree）。
// 纯 WebGL2 + 程序化生成，零外部资源；与播放器状态/振幅联动；支持有/无歌词双布局与移动端降级。
import type { MotionMode, PluginController, PluginContext, PluginFactory, PluginManifest, PluginState } from './types'

export const manifest: PluginManifest = {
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
}

// ---------- shader ----------
// 借鉴参考项目 zwxll/galaxy-christmas-tree 的做法：
//  · HDR 色板（颜色值 >1.0）+ 每粒子亮度增益 aGain
//  · sprite 用「高斯核 + 宽晕」双 exp 曲线（kind 分型的简化版）
//  · 亮度经 u_densityNormalizer 归一，最后由后期合成做曝光压缩（见 POST 阶段）
const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec4 aTree;    // xyz=树坐标 w=色相(0..1)
layout(location=1) in vec4 aSeed;    // x=螺旋角 y=deco标记 z=亮度增益 w=闪烁相位
layout(location=2) in vec4 aGalaxy;  // xyz=星系散点
uniform mat4 uProj; uniform mat4 uView; uniform mat4 uModel;
uniform float uTime; uniform float uGrow; uniform float uSpread; uniform float uBeat;
uniform float uPointScale;
out vec3 vColor; out float vAlpha; out float vGain;
const float PI = 3.14159265;
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }
vec3 palette(float h){
  // HDR 圣诞彩灯（值可 >1，交给后期曝光压缩）：绿/金/红/青/暖白
  vec3 green=vec3(0.55,2.05,0.95), gold=vec3(2.35,1.85,0.70),
       red=vec3(2.20,0.55,0.55), cyan=vec3(0.60,1.95,2.30), white=vec3(2.60,2.55,2.35);
  float s = h*5.0;
  if(s<1.0) return mix(green,gold,smoothstep(0.0,1.0,s));
  if(s<2.0) return mix(gold,red,smoothstep(0.0,1.0,s-1.0));
  if(s<3.0) return mix(red,cyan,smoothstep(0.0,1.0,s-2.0));
  if(s<4.0) return mix(cyan,white,smoothstep(0.0,1.0,s-3.0));
  return mix(white,green,smoothstep(0.0,1.0,s-4.0));
}
void main(){
  vec3 tree = aTree.xyz;
  // 无开场动画：粒子直接在树位（保留散点插值钩子 uSpread）
  float ang = aSeed.x + uTime*0.02;
  vec3 swirl = vec3(aGalaxy.x*cos(ang)-aGalaxy.z*sin(ang), aGalaxy.y, aGalaxy.x*sin(ang)+aGalaxy.z*cos(ang));
  vec3 p = mix(tree, swirl*2.2, uSpread);
  // 整体缓慢自转 + 呼吸
  float spin = uTime*0.12;
  p.xz = rot(spin)*p.xz;
  p *= 1.0 + uBeat*0.025;
  vec4 world = uModel*vec4(p,1.0);
  vec4 vp = uView*world;
  gl_Position = uProj*vp;
  // 闪烁：每粒子独立相位与速度（借鉴参考 pulse = 0.84+0.16*sin(t*(1.5+speed)+phase*7.2)）
  float twinkle = 0.84 + 0.16*sin(uTime*(1.1+aSeed.w*1.4) + aSeed.w*43.0);
  float deco = max(0.0, aSeed.y);
  float decoBoost = 1.0 + deco*1.6;       // 彩灯粒子放大
  gl_PointSize = clamp(uPointScale*(0.5+0.5*aTree.w)*twinkle*(1.0+uBeat*0.3)*decoBoost * (34.0/max(6.0,-vp.z)), 1.2, 64.0);
  vColor = palette(aTree.w);
  vGain = aSeed.z;                        // 每粒子亮度增益（0.35~1.3）
  vAlpha = twinkle * (0.75+0.25*uBeat) * mix(0.55, 1.0, aSeed.y);
}`;
const FRAG = `#version 300 es
precision mediump float;
in vec3 vColor; in float vAlpha; in float vGain; out vec4 outColor;
void main(){
  // 双 exp 曲线：紧凑高斯核（亮核）+ 宽缓晕（发光体），参考项目 kind 分型的简化
  vec2 p = gl_PointCoord*2.0-1.0;
  float rr = dot(p,p);
  if(rr>1.0) discard;
  float glow = 0.92*exp(-rr*13.0) + 0.05*exp(-rr*2.4);
  vec3 emission = vColor * glow * vGain;
  outColor = vec4(emission, vAlpha);
}`;

// ---------- 后期：1/4 分辨率两遍高斯泛光 + 合成（借鉴参考项目 Experience.js） ----------
// 场景渲染到 FBO（HDR 加法混合）→ 降采样提取亮部并横向/纵向模糊 → 合成时叠加 bloom，
// 用 1-exp(-hdr*exposure) 做色调压缩，再叠加天空中心辉光与暗角，产生参考图的"满屏发光"质感。
const QUAD_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main(){ vUv = aPos*0.5+0.5; gl_Position = vec4(aPos,0.0,1.0); }`;

const BLUR_FS = `#version 300 es
precision mediump float;
in vec2 vUv; out vec4 fragColor;
uniform sampler2D u_tex; uniform vec2 u_step;
void main(){
  // 5-tap 高斯（参考项目同款权重 0.3162162/0.0702703）
  vec3 c = texture(u_tex, vUv).rgb * 0.2270270;
  c += texture(u_tex, vUv + u_step*1.3846154).rgb * 0.3162162;
  c += texture(u_tex, vUv - u_step*1.3846154).rgb * 0.3162162;
  c += texture(u_tex, vUv + u_step*3.2307692).rgb * 0.0702703;
  c += texture(u_tex, vUv - u_step*3.2307692).rgb * 0.0702703;
  fragColor = vec4(c, 1.0);
}`;

// ---------- 树顶五角星：独立单点 SDF shader（对齐参考项目 STAR_VS/STAR_FS） ----------
// 一个超大 gl_PointSize 的点，FS 内用 SDF 画出锐利五角星轮廓 + 星芒 + 光晕。
const STAR_OUTLINE = [
  [0, 1], [0.27038122, 0.37214782], [0.95105652, 0.30901699], [0.43748599, -0.14214782],
  [0.58778525, -0.80901699], [0, -0.38196601], [-0.58778525, -0.80901699], [-0.43748599, -0.14214782],
  [-0.95105652, 0.30901699], [-0.27038122, 0.37214782],
]
const STAR_UV_SCALE = 2.15
const STAR_OUTLINE_SCALE = 0.83
const STAR_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uProj; uniform mat4 uView; uniform mat4 uModel;
uniform float uTime;
out float v_flash;
void main(){
  vec4 world = uModel*vec4(aPos,1.0);
  vec4 vp = uView*world;
  gl_Position = uProj*vp;
  // 星的呼吸闪烁
  v_flash = 0.82 + 0.18*sin(uTime*1.4);
  gl_PointSize = clamp(1019.0/max(6.0,-vp.z), 118.0, 438.0);  // 再放大 40%
}`;
const STAR_FS = `#version 300 es
precision highp float;
uniform float uTime;
in float v_flash; out vec4 fragColor;
float star5_sdf(vec2 p){
  const vec2 v[10] = vec2[10](
    vec2(0.0,1.0), vec2(0.27038122,0.37214782), vec2(0.95105652,0.30901699), vec2(0.43748599,-0.14214782),
    vec2(0.58778525,-0.80901699), vec2(0.0,-0.38196601), vec2(-0.58778525,-0.80901699), vec2(-0.43748599,-0.14214782),
    vec2(-0.95105652,0.30901699), vec2(-0.27038122,0.37214782)
  );
  p /= ${STAR_OUTLINE_SCALE};
  float d2 = 100.0;
  bool inside = false;
  for(int i=0;i<10;++i){
    vec2 a=v[i], b=v[(i+1)%10];
    vec2 e=b-a, w=p-a;
    vec2 nearest = w - e*clamp(dot(w,e)/dot(e,e),0.0,1.0);
    d2 = min(d2, dot(nearest,nearest));
    if((a.y>p.y)!=(b.y>p.y)){
      float cx = a.x + (p.y-a.y)*(b.x-a.x)/(b.y-a.y);
      if(p.x<cx) inside=!inside;
    }
  }
  return ${STAR_OUTLINE_SCALE}*sqrt(d2)*(inside?-1.0:1.0);
}
void main(){
  if(v_flash<=0.001) discard;
  vec2 pc = gl_PointCoord*2.0-1.0;
  vec2 p = vec2(pc.x,-pc.y)*${STAR_UV_SCALE};
  float sd = star5_sdf(p)-0.006;
  float aa = max(fwidth(sd),0.006);
  float coverage = 1.0-smoothstep(-aa,aa,sd);
  float center = exp(-dot(p,p)*6.0);
  vec3 body = mix(vec3(2.4,1.75,0.62), vec3(3.4,3.0,2.3), center)*coverage;
  float r = length(p);
  float ang = atan(p.y,p.x);
  float rays1 = pow(abs(cos((ang-uTime*0.12)*2.0)),18.0)*exp(-r*1.45);
  float rays2 = pow(abs(cos((ang+uTime*0.08+0.785398)*2.0)),26.0)*exp(-r*1.95)*0.58;
  float flare = exp(-abs(p.y)*22.0)*exp(-abs(p.x)*1.35)*(0.28+0.06*sin(uTime*2.3));
  float fade = (1.0-smoothstep(1.60,2.10,r))*(1.0-smoothstep(1.70,2.10,abs(p.x)));
  float halo = exp(-max(sd,0.0)*7.0)*(1.0-coverage)*0.34;
  vec3 glow = (vec3(2.4,1.75,0.62)*0.36+vec3(0.14))*halo;
  vec3 emission = body + glow + (vec3(1.2,1.05,0.75)*(rays1+rays2)+vec3(0.5,0.45,0.3)*flare)*fade;
  fragColor = vec4(emission*v_flash, 1.0);
}`;

const COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 fragColor;
uniform sampler2D u_scene;   // 原始场景（含清晰细节）
uniform sampler2D u_bloom;   // 模糊后的泛光层
uniform float u_time;
uniform float u_exposure;    // 曝光压缩系数
uniform float u_bloomStrength;
uniform float u_aspect;
void main(){
  vec3 hdr = texture(u_scene, vUv).rgb + texture(u_bloom, vUv).rgb * u_bloomStrength;
  // 曝光压缩（参考项目 1-exp(-hdr*exposure)）：超亮区域平滑压向白，保留色相
  vec3 color = vec3(1.0) - exp(-max(hdr, vec3(0.0)) * u_exposure);
  color = pow(color, vec3(1.04));
  // 天空氛围：与播放器纯黑背景一致——canvas 内不再自带绿色/暖色底，
  // 避免画布矩形与页面其余区域出现明显色差；树的辉光完全由粒子泛光提供。
  vec2 uv = (vUv - 0.5) * vec2(u_aspect, 1.0);
  vec3 sky = vec3(0.0);
  // 四边柔和淡出到纯黑：canvas 铺满后，边缘内容平滑衰减，与播放器纯黑背景无缝融合，
  // 不再出现「左/下有一条矩形分界线」的割裂感。
  float edgeX = smoothstep(0.0, 0.10, vUv.x) * smoothstep(0.0, 0.10, 1.0 - vUv.x);
  float edgeY = smoothstep(0.0, 0.10, vUv.y) * smoothstep(0.0, 0.10, 1.0 - vUv.y);
  float edge = edgeX * edgeY;
  // 轻微暗角
  float vig = 1.0 - 0.14 * smoothstep(0.30, 1.35, length(uv));
  vec3 finalCol = (color + sky) * vig * edge;
  // 蓝噪声抖动去色带（参考项目同款 ign）
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy + fract(u_time*13.7)*64.0, vec2(0.06711056, 0.00583715))));
  finalCol += (ign - 0.5) * (1.35/255.0);
  fragColor = vec4(max(finalCol, vec3(0.0)), 1.0);
}`;

// ---------- math ----------
type Mat4 = Float32Array
function perspective(fovy: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far)
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0])
}
function lookAt(eye: number[], center: number[], up: number[]): Mat4 {
  const z = norm(sub(eye, center)), x = norm(cross(up, z)), y = cross(z, x)
  return new Float32Array([
    x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
    -dot(x, eye), -dot(y, eye), -dot(z, eye), 1,
  ])
}
const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: number[]) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

// 确定性伪随机（同一实例每次生成一致，避免 resize 时画面跳动）
function mulberry(seed: number) {
  let s = seed >>> 0
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

// ---------- geometry ----------
// 树体结构完全对齐参考项目 zwxll/galaxy-christmas-tree 的 TreeParticles.js：
//  · 一条 4.85 圈的连续螺旋丝带（helixPoint）作树身骨架，含主丝带/亮边细丝/垂落流苏/体积填充
//  · 树底「银河圆盘」：12 道波纹同心环 + 4 条旋臂 + 星芒 + 中心光核（参考图里画面 70% 的重量）
//  · 珠光装饰球、背景星辰、底座外圈星尘
interface Geom { tree: Float32Array; seed: Float32Array; galaxy: Float32Array; count: number }

// 树体螺旋参数（与参考一致：底半径 3.72、高 9.5、4.85 圈、底部抬离地面 0.88）
const TREE_HEIGHT = 9.5, TREE_BOTTOM = 0.88, TREE_TURNS = 4.85, TREE_BASE_R = 3.72
function helixPoint(t: number, shift = 0): [number, number, number] {
  const rem = Math.max(0, 1 - t)
  const r = TREE_BASE_R * Math.pow(rem, 0.90)
  const angle = Math.PI * 2 * TREE_TURNS * t + 0.35 + shift
  const y = TREE_BOTTOM + (TREE_HEIGHT - TREE_BOTTOM) * t
  return [r, angle, y]
}
function ribbonWidth(t: number): number {
  const rem = Math.max(0, 1 - t)
  const wave = 0.32 + 0.095 * Math.pow(Math.sin(t * Math.PI * 2 * 2.4 + 0.6), 2)
  return Math.min(wave * Math.sqrt(rem), (0.72 * (TREE_HEIGHT - TREE_BOTTOM) / 0.90) * rem)
}
const smooth01 = (x: number) => { const v = clamp(x, 0, 1); return v * v * (3 - 2 * v) }

function buildGeom(count: number): Geom {
  const rnd = mulberry(20251225)
  const tree = new Float32Array(count * 4)
  const seed = new Float32Array(count * 4)
  const galaxy = new Float32Array(count * 3)
  // 参考项目底座盘半径到 16.5，画面上树底那圈银河盘极大；我们在 y=0 平面铺开
  const put = (x: number, y: number, z: number, hue: number, deco = 0, gain?: number) => {
    const i = put.i++
    if (i >= count) return
    tree[i * 4] = x; tree[i * 4 + 1] = y; tree[i * 4 + 2] = z; tree[i * 4 + 3] = hue
    seed[i * 4] = rnd() * Math.PI * 2
    seed[i * 4 + 1] = deco
    seed[i * 4 + 2] = gain ?? (0.28 + rnd() * 0.62)
    seed[i * 4 + 3] = rnd()
    const ga = rnd() * Math.PI * 2, gr = 4 + rnd() * 9
    galaxy[i * 3] = Math.cos(ga) * gr
    galaxy[i * 3 + 1] = (rnd() - 0.5) * 7
    galaxy[i * 3 + 2] = Math.sin(ga) * gr
  }
  put.i = 0
  const N = count
  // 配额（比例对齐参考项目：底座占大头，树身次之）
  const n = (frac: number) => Math.floor(N * frac)

  // —— 1. 银河底座：12 道波纹同心环（~20%）——
  {
    const rings = [2, 2.7, 3.5, 4.4, 5.4, 6.5, 7.7, 9, 10.4, 11.9, 13.5, 15.3]
    const weight = rings.map((r) => Math.pow(r, 0.8))
    const wsum = weight.reduce((a, b) => a + b, 0)
    const pickRing = () => { let r = rnd() * wsum; for (let i = 0; i < rings.length; i++) { r -= weight[i]; if (r <= 0) return i } return rings.length - 1 }
    const c = n(0.17)
    for (let i = 0; i < c; i++) {
      const base = rings[pickRing()]
      const a = rnd() * Math.PI * 2
      let r = base + 0.075 * Math.sin(3 * a + base * 0.8) + 0.04 * Math.sin(7 * a - base) + (rnd() - 0.5) * 2 * (0.10 + base * 0.016)
      const edge = smooth01((r - 10.5) / 6.5)
      r += 0.10 * Math.pow(Math.max(0, r - 10), 2)
      const gain = (0.45 + rnd() * 0.5) * (1 - edge)
      put(r * Math.cos(a), 0.02 + (rnd() - 0.5) * 0.08, r * Math.sin(a), rnd() < 0.7 ? 0.2 + rnd() * 0.06 : 0.02 + rnd() * 0.06, 0, gain)
    }
  }
  // —— 2. 底座星云盘 + 四条旋臂（~13%）——
  {
    const c = n(0.08)
    for (let i = 0; i < c; i++) {
      let r = Math.sqrt(rnd() * (16.6 * 16.6 - 4 * 4) + 4 * 4)
      const a = rnd() * Math.PI * 2
      const edge = smooth01((r - 10.5) / 6.5)
      r += 0.10 * Math.pow(Math.max(0, r - 10), 2)
      const gain = (0.25 + rnd() * 0.47) * (1 - edge)
      put(r * Math.cos(a), 0.01 + (rnd() - 0.5) * 0.1, r * Math.sin(a), rnd() < 0.6 ? 0.2 + rnd() * 0.06 : 0.42 + rnd() * 0.06, 0, gain)
    }
    const c2 = n(0.045)
    for (let i = 0; i < c2; i++) {
      const arm = Math.floor(rnd() * 4)
      let r = 2.5 + rnd() * 13.5
      const a = arm * Math.PI / 2 + r * 0.33 + (rnd() - 0.5) * 0.2
      const f = (0.28 + rnd() * 0.52) * (1 - smooth01((r - 10.5) / 6.5))
      put(r * Math.cos(a), 0.04 + (rnd() - 0.5) * 0.07, r * Math.sin(a), arm === 1 ? 0.42 + rnd() * 0.04 : 0.2 + rnd() * 0.05, 0, f)
    }
  }
  // —— 3. 树身：主螺旋丝带（~20%）——
  {
    const c = n(0.20)
    for (let i = 0; i < c; i++) {
      let t = Math.pow(rnd(), 1.15)   // 按弧长近似偏置，底部更密
      if (t > 0.93) t = 0.93 + (t - 0.93) * 0.25   // 顶部强烈稀疏，与顶星分离
      const [r0, a0, y0] = helixPoint(t)
      const w = ribbonWidth(t)
      const across = rnd() * 2 - 1
      const meridian = across * w
      const slope = (-0.9 * TREE_BASE_R) / (TREE_HEIGHT - TREE_BOTTOM) * Math.pow(Math.max(0.001, 1 - t), -0.1)
      const r = r0 + meridian * (-0.38) + (rnd() - 0.5) * 2 * (0.032 * Math.sqrt(1 - t) + 0.002)
      const a = a0 + (rnd() - 0.5) * 0.048
      const y = y0 + meridian * (1.0 - slope * 0.04) + (rnd() - 0.5) * 2 * (0.025 * Math.sqrt(1 - t) + 0.002)
      // 丝带以暖金为主、点缀彩色（参考图丝带是暖白金）
      const pick = rnd()
      const hue = pick < 0.62 ? 0.2 + rnd() * 0.05 : pick < 0.82 ? 0.86 + rnd() * 0.06
        : pick < 0.92 ? 0.02 + rnd() * 0.04 : 0.42 + rnd() * 0.04
      const gain = (0.48 + rnd() * 0.48) * (0.45 + 0.55 * smooth01(t / 0.14))
      put(r * Math.cos(a), y, r * Math.sin(a), hue, 0, gain)
    }
  }
  // —— 4. 螺旋亮边细丝（~7%）——
  {
    const c = n(0.07)
    for (let i = 0; i < c; i++) {
      const t = Math.pow(rnd(), 1.15)
      const [r0, a0, y0] = helixPoint(t)
      const w = ribbonWidth(t)
      const across = [-0.75, -0.28, 0.33, 0.78][Math.floor(rnd() * 4)] + (rnd() - 0.5) * 0.22
      const r = r0 - across * w * 0.38 + (rnd() - 0.5) * 2 * (0.022 * Math.sqrt(1 - t) + 0.001)
      const y = y0 + across * w + (rnd() - 0.5) * 2 * (0.017 * Math.sqrt(1 - t) + 0.001)
      const gain = (0.85 + rnd() * 0.3) * (0.40 + 0.60 * smooth01(t / 0.12))
      put(r0 * Math.cos(a0), y, r0 * Math.sin(a0), 0.86 + rnd() * 0.06, 0, gain)   // 珍珠白亮边
    }
  }
  // —— 5. 垂落流苏（~8%）——
  {
    const c = n(0.08)
    for (let i = 0; i < c; i++) {
      const t = Math.pow(rnd(), 1.15) * 0.94
      const [r0, a0, y0] = helixPoint(t)
      const along = Math.pow(rnd(), 0.6)
      const drop = (0.28 + 0.42 * (1 - t)) * along
      const r = r0 + drop * 0.20 + (rnd() - 0.5) * 2 * 0.12 * Math.sqrt(1 - t)
      const a = a0 + (rnd() - 0.5) * 0.046
      const y = y0 - drop + (rnd() - 0.5) * 2 * 0.10 * Math.sqrt(1 - t)
      const hue = rnd() < 0.5 ? 0.2 + rnd() * 0.05 : 0.42 + rnd() * 0.04
      put(r * Math.cos(a), y, r * Math.sin(a), hue, 0, 0.35 + rnd() * 0.5)
    }
  }
  // —— 6. 树内体积填充（~10%）——
  {
    const c = n(0.10)
    for (let i = 0; i < c; i++) {
      const t = Math.pow(rnd(), 1.25) * 0.96
      const [mr, , y] = helixPoint(t)
      const a = rnd() * Math.PI * 2
      const r = mr * Math.sqrt(0.035 + rnd() * 0.965)
      const hue = rnd() < 0.55 ? 0.02 + rnd() * 0.04 : rnd() < 0.6 ? 0.42 + rnd() * 0.04 : 0.2 + rnd() * 0.04
      put(r * Math.cos(a), y, r * Math.sin(a), hue, 0, 0.32 + rnd() * 0.5)
    }
  }
  // —— 7. 树体珠光装饰球（~3%，650 颗级别：大颗稀疏）——
  {
    const c = n(0.03)
    for (let i = 0; i < c; i++) {
      const t = Math.pow(rnd(), 1.45) * 0.93
      const [mr, , y] = helixPoint(t)
      const a = rnd() * Math.PI * 2
      const r = mr * Math.sqrt(0.04 + rnd() * 0.92)
      const szBig = rnd() < 0.055
      const hue = rnd() < 0.4 ? 0.86 + rnd() * 0.06 : rnd() < 0.6 ? 0.2 + rnd() * 0.05 : rnd() < 0.6 ? 0.42 + rnd() * 0.04 : 0.02 + rnd() * 0.04
      put(r * Math.cos(a), y, r * Math.sin(a), hue, szBig ? 1 : 0.55, 1.15)
    }
  }
  // —— 8. 树身十字闪烁星芒（少量大亮点）——
  {
    const c = n(0.008)
    for (let i = 0; i < c; i++) {
      const t = Math.pow(rnd(), 1.25) * 0.92
      const [mr, , y] = helixPoint(t)
      const r = mr * (0.45 + rnd() * 0.58)
      const a = rnd() * Math.PI * 2
      put(r * Math.cos(a), y, r * Math.sin(a), [0.86, 0.2, 0.02][Math.floor(rnd() * 3)], 1, 1.35)
    }
  }
  // —— 9. 遥远背景星辰（~12%）——
  {
    const c = n(0.10)
    for (let i = 0; i < c; i++) {
      const x = (rnd() - 0.5) * 2 * 45
      const y = -7 + rnd() * 40
      const z = (rnd() - 0.5) * 2 * 45
      const pick = rnd()
      const hue = pick < 0.4 ? 0.86 + rnd() * 0.06 : pick < 0.62 ? 0.2 + rnd() * 0.06 : pick < 0.85 ? 0.42 + rnd() * 0.05 : 0.02 + rnd() * 0.05
      put(x, y, z, hue, 0, 0.45 + rnd() * 0.7)
    }
  }
  // —— 10. 飘落雪花粒子（3D，~5%）——
  {
    const c = n(0.05)
    for (let i = 0; i < c; i++) {
      const x = (rnd() - 0.5) * 2 * 18
      const y = -4 + rnd() * 31
      const z = (rnd() - 0.5) * 2 * 18
      const pick = rnd()
      const hue = pick < 0.4 ? 0.86 + rnd() * 0.06 : pick < 0.62 ? 0.2 + rnd() * 0.06 : pick < 0.85 ? 0.42 + rnd() * 0.05 : 0.02 + rnd() * 0.05
      put(x, y, z, hue, 0, 0.68 + rnd() * 0.57)
    }
  }
  // —— 11. 底座外圈补充星尘（~9%）——
  {
    const c = n(0.07)
    for (let i = 0; i < c; i++) {
      let r = Math.sqrt(rnd() * (16.5 * 16.5 - 3.8 * 3.8) + 3.8 * 3.8)
      const a = rnd() * Math.PI * 2
      const gain = (0.65 + rnd() * 0.5) * (1 - smooth01((r - 10.5) / 6.5))
      r += 0.10 * Math.pow(Math.max(0, r - 10), 2)
      const hue = rnd() < 0.5 ? 0.86 + rnd() * 0.06 : rnd() < 0.6 ? 0.2 + rnd() * 0.05 : 0.42 + rnd() * 0.05
      put(r * Math.cos(a), 0.025 + rnd() * 0.075, r * Math.sin(a), hue, 0, gain)
    }
  }
  // 若因取整多出空槽，用底座星尘补齐
  for (let i = put.i; i < N; i++) {
    const r = Math.sqrt(rnd() * (16 * 16 - 3 * 3) + 3 * 3)
    const a = rnd() * Math.PI * 2
    put(r * Math.cos(a), 0.03, r * Math.sin(a), 0.2 + rnd() * 0.06, 0, 0.3 + rnd() * 0.4)
  }
  return { tree, seed, galaxy, count }
}

// 跨 stage 重挂保留开场状态（切歌词页会 unmount/remount PluginStage）。
// 记录 contentKey：若重挂时发现曲目已变，则重新开场而非续上旧开场。

// ---------- controller ----------
export const create: PluginFactory = (ctx) => new XmasTreeController(ctx)

class XmasTreeController implements PluginController {
  private ctx: PluginContext
  private host: HTMLElement | null = null
  private wrap: HTMLDivElement | null = null
  private canvas: HTMLCanvasElement | null = null
  private cover: HTMLCanvasElement | null = null // 2D 叠层：飘雪 + 流星 + 点击星光
  private lyricsPanel: HTMLDivElement | null = null
  private lyricLines: HTMLDivElement | null = null
  private gl: WebGL2RenderingContext | null = null
  private program: WebGLProgram | null = null
  private vao: WebGLVertexArrayObject | null = null
  private geom: Geom | null = null
  private bufTree: WebGLBuffer | null = null
  private bufSeed: WebGLBuffer | null = null
  private bufGalaxy: WebGLBuffer | null = null
  private uni: Record<string, WebGLUniformLocation | null> = {}
  // 后期管线资源
  private postProg: WebGLProgram | null = null
  private blurProg: WebGLProgram | null = null
  private quadVao: WebGLVertexArrayObject | null = null
  private sceneFBO: WebGLFramebuffer | null = null
  private sceneTex: WebGLTexture | null = null
  private bloomA: WebGLFramebuffer | null = null
  private bloomATex: WebGLTexture | null = null
  private bloomB: WebGLFramebuffer | null = null
  private bloomBTex: WebGLTexture | null = null
  private fboW = 0; private fboH = 0
  // 树顶五角星（单点 SDF）
  private starProg: WebGLProgram | null = null
  private starVao: WebGLVertexArrayObject | null = null
  private starUni: Record<string, WebGLUniformLocation | null> = {}
  private offFns: (() => void)[] = []
  private ro: ResizeObserver | null = null
  private w = 0; private h = 0; private dpr = 1
  /** 尺寸防抖：宿主闲置收起/恢复有 0.5s 高度过渡，逐帧同步会重建 WebGL 缓冲区与 FBO
   *  （车机浏览器上引起闪烁/白屏）。过渡期间保留旧缓冲尺寸由 CSS 缩放显示，稳定后再同步一次。 */
  private resizeTimer = 0
  private resizeTarget: { w: number; h: number; dpr: number } | null = null
  private sizeInitialized = false
  private yaw = 0; private pitch = 0; private dist = 22
  private dragging = false; private lastX = 0; private lastY = 0
  private motion: MotionMode = 'full'
  private view: 'play' | 'lyrics' = 'play'
  private tier: 'desktop' | 'mobile' | 'low' = 'desktop'
  private visible = true
  private time = 0; private lastT = 0; private beat = 0
  private lastContentKey = ''
  private lyricIndex = -1; private lyricKey = ''
  private sparks: { x: number; y: number; vx: number; vy: number; life: number }[] = []
  private flakes: { x: number; y: number; r: number; s: number; rot: number; a: number }[] = []
  /** 背景彩色散景光斑（参考图背景里的虚化彩点）。 */
  private bokeh: { x: number; y: number; r: number; c: string }[] = []

  constructor(ctx: PluginContext) { this.ctx = ctx }

  mount(container: HTMLElement, ctx: PluginContext): void {
    this.ctx = ctx
    this.motion = this.effectiveMotion()
    this.view = ctx.getState().view
    this.tier = this.pickTier()

    const wrap = document.createElement('div')
    wrap.className = 'srp-xmas'
    wrap.dataset.view = this.view
    wrap.dataset.tier = this.tier

    const stage = document.createElement('div')
    stage.className = 'srp-xmas-stage'
    const canvas = document.createElement('canvas')
    canvas.className = 'srp-xmas-canvas'
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', '3D 星河粒子圣诞树')
    const cover = document.createElement('canvas')
    cover.className = 'srp-xmas-cover'
    const info = document.createElement('div')
    info.className = 'srp-xmas-info'
    stage.append(canvas, cover, info)

    const lyrics = document.createElement('div')
    lyrics.className = 'srp-xmas-lyrics'
    const lyricLines = document.createElement('div')
    lyricLines.className = 'srp-xmas-lyric-lines'
    lyrics.append(lyricLines)

    // 已移除开场动画与「重播开场」按钮：改为纯旋转动效，舞台保持简洁
    wrap.append(stage, lyrics)
    container.append(wrap)
    this.host = container; this.wrap = wrap; this.canvas = canvas; this.cover = cover
    this.lyricsPanel = lyrics; this.lyricLines = lyricLines

    try {
      this.initGL(canvas)
    } catch (e) {
      this.ctx.log('error', `WebGL2 初始化失败: ${e}`)
      throw e // 交给宿主 onFatal 回退
    }
    this.buildParticles()
    this.initFlakes()

    const state = ctx.getState()
    this.lastContentKey = state.contentKey

    this.offFns.push(ctx.raf((t) => this.frame(t)))
    this.offFns.push(ctx.on('visibilitychange', (v) => {
      this.visible = v !== false
      // 回到前台时重置上一帧时间，避免 dt 突跳导致动画/粒子瞬移
      if (this.visible) this.lastT = 0
    }))
    this.offFns.push(ctx.subscribe(() => this.applyState()))

    this.applyState()
    this.renderInfo()
    this.renderLyrics()
    // 首帧由 syncCanvasSize() 以 canvas 实际显示尺寸初始化（mount 时布局尚未完成，clientWidth 可能为 0）
    this.w = container.clientWidth || 800
    this.h = container.clientHeight || 600

    this.ro = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver((es) => { const r = es[0]?.contentRect; if (r) this.resize(r.width, r.height, this.ctx) })
      : null
    this.ro?.observe(container)

    canvas.addEventListener('pointerdown', this.onDown)
    canvas.addEventListener('pointermove', this.onMove)
    canvas.addEventListener('pointerup', this.onUp)
    canvas.addEventListener('pointercancel', this.onUp)
    canvas.addEventListener('wheel', this.onWheel, { passive: false })
    this.offFns.push(() => {
      canvas.removeEventListener('pointerdown', this.onDown)
      canvas.removeEventListener('pointermove', this.onMove)
      canvas.removeEventListener('pointerup', this.onUp)
      canvas.removeEventListener('pointercancel', this.onUp)
      canvas.removeEventListener('wheel', this.onWheel)
    })
  }

  // 大屏车机（10 寸以上横屏）不该被降级：宿主 detectMotion 把车机一律判 static，
  // 这里按「视口够大」恢复 full，让树正常旋转、飘雪、粒子数保持桌面档。
  private effectiveMotion(): MotionMode {
    const raw = typeof this.ctx.motion === 'function' ? this.ctx.motion() : 'full'
    if (raw === 'full') return 'full'
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900
    // 横屏大屏（宽≥900 且高≥380）视为桌面，忽略车机的 static 降级
    if (vw >= 900 && vh >= 380 && vw / vh >= 1.2) return 'full'
    return raw
  }

  private pickTier(_w?: number, _h?: number): 'desktop' | 'mobile' | 'low' {
    // 档位只依赖「设备视口 + 动效策略」，绝不能用 canvas/stage 宽度：
    // 歌词布局会把 canvas 压缩，若据此判档会导致 desktop/mobile 来回跳，歌词位置不稳。
    const eff = this.effectiveMotion()
    if (eff === 'static' || eff === 'reduced') return 'low'
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440
    return vw < 1024 ? 'mobile' : 'desktop'
  }

  private initGL(canvas: HTMLCanvasElement): void {
    // preserveDrawingBuffer: true —— 车机浏览器在视图切换/合成时可能丢弃绘图缓冲区，
    // 保留缓冲区可避免丢帧瞬间露出白色（配合 canvas 纯黑背景兜底）。
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true })
    if (!gl) throw new Error('浏览器不支持 WebGL2')
    this.gl = gl
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src); gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader 编译失败')
      return s
    }
    const p = gl.createProgram()!
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT))
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAG))
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'program 链接失败')
    this.program = p
    for (const n of ['uProj', 'uView', 'uModel', 'uTime', 'uGrow', 'uSpread', 'uBeat', 'uPointScale']) {
      this.uni[n] = gl.getUniformLocation(p, n)
    }
    this.vao = gl.createVertexArray()
    this.initPost(gl, sh)
  }

  /** 初始化后期管线：全屏 quad + 泛光模糊程序 + HDR FBO。 */
  private initPost(gl: WebGL2RenderingContext, sh: (type: number, src: string) => WebGLShader): void {
    const pq = gl.createProgram()!
    gl.attachShader(pq, sh(gl.VERTEX_SHADER, QUAD_VS))
    gl.attachShader(pq, sh(gl.FRAGMENT_SHADER, COMPOSITE_FS))
    gl.linkProgram(pq)
    if (!gl.getProgramParameter(pq, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pq) || 'composite 链接失败')
    this.postProg = pq
    const pb = gl.createProgram()!
    gl.attachShader(pb, sh(gl.VERTEX_SHADER, QUAD_VS))
    gl.attachShader(pb, sh(gl.FRAGMENT_SHADER, BLUR_FS))
    gl.linkProgram(pb)
    if (!gl.getProgramParameter(pb, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pb) || 'blur 链接失败')
    this.blurProg = pb
    // 全屏三角形 quad
    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)
    const qb = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, qb)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)
    this.quadVao = vao
    // 星：单点（位置在树尖上方），同管线渲染进 HDR FBO
    const ps = gl.createProgram()!
    gl.attachShader(ps, sh(gl.VERTEX_SHADER, STAR_VS))
    gl.attachShader(ps, sh(gl.FRAGMENT_SHADER, STAR_FS))
    gl.linkProgram(ps)
    if (!gl.getProgramParameter(ps, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(ps) || 'star 链接失败')
    this.starProg = ps
    const svao = gl.createVertexArray()!
    gl.bindVertexArray(svao)
    const sb = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, sb)
    // 树尖正上方（贴近树尖，参考图星星就坐在树顶）
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, TREE_HEIGHT + 0.45, 0]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)
    this.starVao = svao
    for (const n of ['uProj', 'uView', 'uModel', 'uTime']) this.starUni[n] = gl.getUniformLocation(ps, n)
  }

  /** 创建/重建 HDR FBO（场景 1x + 泛光 1/4x 两张）。 */
  private ensureFBO(): boolean {
    const gl = this.gl
    if (!gl) return false
    const w = Math.max(1, Math.floor(this.canvas!.width)), h = Math.max(1, Math.floor(this.canvas!.height))
    if (this.sceneFBO && w === this.fboW && h === this.fboH) return true
    this.destroyFBO()
    const mkTex = (tw: number, th: number, hdr: boolean) => {
      const t = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texImage2D(gl.TEXTURE_2D, 0, hdr ? (gl as WebGL2RenderingContext).RGBA16F : gl.RGBA, tw, th, 0, gl.RGBA, hdr ? (gl as WebGL2RenderingContext).HALF_FLOAT : gl.UNSIGNED_BYTE, null)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      return t
    }
    const mkFBO = (t: WebGLTexture) => {
      const f = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, f)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0)
      return f
    }
    // 场景 FBO：优先 HDR 半浮点（加法混合累积 HDR 亮度），挂载后校验，
    // 不完整（部分驱动不支持渲染到 RGBA16F）则退回 UNSIGNED_BYTE。
    const mkFBOHdr = (tw: number, th: number) => {
      let tex = mkTex(tw, th, true)
      let fbo = mkFBO(tex)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.deleteTexture(tex); gl.deleteFramebuffer(fbo)
        tex = mkTex(tw, th, false)          // 回退 LDR
        fbo = mkFBO(tex)
      }
      return { tex, fbo }
    }
    const scene = mkFBOHdr(w, h)
    this.sceneTex = scene.tex; this.sceneFBO = scene.fbo
    const bw = Math.max(1, w >> 2), bh = Math.max(1, h >> 2)
    const bloom = mkFBOHdr(bw, bh)
    this.bloomATex = bloom.tex; this.bloomA = bloom.fbo
    const bloom2 = mkFBOHdr(bw, bh)
    this.bloomBTex = bloom2.tex; this.bloomB = bloom2.fbo
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.fboW = w; this.fboH = h
    return true
  }

  private destroyFBO(): void {
    const gl = this.gl
    if (!gl) return
    if (this.sceneTex) gl.deleteTexture(this.sceneTex)
    if (this.bloomATex) gl.deleteTexture(this.bloomATex)
    if (this.bloomBTex) gl.deleteTexture(this.bloomBTex)
    if (this.sceneFBO) gl.deleteFramebuffer(this.sceneFBO)
    if (this.bloomA) gl.deleteFramebuffer(this.bloomA)
    if (this.bloomB) gl.deleteFramebuffer(this.bloomB)
    this.sceneFBO = this.bloomA = this.bloomB = null
    this.sceneTex = this.bloomATex = this.bloomBTex = null
    this.fboW = 0; this.fboH = 0
  }

  private buildParticles(): void {
    const gl = this.gl!
    const counts = { desktop: 58000, mobile: 32000, low: 14000 }
    this.geom = buildGeom(counts[this.tier])
    const g = this.geom
    const bind = (loc: number, data: Float32Array, size: number) => {
      const b = gl.createBuffer()!
      gl.bindBuffer(gl.ARRAY_BUFFER, b)
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0)
      return b
    }
    gl.bindVertexArray(this.vao)
    this.bufTree = bind(0, g.tree, 4)
    this.bufSeed = bind(1, g.seed, 4)
    this.bufGalaxy = bind(2, g.galaxy, 3)
    gl.bindVertexArray(null)
  }

  private initFlakes(): void {
    const rnd = mulberry(777)
    // 雪花：数量按屏幕面积，尺寸与透明度随机（大的更显眼）
    const n = this.tier === 'desktop' ? 22 : 12
    this.flakes = Array.from({ length: n }, () => ({
      x: rnd(), y: rnd(),
      r: 4 + rnd() * 8,                        // 雪花半径（像素基准）
      s: 0.006 + rnd() * 0.016,                // 下落速度
      rot: rnd() * Math.PI * 2,                // 自转角度
      a: 0.14 + rnd() * 0.26,                  // 透明度（参考图雪花偏淡）
    }))
    // 背景彩色散景光斑：参考图背景里那些虚化的彩色圆点
    const COLORS = ['rgb(255,190,90)', 'rgb(90,220,170)', 'rgb(120,200,255)', 'rgb(255,120,130)']
    this.bokeh = Array.from({ length: this.tier === 'desktop' ? 18 : 10 }, () => ({
      x: rnd(), y: rnd(),
      r: 0.5 + rnd() * 1.5,
      c: COLORS[Math.floor(rnd() * COLORS.length)],
    }))
  }

  // ---------- 状态 ----------
  private applyState(): void {
    const s = this.ctx.getState()
    // 无开场动画：切歌只更新展示信息，不重播
    if (s.contentKey && s.contentKey !== this.lastContentKey) this.lastContentKey = s.contentKey
    if (s.view !== this.view) { this.view = s.view; this.applyLayout() }
    // 档位随设备视口变化（如窗口缩放/旋转屏幕）才重算，不随布局压缩变化
    const tier = this.pickTier()
    if (tier !== this.tier) { this.tier = tier; this.applyLayout(); this.rebuildForTier() }
  }

  private applyLayout(): void {
    if (!this.wrap) return
    this.wrap.dataset.view = this.view
    this.wrap.dataset.tier = this.tier
    if (this.view === 'lyrics') {
      // 重新显示歌词面板时强制重定位当前行（容器刚显示高度才准确，否则高亮行可能停在顶部）
      this.lyricIndex = -1
      this.renderLyrics()
    }
  }

  private rebuildForTier(): void {
    if (!this.gl || !this.vao) return
    const gl = this.gl
    gl.deleteBuffer(this.bufTree); gl.deleteBuffer(this.bufSeed); gl.deleteBuffer(this.bufGalaxy)
    gl.deleteVertexArray(this.vao)
    this.buildParticles()
    this.initFlakes()
    if (this.wrap) this.wrap.dataset.tier = this.tier
  }

  private renderInfo(): void {
    if (!this.host) return
    const info = this.host.querySelector('.srp-xmas-info') as HTMLElement | null
    if (!info) return
    const s = this.ctx.getState()
    info.replaceChildren()
    if (!s.title && !s.artist) return
    const t = document.createElement('div'); t.className = 'srp-xmas-title'; t.textContent = s.title
    const a = document.createElement('div'); a.className = 'srp-xmas-artist'; a.textContent = s.artist
    info.append(t, a)
  }

  private currentLyricIndex(s: PluginState): number {
    const ly = this.ctx.lyrics()
    if (!ly?.synced || !ly.lines.length) return -1
    const eff = s.positionSec * 1000 - ly.offsetMs
    let idx = -1
    for (const l of ly.lines) { if (l.startMs <= eff) idx++ }
    return idx
  }

  private renderLyrics(): void {
    if (!this.lyricsPanel || !this.lyricLines) return
    const s = this.ctx.getState()
    if (this.view !== 'lyrics') { this.lyricsPanel.style.visibility = 'hidden'; return }
    this.lyricsPanel.style.visibility = 'visible'
    // key 必须包含 lyricsReady：歌词是异步加载的，切歌后 ctx.lyrics() 一开始为 null，
    // 加载完成时 contentKey 没变但 lyricsReady 从 false→true，若只按 contentKey 判断
    // 会跳过重建，导致一直显示"此曲目暂无歌词"（其它内置样式无此问题）。
    const key = s.contentKey + '|' + (s.lyricsReady ? 'r' : 'l')
    if (key !== this.lyricKey) {
      this.lyricKey = key
      this.lyricLines.replaceChildren()
      const ly = this.ctx.lyrics()
      if (!ly) {
        const e = document.createElement('div'); e.className = 'srp-xmas-lyric-empty'; e.textContent = '此曲目暂无歌词'; this.lyricLines.append(e)
      } else if (!ly.synced) {
        const e = document.createElement('div'); e.className = 'srp-xmas-lyric-plain'
        // 纯文本歌词同样可能残留 LRC 时间戳（服务端对负数时间戳不识别），按行清洗
        const clean = (ly.plain || '此曲目暂无歌词')
          .split('\n')
          .map((line) => line.replace(/^(\s*\[[^\]]*\]\s*)+/, '').trim())
          .filter(Boolean)
          .join('\n')
        e.textContent = clean || '此曲目暂无歌词'; e.style.whiteSpace = 'pre-line'
        this.lyricLines.append(e)
      } else {
        ly.lines.forEach((l) => {
          const e = document.createElement('div'); e.className = 'srp-xmas-lyric-line'
          // 服务端 LRC 解析对负数时间戳（如 [-1:59.999]）不识别，行文本会残留时间戳前缀。
          // 这里做防御性清洗：剥掉行首所有 [..:..] 时间戳，保证歌词文字整齐可读。
          e.textContent = (l.text || '·').replace(/^(\s*\[[^\]]*\]\s*)+/, '') || '·'
          this.lyricLines!.append(e)
        })
      }
    }
    const idx = this.currentLyricIndex(s)
    if (idx !== this.lyricIndex) {
      this.lyricIndex = idx
      const rows = this.lyricLines.querySelectorAll('.srp-xmas-lyric-line')
      rows.forEach((el, i) => { el.classList.toggle('cur', i === idx); el.classList.toggle('past', i < idx) })
      const cur = rows[idx] as HTMLElement | undefined
      if (cur) {
        const target = cur.offsetTop - this.lyricLines.clientHeight / 2 + cur.clientHeight / 2
        const lines = this.lyricLines
        const top = Math.max(0, target)
        // 延后一帧：面板刚从 display:none 切换时 clientHeight 尚未稳定，
        // 且高亮行字号变大后 offsetTop 会重排；下一帧定位才能准确居中。
        requestAnimationFrame(() => {
          lines.scrollTo({ top, behavior: this.motion === 'reduced' ? 'auto' : 'smooth' })
        })
      }
    }
  }

  update(_ctx: PluginContext, changed: ReadonlySet<keyof PluginState | 'config'>): void {
    // 宿主直接把 view 变化经 update 下发（不经过 subscribe），必须在这里同步，
    // 否则 renderLyrics 读到的 this.view 落后一拍：点歌词不显示、点播放才显示。
    if (changed.has('view')) {
      const v = _ctx.getState().view
      if (v !== this.view) { this.view = v; this.applyLayout() }
    }
    if (changed.has('contentKey') || changed.has('title') || changed.has('artist')) this.renderInfo()
    if (changed.has('lyricsReady') || changed.has('positionSec') || changed.has('contentKey') || changed.has('view')) this.renderLyrics()
  }

  onEvent(_type: string, _payload?: unknown): void {
    // 无开场动画：切歌无需重播
  }

  resize(width: number, height: number, ctx: PluginContext): void {
    // 以舞台实际尺寸为准（ResizeObserver 给的容器尺寸含 gap/padding，与舞台不一致）
    const stage = this.canvas?.parentElement as HTMLElement | null
    const w = stage?.clientWidth || width
    const h = stage?.clientHeight || height
    if (Math.abs(w - this.w) < 2 && Math.abs(h - this.h) < 2 && this.resizeTarget === null) return
    this.scheduleBufferSync(w, h, !this.sizeInitialized)
    // 档位由视口决定，不因宿主容器尺寸变化而重判（避免歌词布局抖动）
  }

  /** 读取舞台实际显示尺寸并同步后备缓冲（含 ±2px 滞后）。 */
  private syncCanvasSize(): void {
    if (!this.canvas) return
    // 仅负责首帧初始化；后续尺寸变化统一由 ResizeObserver → resize() 的防抖处理，
    // 避免每帧与过渡动画较劲导致防抖定时器永不收敛。
    if (this.sizeInitialized) return
    const stage = this.canvas.parentElement as HTMLElement | null
    const w = stage?.clientWidth || this.canvas.clientWidth || 800
    const h = stage?.clientHeight || this.canvas.clientHeight || 600
    this.scheduleBufferSync(w, h, true)
  }

  /** 防抖同步 WebGL 后备缓冲尺寸。
   *  - 给 canvas.width/height 赋任何值（哪怕同值）都会清空 WebGL 绘图缓冲区 → 车机闪白屏；
   *  - 宿主 idleChrome 收起/恢复有 0.5s 高度过渡，逐帧同步会重建 ~120 次缓冲与 FBO；
   *  - 过渡期间保持旧缓冲由 CSS 缩放显示，停止变化 120ms 后仅同步一次到精确尺寸。 */
  private scheduleBufferSync(w: number, h: number, immediate = false): void {
    if (!this.canvas) return
    const cap = this.tier === 'desktop' ? 2 : 1.5
    const dpr = Math.min(cap, window.devicePixelRatio || 1)
    const bw = Math.max(1, Math.floor(w * dpr))
    const bh = Math.max(1, Math.floor(h * dpr))
    // 实际写入缓冲时统一走 applyBufferSize，保证 CSS 显示尺寸与缓冲 1:1，杜绝拉伸变形
    const applyBufferSize = (tw: number, th: number, tdpr: number) => {
      this.dpr = tdpr
      this.w = tw / tdpr
      this.h = th / tdpr
      this.canvas!.width = tw
      this.canvas!.height = th
      // canvas/cover 用内联 CSS 尺寸锁定为缓冲的显示尺寸，过渡期间不会被父容器拉伸
      this.canvas!.style.width = `${this.w}px`
      this.canvas!.style.height = `${this.h}px`
      if (this.cover) {
        this.cover.width = tw; this.cover.height = th
        this.cover.style.width = `${this.w}px`
        this.cover.style.height = `${this.h}px`
      }
      this.sizeInitialized = true
    }
    if (this.canvas.width === bw && this.canvas.height === bh && dpr === this.dpr) {
      if (this.resizeTimer) { clearTimeout(this.resizeTimer); this.resizeTimer = 0 }
      this.resizeTarget = null
      this.sizeInitialized = true
      return
    }
    if (immediate) {
      if (this.resizeTimer) { clearTimeout(this.resizeTimer); this.resizeTimer = 0 }
      this.resizeTarget = null
      applyBufferSize(bw, bh, dpr)
      return
    }
    this.resizeTarget = { w, h, dpr }
    if (this.resizeTimer) clearTimeout(this.resizeTimer)
    this.resizeTimer = window.setTimeout(() => {
      this.resizeTimer = 0
      const t = this.resizeTarget
      this.resizeTarget = null
      if (!t || !this.canvas) return
      const tw = Math.max(1, Math.floor(t.w * t.dpr))
      const th = Math.max(1, Math.floor(t.h * t.dpr))
      // 到期时再比对一次，避免空转赋值
      if (this.canvas.width === tw && this.canvas.height === th && t.dpr === this.dpr) return
      applyBufferSize(tw, th, t.dpr)
    }, 120) as unknown as number
  }

  // ---------- 交互 ----------
  private onDown = (e: PointerEvent) => {
    this.dragging = true; this.lastX = e.clientX; this.lastY = e.clientY
    this.canvas?.setPointerCapture?.(e.pointerId)
  }
  private onMove = (e: PointerEvent) => {
    if (!this.dragging) return
    this.yaw += (e.clientX - this.lastX) * 0.006
    this.pitch = clamp(this.pitch + (e.clientY - this.lastY) * 0.004, -0.5, 0.6)
    this.lastX = e.clientX; this.lastY = e.clientY
  }
  private onUp = (e: PointerEvent) => {
    if (this.dragging && this.canvas && Math.hypot(e.clientX - this.lastX, e.clientY - this.lastY) < 4) this.spawnSpark(e)
    this.dragging = false
    this.canvas?.releasePointerCapture?.(e.pointerId)
  }
  private onWheel = (e: WheelEvent) => { e.preventDefault(); this.dist = clamp(this.dist + e.deltaY * 0.012, 12, 38) }
  private spawnSpark(e: PointerEvent): void {
    const r = this.canvas!.getBoundingClientRect()
    const x = e.clientX - r.left, y = e.clientY - r.top
    const n = this.tier === 'desktop' ? 26 : 14
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = 0.4 + Math.random() * 2.4
      this.sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 1, life: 1 })
    }
  }

  // ---------- 帧 ----------
  private frame(t: number): void {
    if (!this.gl || !this.canvas || !this.visible) return
    this.syncCanvasSize()
    this.motion = this.effectiveMotion()
    const s = this.ctx.getState()
    // 帧间隔：rawDt 用真实经过时间驱动旋转/闪烁（与帧率解耦，不会忽快忽慢）；
    // dt 截断到 40ms 只用于粒子物理（点击星光），避免长帧让粒子瞬移。
    const rawDt = this.lastT ? (t - this.lastT) / 1000 : 0
    const dt = clamp(rawDt, 0, 0.04)
    this.lastT = t
    // 后台切回的大间隔不补算，避免画面突然跳一大段
    const adv = rawDt > 0.5 ? 0 : rawDt
    const speed = this.motion === 'static' ? 0 : (s.playing ? s.rate || 1 : 0.12)
    // 绝对时间累加：旋转角与真实流逝时间一致 → 帧率波动时也不产生顿挫
    this.time += adv * speed
    const rawAmp = s.playing && this.motion !== 'static' ? this.ctx.amplitude() : 0
    // 呼吸强度用真实间隔做指数平滑（帧率无关），避免不同帧率下呼吸幅度忽大忽小
    this.beat += (clamp(rawAmp * 1.6, 0, 1) - this.beat) * Math.min(1, adv * 8)

    // 无开场动画：树直接完整呈现，只有旋转动效（grow 恒为 1）
    const grow = 1
    const aspect = Math.max(0.1, this.w / Math.max(1, this.h))
    // 相机：竖屏水平视野窄，按宽高比自适应拉远 + 放大垂直 FOV，确保树顶与星盘完整入镜
    const framing = aspect < 0.85 ? (0.85 / aspect) * 0.92 : 1
    const camZ = this.dist * framing * 1.18
    const eye = [Math.sin(this.yaw) * camDist(camZ, this.pitch), Math.sin(this.pitch) * camZ + 3.0, Math.cos(this.yaw) * camDist(camZ, this.pitch)]
    const fov = (aspect < 0.85 ? 46 : 38) * Math.PI / 180
    const proj = perspective(fov, aspect, 0.1, 120)
    const view = lookAt(eye, [0, 3.6, 0], [0, 1, 0])
    const model = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])

    const gl = this.gl
    if (!this.ensureFBO()) return
    // 1) 场景渲染到 HDR FBO（粒子加法混合累积亮度）
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFBO)
    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    gl.clearColor(0, 0, 0, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE) // 纯加法混合：HDR 累积
    gl.useProgram(this.program)
    gl.bindVertexArray(this.vao)
    gl.uniformMatrix4fv(this.uni.uProj, false, proj)
    gl.uniformMatrix4fv(this.uni.uView, false, view)
    gl.uniformMatrix4fv(this.uni.uModel, false, model)
    gl.uniform1f(this.uni.uTime, this.time)
    gl.uniform1f(this.uni.uGrow, grow)
    gl.uniform1f(this.uni.uSpread, 0)
    gl.uniform1f(this.uni.uBeat, this.beat)
    gl.uniform1f(this.uni.uPointScale, this.tier === 'desktop' ? 3.9 : 3.4)
    gl.drawArrays(gl.POINTS, 0, this.geom!.count)
    gl.bindVertexArray(null)
    // 树顶五角星（单点 SDF，同样加法混合进 HDR 场景）
    gl.useProgram(this.starProg)
    gl.bindVertexArray(this.starVao)
    gl.uniformMatrix4fv(this.starUni.uProj, false, proj)
    gl.uniformMatrix4fv(this.starUni.uView, false, view)
    gl.uniformMatrix4fv(this.starUni.uModel, false, model)
    gl.uniform1f(this.starUni.uTime, this.time)
    gl.drawArrays(gl.POINTS, 0, 1)
    gl.bindVertexArray(null)
    gl.disable(gl.BLEND)

    // 2) 泛光：场景 → 1/4 分辨率 A（横向模糊）→ B（纵向模糊）
    const bw = this.fboW >> 2, bh = this.fboH >> 2
    const blur = this.blurProg!
    const post = this.postProg!
    gl.useProgram(blur)
    gl.bindVertexArray(this.quadVao)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomA)
    gl.viewport(0, 0, bw, bh)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTex)
    gl.uniform1i(gl.getUniformLocation(blur, 'u_tex'), 0)
    gl.uniform2f(gl.getUniformLocation(blur, 'u_step'), 1.4 / bw, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomB)
    gl.bindTexture(gl.TEXTURE_2D, this.bloomATex)
    gl.uniform1i(gl.getUniformLocation(blur, 'u_tex'), 0)
    gl.uniform2f(gl.getUniformLocation(blur, 'u_step'), 0, 1.4 / bh)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    // 3) 合成到屏幕：场景 + 泛光 × 强度 → 曝光压缩 + 天空辉光 + 地面雾 + 暗角
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    gl.useProgram(post)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTex)
    gl.uniform1i(gl.getUniformLocation(post, 'u_scene'), 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.bloomBTex)
    gl.uniform1i(gl.getUniformLocation(post, 'u_bloom'), 1)
    gl.uniform1f(gl.getUniformLocation(post, 'u_time'), this.time)
    gl.uniform1f(gl.getUniformLocation(post, 'u_exposure'), 0.72)
    gl.uniform1f(gl.getUniformLocation(post, 'u_bloomStrength'), 0.7)
    gl.uniform1f(gl.getUniformLocation(post, 'u_aspect'), aspect)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindVertexArray(null)
    gl.activeTexture(gl.TEXTURE0)

    this.drawCover(dt, s.playing)
    if (this.wrap) this.wrap.style.setProperty('--srp-xmas-glow', String(0.15 + this.beat * 0.5))
  }
  private drawCover(dt: number, playing: boolean): void {
    const c = this.cover?.getContext('2d')
    if (!c || !this.cover) return
    const W = this.w, H = this.h, d = this.dpr
    c.setTransform(d, 0, 0, d, 0, 0)
    c.clearRect(0, 0, W, H)
    const flow = this.motion === 'static' ? 0 : dt
    // 树底暖金光晕（参考图里树脚下方有一团金色光）
    const baseX = W * 0.5, baseY = H * 0.92
    const warm = c.createRadialGradient(baseX, baseY, 0, baseX, baseY, Math.min(W, H) * 0.42)
    warm.addColorStop(0, 'rgba(255,206,120,0.16)')
    warm.addColorStop(0.4, 'rgba(255,180,90,0.06)')
    warm.addColorStop(1, 'rgba(0,0,0,0)')
    c.fillStyle = warm; c.fillRect(0, 0, W, H)
    // 彩色散景光斑（参考图背景里的虚化彩色圆点）
    c.globalCompositeOperation = 'lighter'
    for (const b of this.bokeh) {
      const bx = b.x * W, by = b.y * H
      const br = b.r * Math.min(W, H) * 0.06
      const g = c.createRadialGradient(bx, by, 0, bx, by, br)
      g.addColorStop(0, b.c.replace('rgb(', 'rgba(').replace(')', ',0.30)'))
      g.addColorStop(1, 'rgba(0,0,0,0)')
      c.fillStyle = g
      c.beginPath(); c.arc(bx, by, br, 0, Math.PI * 2); c.fill()
    }
    c.globalCompositeOperation = 'source-over'
    // 真雪花：六角形雪花图形（参考图里是清晰的雪花图案，不是圆点）
    const snowT = this.time * (playing ? 1.6 : 0.6)
    const flakeScale = Math.min(W, H) / 720
    for (const f of this.flakes) {
      const y = ((f.y + f.s * snowT) % 1 + 1) % 1
      this.drawSnowflake(c, f.x * W, y * H, f.r * flakeScale * 0.66, f.rot, f.a)  // 缩小 70%
    }
    // 流星（偶发）
    if (flow && Math.random() < 0.004) {
      this.sparks.push({ x: Math.random() * W, y: Math.random() * H * 0.4, vx: 3, vy: 1.6, life: 1 })
    }
    // 点击星光
    c.globalCompositeOperation = 'lighter'
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const p = this.sparks[i]
      p.x += p.vx * dt * 60; p.y += p.vy * dt * 60; p.vy += 0.02 * dt * 60; p.life -= dt * 0.9
      if (p.life <= 0) { this.sparks.splice(i, 1); continue }
      c.globalAlpha = clamp(p.life, 0, 1)
      c.fillStyle = '#ffe3a0'
      c.beginPath(); c.arc(p.x, p.y, 2.2 * p.life + 0.4, 0, Math.PI * 2); c.fill()
    }
    c.globalAlpha = 1
    c.globalCompositeOperation = 'source-over'
  }

  /** 画一片六角雪花（6 条主枝 + 分叉小枝），参考图里的雪花是清晰图案而非圆点。 */
  private drawSnowflake(c: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number, alpha: number): void {
    if (r < 2) return
    c.save()
    c.translate(x, y)
    c.rotate(rot)
    c.strokeStyle = `rgba(214,232,246,${alpha})`
    c.lineWidth = Math.max(0.6, r * 0.12)
    c.lineCap = 'round'
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3
      const dx = Math.cos(a) * r, dy = Math.sin(a) * r
      c.beginPath(); c.moveTo(0, 0); c.lineTo(dx, dy); c.stroke()
      // 分叉小枝
      const bx = dx * 0.55, by = dy * 0.55
      for (const side of [-1, 1]) {
        const ba = a + side * 0.72
        const bl = r * 0.3
        c.beginPath(); c.moveTo(bx, by)
        c.lineTo(bx + Math.cos(ba) * bl, by + Math.sin(ba) * bl)
        c.stroke()
      }
    }
    c.restore()
  }

  destroy(): void {
    this.offFns.forEach((f) => f()); this.offFns = []
    this.ro?.disconnect(); this.ro = null
    if (this.resizeTimer) { clearTimeout(this.resizeTimer); this.resizeTimer = 0 }
    this.resizeTarget = null
    if (this.gl) {
      const gl = this.gl
      this.destroyFBO()
      gl.deleteBuffer(this.bufTree); gl.deleteBuffer(this.bufSeed); gl.deleteBuffer(this.bufGalaxy)
      gl.deleteVertexArray(this.vao); gl.deleteVertexArray(this.quadVao)
      if (this.program) gl.deleteProgram(this.program)
      if (this.postProg) gl.deleteProgram(this.postProg)
      if (this.blurProg) gl.deleteProgram(this.blurProg)
      const ext = gl.getExtension('WEBGL_lose_context'); ext?.loseContext()
    }
    this.gl = null; this.program = null; this.vao = null; this.geom = null
    this.wrap?.remove()
    this.canvas = null; this.cover = null; this.wrap = null; this.host = null
    this.lyricsPanel = null; this.lyricLines = null
    this.sparks = []; this.flakes = []
  }
}
function camDist(z: number, pitch: number): number { return z * Math.cos(pitch) }
