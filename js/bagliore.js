// Bagliore morbido: al posto di UnrealBloomPass, i cui livelli più piccoli ingranditi
// lasciavano quadrati attorno alle luci forti. Qui ogni passo rimpicciolisce con un filtro
// a 13 campioni e ingrandisce con una tenda a 9 campioni: nessun bordo a gradino.
// Stessa interfaccia: strength, radius, threshold.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const mat = (frag, uniforms) => new THREE.ShaderMaterial({
  uniforms, vertexShader: VS, fragmentShader: frag,
  depthTest: false, depthWrite: false, blending: THREE.NoBlending,
});

const PRE = `uniform sampler2D tSrc; uniform vec2 uTex; uniform float uSoglia; varying vec2 vUv;
  void main(){
    vec2 o = uTex * 0.5;
    vec3 c = (texture2D(tSrc, vUv + vec2(-o.x,-o.y)).rgb + texture2D(tSrc, vUv + vec2(o.x,-o.y)).rgb
            + texture2D(tSrc, vUv + vec2(-o.x, o.y)).rgb + texture2D(tSrc, vUv + vec2(o.x, o.y)).rgb) * 0.25;
    float l = max(c.r, max(c.g, c.b));
    float k = max(uSoglia * 0.5, 0.002);                  // ginocchio morbido: sotto soglia-k non passa nulla
    float s = clamp(l - uSoglia + k, 0.0, 2.0 * k);
    s = s * s / (4.0 * k + 1e-4);
    float w = max(s, l - uSoglia) / max(l, 1e-4);
    gl_FragColor = vec4(min(c * w, vec3(30.0)), 1.0);
  }`;

const DOWN = `uniform sampler2D tSrc; uniform vec2 uTex; varying vec2 vUv;
  vec3 t(vec2 d){ return texture2D(tSrc, vUv + d * uTex).rgb; }
  void main(){
    vec3 a = t(vec2(-2,-2)), b = t(vec2(0,-2)), c = t(vec2(2,-2));
    vec3 d = t(vec2(-2, 0)), e = t(vec2(0, 0)), f = t(vec2(2, 0));
    vec3 g = t(vec2(-2, 2)), h = t(vec2(0, 2)), i = t(vec2(2, 2));
    vec3 j = t(vec2(-1,-1)), k = t(vec2(1,-1)), l = t(vec2(-1, 1)), m = t(vec2(1, 1));
    vec3 o = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
    gl_FragColor = vec4(o, 1.0);
  }`;

const UP = `uniform sampler2D tSrc; uniform sampler2D tBase; uniform vec2 uTex; uniform float uPeso; varying vec2 vUv;
  vec3 t(vec2 d){ return texture2D(tSrc, vUv + d * uTex).rgb; }
  void main(){
    vec3 o = t(vec2(0,0)) * 4.0
      + (t(vec2(-1,0)) + t(vec2(1,0)) + t(vec2(0,-1)) + t(vec2(0,1))) * 2.0
      + (t(vec2(-1,-1)) + t(vec2(1,-1)) + t(vec2(-1,1)) + t(vec2(1,1)));
    gl_FragColor = vec4(texture2D(tBase, vUv).rgb + o / 16.0 * uPeso, 1.0);
  }`;

const MIX = `uniform sampler2D tBase; uniform sampler2D tBloom; uniform float uForza; varying vec2 vUv;
  void main(){
    vec4 b = texture2D(tBase, vUv);
    gl_FragColor = vec4(b.rgb + texture2D(tBloom, vUv).rgb * uForza, b.a);
  }`;

export class BaglioreMorbido extends Pass {
  constructor(size, strength = 0.8, radius = 0.4, threshold = 0.2, livelli = 6) {
    super();
    this.strength = strength; this.radius = radius; this.threshold = threshold;
    // livelli è il numero di passi usati ora; livelliMax quelli allocati (la qualità adattiva può ridurlo)
    this.livelli = livelli; this.livelliMax = livelli;
    const opt = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.giu = []; this.su = [];
    for (let i = 0; i < livelli; i++) { this.giu.push(new THREE.WebGLRenderTarget(1, 1, opt)); this.su.push(new THREE.WebGLRenderTarget(1, 1, opt)); }
    this.mPre = mat(PRE, { tSrc: { value: null }, uTex: { value: new THREE.Vector2() }, uSoglia: { value: 0 } });
    this.mGiu = mat(DOWN, { tSrc: { value: null }, uTex: { value: new THREE.Vector2() } });
    this.mSu = mat(UP, { tSrc: { value: null }, tBase: { value: null }, uTex: { value: new THREE.Vector2() }, uPeso: { value: 1 } });
    this.mMix = mat(MIX, { tBase: { value: null }, tBloom: { value: null }, uForza: { value: 1 } });
    this.quad = new FullScreenQuad(null);
    this.setSize(size.x, size.y);
  }
  setSize(w, h) {
    let x = Math.max(1, w >> 1), y = Math.max(1, h >> 1);
    for (let i = 0; i < this.livelliMax; i++) {
      this.giu[i].setSize(x, y); this.su[i].setSize(x, y);
      x = Math.max(1, x >> 1); y = Math.max(1, y >> 1);
    }
  }
  _draw(renderer, m, target) { this.quad.material = m; renderer.setRenderTarget(target); this.quad.render(renderer); }
  render(renderer, writeBuffer, readBuffer) {
    const N = Math.max(2, Math.min(this.livelli, this.livelliMax));
    const auto = renderer.autoClear; renderer.autoClear = false;
    // luci sopra la soglia, a metà risoluzione
    this.mPre.uniforms.tSrc.value = readBuffer.texture;
    this.mPre.uniforms.uTex.value.set(1 / readBuffer.width, 1 / readBuffer.height);
    this.mPre.uniforms.uSoglia.value = this.threshold;
    this._draw(renderer, this.mPre, this.giu[0]);
    // giù
    for (let i = 1; i < N; i++) {
      const s = this.giu[i - 1];
      this.mGiu.uniforms.tSrc.value = s.texture;
      this.mGiu.uniforms.uTex.value.set(1 / s.width, 1 / s.height);
      this._draw(renderer, this.mGiu, this.giu[i]);
    }
    // su: ogni livello somma il più piccolo, pesato dal raggio
    const peso = 0.35 + this.radius * 1.3;
    let src = this.giu[N - 1];
    for (let i = N - 2; i >= 0; i--) {
      this.mSu.uniforms.tSrc.value = src.texture;
      this.mSu.uniforms.tBase.value = this.giu[i].texture;
      this.mSu.uniforms.uTex.value.set(1 / src.width, 1 / src.height);
      this.mSu.uniforms.uPeso.value = peso;
      this._draw(renderer, this.mSu, this.su[i]);
      src = this.su[i];
    }
    this.mMix.uniforms.tBase.value = readBuffer.texture;
    this.mMix.uniforms.tBloom.value = this.su[0].texture;
    this.mMix.uniforms.uForza.value = this.strength * 0.6;
    this._draw(renderer, this.mMix, this.renderToScreen ? null : writeBuffer);
    renderer.autoClear = auto;
  }
  dispose() {
    [...this.giu, ...this.su].forEach(r => r.dispose());
    [this.mPre, this.mGiu, this.mSu, this.mMix].forEach(m => m.dispose());
    this.quad.dispose();
  }
}

// Uscita finale del firmamento: le alte luci si comprimono dolcemente mantenendo la tinta
// (così una galassia molto accesa resta dorata o azzurra invece di diventare bianca) e poi
// si passa da lineare a sRGB. Sostituisce OutputPass, che con il tone mapping schiariva i colori.
const USCITA = `uniform sampler2D tDiffuse; uniform float uSoglia; varying vec2 vUv;
  void main(){
    vec3 c = max(texture2D(tDiffuse, vUv).rgb, 0.0);
    float m = max(c.r, max(c.g, c.b));
    // ginocchio morbido: oltre la soglia il canale più forte tende a 1, gli altri lo seguono in proporzione
    if (m > uSoglia) {
      float mt = uSoglia + (1.0 - uSoglia) * (1.0 - exp(-(m - uSoglia) / (1.0 - uSoglia) * 1.7));
      c *= mt / m;
    }
    // lineare -> sRGB
    vec3 lo = c * 12.92;
    vec3 hi = 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055;
    vec3 o = mix(lo, hi, step(vec3(0.0031308), c));
    gl_FragColor = vec4(clamp(o, 0.0, 1.0), 1.0);
  }`;

export class UscitaUniverso extends Pass {
  constructor(soglia = 0.62) {
    super();
    this.uniforms = { tDiffuse: { value: null }, uSoglia: { value: soglia } };
    this.material = mat(USCITA, this.uniforms);
    this.quad = new FullScreenQuad(this.material);
  }
  render(renderer, writeBuffer, readBuffer) {
    this.uniforms.tDiffuse.value = readBuffer.texture;
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
      this.quad.render(renderer);
    } else {
      renderer.setRenderTarget(writeBuffer);
      this.quad.render(renderer);
    }
  }
  dispose() {
    this.material.dispose();
    this.quad.dispose();
  }
}
