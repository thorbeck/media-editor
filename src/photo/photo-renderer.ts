import type { FilmSettings, PhotoStyle } from "./style-config";

const VERTEX_SHADER = `#version 300 es
in vec2 a_position;
out vec2 v_uv;
void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;

const BLUR_SHADER = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_texture;
uniform vec2 u_direction;
void main() {
  vec4 c = texture(u_texture, v_uv) * 0.227027;
  c += texture(u_texture, v_uv + u_direction * 1.384615) * 0.316216;
  c += texture(u_texture, v_uv - u_direction * 1.384615) * 0.316216;
  c += texture(u_texture, v_uv + u_direction * 3.230769) * 0.070270;
  c += texture(u_texture, v_uv - u_direction * 3.230769) * 0.070270;
  outColor = c;
}`;

const STYLE_SHADER = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_original;
uniform sampler2D u_blur;
uniform vec4 u_style;
uniform vec4 u_detailWarming;
uniform float u_strength;
uniform vec4 u_film;
uniform vec2 u_filmDetail;
uniform float u_sharpen;

vec3 linearize(vec3 srgb) {
  bvec3 low = lessThanEqual(srgb, vec3(0.04045));
  vec3 a = srgb / 12.92;
  vec3 b = pow((srgb + 0.055) / 1.055, vec3(2.4));
  return mix(b, a, low);
}

vec3 delinearize(vec3 linearRgb) {
  bvec3 low = lessThanEqual(linearRgb, vec3(0.0031308));
  vec3 a = linearRgb * 12.92;
  vec3 b = 1.055 * pow(max(linearRgb, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(b, a, low);
}

void main() {
  vec3 original = linearize(texture(u_original, v_uv).rgb);
  vec3 blurred = linearize(texture(u_blur, v_uv).rgb);
  float luminance = dot(original, vec3(0.2126, 0.7152, 0.0722));

  float exposure = u_style.x;
  float contrast = u_style.y;
  float saturation = u_style.z;
  float vibrance = u_style.w;

  vec3 result = original * pow(2.0, exposure);
  result = (result - 0.18) * (1.0 + contrast) + 0.18;

  float shadows = u_detailWarming.x;
  float highlights = u_detailWarming.y;
  float warmth = u_detailWarming.z;
  float localContrast = u_detailWarming.w;

  float shadowMask = 1.0 - smoothstep(0.08, 0.52, luminance);
  float highlightMask = smoothstep(0.52, 0.92, luminance);
  result *= 1.0 + shadows * shadowMask * 0.16;
  result *= 1.0 - highlights * highlightMask * 0.14;

  float warmLuma = dot(result, vec3(0.2126, 0.7152, 0.0722));
  result.r += warmth * (1.0 - warmLuma) * 0.08;
  result.b -= warmth * (1.0 - warmLuma) * 0.08;

  float saturationLuma = dot(result, vec3(0.2126, 0.7152, 0.0722));
  result = mix(vec3(saturationLuma), result, 1.0 + saturation);
  float currentSaturation = max(result.r, max(result.g, result.b)) -
                            min(result.r, min(result.g, result.b));
  result = mix(vec3(saturationLuma), result, 1.0 + vibrance * (1.0 - currentSaturation));

  vec3 detail = original - blurred;
  result += detail * localContrast * 0.30;

  result += u_film.x * (1.0 - smoothstep(0.0, 0.35, luminance));
  result -= u_film.y * smoothstep(0.35, 1.0, luminance) * max(result - 0.35, 0.0);
  result += vec3(u_film.z, 0.0, -u_film.z) * shadowMask;
  result += vec3(u_film.w, u_film.w * 0.35, -u_film.w) * highlightMask;
  float glow = smoothstep(0.55, 1.0, dot(blurred, vec3(0.2126, 0.7152, 0.0722)));
  result += vec3(1.0, 0.25, 0.1) * glow * u_filmDetail.y;
  float noise = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  result += noise * u_filmDetail.x * (0.35 + 0.65 * (1.0 - abs(2.0 * luminance - 1.0)));
  result = clamp(result, 0.0, 1.0);
  vec3 styledSrgb = delinearize(result);
  vec3 originalSrgb = texture(u_original, v_uv).rgb;
  vec3 blended = mix(originalSrgb, styledSrgb, u_strength);
  blended += (texture(u_original, v_uv).rgb - texture(u_blur, v_uv).rgb) * u_sharpen;
  outColor = vec4(clamp(blended, 0.0, 1.0), 1.0);
}`;

export class GpuRendererError extends Error {}

export interface PhotoRenderOptions {
  style: PhotoStyle;
  strength: number;
  comparingOriginal?: boolean;
  film?: FilmSettings;
  sharpening?: number;
}

export function fitWithin(
  width: number,
  height: number,
  maximumDimension: number,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) {
    return { width: 0, height: 0 };
  }
  const scale = Math.min(1, maximumDimension / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function getSpatialFilterScale(width: number, height: number): number {
  const referenceLongEdge = 1600;
  return Math.max(0.25, Math.min(3.0, Math.max(width, height) / referenceLongEdge));
}

export class WebGlPhotoRenderer {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private blurProgram: WebGLProgram | null = null;
  private styleProgram: WebGLProgram | null = null;
  private vertexBuffer: WebGLBuffer | null = null;
  private originalTexture: WebGLTexture | null = null;
  private blurTexture: WebGLTexture | null = null;
  private blurTempTexture: WebGLTexture | null = null;
  private blurFramebuffer: WebGLFramebuffer | null = null;
  private source: TexImageSource | null = null;
  private sourceWidth = 0;
  private sourceHeight = 0;
  private contextLost = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.contextLost = true;
    });
    canvas.addEventListener("webglcontextrestored", () => {
      this.contextLost = false;
      this.initialize();
      if (this.source) {
        this.uploadSource(this.source, this.sourceWidth, this.sourceHeight);
      }
    });
  }

  initialize(): void {
    const gl = this.canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      throw new GpuRendererError("WebGL 2 is unavailable in this browser.");
    }
    this.gl = gl;
    this.blurProgram = this.createProgram(VERTEX_SHADER, BLUR_SHADER);
    this.styleProgram = this.createProgram(VERTEX_SHADER, STYLE_SHADER);
    this.vertexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
  }

  isContextLost(): boolean {
    return this.contextLost;
  }

  getMaximumTextureSize(): number {
    if (!this.gl) {
      this.initialize();
    }
    return this.gl?.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
  }

  setSource(source: TexImageSource, width: number, height: number): void {
    if (!this.gl) {
      this.initialize();
    }
    if (this.contextLost) {
      this.source = source;
      this.sourceWidth = width;
      this.sourceHeight = height;
      return;
    }
    this.uploadSource(source, width, height);
  }

  private uploadSource(source: TexImageSource, width: number, height: number): void {
    const gl = this.gl;
    if (!gl) {
      return;
    }
    const maximumTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    if (width > maximumTextureSize || height > maximumTextureSize) {
      throw new GpuRendererError(
        `This GPU supports textures up to ${maximumTextureSize}px. This photo cannot be rendered at full resolution.`,
      );
    }
    this.source = source;
    this.sourceWidth = width;
    this.sourceHeight = height;
    if (this.originalTexture) gl.deleteTexture(this.originalTexture);
    this.originalTexture = this.createTexture(gl.TEXTURE0, source);
  }

  private createTexture(unit: number, source: TexImageSource): WebGLTexture {
    const gl = this.gl;
    if (!gl) {
      throw new GpuRendererError("WebGL 2 is unavailable.");
    }
    const texture = gl.createTexture();
    if (!texture) {
      throw new GpuRendererError("The GPU could not allocate a source texture.");
    }
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    return texture;
  }

  render(options: PhotoRenderOptions): boolean {
    const gl = this.gl;
    if (
      !gl ||
      this.contextLost ||
      !this.originalTexture ||
      !this.blurProgram ||
      !this.styleProgram
    ) {
      return false;
    }
    const blurProgram = this.blurProgram;
    const styleProgram = this.styleProgram;
    const width = this.canvas.width;
    const height = this.canvas.height;
    if (width === 0 || height === 0) {
      return false;
    }

    if (this.blurTexture) gl.deleteTexture(this.blurTexture);
    if (this.blurTempTexture) gl.deleteTexture(this.blurTempTexture);
    if (this.blurFramebuffer) gl.deleteFramebuffer(this.blurFramebuffer);
    this.blurTexture = this.createEmptyTexture(width, height);
    this.blurTempTexture = this.createEmptyTexture(width, height);
    this.blurFramebuffer = gl.createFramebuffer();
    gl.viewport(0, 0, width, height);

    const filterScale = getSpatialFilterScale(width, height);
    gl.useProgram(blurProgram);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFramebuffer);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      this.blurTexture,
      0,
    );
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
    this.bindVertexPosition(blurProgram);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.originalTexture);
    gl.uniform1i(gl.getUniformLocation(blurProgram, "u_texture"), 0);
    gl.uniform2f(
      gl.getUniformLocation(blurProgram, "u_direction"),
      (3.0 * filterScale) / width,
      0,
    );
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      this.blurTempTexture,
      0,
    );
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.blurTexture);
    gl.uniform2f(
      gl.getUniformLocation(blurProgram, "u_direction"),
      0,
      (3.0 * filterScale) / height,
    );
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(styleProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
    this.bindVertexPosition(styleProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.originalTexture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.blurTempTexture);
    gl.uniform1i(gl.getUniformLocation(styleProgram, "u_original"), 0);
    gl.uniform1i(gl.getUniformLocation(styleProgram, "u_blur"), 1);
    gl.uniform4f(
      gl.getUniformLocation(styleProgram, "u_style"),
      options.style.exposure,
      options.style.contrast,
      options.style.saturation,
      options.style.vibrance,
    );
    gl.uniform4f(
      gl.getUniformLocation(styleProgram, "u_detailWarming"),
      options.style.shadows,
      options.style.highlights,
      options.style.warmth,
      options.style.localContrast,
    );
    gl.uniform1f(
      gl.getUniformLocation(styleProgram, "u_strength"),
      options.comparingOriginal ? 0 : options.strength / 100,
    );
    const film = options.film;
    gl.uniform4f(gl.getUniformLocation(styleProgram, "u_film"),
      film?.fade ?? 0, film?.rolloff ?? 0, film?.shadowTint ?? 0, film?.highlightTint ?? 0);
    gl.uniform2f(gl.getUniformLocation(styleProgram, "u_filmDetail"),
      film?.grain ?? 0, film?.halation ?? 0);
    gl.uniform1f(gl.getUniformLocation(styleProgram, "u_sharpen"), options.sharpening ?? 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    return gl.getError() === gl.NO_ERROR;
  }

  private createEmptyTexture(width: number, height: number): WebGLTexture {
    const gl = this.gl;
    if (!gl) {
      throw new GpuRendererError("WebGL 2 is unavailable.");
    }
    const texture = gl.createTexture();
    if (!texture) {
      throw new GpuRendererError("The GPU could not allocate a framebuffer texture.");
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );
    return texture;
  }

  private bindVertexPosition(program: WebGLProgram): void {
    const gl = this.gl;
    if (!gl) {
      return;
    }
    const location = gl.getAttribLocation(program, "a_position");
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
  }

  private createProgram(vertexSource: string, fragmentSource: string): WebGLProgram {
    const gl = this.gl;
    if (!gl) {
      throw new GpuRendererError("WebGL 2 is unavailable.");
    }
    const vertex = this.compileShader(gl.VERTEX_SHADER, vertexSource);
    const fragment = this.compileShader(gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    if (!program) {
      throw new GpuRendererError("The GPU could not create a rendering program.");
    }
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new GpuRendererError(
        gl.getProgramInfoLog(program) ?? "The GPU could not link the renderer.",
      );
    }
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    return program;
  }

  private compileShader(type: number, source: string): WebGLShader {
    const gl = this.gl;
    if (!gl) {
      throw new GpuRendererError("WebGL 2 is unavailable.");
    }
    const shader = gl.createShader(type);
    if (!shader) {
      throw new GpuRendererError("The GPU could not create a shader.");
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new GpuRendererError(
        gl.getShaderInfoLog(shader) ?? "The GPU could not compile the renderer.",
      );
    }
    return shader;
  }

  dispose(): void {
    const gl = this.gl;
    if (!gl) {
      return;
    }
    if (this.originalTexture) gl.deleteTexture(this.originalTexture);
    if (this.blurTexture) gl.deleteTexture(this.blurTexture);
    if (this.blurTempTexture) gl.deleteTexture(this.blurTempTexture);
    if (this.blurFramebuffer) gl.deleteFramebuffer(this.blurFramebuffer);
    if (this.vertexBuffer) gl.deleteBuffer(this.vertexBuffer);
    if (this.blurProgram) gl.deleteProgram(this.blurProgram);
    if (this.styleProgram) gl.deleteProgram(this.styleProgram);
  }
}
