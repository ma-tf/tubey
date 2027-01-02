import type { TriadGrid } from "@features/tube/layout";
import type { Stages } from "@features/tube/stages";
import type { CreateSurface, Surface } from "@features/tube/surface";

import {
  BLUR_SHADER,
  COMPOSITE_SHADER,
  TRIAD_SHADER,
  VERTEX_SHADER,
} from "@features/tube/gl-shaders";
import { GLOW_ALPHA, GLOW_CONTRAST } from "@features/tube/glow";
import { invertHomography, tubeHomography } from "@features/tube/project";
import { triadPaintKey } from "@features/tube/stages";
import { contextGl } from "@features/tube/surface";

type Gl = WebGL2RenderingContext;

export type GlLimits = { texture: number; renderbuffer: number; viewport: number };

type Target = { texture: WebGLTexture; framebuffer: WebGLFramebuffer };

type State = {
  gl: Gl;
  surface: Surface;
  triad: WebGLProgram;
  blur: WebGLProgram;
  composite: WebGLProgram;
  limits: GlLimits;
  lost: boolean;
  targets: Target[];
  sampled?: { from: Surface; texture: WebGLTexture };
  shown?: { samples: Surface; key: string } | undefined;
};

export type TriadGl = {
  render: (samples: Surface, layout: TriadGrid, sigma: number, stages: Stages) => Surface | null;
  fits: (layout: TriadGrid) => boolean;
};

export function fitsLimits(limits: GlLimits, sizes: readonly number[]): boolean {
  const largest = Math.min(limits.texture, limits.renderbuffer, limits.viewport);
  return sizes.every((size) => size >= 1 && size <= largest);
}

function fitsLayout(limits: GlLimits, layout: TriadGrid): boolean {
  const sizes = [layout.width, layout.height, layout.sampleColumns, layout.sampleRows];
  return fitsLimits(limits, sizes);
}

export function blurTaps(sigma: number): number {
  return Math.ceil(3 * sigma);
}

function shader(gl: Gl, type: number, source: string): WebGLShader | null {
  const compiled = gl.createShader(type);
  if (!compiled) return null;
  gl.shaderSource(compiled, source);
  gl.compileShader(compiled);
  return gl.getShaderParameter(compiled, gl.COMPILE_STATUS) ? compiled : null;
}

function program(gl: Gl, fragment: string): WebGLProgram | null {
  const vertexShader = shader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragmentShader = shader(gl, gl.FRAGMENT_SHADER, fragment);
  const linked = gl.createProgram();
  if (!vertexShader || !fragmentShader || !linked) return null;
  gl.attachShader(linked, vertexShader);
  gl.attachShader(linked, fragmentShader);
  gl.bindAttribLocation(linked, 0, "position");
  gl.linkProgram(linked);
  return gl.getProgramParameter(linked, gl.LINK_STATUS) ? linked : null;
}

function readLimits(gl: Gl): GlLimits {
  const viewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
  return {
    texture: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
    renderbuffer: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number,
    viewport: Math.min(viewport[0] ?? 0, viewport[1] ?? 0),
  };
}

function bindTriangle(gl: Gl) {
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
}

function emptyTexture(gl: Gl): WebGLTexture {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

function sampleTexture(state: State, samples: Surface): WebGLTexture {
  const { gl, sampled } = state;
  if (sampled?.from === samples) return sampled.texture;
  if (sampled) gl.deleteTexture(sampled.texture);
  const texture = emptyTexture(gl);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, samples);
  state.sampled = { from: samples, texture };
  return texture;
}

function renderTarget(gl: Gl, width: number, height: number): Target {
  const texture = emptyTexture(gl);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  return { texture, framebuffer };
}

function resize(state: State, width: number, height: number) {
  const { gl, surface, targets } = state;
  if (targets.length > 0 && surface.width === width && surface.height === height) return;
  if (surface.width !== width) surface.width = width;
  if (surface.height !== height) surface.height = height;
  for (const target of targets) {
    gl.deleteFramebuffer(target.framebuffer);
    gl.deleteTexture(target.texture);
  }
  state.targets = [0, 1, 2].map(() => renderTarget(gl, width, height));
}

function pass(state: State, use: WebGLProgram, inputs: Record<string, WebGLTexture | undefined>) {
  const { gl } = state;
  gl.useProgram(use);
  Object.entries(inputs).forEach(([name, texture], unit) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture ?? null);
    gl.uniform1i(gl.getUniformLocation(use, name), unit);
  });
  return (name: string) => gl.getUniformLocation(use, name);
}

function draw(state: State, to: Target | undefined) {
  const { gl, surface } = state;
  gl.bindFramebuffer(gl.FRAMEBUFFER, to?.framebuffer ?? null);
  gl.viewport(0, 0, surface.width, surface.height);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

function drawTriads(state: State, samples: WebGLTexture, layout: TriadGrid, stages: Stages) {
  const { gl } = state;
  const at = pass(state, state.triad, { samples });
  const forward = tubeHomography(layout.width, stages.tilt);
  gl.uniform2f(at("size"), layout.width, layout.height);
  gl.uniform1f(at("cell"), layout.cell);
  gl.uniform1f(at("pitch"), layout.pitch);
  gl.uniform2i(at("grid"), layout.columns, layout.rows);
  gl.uniform2i(at("sampleSize"), layout.sampleColumns, layout.sampleRows);
  gl.uniform1i(at("applyTone"), stages.tone ? 1 : 0);
  gl.uniformMatrix3fv(at("forwardTilt"), true, new Float32Array(forward));
  gl.uniformMatrix3fv(at("inverseTilt"), true, new Float32Array(invertHomography(forward)));
  draw(state, state.targets[0]);
}

function drawBlur(state: State, from: number, across: boolean, sigma: number) {
  const { gl } = state;
  const at = pass(state, state.blur, { image: state.targets[from]?.texture });
  const spread = Math.max(sigma, 0.001);
  gl.uniform2i(at("direction"), across ? 1 : 0, across ? 0 : 1);
  gl.uniform1i(at("taps"), blurTaps(spread));
  gl.uniform1f(at("sigma"), spread);
  gl.uniform1f(at("contrast"), across ? GLOW_CONTRAST : 0);
  draw(state, state.targets[from + 1]);
}

function drawComposite(state: State, strength: number) {
  const [base, , glow] = state.targets;
  const at = pass(state, state.composite, { base: base?.texture, glow: glow?.texture });
  state.gl.uniform1f(at("strength"), strength);
  draw(state, undefined);
}

function renderGl(
  state: State,
  samples: Surface,
  layout: TriadGrid,
  sigma: number,
  stages: Stages,
) {
  const { gl, surface } = state;
  if (state.lost || gl.isContextLost() || !fitsLayout(state.limits, layout)) return null;
  const key = JSON.stringify([layout, sigma, triadPaintKey(stages)]);
  if (state.shown?.samples === samples && state.shown.key === key) return surface;
  state.shown = undefined;
  resize(state, layout.width, layout.height);
  drawTriads(state, sampleTexture(state, samples), layout, stages);
  if (stages.glow) {
    drawBlur(state, 0, true, sigma);
    drawBlur(state, 1, false, sigma);
  }
  drawComposite(state, stages.glow ? GLOW_ALPHA : 0);
  if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) return null;
  state.shown = { samples, key };
  return surface;
}

export function createTriadGl(createSurface: CreateSurface): TriadGl | null {
  const surface = createSurface(1, 1);
  const gl = contextGl(surface);
  const triad = gl && program(gl, TRIAD_SHADER);
  const blur = gl && program(gl, BLUR_SHADER);
  const composite = gl && program(gl, COMPOSITE_SHADER);
  if (!gl || !triad || !blur || !composite) return null;
  bindTriangle(gl);
  const limits = readLimits(gl);
  const state: State = { gl, surface, triad, blur, composite, limits, lost: false, targets: [] };
  surface.addEventListener("webglcontextlost", () => {
    state.lost = true;
  });
  return {
    render: (samples, layout, sigma, stages) => renderGl(state, samples, layout, sigma, stages),
    fits: (layout) => fitsLayout(state.limits, layout),
  };
}
