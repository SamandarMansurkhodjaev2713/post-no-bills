import { breath } from '../breath.ts';
import { bring } from '../bring.ts';

/** Тонкая обёртка над WebGL 2: программа с кэшем адресов, сетка, текстуры. */
export type Uniform = number | readonly number[] | Float32Array;

/**
 * Видеокарта после сна или под чужой нагрузкой отказывает раз и через секунду соглашается, поэтому просим трижды.
 * Процессор рисует эту стену по полсекунды на кадр: такой контекст не берём, лучше сразу отдать афиши картинками.
 */
export async function openGl(canvas: HTMLCanvasElement): Promise<WebGL2RenderingContext | null> {
  const ask = (strict: boolean): WebGL2RenderingContext | null =>
    canvas.getContext('webgl2', {
      // Сглаживание и глубина живут в своём буфере кадра, второй раз холсту они не нужны.
      antialias: false,
      depth: false,
      stencil: false,
      alpha: false,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: strict,
    });
  for (const pause of [200, 500, 0]) {
    const gl = ask(true);
    if (gl && !gl.isContextLost()) return soft(gl) ? null : gl;
    if (pause) await new Promise((done) => setTimeout(done, pause));
  }
  const gl = ask(false);
  return gl && !soft(gl) ? gl : null;
}
/** Видеокарты нет, рисует процессор: стена шла бы рывками, картинками честнее. Не каждый браузер об этом предупреждает. */
function soft(gl: WebGL2RenderingContext): boolean {
  const info = gl.getExtension('WEBGL_debug_renderer_info'),
    name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}

export class Program {
  readonly handle: WebGLProgram;
  private readonly slots = new Map<string, { loc: WebGLUniformLocation; type: number }>();

  constructor(
    private readonly gl: WebGL2RenderingContext,
    vert: string,
    frag: string,
  ) {
    // Драйвер отвечает о готовности не блокируя страницу, только если попросить до сборки.
    gl.getExtension('KHR_parallel_shader_compile');
    const p = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vert],
      [gl.FRAGMENT_SHADER, frag],
    ] as const) {
      const s = gl.createShader(type);
      if (!s) throw new Error('shader');
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(p, s);
      gl.deleteShader(s);
    }
    gl.bindAttribLocation(p, 0, 'aUv');
    gl.linkProgram(p);
    this.handle = p;
  }

  /** Проверка ждёт драйвер, поэтому она отдельно от запуска компиляции. */
  finish(): void {
    const { gl, handle: p } = this;
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const logs = (gl.getAttachedShaders(p) ?? []).map((s) => gl.getShaderInfoLog(s)).join('\n');
      throw new Error(`GLSL: ${gl.getProgramInfoLog(p) ?? ''}\n${logs}`);
    }
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      const loc = info && gl.getUniformLocation(p, info.name);
      if (info && loc) this.slots.set(info.name.replace('[0]', ''), { loc, type: info.type });
    }
  }

  use(): void {
    this.gl.useProgram(this.handle);
  }

  set(name: string, v: Uniform): void {
    const s = this.slots.get(name);
    if (!s) return;
    const { gl } = this;
    if (typeof v === 'number') {
      if (s.type === gl.FLOAT) gl.uniform1f(s.loc, v);
      else gl.uniform1i(s.loc, v);
      return;
    }
    switch (s.type) {
      case gl.FLOAT:
        gl.uniform1fv(s.loc, v);
        break;
      case gl.FLOAT_VEC2:
        gl.uniform2fv(s.loc, v);
        break;
      case gl.FLOAT_VEC3:
        gl.uniform3fv(s.loc, v);
        break;
      case gl.FLOAT_VEC4:
        gl.uniform4fv(s.loc, v);
        break;
      case gl.FLOAT_MAT3:
        gl.uniformMatrix3fv(s.loc, false, v);
        break;
      default:
        gl.uniform1iv(s.loc, v);
    }
  }

  setAll(u: Readonly<Record<string, Uniform>>): void {
    for (const k in u) {
      const v = u[k];
      if (v !== undefined) this.set(k, v);
    }
  }
}

/** Компиляция идёт в драйвере параллельно: ждём, не блокируя страницу. */
export async function compiled(
  gl: WebGL2RenderingContext,
  programs: readonly Program[],
): Promise<void> {
  const ext = gl.getExtension('KHR_parallel_shader_compile');
  if (ext)
    while (
      !programs.every((p) => gl.getProgramParameter(p.handle, ext.COMPLETION_STATUS_KHR) as boolean)
    )
      await new Promise((r) => setTimeout(r, 12));
  // Перечень переменных у драйвера спрашиваем по одной программе за раз.
  for (const p of programs) {
    await breath();
    p.finish();
  }
}

/** Ждёт, пока видеокарта разберёт всё, что ей уже отдали, но не дольше `limit` мс. */
export async function settled(gl: WebGL2RenderingContext, limit = 700): Promise<void> {
  const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0),
    end = performance.now() + limit;
  if (!mark) return;
  gl.flush();
  while (gl.getSyncParameter(mark, gl.SYNC_STATUS) !== gl.SIGNALED && performance.now() < end)
    await new Promise((r) => setTimeout(r, 8));
  gl.deleteSync(mark);
}

export class Grid {
  private readonly vao: WebGLVertexArrayObject;
  private readonly count: number;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    nx: number,
    ny: number,
  ) {
    const v = new Float32Array((nx + 1) * (ny + 1) * 2);
    const id = new Uint16Array(nx * ny * 6);
    let i = 0;
    for (let y = 0; y <= ny; y++)
      for (let x = 0; x <= nx; x++) {
        v[i++] = x / nx;
        v[i++] = y / ny;
      }
    i = 0;
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        const a = y * (nx + 1) + x;
        for (const k of [a, a + 1, a + nx + 1, a + 1, a + nx + 2, a + nx + 1]) id[i++] = k;
      }
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, id, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.count = id.length;
  }

  draw(): void {
    this.gl.bindVertexArray(this.vao);
    this.gl.drawElements(this.gl.TRIANGLES, this.count, this.gl.UNSIGNED_SHORT, 0);
  }
}

export async function loadBitmap(url: string, w?: number, h?: number): Promise<ImageBitmap> {
  const b = await bring(url);
  const o: ImageBitmapOptions = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };
  return w && h
    ? createImageBitmap(b, { ...o, resizeWidth: w, resizeHeight: h, resizeQuality: 'high' })
    : createImageBitmap(b, o);
}

export function tileTexture(
  gl: WebGL2RenderingContext,
  src: TexImageSource | { w: number; h: number; data: Uint8Array },
): WebGLTexture {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  if ('data' in src && 'w' in src)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, src.w, src.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, src.data);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  if (aniso) gl.texParameteri(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
  return t;
}

const GRAIN = 256;
let grain: Uint8Array | null = null;
/** Шум один на стену и на меню: считаем его один раз. */
export function noiseTexture(gl: WebGL2RenderingContext, random: () => number): WebGLTexture {
  const n = GRAIN;
  if (!grain) {
    grain = new Uint8Array(n * n * 4);
    for (let i = 0; i < grain.length; i++) grain[i] = random() * 255;
  }
  const d = grain;
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, d);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  return t;
}

export function arrayTexture(
  gl: WebGL2RenderingContext,
  format: number,
  w: number,
  h: number,
  layers: number,
  levels = 1,
): WebGLTexture {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, format, w, h, layers);
  for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, p, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return t;
}
