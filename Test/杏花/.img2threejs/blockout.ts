import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type ProceduralModelOptions = {
  wireframe?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  textureSize?: number;
  textureAnisotropy?: number;
  qualityPriority?: 'reference-fidelity' | 'balanced';
};

export type ProceduralModelRuntime = {
  nodes: Record<string, THREE.Object3D>;
  meshes: Record<string, THREE.Mesh>;
  sockets: Record<string, THREE.Object3D>;
  colliders: Record<string, unknown>;
  destructionGroups: Record<string, THREE.Object3D[]>;
};

type SculptMaterialSpec = Record<string, any>;

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function readLayerNumber(value: unknown, keys: string[], fallback: number): number {
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of keys) {
      if (typeof record[key] === 'number') return record[key] as number;
    }
  }
  return fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = /^#[0-9a-f]{3}$/i.test(hex)
    ? '#' + hex.slice(1).split('').map((part) => part + part).join('')
    : hex;
  const value = /^#[0-9a-f]{6}$/i.test(normalized) ? Number.parseInt(normalized.slice(1), 16) : 0x8a7a5f;
  return [clampAlbedoChannel((value >> 16) & 255), clampAlbedoChannel((value >> 8) & 255), clampAlbedoChannel(value & 255)];
}

function materialPalette(spec: SculptMaterialSpec): string[] {
  const palette = spec.colorVariation?.palette;
  if (Array.isArray(palette) && palette.length > 0) return palette.filter((value) => typeof value === 'string');
  const secondary = spec.albedo?.secondary;
  const colors = [spec.baseColor ?? spec.color ?? spec.albedo?.dominant, ...(Array.isArray(secondary) ? secondary : [])];
  return colors.filter((value): value is string => typeof value === 'string' && value.startsWith('#'));
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function clampAlbedoChannel(value: number): number {
  return Math.max(30, Math.min(240, Math.round(value)));
}

function clampPbrF0(value: number): number {
  return Math.max(0.02, Math.min(1, value));
}

function clampPbrIor(value: number): number {
  return Math.max(1, Math.min(2.5, value));
}

function clampPbrMetalness(value: number): number {
  return value >= 0.5 ? 1 : 0;
}

function clampedAlbedoColor(spec: SculptMaterialSpec): THREE.Color {
  const source = typeof spec.baseColor === 'string' ? spec.baseColor : '#8A7A5F';
  // setStyle with an explicit SRGBColorSpace, NOT the numeric constructor.
  //
  // `new THREE.Color(r, g, b)` treats its arguments as LINEAR working-space components,
  // while an authored `baseColor` hex is sRGB. Feeding one to the other skipped the
  // transfer function and lifted every dark albedo: #2e2a28, authored as a near-black
  // vinyl, rendered at roughly sRGB 0.46 — a mid grey. The error is largest exactly where
  // it matters most, because the transfer curve is steepest near black.
  return new THREE.Color().setStyle(source, THREE.SRGBColorSpace);
}

function smoothCurve(value: number): number {
  return value * value * (3 - 2 * value);
}

function periodicHash(x: number, y: number, seed: number, periodX: number, periodY: number): number {
  const wrappedX = ((x % periodX) + periodX) % periodX;
  const wrappedY = ((y % periodY) + periodY) % periodY;
  let value = Math.imul(wrappedX + seed * 17, 374761393) ^ Math.imul(wrappedY + seed * 31, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

function periodicValueNoise(u: number, v: number, seed: number, periodX: number, periodY: number): number {
  const x = u * periodX;
  const y = v * periodY;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smoothCurve(x - x0);
  const ty = smoothCurve(y - y0);
  const a = periodicHash(x0, y0, seed, periodX, periodY);
  const b = periodicHash(x0 + 1, y0, seed, periodX, periodY);
  const c = periodicHash(x0, y0 + 1, seed, periodX, periodY);
  const d = periodicHash(x0 + 1, y0 + 1, seed, periodX, periodY);
  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(a, b, tx), THREE.MathUtils.lerp(c, d, tx), ty);
}

type SurfaceBand = {
  frequency: number;
  amplitude: number;
  stretchX: number;
  stretchY: number;
  ridge: boolean;
};

function surfaceBands(spec: SculptMaterialSpec): SurfaceBand[] {
  const source = Array.isArray(spec.surfaceFrequencyBands) ? spec.surfaceFrequencyBands : [];
  const parsed = source.flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const band = item as Record<string, unknown>;
    const frequency = typeof band.frequency === 'number' ? band.frequency : 0;
    const amplitude = typeof band.amplitude === 'number' ? band.amplitude : 0;
    if (frequency <= 0 || amplitude <= 0) return [];
    const stretch = Array.isArray(band.stretch) ? band.stretch : [1, 1];
    const description = `${String(band.pattern ?? '')} ${String(band.role ?? '')}`.toLowerCase();
    return [{
      frequency,
      amplitude,
      stretchX: typeof stretch[0] === 'number' ? Math.max(0.1, stretch[0]) : 1,
      stretchY: typeof stretch[1] === 'number' ? Math.max(0.1, stretch[1]) : 1,
      ridge: /(ridge|groove|grain|fiber|striated|crack)/.test(description),
    }];
  });
  return parsed.length > 0 ? parsed : [
    { frequency: 2, amplitude: 0.42, stretchX: 1, stretchY: 1, ridge: false },
    { frequency: 12, amplitude: 0.22, stretchX: 1, stretchY: 1, ridge: false },
    { frequency: 56, amplitude: 0.08, stretchX: 1, stretchY: 1, ridge: false },
  ];
}

function sampleSurface(u: number, v: number, bands: SurfaceBand[], seed: number): number {
  let value = 0;
  let weight = 0;
  for (let index = 0; index < bands.length; index += 1) {
    const band = bands[index];
    const periodX = Math.max(1, Math.round(band.frequency * band.stretchX));
    const periodY = Math.max(1, Math.round(band.frequency * band.stretchY));
    let sample = periodicValueNoise(u, v, seed + index * 1013, periodX, periodY);
    if (band.ridge) sample = 1 - Math.abs(sample * 2 - 1);
    value += sample * band.amplitude;
    weight += band.amplitude;
  }
  return weight > 0 ? clamp01(value / weight) : 0.5;
}

function mixPalette(colors: [number, number, number][], value: number): [number, number, number] {
  if (colors.length === 1) return colors[0];
  const scaled = clamp01(value) * (colors.length - 1);
  const index = Math.min(colors.length - 2, Math.floor(scaled));
  const mix = scaled - index;
  const a = colors[index];
  const b = colors[index + 1];
  return [
    Math.round(THREE.MathUtils.lerp(a[0], b[0], mix)),
    Math.round(THREE.MathUtils.lerp(a[1], b[1], mix)),
    Math.round(THREE.MathUtils.lerp(a[2], b[2], mix)),
  ];
}

type ColorGradientStop = { offset: number; color: string };
type ColorGradientSpec = {
  type: 'linear' | 'radial';
  axis: [number, number];
  stops: ColorGradientStop[];
};

function parseRgba(value: string): [number, number, number] {
  const match = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(value);
  if (!match) return [138, 122, 95];
  return [clampAlbedoChannel(Number(match[1])), clampAlbedoChannel(Number(match[2])), clampAlbedoChannel(Number(match[3]))];
}

// Analytical per-pixel gradient sample. The extraction schema's colorGradient carries
// exact rgba(...) stop colors (see extract_part_color_recipe.py), so this samples the
// same trend directly in JS math rather than round-tripping through a Canvas 2D
// createLinearGradient/createRadialGradient object — same visual result, and it composes
// directly with the existing noise/height-correlated colorVariation blend below.
function sampleColorGradient(gradient: ColorGradientSpec, u: number, v: number): [number, number, number] {
  const stops = gradient.stops.length >= 2 ? gradient.stops : [{ offset: 0, color: 'rgba(138,122,95,1)' }, { offset: 1, color: 'rgba(138,122,95,1)' }];
  let t: number;
  if (gradient.type === 'radial') {
    const [cx, cy] = gradient.axis;
    const dx = u - cx;
    const dy = v - cy;
    const maxRadius = Math.max(0.001, Math.hypot(Math.max(cx, 1 - cx), Math.max(cy, 1 - cy)));
    t = clamp01(Math.hypot(dx, dy) / maxRadius);
  } else {
    const [ax, ay] = gradient.axis;
    const projection = (u - 0.5) * ax + (v - 0.5) * ay;
    const maxProjection = 0.5 * (Math.abs(ax) + Math.abs(ay)) || 0.5;
    t = clamp01(projection / maxProjection + 0.5);
  }
  const scaled = t * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.max(0, Math.floor(scaled)));
  const mix = scaled - index;
  const a = parseRgba(stops[index].color);
  const b = parseRgba(stops[index + 1].color);
  return [
    THREE.MathUtils.lerp(a[0], b[0], mix),
    THREE.MathUtils.lerp(a[1], b[1], mix),
    THREE.MathUtils.lerp(a[2], b[2], mix),
  ];
}

function writePixel(data: Uint8ClampedArray, offset: number, red: number, green: number, blue: number): void {
  data[offset] = Math.max(0, Math.min(255, Math.round(red)));
  data[offset + 1] = Math.max(0, Math.min(255, Math.round(green)));
  data[offset + 2] = Math.max(0, Math.min(255, Math.round(blue)));
  data[offset + 3] = 255;
}

function makeCanvas(size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function createMapTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  const projection = spec.textureProjection && typeof spec.textureProjection === 'object' ? spec.textureProjection : {};
  const repeat = Array.isArray(projection.repeat) ? projection.repeat : [2, 2];
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(
    typeof repeat[0] === 'number' ? repeat[0] : 2,
    typeof repeat[1] === 'number' ? repeat[1] : 2,
  );
  texture.anisotropy = Math.max(1, Math.round(options.textureAnisotropy ?? projection.anisotropy ?? 8));
  texture.needsUpdate = true;
  return texture;
}

type ProceduralTextureSet = {
  albedo: THREE.Texture;
  roughness: THREE.Texture;
  height: THREE.Texture;
  normal: THREE.Texture;
  ao: THREE.Texture;
  source: 'reference-pixel-extraction' | 'procedural';
};

function referenceMapUrl(spec: SculptMaterialSpec, channel: string): string | null {
  const reference = spec.referencePbr;
  if (!reference || typeof reference !== 'object') return null;
  if (reference.usable === false) return null;
  const confidence = typeof reference.confidence === 'number'
    ? reference.confidence
    : (typeof reference.estimatedFidelity === 'number' ? reference.estimatedFidelity : 0);
  const threshold = typeof reference.targetThreshold === 'number' ? reference.targetThreshold : 0.7;
  if (confidence < threshold) return null;
  const maps = reference.maps;
  if (!maps || typeof maps !== 'object') return null;
  const map = (maps as Record<string, unknown>)[channel];
  if (!map || typeof map !== 'object') return null;
  const record = map as Record<string, unknown>;
  const url = typeof record.url === 'string' && record.url.trim() ? record.url : record.path;
  return typeof url === 'string' && url.trim() ? url : null;
}

function createLoadedMapTexture(
  url: string,
  colorSpace: THREE.ColorSpace,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): THREE.Texture {
  const texture = new THREE.TextureLoader().load(url);
  const projection = spec.textureProjection && typeof spec.textureProjection === 'object' ? spec.textureProjection : {};
  const repeat = Array.isArray(projection.repeat) ? projection.repeat : [1, 1];
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(
    typeof repeat[0] === 'number' ? repeat[0] : 1,
    typeof repeat[1] === 'number' ? repeat[1] : 1,
  );
  texture.anisotropy = Math.max(1, Math.round(options.textureAnisotropy ?? projection.anisotropy ?? 8));
  texture.needsUpdate = true;
  return texture;
}

function makeReferenceTextureSet(spec: SculptMaterialSpec, options: ProceduralModelOptions): ProceduralTextureSet | null {
  const albedo = referenceMapUrl(spec, 'albedo');
  const roughness = referenceMapUrl(spec, 'roughness');
  const height = referenceMapUrl(spec, 'height');
  const normal = referenceMapUrl(spec, 'normal');
  const ao = referenceMapUrl(spec, 'ao');
  if (!albedo || !roughness || !height || !normal || !ao) return null;
  return {
    albedo: createLoadedMapTexture(albedo, THREE.SRGBColorSpace, spec, options),
    roughness: createLoadedMapTexture(roughness, THREE.NoColorSpace, spec, options),
    height: createLoadedMapTexture(height, THREE.NoColorSpace, spec, options),
    normal: createLoadedMapTexture(normal, THREE.NoColorSpace, spec, options),
    ao: createLoadedMapTexture(ao, THREE.NoColorSpace, spec, options),
    source: 'reference-pixel-extraction',
  };
}

function makeProceduralTextureSet(
  id: string,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): ProceduralTextureSet | null {
  if (typeof document === 'undefined') return null;
  const qualityFirst = (options.qualityPriority ?? 'reference-fidelity') === 'reference-fidelity';
  const requested = options.textureSize ?? spec.textureResolution;
  const requestedSize = typeof requested === 'number' && Number.isFinite(requested)
    ? requested
    : (qualityFirst ? 1024 : 512);
  const size = Math.max(256, Math.min(2048, 2 ** Math.round(Math.log2(requestedSize))));
  const canvases = {
    albedo: makeCanvas(size),
    roughness: makeCanvas(size),
    height: makeCanvas(size),
    normal: makeCanvas(size),
    ao: makeCanvas(size),
  };
  const contexts = {
    albedo: canvases.albedo.getContext('2d'),
    roughness: canvases.roughness.getContext('2d'),
    height: canvases.height.getContext('2d'),
    normal: canvases.normal.getContext('2d'),
    ao: canvases.ao.getContext('2d'),
  };
  if (!contexts.albedo || !contexts.roughness || !contexts.height || !contexts.normal || !contexts.ao) return null;
  const images = {
    albedo: contexts.albedo.createImageData(size, size),
    roughness: contexts.roughness.createImageData(size, size),
    height: contexts.height.createImageData(size, size),
    normal: contexts.normal.createImageData(size, size),
    ao: contexts.ao.createImageData(size, size),
  };
  const seed = hashString(id);
  const bands = surfaceBands(spec);
  const heightField = new Float32Array(size * size);
  const roughnessField = new Float32Array(size * size);
  const palette = materialPalette(spec);
  const fallback = typeof spec.baseColor === 'string' ? spec.baseColor : '#8A7A5F';
  const colors = (palette.length >= 2 ? palette : [fallback, '#6E614B', '#A08F70']).map(hexToRgb);
  const baseRoughness = clamp01(readLayerNumber(spec.roughness, ['base'], 0.76));
  const roughnessVariation = clamp01(readLayerNumber(spec.roughness, ['variation'], 0.18));
  const colorAmplitude = clamp01(readLayerNumber(spec.colorVariation, ['amplitude', 'variation'], 0.18));
  const heightCorrelation = clamp01(readLayerNumber(spec.colorVariation, ['heightCorrelation'], 0.3));
  const colorGradient: ColorGradientSpec | undefined = spec.colorGradient;
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const index = y * size + x;
      const height = sampleSurface(u, v, bands, seed + 101);
      const roughNoise = sampleSurface(u, v, bands, seed + 7001);
      const colorNoise = sampleSurface(u, v, bands, seed + 15013);
      heightField[index] = height;
      roughnessField[index] = clamp01(baseRoughness + (roughNoise - 0.5) * roughnessVariation * 2);
      let color: [number, number, number];
      if (colorGradient) {
        // Evidence-derived spatial gradient (Plan 1.3 Workstream C) takes priority
        // over the noise-based palette blend below — it is a measured trend, not a guess.
        color = sampleColorGradient(colorGradient, u, v);
      } else {
        const paletteValue = clamp01(
          0.5 + (colorNoise - 0.5) * colorAmplitude * 2 + (height - 0.5) * heightCorrelation
        );
        color = mixPalette(colors, paletteValue);
      }
      writePixel(images.albedo.data, index * 4, color[0], color[1], color[2]);
    }
  }
  const normalStrength = Math.max(0.05, readLayerNumber(spec.normal, ['strength', 'amplitude'], 0.35));
  const aoStrength = clamp01(readLayerNumber(spec.ambientOcclusion, ['cavityStrength', 'strength'], 0.35));
  for (let y = 0; y < size; y += 1) {
    const up = ((y - 1 + size) % size) * size;
    const down = ((y + 1) % size) * size;
    for (let x = 0; x < size; x += 1) {
      const left = (x - 1 + size) % size;
      const right = (x + 1) % size;
      const index = y * size + x;
      const center = heightField[index];
      const dx = (heightField[y * size + right] - heightField[y * size + left]) * normalStrength * 6;
      const dy = (heightField[down + x] - heightField[up + x]) * normalStrength * 6;
      const inverseLength = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const normalX = -dx * inverseLength;
      const normalY = -dy * inverseLength;
      const normalZ = inverseLength;
      const neighborAverage = (
        heightField[y * size + left] + heightField[y * size + right]
        + heightField[up + x] + heightField[down + x]
      ) * 0.25;
      const cavity = Math.max(0, neighborAverage - center);
      const ao = clamp01(1 - aoStrength * (cavity * 12 + (1 - center) * 0.16));
      const offset = index * 4;
      const heightByte = center * 255;
      const roughnessByte = roughnessField[index] * 255;
      writePixel(images.height.data, offset, heightByte, heightByte, heightByte);
      writePixel(images.roughness.data, offset, roughnessByte, roughnessByte, roughnessByte);
      writePixel(
        images.normal.data, offset,
        (normalX * 0.5 + 0.5) * 255,
        (normalY * 0.5 + 0.5) * 255,
        (normalZ * 0.5 + 0.5) * 255,
      );
      writePixel(images.ao.data, offset, ao * 255, ao * 255, ao * 255);
    }
  }
  contexts.albedo.putImageData(images.albedo, 0, 0);
  contexts.roughness.putImageData(images.roughness, 0, 0);
  contexts.height.putImageData(images.height, 0, 0);
  contexts.normal.putImageData(images.normal, 0, 0);
  contexts.ao.putImageData(images.ao, 0, 0);
  return {
    albedo: createMapTexture(canvases.albedo, THREE.SRGBColorSpace, spec, options),
    roughness: createMapTexture(canvases.roughness, THREE.NoColorSpace, spec, options),
    height: createMapTexture(canvases.height, THREE.NoColorSpace, spec, options),
    normal: createMapTexture(canvases.normal, THREE.NoColorSpace, spec, options),
    ao: createMapTexture(canvases.ao, THREE.NoColorSpace, spec, options),
    source: 'procedural',
  };
}

function createSculptMaterial(id: string, spec: SculptMaterialSpec, options: ProceduralModelOptions, denseComponent = false): THREE.MeshPhysicalMaterial {
  // A material that declares -- with evidence -- that its subject carries no texture
  // detail gets NO texture set. Synthesising one anyway is not a harmless default: the
  // branch below then forces color to white and roughness to 1 and reads both from the
  // generated maps, so the authored albedo and the reference-derived roughness are both
  // discarded, and the model gains mottling the reference does not have. Measured on the
  // tuxedo cat, whose black fur rendered as speckled grey-and-white from a palette that
  // only ever described two flat regions.
  const textureless = (spec.textureless as { declared?: boolean } | undefined)?.declared === true;
  const textures = textureless
    ? null
    : makeReferenceTextureSet(spec, options) ?? makeProceduralTextureSet(id, spec, options);
  const material = new THREE.MeshPhysicalMaterial({
    color: textures ? 0xffffff : clampedAlbedoColor(spec),
    roughness: textures ? 1 : clamp01(readLayerNumber(spec.roughness, ['base'], 0.76)),
    metalness: clampPbrMetalness(readLayerNumber(spec.metalness, ['base'], 0.0)),
    clearcoat: clamp01(readLayerNumber(spec.clearcoat, ['base', 'amount'], 0)),
    clearcoatRoughness: clamp01(readLayerNumber(spec.clearcoatRoughness, ['base'], 0.25)),
    transmission: clamp01(readLayerNumber(spec.transmission, ['base', 'amount'], 0)),
    ior: clampPbrIor(readLayerNumber(spec.ior, ['base', 'value'], 1.5)),
    thickness: Math.max(0, readLayerNumber(spec.thickness, ['base', 'amount'], 0)),
    attenuationDistance: Math.max(0.001, readLayerNumber(spec.attenuationDistance, ['base', 'value'], Infinity)),
    attenuationColor: new THREE.Color(typeof spec.attenuationColor === 'string' ? spec.attenuationColor : '#ffffff'),
    sheen: clamp01(readLayerNumber(spec.sheen, ['base', 'amount'], 0)),
    sheenColor: new THREE.Color(typeof spec.sheenColor === 'string' ? spec.sheenColor : '#ffffff'),
    sheenRoughness: clamp01(readLayerNumber(spec.sheenRoughness, ['base'], 1.0)),
    iridescence: clamp01(readLayerNumber(spec.iridescence, ['base', 'amount'], 0)),
    iridescenceIOR: clampPbrIor(readLayerNumber(spec.iridescenceIOR, ['base', 'value'], 1.3)),
    anisotropy: clamp01(readLayerNumber(spec.anisotropy, ['base', 'amount'], 0)),
    anisotropyRotation: readLayerNumber(spec.anisotropy, ['rotation'], 0),
    specularIntensity: clampPbrF0(readLayerNumber(spec.specularF0 ?? spec.f0 ?? spec.specularIntensity, ['base', 'value'], 1.0)),
    specularColor: new THREE.Color(typeof spec.specularColor === 'string' ? spec.specularColor : '#ffffff'),
    emissive: new THREE.Color(typeof spec.emissive === 'string' ? spec.emissive : '#000000'),
    emissiveIntensity: Math.max(0, readLayerNumber(spec.emissiveIntensity, ['base'], 1.0)),
    opacity: clamp01(readLayerNumber(spec.opacity, ['base'], 1)),
    transparent: readLayerNumber(spec.transmission, ['base', 'amount'], 0) > 0 || readLayerNumber(spec.opacity, ['base'], 1) < 1,
    alphaTest: Math.max(0, readLayerNumber(spec.alpha, ['cutoff', 'alphaTest'], 0)),
    wireframe: options.wireframe ?? false,
    side: spec.doubleSided === true ? THREE.DoubleSide : THREE.FrontSide,
    flatShading: spec.flatShading === true,
  });
  if (textures) {
    material.map = textures.albedo;
    material.roughnessMap = textures.roughness;
    material.normalMap = textures.normal;
    material.normalScale.setScalar(Math.max(0.05, readLayerNumber(spec.normal, ['strength', 'amplitude'], 0.35)));
    material.aoMap = textures.ao;
    material.aoMap.channel = 0;
    material.aoMapIntensity = readLayerNumber(spec.ambientOcclusion, ['cavityStrength', 'strength'], 0.35);
    const denseMesh = denseComponent || spec.denseMesh === true || spec.geometryDensity === 'dense' || spec.topologyClass === 'dense';
    const bumpScale = Math.max(0, readLayerNumber(spec.bump, ['amplitude', 'strength'], 0));
    const effectiveBumpScale = denseMesh ? Math.max(0.05, bumpScale) : bumpScale;
    if (effectiveBumpScale > 0) {
      material.bumpMap = textures.height;
      material.bumpScale = effectiveBumpScale;
    }
    const displacementScale = Math.max(0, readLayerNumber(spec.displacement, ['amplitude', 'strength'], 0));
    const effectiveDisplacementScale = denseMesh ? Math.max(0.005, displacementScale) : displacementScale;
    if (effectiveDisplacementScale > 0) {
      material.displacementMap = textures.height;
      material.displacementScale = effectiveDisplacementScale;
      material.displacementBias = -effectiveDisplacementScale * 0.5;
    }
  }
  material.envMapIntensity = readLayerNumber(spec, ['envMapIntensity'], 0.8);
  material.userData.sculptMaterial = spec;
  material.userData.proceduralMapsIndependent = true;
  material.userData.pbrConstraints = { albedoRange: [30, 240], binaryMetalness: true, f0Range: [0.02, 1], iorRange: [1, 2.5] };
  material.userData.pbrTextureSource = textures?.source ?? 'flat-fallback';
  material.userData.referencePbr = spec.referencePbr ?? null;
  material.userData.referenceMaterialId = spec.referenceMaterialId ?? spec.materialReference?.profileId ?? null;
  material.userData.materialEvidence = spec.materialEvidence ?? null;
  material.userData.validationViews = spec.materialReference?.validationViews ?? [];
  material.needsUpdate = true;
  return material;
}

type AttachmentEndpoint = {
  start: THREE.Vector3;
  midpoint: THREE.Vector3;
  quaternion: THREE.Quaternion;
  length: number;
  baseRadius: number;
  endRadius: number;
};

function readVector3(value: unknown, fallback: [number, number, number]): THREE.Vector3 {
  if (Array.isArray(value) && value.length === 3 && value.every((item) => typeof item === 'number')) {
    return new THREE.Vector3(value[0], value[1], value[2]);
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function makeAttachmentEndpoint(attachment: unknown): AttachmentEndpoint | null {
  if (!attachment || typeof attachment !== 'object') return null;
  const record = attachment as Record<string, unknown>;
  const start = readVector3(record.localStart, [0, 0, 0]);
  const end = readVector3(record.localEnd, [0, 1, 0]);
  const delta = end.clone().sub(start);
  const length = delta.length();
  if (length <= 0.0001) return null;
  const direction = delta.clone().normalize();
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
  const baseRadius = Math.max(0.005, readNumber(record.baseRadius, 0.06));
  const endRadius = Math.max(0.003, readNumber(record.endRadius, baseRadius * 0.55));
  return {
    start,
    midpoint: delta.multiplyScalar(0.5),
    quaternion,
    length,
    baseRadius,
    endRadius,
  };
}

// Generated from ObjectSculptSpec target: Xinghua
// Sculpt build pass: blockout
// This factory is intentionally pass-gated. Finish browser screenshot review before unlocking deeper passes.
export function createXinghuaModel(options: ProceduralModelOptions = {}): THREE.Group {
  const root = new THREE.Group();
  root.name = "Xinghua";
  root.userData.reconstructionEvidence = {"itemFamily": null, "subtype": null, "componentAdapter": null, "route": null, "exactnessTier": null, "referenceCamera": {"solved": false, "fovDegrees": 40.0, "aspect": 0.75, "orientation": {"yaw": 0.0, "pitch": 0.0, "roll": 0.0}, "positionHint": [0.0, 0.0, 3.0], "note": "For likeness work, solve the reference camera (forge/stage1_intake/solve_camera_pose.py) so the review render aligns with the photo and the reference can be projected. Confirm by overlay review."}, "approximationNotes": []};
  root.userData.materialPipeline = {};
  root.userData.materialReferenceRegistry = null;

  const materialMap: Record<string, THREE.Material> = {};
  materialMap["skin"] = createSculptMaterial(
    "skin",
    {"id": "skin", "name": "skin", "type": "standard", "shaderModel": "MeshStandardMaterial", "baseColor": "#FFE0C5", "color": "#FFE0C5", "roughness": {"base": 0.77, "variation": 0}, "metalness": {"base": 0, "variation": 0}, "textureless": {"declared": true, "evidence": ["Painted miniature with no resolved surface grain. Layer boundaries, piping and motifs are modeled in relief."]}},
    options
  );
  materialMap["hair"] = createSculptMaterial(
    "hair",
    {"id": "hair", "name": "hair", "type": "standard", "shaderModel": "MeshStandardMaterial", "baseColor": "#553022", "color": "#553022", "roughness": {"base": 0.52, "variation": 0}, "metalness": {"base": 0, "variation": 0}, "textureless": {"declared": true, "evidence": ["Painted miniature with no resolved surface grain. Layer boundaries, piping and motifs are modeled in relief."]}},
    options
  );
  materialMap["lock"] = createSculptMaterial(
    "lock",
    {"id": "lock", "name": "lock", "type": "standard", "shaderModel": "MeshStandardMaterial", "baseColor": "#683B29", "color": "#683B29", "roughness": {"base": 0.55, "variation": 0}, "metalness": {"base": 0, "variation": 0}, "textureless": {"declared": true, "evidence": ["Painted miniature with no resolved surface grain. Layer boundaries, piping and motifs are modeled in relief."]}},
    options
  );
  materialMap["cloth"] = createSculptMaterial(
    "cloth",
    {"id": "cloth", "name": "cloth", "type": "standard", "shaderModel": "MeshStandardMaterial", "baseColor": "#DF642E", "color": "#DF642E", "roughness": {"base": 0.7, "variation": 0}, "metalness": {"base": 0, "variation": 0}, "textureless": {"declared": true, "evidence": ["Painted miniature with no resolved surface grain. Layer boundaries, piping and motifs are modeled in relief."]}},
    options
  );
  materialMap["trim"] = createSculptMaterial(
    "trim",
    {"id": "trim", "name": "trim", "type": "standard", "shaderModel": "MeshStandardMaterial", "baseColor": "#193E45", "color": "#193E45", "roughness": {"base": 0.62, "variation": 0}, "metalness": {"base": 0, "variation": 0}, "textureless": {"declared": true, "evidence": ["Painted miniature with no resolved surface grain. Layer boundaries, piping and motifs are modeled in relief."]}},
    options
  );
  materialMap["gold"] = createSculptMaterial(
    "gold",
    {"id": "gold", "name": "gold", "type": "standard", "shaderModel": "MeshStandardMaterial", "baseColor": "#E9B964", "color": "#E9B964", "roughness": {"base": 0.34, "variation": 0}, "metalness": {"base": 0.46, "variation": 0}, "textureless": {"declared": true, "evidence": ["Painted miniature with no resolved surface grain. Layer boundaries, piping and motifs are modeled in relief."]}},
    options
  );
  materialMap["petal"] = createSculptMaterial(
    "petal",
    {"id": "petal", "name": "petal", "type": "standard", "shaderModel": "MeshStandardMaterial", "baseColor": "#FFDCB2", "color": "#FFDCB2", "roughness": {"base": 0.56, "variation": 0}, "metalness": {"base": 0, "variation": 0}, "textureless": {"declared": true, "evidence": ["Painted miniature with no resolved surface grain. Layer boundaries, piping and motifs are modeled in relief."]}},
    options
  );
  materialMap["rose"] = createSculptMaterial(
    "rose",
    {"id": "rose", "name": "rose", "type": "standard", "shaderModel": "MeshStandardMaterial", "baseColor": "#CB5257", "color": "#CB5257", "roughness": {"base": 0.58, "variation": 0}, "metalness": {"base": 0, "variation": 0}, "textureless": {"declared": true, "evidence": ["Painted miniature with no resolved surface grain. Layer boundaries, piping and motifs are modeled in relief."]}},
    options
  );
  materialMap["eye"] = createSculptMaterial(
    "eye",
    {"id": "eye", "name": "eye", "type": "standard", "shaderModel": "MeshStandardMaterial", "baseColor": "#4F2824", "color": "#4F2824", "roughness": {"base": 0.48, "variation": 0.05}, "metalness": {"base": 0, "variation": 0}, "textureless": {"declared": true, "evidence": ["Painted miniature with no resolved surface grain. Layer boundaries, piping and motifs are modeled in relief."]}, "albedo": {"dominant": "#4F2824", "secondary": ["#BA8050"]}, "localOverrides": [{"id": "lower-eye", "region": "lower half of oval", "material": "amber"}]},
    options
  );
  materialMap["amber"] = createSculptMaterial(
    "amber",
    {"id": "amber", "name": "amber", "type": "standard", "shaderModel": "MeshStandardMaterial", "baseColor": "#BA8050", "color": "#BA8050", "roughness": {"base": 0.53, "variation": 0}, "metalness": {"base": 0, "variation": 0}, "textureless": {"declared": true, "evidence": ["Painted miniature with no resolved surface grain. Layer boundaries, piping and motifs are modeled in relief."]}},
    options
  );
  materialMap["blush"] = createSculptMaterial(
    "blush",
    {"id": "blush", "name": "blush", "type": "standard", "shaderModel": "MeshStandardMaterial", "baseColor": "#F4B6A4", "color": "#F4B6A4", "roughness": {"base": 0.8, "variation": 0}, "metalness": {"base": 0, "variation": 0}, "textureless": {"declared": true, "evidence": ["Painted miniature with no resolved surface grain. Layer boundaries, piping and motifs are modeled in relief."]}},
    options
  );
  materialMap["ivory"] = createSculptMaterial(
    "ivory",
    {"id": "ivory", "name": "ivory", "type": "standard", "shaderModel": "MeshStandardMaterial", "baseColor": "#F8EBDA", "color": "#F8EBDA", "roughness": {"base": 0.7, "variation": 0}, "metalness": {"base": 0, "variation": 0}, "textureless": {"declared": true, "evidence": ["Painted miniature with no resolved surface grain. Layer boundaries, piping and motifs are modeled in relief."]}},
    options
  );
  materialMap["celadon"] = createSculptMaterial(
    "celadon",
    {"id": "celadon", "name": "celadon", "type": "standard", "shaderModel": "MeshStandardMaterial", "baseColor": "#BBD3C7", "color": "#BBD3C7", "roughness": {"base": 0.57, "variation": 0}, "metalness": {"base": 0, "variation": 0}, "textureless": {"declared": true, "evidence": ["Painted miniature with no resolved surface grain. Layer boundaries, piping and motifs are modeled in relief."]}},
    options
  );
  materialMap["jade"] = createSculptMaterial(
    "jade",
    {"id": "jade", "name": "jade", "type": "standard", "shaderModel": "MeshStandardMaterial", "baseColor": "#4D9F96", "color": "#4D9F96", "roughness": {"base": 0.3, "variation": 0}, "metalness": {"base": 0.06, "variation": 0}, "textureless": {"declared": true, "evidence": ["Painted miniature with no resolved surface grain. Layer boundaries, piping and motifs are modeled in relief."]}},
    options
  );

  const nodes: Record<string, THREE.Object3D> = { root };
  const meshes: Record<string, THREE.Mesh> = {};
  const sockets: Record<string, THREE.Object3D> = {};
  const colliders: Record<string, unknown> = {};
  const destructionGroups: Record<string, THREE.Object3D[]> = {};

  const endpoint_Root_0 = makeAttachmentEndpoint(null);
  const node_Root_0 = new THREE.Group();
  node_Root_0.name = "Root__pivot";
  node_Root_0.scale.set(1, 1, 1);
  if (endpoint_Root_0) {
    node_Root_0.position.copy(endpoint_Root_0.start);
    node_Root_0.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Root_0.position.set(0.0, 0.0, 0.0);
    node_Root_0.rotation.set(0.0, 0.0, 0.0);
  }
  node_Root_0.userData.sculptComponent = {"id": "Root", "name": "Root", "level": "macro", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "figure and plinth", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": null, "attachment": null, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Root-detail", "description": "figure and plinth"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 224, 197, 1)", "secondaryAlbedo": "rgba(255, 224, 197, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Root_0.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}};
  (nodes["root"] ?? root).add(node_Root_0);
  nodes["Root"] = node_Root_0;
  const mesh_Root_0Geometry = endpoint_Root_0
    ? new THREE.CylinderGeometry(endpoint_Root_0.endRadius, endpoint_Root_0.baseRadius, endpoint_Root_0.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Root_0) {
    mesh_Root_0Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Root_0 = new THREE.Mesh(
    mesh_Root_0Geometry,
    materialMap["skin"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Root_0.name = "Root";
  if (endpoint_Root_0) {
    mesh_Root_0.position.copy(endpoint_Root_0.midpoint);
    mesh_Root_0.quaternion.copy(endpoint_Root_0.quaternion);
  }
  mesh_Root_0.castShadow = options.castShadow ?? true;
  mesh_Root_0.receiveShadow = options.receiveShadow ?? true;
  mesh_Root_0.userData.sculptComponent = {"id": "Root", "name": "Root", "level": "macro", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "figure and plinth", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": null, "attachment": null, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Root-detail", "description": "figure and plinth"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 224, 197, 1)", "secondaryAlbedo": "rgba(255, 224, 197, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Root_0.add(mesh_Root_0);
  meshes["Root"] = mesh_Root_0;
  colliders["Root"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Root_0);

  const endpoint_Plinth_1 = makeAttachmentEndpoint(null);
  const node_Plinth_1 = new THREE.Group();
  node_Plinth_1.name = "Plinth__pivot";
  node_Plinth_1.scale.set(1, 1, 1);
  if (endpoint_Plinth_1) {
    node_Plinth_1.position.copy(endpoint_Plinth_1.start);
    node_Plinth_1.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Plinth_1.position.set(0.0, 0.0, 0.0);
    node_Plinth_1.rotation.set(0.0, 0.0, 0.0);
  }
  node_Plinth_1.userData.sculptComponent = {"id": "Plinth", "name": "Plinth", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "rounded stepped jade-glaze foot", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Root", "attachment": {"parentId": "Root", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "celadon"}}, "material": "celadon", "materialLayers": ["celadon"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Plinth-detail", "description": "rounded stepped jade-glaze foot"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(187, 211, 199, 1)", "secondaryAlbedo": "rgba(187, 211, 199, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Plinth_1.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "celadon"}};
  (nodes["Root"] ?? root).add(node_Plinth_1);
  nodes["Plinth"] = node_Plinth_1;
  const mesh_Plinth_1Geometry = endpoint_Plinth_1
    ? new THREE.CylinderGeometry(endpoint_Plinth_1.endRadius, endpoint_Plinth_1.baseRadius, endpoint_Plinth_1.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Plinth_1) {
    mesh_Plinth_1Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Plinth_1 = new THREE.Mesh(
    mesh_Plinth_1Geometry,
    materialMap["celadon"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Plinth_1.name = "Plinth";
  if (endpoint_Plinth_1) {
    mesh_Plinth_1.position.copy(endpoint_Plinth_1.midpoint);
    mesh_Plinth_1.quaternion.copy(endpoint_Plinth_1.quaternion);
  }
  mesh_Plinth_1.castShadow = options.castShadow ?? true;
  mesh_Plinth_1.receiveShadow = options.receiveShadow ?? true;
  mesh_Plinth_1.userData.sculptComponent = {"id": "Plinth", "name": "Plinth", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "rounded stepped jade-glaze foot", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Root", "attachment": {"parentId": "Root", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "celadon"}}, "material": "celadon", "materialLayers": ["celadon"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Plinth-detail", "description": "rounded stepped jade-glaze foot"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(187, 211, 199, 1)", "secondaryAlbedo": "rgba(187, 211, 199, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Plinth_1.add(mesh_Plinth_1);
  meshes["Plinth"] = mesh_Plinth_1;
  colliders["Plinth"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Plinth_1);

  const endpoint_Figure_2 = makeAttachmentEndpoint(null);
  const node_Figure_2 = new THREE.Group();
  node_Figure_2.name = "Figure__pivot";
  node_Figure_2.scale.set(1, 1, 1);
  if (endpoint_Figure_2) {
    node_Figure_2.position.copy(endpoint_Figure_2.start);
    node_Figure_2.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Figure_2.position.set(0.0, 0.0, 0.0);
    node_Figure_2.rotation.set(0.0, 0.0, 0.0);
  }
  node_Figure_2.userData.sculptComponent = {"id": "Figure", "name": "Figure", "level": "macro", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "upright pose", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Root", "attachment": {"parentId": "Root", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "cloth"}}, "material": "cloth", "materialLayers": ["cloth"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Figure-detail", "description": "upright pose"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(223, 100, 46, 1)", "secondaryAlbedo": "rgba(223, 100, 46, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Figure_2.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "cloth"}};
  (nodes["Root"] ?? root).add(node_Figure_2);
  nodes["Figure"] = node_Figure_2;
  const mesh_Figure_2Geometry = endpoint_Figure_2
    ? new THREE.CylinderGeometry(endpoint_Figure_2.endRadius, endpoint_Figure_2.baseRadius, endpoint_Figure_2.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Figure_2) {
    mesh_Figure_2Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Figure_2 = new THREE.Mesh(
    mesh_Figure_2Geometry,
    materialMap["cloth"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Figure_2.name = "Figure";
  if (endpoint_Figure_2) {
    mesh_Figure_2.position.copy(endpoint_Figure_2.midpoint);
    mesh_Figure_2.quaternion.copy(endpoint_Figure_2.quaternion);
  }
  mesh_Figure_2.castShadow = options.castShadow ?? true;
  mesh_Figure_2.receiveShadow = options.receiveShadow ?? true;
  mesh_Figure_2.userData.sculptComponent = {"id": "Figure", "name": "Figure", "level": "macro", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "upright pose", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Root", "attachment": {"parentId": "Root", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "cloth"}}, "material": "cloth", "materialLayers": ["cloth"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Figure-detail", "description": "upright pose"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(223, 100, 46, 1)", "secondaryAlbedo": "rgba(223, 100, 46, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Figure_2.add(mesh_Figure_2);
  meshes["Figure"] = mesh_Figure_2;
  colliders["Figure"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Figure_2);

  const endpoint_Head_3 = makeAttachmentEndpoint(null);
  const node_Head_3 = new THREE.Group();
  node_Head_3.name = "Head__pivot";
  node_Head_3.scale.set(1, 1, 1);
  if (endpoint_Head_3) {
    node_Head_3.position.copy(endpoint_Head_3.start);
    node_Head_3.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Head_3.position.set(0.0, 0.0, 0.0);
    node_Head_3.rotation.set(0.0, 0.0, 0.0);
  }
  node_Head_3.userData.sculptComponent = {"id": "Head", "name": "Head", "level": "macro", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "wide lower cheeks and low chin", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Head-detail", "description": "wide lower cheeks and low chin"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 224, 197, 1)", "secondaryAlbedo": "rgba(255, 224, 197, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Head_3.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}};
  (nodes["Figure"] ?? root).add(node_Head_3);
  nodes["Head"] = node_Head_3;
  const mesh_Head_3Geometry = endpoint_Head_3
    ? new THREE.CylinderGeometry(endpoint_Head_3.endRadius, endpoint_Head_3.baseRadius, endpoint_Head_3.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Head_3) {
    mesh_Head_3Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Head_3 = new THREE.Mesh(
    mesh_Head_3Geometry,
    materialMap["skin"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Head_3.name = "Head";
  if (endpoint_Head_3) {
    mesh_Head_3.position.copy(endpoint_Head_3.midpoint);
    mesh_Head_3.quaternion.copy(endpoint_Head_3.quaternion);
  }
  mesh_Head_3.castShadow = options.castShadow ?? true;
  mesh_Head_3.receiveShadow = options.receiveShadow ?? true;
  mesh_Head_3.userData.sculptComponent = {"id": "Head", "name": "Head", "level": "macro", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "wide lower cheeks and low chin", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Head-detail", "description": "wide lower cheeks and low chin"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 224, 197, 1)", "secondaryAlbedo": "rgba(255, 224, 197, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Head_3.add(mesh_Head_3);
  meshes["Head"] = mesh_Head_3;
  colliders["Head"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Head_3);

  const endpoint_Hair_4 = makeAttachmentEndpoint(null);
  const node_Hair_4 = new THREE.Group();
  node_Hair_4.name = "Hair__pivot";
  node_Hair_4.scale.set(1, 1, 1);
  if (endpoint_Hair_4) {
    node_Hair_4.position.copy(endpoint_Hair_4.start);
    node_Hair_4.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Hair_4.position.set(0.0, 0.0, 0.0);
    node_Hair_4.rotation.set(0.0, 0.0, 0.0);
  }
  node_Hair_4.userData.sculptComponent = {"id": "Hair", "name": "Hair", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "scalloped swept hairline", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Head", "attachment": {"parentId": "Head", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "hair"}}, "material": "hair", "materialLayers": ["hair"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Hair-detail", "description": "scalloped swept hairline"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(85, 48, 34, 1)", "secondaryAlbedo": "rgba(85, 48, 34, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Hair_4.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "hair"}};
  (nodes["Head"] ?? root).add(node_Hair_4);
  nodes["Hair"] = node_Hair_4;
  const mesh_Hair_4Geometry = endpoint_Hair_4
    ? new THREE.CylinderGeometry(endpoint_Hair_4.endRadius, endpoint_Hair_4.baseRadius, endpoint_Hair_4.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Hair_4) {
    mesh_Hair_4Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Hair_4 = new THREE.Mesh(
    mesh_Hair_4Geometry,
    materialMap["hair"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Hair_4.name = "Hair";
  if (endpoint_Hair_4) {
    mesh_Hair_4.position.copy(endpoint_Hair_4.midpoint);
    mesh_Hair_4.quaternion.copy(endpoint_Hair_4.quaternion);
  }
  mesh_Hair_4.castShadow = options.castShadow ?? true;
  mesh_Hair_4.receiveShadow = options.receiveShadow ?? true;
  mesh_Hair_4.userData.sculptComponent = {"id": "Hair", "name": "Hair", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "scalloped swept hairline", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Head", "attachment": {"parentId": "Head", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "hair"}}, "material": "hair", "materialLayers": ["hair"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Hair-detail", "description": "scalloped swept hairline"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(85, 48, 34, 1)", "secondaryAlbedo": "rgba(85, 48, 34, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Hair_4.add(mesh_Hair_4);
  meshes["Hair"] = mesh_Hair_4;
  colliders["Hair"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Hair_4);

  const endpoint_Fringe_5 = makeAttachmentEndpoint(null);
  const node_Fringe_5 = new THREE.Group();
  node_Fringe_5.name = "Fringe__pivot";
  node_Fringe_5.scale.set(1, 1, 1);
  if (endpoint_Fringe_5) {
    node_Fringe_5.position.copy(endpoint_Fringe_5.start);
    node_Fringe_5.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Fringe_5.position.set(0.0, 0.0, 0.0);
    node_Fringe_5.rotation.set(0.0, 0.0, 0.0);
  }
  node_Fringe_5.userData.sculptComponent = {"id": "Fringe", "name": "Fringe", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "swept tapered fringe", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Hair", "attachment": {"parentId": "Hair", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "lock"}}, "material": "lock", "materialLayers": ["lock"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Fringe-detail", "description": "swept tapered fringe"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(104, 59, 41, 1)", "secondaryAlbedo": "rgba(104, 59, 41, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Fringe_5.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "lock"}};
  (nodes["Hair"] ?? root).add(node_Fringe_5);
  nodes["Fringe"] = node_Fringe_5;
  const mesh_Fringe_5Geometry = endpoint_Fringe_5
    ? new THREE.CylinderGeometry(endpoint_Fringe_5.endRadius, endpoint_Fringe_5.baseRadius, endpoint_Fringe_5.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Fringe_5) {
    mesh_Fringe_5Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Fringe_5 = new THREE.Mesh(
    mesh_Fringe_5Geometry,
    materialMap["lock"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Fringe_5.name = "Fringe";
  if (endpoint_Fringe_5) {
    mesh_Fringe_5.position.copy(endpoint_Fringe_5.midpoint);
    mesh_Fringe_5.quaternion.copy(endpoint_Fringe_5.quaternion);
  }
  mesh_Fringe_5.castShadow = options.castShadow ?? true;
  mesh_Fringe_5.receiveShadow = options.receiveShadow ?? true;
  mesh_Fringe_5.userData.sculptComponent = {"id": "Fringe", "name": "Fringe", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "swept tapered fringe", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Hair", "attachment": {"parentId": "Hair", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "lock"}}, "material": "lock", "materialLayers": ["lock"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Fringe-detail", "description": "swept tapered fringe"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(104, 59, 41, 1)", "secondaryAlbedo": "rgba(104, 59, 41, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Fringe_5.add(mesh_Fringe_5);
  meshes["Fringe"] = mesh_Fringe_5;
  colliders["Fringe"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Fringe_5);

  const endpoint_Bun_L_6 = makeAttachmentEndpoint(null);
  const node_Bun_L_6 = new THREE.Group();
  node_Bun_L_6.name = "Bun_L__pivot";
  node_Bun_L_6.scale.set(1, 1, 1);
  if (endpoint_Bun_L_6) {
    node_Bun_L_6.position.copy(endpoint_Bun_L_6.start);
    node_Bun_L_6.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Bun_L_6.position.set(0.0, 0.0, 0.0);
    node_Bun_L_6.rotation.set(0.0, 0.0, 0.0);
  }
  node_Bun_L_6.userData.sculptComponent = {"id": "Bun_L", "name": "Bun_L", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "wound double bun left", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Hair", "attachment": {"parentId": "Hair", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "hair"}}, "material": "hair", "materialLayers": ["hair"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Bun_L-detail", "description": "wound double bun left"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(85, 48, 34, 1)", "secondaryAlbedo": "rgba(85, 48, 34, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Bun_L_6.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "hair"}};
  (nodes["Hair"] ?? root).add(node_Bun_L_6);
  nodes["Bun_L"] = node_Bun_L_6;
  const mesh_Bun_L_6Geometry = endpoint_Bun_L_6
    ? new THREE.CylinderGeometry(endpoint_Bun_L_6.endRadius, endpoint_Bun_L_6.baseRadius, endpoint_Bun_L_6.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Bun_L_6) {
    mesh_Bun_L_6Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Bun_L_6 = new THREE.Mesh(
    mesh_Bun_L_6Geometry,
    materialMap["hair"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Bun_L_6.name = "Bun_L";
  if (endpoint_Bun_L_6) {
    mesh_Bun_L_6.position.copy(endpoint_Bun_L_6.midpoint);
    mesh_Bun_L_6.quaternion.copy(endpoint_Bun_L_6.quaternion);
  }
  mesh_Bun_L_6.castShadow = options.castShadow ?? true;
  mesh_Bun_L_6.receiveShadow = options.receiveShadow ?? true;
  mesh_Bun_L_6.userData.sculptComponent = {"id": "Bun_L", "name": "Bun_L", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "wound double bun left", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Hair", "attachment": {"parentId": "Hair", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "hair"}}, "material": "hair", "materialLayers": ["hair"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Bun_L-detail", "description": "wound double bun left"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(85, 48, 34, 1)", "secondaryAlbedo": "rgba(85, 48, 34, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Bun_L_6.add(mesh_Bun_L_6);
  meshes["Bun_L"] = mesh_Bun_L_6;
  colliders["Bun_L"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Bun_L_6);

  const endpoint_Bun_R_7 = makeAttachmentEndpoint(null);
  const node_Bun_R_7 = new THREE.Group();
  node_Bun_R_7.name = "Bun_R__pivot";
  node_Bun_R_7.scale.set(1, 1, 1);
  if (endpoint_Bun_R_7) {
    node_Bun_R_7.position.copy(endpoint_Bun_R_7.start);
    node_Bun_R_7.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Bun_R_7.position.set(0.0, 0.0, 0.0);
    node_Bun_R_7.rotation.set(0.0, 0.0, 0.0);
  }
  node_Bun_R_7.userData.sculptComponent = {"id": "Bun_R", "name": "Bun_R", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "wound double bun right", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Hair", "attachment": {"parentId": "Hair", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "hair"}}, "material": "hair", "materialLayers": ["hair"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Bun_R-detail", "description": "wound double bun right"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(85, 48, 34, 1)", "secondaryAlbedo": "rgba(85, 48, 34, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Bun_R_7.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "hair"}};
  (nodes["Hair"] ?? root).add(node_Bun_R_7);
  nodes["Bun_R"] = node_Bun_R_7;
  const mesh_Bun_R_7Geometry = endpoint_Bun_R_7
    ? new THREE.CylinderGeometry(endpoint_Bun_R_7.endRadius, endpoint_Bun_R_7.baseRadius, endpoint_Bun_R_7.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Bun_R_7) {
    mesh_Bun_R_7Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Bun_R_7 = new THREE.Mesh(
    mesh_Bun_R_7Geometry,
    materialMap["hair"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Bun_R_7.name = "Bun_R";
  if (endpoint_Bun_R_7) {
    mesh_Bun_R_7.position.copy(endpoint_Bun_R_7.midpoint);
    mesh_Bun_R_7.quaternion.copy(endpoint_Bun_R_7.quaternion);
  }
  mesh_Bun_R_7.castShadow = options.castShadow ?? true;
  mesh_Bun_R_7.receiveShadow = options.receiveShadow ?? true;
  mesh_Bun_R_7.userData.sculptComponent = {"id": "Bun_R", "name": "Bun_R", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "wound double bun right", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Hair", "attachment": {"parentId": "Hair", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "hair"}}, "material": "hair", "materialLayers": ["hair"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Bun_R-detail", "description": "wound double bun right"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(85, 48, 34, 1)", "secondaryAlbedo": "rgba(85, 48, 34, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Bun_R_7.add(mesh_Bun_R_7);
  meshes["Bun_R"] = mesh_Bun_R_7;
  colliders["Bun_R"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Bun_R_7);

  const endpoint_Hairpin_8 = makeAttachmentEndpoint(null);
  const node_Hairpin_8 = new THREE.Group();
  node_Hairpin_8.name = "Hairpin__pivot";
  node_Hairpin_8.scale.set(1, 1, 1);
  if (endpoint_Hairpin_8) {
    node_Hairpin_8.position.copy(endpoint_Hairpin_8.start);
    node_Hairpin_8.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Hairpin_8.position.set(0.0, 0.0, 0.0);
    node_Hairpin_8.rotation.set(0.0, 0.0, 0.0);
  }
  node_Hairpin_8.userData.sculptComponent = {"id": "Hairpin", "name": "Hairpin", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "five petal hairpin and hanging jade drops", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Hair", "attachment": {"parentId": "Hair", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "gold"}}, "material": "gold", "materialLayers": ["gold"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Hairpin-detail", "description": "five petal hairpin and hanging jade drops"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(233, 185, 100, 1)", "secondaryAlbedo": "rgba(233, 185, 100, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Hairpin_8.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "gold"}};
  (nodes["Hair"] ?? root).add(node_Hairpin_8);
  nodes["Hairpin"] = node_Hairpin_8;
  const mesh_Hairpin_8Geometry = endpoint_Hairpin_8
    ? new THREE.CylinderGeometry(endpoint_Hairpin_8.endRadius, endpoint_Hairpin_8.baseRadius, endpoint_Hairpin_8.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Hairpin_8) {
    mesh_Hairpin_8Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Hairpin_8 = new THREE.Mesh(
    mesh_Hairpin_8Geometry,
    materialMap["gold"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Hairpin_8.name = "Hairpin";
  if (endpoint_Hairpin_8) {
    mesh_Hairpin_8.position.copy(endpoint_Hairpin_8.midpoint);
    mesh_Hairpin_8.quaternion.copy(endpoint_Hairpin_8.quaternion);
  }
  mesh_Hairpin_8.castShadow = options.castShadow ?? true;
  mesh_Hairpin_8.receiveShadow = options.receiveShadow ?? true;
  mesh_Hairpin_8.userData.sculptComponent = {"id": "Hairpin", "name": "Hairpin", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "five petal hairpin and hanging jade drops", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Hair", "attachment": {"parentId": "Hair", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "gold"}}, "material": "gold", "materialLayers": ["gold"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Hairpin-detail", "description": "five petal hairpin and hanging jade drops"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(233, 185, 100, 1)", "secondaryAlbedo": "rgba(233, 185, 100, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Hairpin_8.add(mesh_Hairpin_8);
  meshes["Hairpin"] = mesh_Hairpin_8;
  colliders["Hairpin"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Hairpin_8);

  const endpoint_Face_9 = makeAttachmentEndpoint(null);
  const node_Face_9 = new THREE.Group();
  node_Face_9.name = "Face__pivot";
  node_Face_9.scale.set(1, 1, 1);
  if (endpoint_Face_9) {
    node_Face_9.position.copy(endpoint_Face_9.start);
    node_Face_9.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Face_9.position.set(0.0, 0.0, 0.0);
    node_Face_9.rotation.set(0.0, 0.0, 0.0);
  }
  node_Face_9.userData.sculptComponent = {"id": "Face", "name": "Face", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "curved face paint", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Head", "attachment": {"parentId": "Head", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Face-detail", "description": "curved face paint"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 224, 197, 1)", "secondaryAlbedo": "rgba(255, 224, 197, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Face_9.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}};
  (nodes["Head"] ?? root).add(node_Face_9);
  nodes["Face"] = node_Face_9;
  const mesh_Face_9Geometry = endpoint_Face_9
    ? new THREE.CylinderGeometry(endpoint_Face_9.endRadius, endpoint_Face_9.baseRadius, endpoint_Face_9.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Face_9) {
    mesh_Face_9Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Face_9 = new THREE.Mesh(
    mesh_Face_9Geometry,
    materialMap["skin"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Face_9.name = "Face";
  if (endpoint_Face_9) {
    mesh_Face_9.position.copy(endpoint_Face_9.midpoint);
    mesh_Face_9.quaternion.copy(endpoint_Face_9.quaternion);
  }
  mesh_Face_9.castShadow = options.castShadow ?? true;
  mesh_Face_9.receiveShadow = options.receiveShadow ?? true;
  mesh_Face_9.userData.sculptComponent = {"id": "Face", "name": "Face", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "curved face paint", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Head", "attachment": {"parentId": "Head", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Face-detail", "description": "curved face paint"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 224, 197, 1)", "secondaryAlbedo": "rgba(255, 224, 197, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Face_9.add(mesh_Face_9);
  meshes["Face"] = mesh_Face_9;
  colliders["Face"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Face_9);

  const endpoint_Eye_L_10 = makeAttachmentEndpoint(null);
  const node_Eye_L_10 = new THREE.Group();
  node_Eye_L_10.name = "Eye_L__pivot";
  node_Eye_L_10.scale.set(1, 1, 1);
  if (endpoint_Eye_L_10) {
    node_Eye_L_10.position.copy(endpoint_Eye_L_10.start);
    node_Eye_L_10.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Eye_L_10.position.set(0.0, 0.0, 0.0);
    node_Eye_L_10.rotation.set(0.0, 0.0, 0.0);
  }
  node_Eye_L_10.userData.sculptComponent = {"id": "Eye_L", "name": "Eye_L", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "two-tone oval left", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Face", "attachment": {"parentId": "Face", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "eye"}}, "material": "eye", "materialLayers": ["eye"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Eye_L-detail", "description": "two-tone oval left"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(79, 40, 36, 1)", "secondaryAlbedo": "rgba(79, 40, 36, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Eye_L_10.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "eye"}};
  (nodes["Face"] ?? root).add(node_Eye_L_10);
  nodes["Eye_L"] = node_Eye_L_10;
  const mesh_Eye_L_10Geometry = endpoint_Eye_L_10
    ? new THREE.CylinderGeometry(endpoint_Eye_L_10.endRadius, endpoint_Eye_L_10.baseRadius, endpoint_Eye_L_10.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Eye_L_10) {
    mesh_Eye_L_10Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Eye_L_10 = new THREE.Mesh(
    mesh_Eye_L_10Geometry,
    materialMap["eye"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Eye_L_10.name = "Eye_L";
  if (endpoint_Eye_L_10) {
    mesh_Eye_L_10.position.copy(endpoint_Eye_L_10.midpoint);
    mesh_Eye_L_10.quaternion.copy(endpoint_Eye_L_10.quaternion);
  }
  mesh_Eye_L_10.castShadow = options.castShadow ?? true;
  mesh_Eye_L_10.receiveShadow = options.receiveShadow ?? true;
  mesh_Eye_L_10.userData.sculptComponent = {"id": "Eye_L", "name": "Eye_L", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "two-tone oval left", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Face", "attachment": {"parentId": "Face", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "eye"}}, "material": "eye", "materialLayers": ["eye"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Eye_L-detail", "description": "two-tone oval left"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(79, 40, 36, 1)", "secondaryAlbedo": "rgba(79, 40, 36, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Eye_L_10.add(mesh_Eye_L_10);
  meshes["Eye_L"] = mesh_Eye_L_10;
  colliders["Eye_L"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Eye_L_10);

  const endpoint_Eye_R_11 = makeAttachmentEndpoint(null);
  const node_Eye_R_11 = new THREE.Group();
  node_Eye_R_11.name = "Eye_R__pivot";
  node_Eye_R_11.scale.set(1, 1, 1);
  if (endpoint_Eye_R_11) {
    node_Eye_R_11.position.copy(endpoint_Eye_R_11.start);
    node_Eye_R_11.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Eye_R_11.position.set(0.0, 0.0, 0.0);
    node_Eye_R_11.rotation.set(0.0, 0.0, 0.0);
  }
  node_Eye_R_11.userData.sculptComponent = {"id": "Eye_R", "name": "Eye_R", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "two-tone oval right", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Face", "attachment": {"parentId": "Face", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "eye"}}, "material": "eye", "materialLayers": ["eye"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Eye_R-detail", "description": "two-tone oval right"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(79, 40, 36, 1)", "secondaryAlbedo": "rgba(79, 40, 36, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Eye_R_11.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "eye"}};
  (nodes["Face"] ?? root).add(node_Eye_R_11);
  nodes["Eye_R"] = node_Eye_R_11;
  const mesh_Eye_R_11Geometry = endpoint_Eye_R_11
    ? new THREE.CylinderGeometry(endpoint_Eye_R_11.endRadius, endpoint_Eye_R_11.baseRadius, endpoint_Eye_R_11.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Eye_R_11) {
    mesh_Eye_R_11Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Eye_R_11 = new THREE.Mesh(
    mesh_Eye_R_11Geometry,
    materialMap["eye"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Eye_R_11.name = "Eye_R";
  if (endpoint_Eye_R_11) {
    mesh_Eye_R_11.position.copy(endpoint_Eye_R_11.midpoint);
    mesh_Eye_R_11.quaternion.copy(endpoint_Eye_R_11.quaternion);
  }
  mesh_Eye_R_11.castShadow = options.castShadow ?? true;
  mesh_Eye_R_11.receiveShadow = options.receiveShadow ?? true;
  mesh_Eye_R_11.userData.sculptComponent = {"id": "Eye_R", "name": "Eye_R", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "two-tone oval right", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Face", "attachment": {"parentId": "Face", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "eye"}}, "material": "eye", "materialLayers": ["eye"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Eye_R-detail", "description": "two-tone oval right"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(79, 40, 36, 1)", "secondaryAlbedo": "rgba(79, 40, 36, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Eye_R_11.add(mesh_Eye_R_11);
  meshes["Eye_R"] = mesh_Eye_R_11;
  colliders["Eye_R"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Eye_R_11);

  const endpoint_Smile_12 = makeAttachmentEndpoint(null);
  const node_Smile_12 = new THREE.Group();
  node_Smile_12.name = "Smile__pivot";
  node_Smile_12.scale.set(1, 1, 1);
  if (endpoint_Smile_12) {
    node_Smile_12.position.copy(endpoint_Smile_12.start);
    node_Smile_12.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Smile_12.position.set(0.0, 0.0, 0.0);
    node_Smile_12.rotation.set(0.0, 0.0, 0.0);
  }
  node_Smile_12.userData.sculptComponent = {"id": "Smile", "name": "Smile", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "open curved coral smile", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Face", "attachment": {"parentId": "Face", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "rose"}}, "material": "rose", "materialLayers": ["rose"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Smile-detail", "description": "open curved coral smile"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(203, 82, 87, 1)", "secondaryAlbedo": "rgba(203, 82, 87, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Smile_12.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "rose"}};
  (nodes["Face"] ?? root).add(node_Smile_12);
  nodes["Smile"] = node_Smile_12;
  const mesh_Smile_12Geometry = endpoint_Smile_12
    ? new THREE.CylinderGeometry(endpoint_Smile_12.endRadius, endpoint_Smile_12.baseRadius, endpoint_Smile_12.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Smile_12) {
    mesh_Smile_12Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Smile_12 = new THREE.Mesh(
    mesh_Smile_12Geometry,
    materialMap["rose"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Smile_12.name = "Smile";
  if (endpoint_Smile_12) {
    mesh_Smile_12.position.copy(endpoint_Smile_12.midpoint);
    mesh_Smile_12.quaternion.copy(endpoint_Smile_12.quaternion);
  }
  mesh_Smile_12.castShadow = options.castShadow ?? true;
  mesh_Smile_12.receiveShadow = options.receiveShadow ?? true;
  mesh_Smile_12.userData.sculptComponent = {"id": "Smile", "name": "Smile", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "open curved coral smile", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Face", "attachment": {"parentId": "Face", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "rose"}}, "material": "rose", "materialLayers": ["rose"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Smile-detail", "description": "open curved coral smile"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(203, 82, 87, 1)", "secondaryAlbedo": "rgba(203, 82, 87, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Smile_12.add(mesh_Smile_12);
  meshes["Smile"] = mesh_Smile_12;
  colliders["Smile"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Smile_12);

  const endpoint_Qipao_13 = makeAttachmentEndpoint(null);
  const node_Qipao_13 = new THREE.Group();
  node_Qipao_13.name = "Qipao__pivot";
  node_Qipao_13.scale.set(1, 1, 1);
  if (endpoint_Qipao_13) {
    node_Qipao_13.position.copy(endpoint_Qipao_13.start);
    node_Qipao_13.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Qipao_13.position.set(0.0, 0.0, 0.0);
    node_Qipao_13.rotation.set(0.0, 0.0, 0.0);
  }
  node_Qipao_13.userData.sculptComponent = {"id": "Qipao", "name": "Qipao", "level": "macro", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "fitted shoulders and flared skirt", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "cloth"}}, "material": "cloth", "materialLayers": ["cloth"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Qipao-detail", "description": "fitted shoulders and flared skirt"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(223, 100, 46, 1)", "secondaryAlbedo": "rgba(223, 100, 46, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Qipao_13.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "cloth"}};
  (nodes["Figure"] ?? root).add(node_Qipao_13);
  nodes["Qipao"] = node_Qipao_13;
  const mesh_Qipao_13Geometry = endpoint_Qipao_13
    ? new THREE.CylinderGeometry(endpoint_Qipao_13.endRadius, endpoint_Qipao_13.baseRadius, endpoint_Qipao_13.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Qipao_13) {
    mesh_Qipao_13Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Qipao_13 = new THREE.Mesh(
    mesh_Qipao_13Geometry,
    materialMap["cloth"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Qipao_13.name = "Qipao";
  if (endpoint_Qipao_13) {
    mesh_Qipao_13.position.copy(endpoint_Qipao_13.midpoint);
    mesh_Qipao_13.quaternion.copy(endpoint_Qipao_13.quaternion);
  }
  mesh_Qipao_13.castShadow = options.castShadow ?? true;
  mesh_Qipao_13.receiveShadow = options.receiveShadow ?? true;
  mesh_Qipao_13.userData.sculptComponent = {"id": "Qipao", "name": "Qipao", "level": "macro", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "fitted shoulders and flared skirt", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "cloth"}}, "material": "cloth", "materialLayers": ["cloth"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Qipao-detail", "description": "fitted shoulders and flared skirt"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(223, 100, 46, 1)", "secondaryAlbedo": "rgba(223, 100, 46, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Qipao_13.add(mesh_Qipao_13);
  meshes["Qipao"] = mesh_Qipao_13;
  colliders["Qipao"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Qipao_13);

  const endpoint_Collar_14 = makeAttachmentEndpoint(null);
  const node_Collar_14 = new THREE.Group();
  node_Collar_14.name = "Collar__pivot";
  node_Collar_14.scale.set(1, 1, 1);
  if (endpoint_Collar_14) {
    node_Collar_14.position.copy(endpoint_Collar_14.start);
    node_Collar_14.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Collar_14.position.set(0.0, 0.0, 0.0);
    node_Collar_14.rotation.set(0.0, 0.0, 0.0);
  }
  node_Collar_14.userData.sculptComponent = {"id": "Collar", "name": "Collar", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "raised mandarin collar", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Qipao", "attachment": {"parentId": "Qipao", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "trim"}}, "material": "trim", "materialLayers": ["trim"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Collar-detail", "description": "raised mandarin collar"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(25, 62, 69, 1)", "secondaryAlbedo": "rgba(25, 62, 69, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Collar_14.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "trim"}};
  (nodes["Qipao"] ?? root).add(node_Collar_14);
  nodes["Collar"] = node_Collar_14;
  const mesh_Collar_14Geometry = endpoint_Collar_14
    ? new THREE.CylinderGeometry(endpoint_Collar_14.endRadius, endpoint_Collar_14.baseRadius, endpoint_Collar_14.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Collar_14) {
    mesh_Collar_14Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Collar_14 = new THREE.Mesh(
    mesh_Collar_14Geometry,
    materialMap["trim"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Collar_14.name = "Collar";
  if (endpoint_Collar_14) {
    mesh_Collar_14.position.copy(endpoint_Collar_14.midpoint);
    mesh_Collar_14.quaternion.copy(endpoint_Collar_14.quaternion);
  }
  mesh_Collar_14.castShadow = options.castShadow ?? true;
  mesh_Collar_14.receiveShadow = options.receiveShadow ?? true;
  mesh_Collar_14.userData.sculptComponent = {"id": "Collar", "name": "Collar", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "raised mandarin collar", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Qipao", "attachment": {"parentId": "Qipao", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "trim"}}, "material": "trim", "materialLayers": ["trim"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Collar-detail", "description": "raised mandarin collar"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(25, 62, 69, 1)", "secondaryAlbedo": "rgba(25, 62, 69, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Collar_14.add(mesh_Collar_14);
  meshes["Collar"] = mesh_Collar_14;
  colliders["Collar"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Collar_14);

  const endpoint_Placket_15 = makeAttachmentEndpoint(null);
  const node_Placket_15 = new THREE.Group();
  node_Placket_15.name = "Placket__pivot";
  node_Placket_15.scale.set(1, 1, 1);
  if (endpoint_Placket_15) {
    node_Placket_15.position.copy(endpoint_Placket_15.start);
    node_Placket_15.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Placket_15.position.set(0.0, 0.0, 0.0);
    node_Placket_15.rotation.set(0.0, 0.0, 0.0);
  }
  node_Placket_15.userData.sculptComponent = {"id": "Placket", "name": "Placket", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "bound diagonal opening", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Qipao", "attachment": {"parentId": "Qipao", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "gold"}}, "material": "gold", "materialLayers": ["gold"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Placket-detail", "description": "bound diagonal opening"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(233, 185, 100, 1)", "secondaryAlbedo": "rgba(233, 185, 100, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Placket_15.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "gold"}};
  (nodes["Qipao"] ?? root).add(node_Placket_15);
  nodes["Placket"] = node_Placket_15;
  const mesh_Placket_15Geometry = endpoint_Placket_15
    ? new THREE.CylinderGeometry(endpoint_Placket_15.endRadius, endpoint_Placket_15.baseRadius, endpoint_Placket_15.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Placket_15) {
    mesh_Placket_15Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Placket_15 = new THREE.Mesh(
    mesh_Placket_15Geometry,
    materialMap["gold"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Placket_15.name = "Placket";
  if (endpoint_Placket_15) {
    mesh_Placket_15.position.copy(endpoint_Placket_15.midpoint);
    mesh_Placket_15.quaternion.copy(endpoint_Placket_15.quaternion);
  }
  mesh_Placket_15.castShadow = options.castShadow ?? true;
  mesh_Placket_15.receiveShadow = options.receiveShadow ?? true;
  mesh_Placket_15.userData.sculptComponent = {"id": "Placket", "name": "Placket", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "bound diagonal opening", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Qipao", "attachment": {"parentId": "Qipao", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "gold"}}, "material": "gold", "materialLayers": ["gold"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Placket-detail", "description": "bound diagonal opening"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(233, 185, 100, 1)", "secondaryAlbedo": "rgba(233, 185, 100, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Placket_15.add(mesh_Placket_15);
  meshes["Placket"] = mesh_Placket_15;
  colliders["Placket"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Placket_15);

  const endpoint_Fastenings_16 = makeAttachmentEndpoint(null);
  const node_Fastenings_16 = new THREE.Group();
  node_Fastenings_16.name = "Fastenings__pivot";
  node_Fastenings_16.scale.set(1, 1, 1);
  if (endpoint_Fastenings_16) {
    node_Fastenings_16.position.copy(endpoint_Fastenings_16.start);
    node_Fastenings_16.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Fastenings_16.position.set(0.0, 0.0, 0.0);
    node_Fastenings_16.rotation.set(0.0, 0.0, 0.0);
  }
  node_Fastenings_16.userData.sculptComponent = {"id": "Fastenings", "name": "Fastenings", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "three knotted loop buttons", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Qipao", "attachment": {"parentId": "Qipao", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "gold"}}, "material": "gold", "materialLayers": ["gold"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Fastenings-detail", "description": "three knotted loop buttons"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(233, 185, 100, 1)", "secondaryAlbedo": "rgba(233, 185, 100, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Fastenings_16.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "gold"}};
  (nodes["Qipao"] ?? root).add(node_Fastenings_16);
  nodes["Fastenings"] = node_Fastenings_16;
  const mesh_Fastenings_16Geometry = endpoint_Fastenings_16
    ? new THREE.CylinderGeometry(endpoint_Fastenings_16.endRadius, endpoint_Fastenings_16.baseRadius, endpoint_Fastenings_16.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Fastenings_16) {
    mesh_Fastenings_16Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Fastenings_16 = new THREE.Mesh(
    mesh_Fastenings_16Geometry,
    materialMap["gold"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Fastenings_16.name = "Fastenings";
  if (endpoint_Fastenings_16) {
    mesh_Fastenings_16.position.copy(endpoint_Fastenings_16.midpoint);
    mesh_Fastenings_16.quaternion.copy(endpoint_Fastenings_16.quaternion);
  }
  mesh_Fastenings_16.castShadow = options.castShadow ?? true;
  mesh_Fastenings_16.receiveShadow = options.receiveShadow ?? true;
  mesh_Fastenings_16.userData.sculptComponent = {"id": "Fastenings", "name": "Fastenings", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "three knotted loop buttons", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Qipao", "attachment": {"parentId": "Qipao", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "gold"}}, "material": "gold", "materialLayers": ["gold"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Fastenings-detail", "description": "three knotted loop buttons"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(233, 185, 100, 1)", "secondaryAlbedo": "rgba(233, 185, 100, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Fastenings_16.add(mesh_Fastenings_16);
  meshes["Fastenings"] = mesh_Fastenings_16;
  colliders["Fastenings"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Fastenings_16);

  const endpoint_Embroidery_17 = makeAttachmentEndpoint(null);
  const node_Embroidery_17 = new THREE.Group();
  node_Embroidery_17.name = "Embroidery__pivot";
  node_Embroidery_17.scale.set(1, 1, 1);
  if (endpoint_Embroidery_17) {
    node_Embroidery_17.position.copy(endpoint_Embroidery_17.start);
    node_Embroidery_17.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Embroidery_17.position.set(0.0, 0.0, 0.0);
    node_Embroidery_17.rotation.set(0.0, 0.0, 0.0);
  }
  node_Embroidery_17.userData.sculptComponent = {"id": "Embroidery", "name": "Embroidery", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "branch of five-petal apricot flowers", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Qipao", "attachment": {"parentId": "Qipao", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "petal"}}, "material": "petal", "materialLayers": ["petal"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Embroidery-detail", "description": "branch of five-petal apricot flowers"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 220, 178, 1)", "secondaryAlbedo": "rgba(255, 220, 178, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Embroidery_17.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "petal"}};
  (nodes["Qipao"] ?? root).add(node_Embroidery_17);
  nodes["Embroidery"] = node_Embroidery_17;
  const mesh_Embroidery_17Geometry = endpoint_Embroidery_17
    ? new THREE.CylinderGeometry(endpoint_Embroidery_17.endRadius, endpoint_Embroidery_17.baseRadius, endpoint_Embroidery_17.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Embroidery_17) {
    mesh_Embroidery_17Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Embroidery_17 = new THREE.Mesh(
    mesh_Embroidery_17Geometry,
    materialMap["petal"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Embroidery_17.name = "Embroidery";
  if (endpoint_Embroidery_17) {
    mesh_Embroidery_17.position.copy(endpoint_Embroidery_17.midpoint);
    mesh_Embroidery_17.quaternion.copy(endpoint_Embroidery_17.quaternion);
  }
  mesh_Embroidery_17.castShadow = options.castShadow ?? true;
  mesh_Embroidery_17.receiveShadow = options.receiveShadow ?? true;
  mesh_Embroidery_17.userData.sculptComponent = {"id": "Embroidery", "name": "Embroidery", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "branch of five-petal apricot flowers", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Qipao", "attachment": {"parentId": "Qipao", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "petal"}}, "material": "petal", "materialLayers": ["petal"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Embroidery-detail", "description": "branch of five-petal apricot flowers"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 220, 178, 1)", "secondaryAlbedo": "rgba(255, 220, 178, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Embroidery_17.add(mesh_Embroidery_17);
  meshes["Embroidery"] = mesh_Embroidery_17;
  colliders["Embroidery"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Embroidery_17);

  const endpoint_Arm_L_18 = makeAttachmentEndpoint(null);
  const node_Arm_L_18 = new THREE.Group();
  node_Arm_L_18.name = "Arm_L__pivot";
  node_Arm_L_18.scale.set(1, 1, 1);
  if (endpoint_Arm_L_18) {
    node_Arm_L_18.position.copy(endpoint_Arm_L_18.start);
    node_Arm_L_18.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Arm_L_18.position.set(0.0, 0.0, 0.0);
    node_Arm_L_18.rotation.set(0.0, 0.0, 0.0);
  }
  node_Arm_L_18.userData.sculptComponent = {"id": "Arm_L", "name": "Arm_L", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "open hand and thumb L", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Arm_L-detail", "description": "open hand and thumb L"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 224, 197, 1)", "secondaryAlbedo": "rgba(255, 224, 197, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Arm_L_18.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}};
  (nodes["Figure"] ?? root).add(node_Arm_L_18);
  nodes["Arm_L"] = node_Arm_L_18;
  const mesh_Arm_L_18Geometry = endpoint_Arm_L_18
    ? new THREE.CylinderGeometry(endpoint_Arm_L_18.endRadius, endpoint_Arm_L_18.baseRadius, endpoint_Arm_L_18.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Arm_L_18) {
    mesh_Arm_L_18Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Arm_L_18 = new THREE.Mesh(
    mesh_Arm_L_18Geometry,
    materialMap["skin"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Arm_L_18.name = "Arm_L";
  if (endpoint_Arm_L_18) {
    mesh_Arm_L_18.position.copy(endpoint_Arm_L_18.midpoint);
    mesh_Arm_L_18.quaternion.copy(endpoint_Arm_L_18.quaternion);
  }
  mesh_Arm_L_18.castShadow = options.castShadow ?? true;
  mesh_Arm_L_18.receiveShadow = options.receiveShadow ?? true;
  mesh_Arm_L_18.userData.sculptComponent = {"id": "Arm_L", "name": "Arm_L", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "open hand and thumb L", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Arm_L-detail", "description": "open hand and thumb L"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 224, 197, 1)", "secondaryAlbedo": "rgba(255, 224, 197, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Arm_L_18.add(mesh_Arm_L_18);
  meshes["Arm_L"] = mesh_Arm_L_18;
  colliders["Arm_L"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Arm_L_18);

  const endpoint_Leg_L_19 = makeAttachmentEndpoint(null);
  const node_Leg_L_19 = new THREE.Group();
  node_Leg_L_19.name = "Leg_L__pivot";
  node_Leg_L_19.scale.set(1, 1, 1);
  if (endpoint_Leg_L_19) {
    node_Leg_L_19.position.copy(endpoint_Leg_L_19.start);
    node_Leg_L_19.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Leg_L_19.position.set(0.0, 0.0, 0.0);
    node_Leg_L_19.rotation.set(0.0, 0.0, 0.0);
  }
  node_Leg_L_19.userData.sculptComponent = {"id": "Leg_L", "name": "Leg_L", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "tapered lower leg L", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Leg_L-detail", "description": "tapered lower leg L"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 224, 197, 1)", "secondaryAlbedo": "rgba(255, 224, 197, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Leg_L_19.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}};
  (nodes["Figure"] ?? root).add(node_Leg_L_19);
  nodes["Leg_L"] = node_Leg_L_19;
  const mesh_Leg_L_19Geometry = endpoint_Leg_L_19
    ? new THREE.CylinderGeometry(endpoint_Leg_L_19.endRadius, endpoint_Leg_L_19.baseRadius, endpoint_Leg_L_19.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Leg_L_19) {
    mesh_Leg_L_19Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Leg_L_19 = new THREE.Mesh(
    mesh_Leg_L_19Geometry,
    materialMap["skin"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Leg_L_19.name = "Leg_L";
  if (endpoint_Leg_L_19) {
    mesh_Leg_L_19.position.copy(endpoint_Leg_L_19.midpoint);
    mesh_Leg_L_19.quaternion.copy(endpoint_Leg_L_19.quaternion);
  }
  mesh_Leg_L_19.castShadow = options.castShadow ?? true;
  mesh_Leg_L_19.receiveShadow = options.receiveShadow ?? true;
  mesh_Leg_L_19.userData.sculptComponent = {"id": "Leg_L", "name": "Leg_L", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "tapered lower leg L", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Leg_L-detail", "description": "tapered lower leg L"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 224, 197, 1)", "secondaryAlbedo": "rgba(255, 224, 197, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Leg_L_19.add(mesh_Leg_L_19);
  meshes["Leg_L"] = mesh_Leg_L_19;
  colliders["Leg_L"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Leg_L_19);

  const endpoint_Shoe_L_20 = makeAttachmentEndpoint(null);
  const node_Shoe_L_20 = new THREE.Group();
  node_Shoe_L_20.name = "Shoe_L__pivot";
  node_Shoe_L_20.scale.set(1, 1, 1);
  if (endpoint_Shoe_L_20) {
    node_Shoe_L_20.position.copy(endpoint_Shoe_L_20.start);
    node_Shoe_L_20.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Shoe_L_20.position.set(0.0, 0.0, 0.0);
    node_Shoe_L_20.rotation.set(0.0, 0.0, 0.0);
  }
  node_Shoe_L_20.userData.sculptComponent = {"id": "Shoe_L", "name": "Shoe_L", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "red vamp and cream sole L", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "ivory"}}, "material": "ivory", "materialLayers": ["ivory"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Shoe_L-detail", "description": "red vamp and cream sole L"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(248, 235, 218, 1)", "secondaryAlbedo": "rgba(248, 235, 218, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Shoe_L_20.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "ivory"}};
  (nodes["Figure"] ?? root).add(node_Shoe_L_20);
  nodes["Shoe_L"] = node_Shoe_L_20;
  const mesh_Shoe_L_20Geometry = endpoint_Shoe_L_20
    ? new THREE.CylinderGeometry(endpoint_Shoe_L_20.endRadius, endpoint_Shoe_L_20.baseRadius, endpoint_Shoe_L_20.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Shoe_L_20) {
    mesh_Shoe_L_20Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Shoe_L_20 = new THREE.Mesh(
    mesh_Shoe_L_20Geometry,
    materialMap["ivory"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Shoe_L_20.name = "Shoe_L";
  if (endpoint_Shoe_L_20) {
    mesh_Shoe_L_20.position.copy(endpoint_Shoe_L_20.midpoint);
    mesh_Shoe_L_20.quaternion.copy(endpoint_Shoe_L_20.quaternion);
  }
  mesh_Shoe_L_20.castShadow = options.castShadow ?? true;
  mesh_Shoe_L_20.receiveShadow = options.receiveShadow ?? true;
  mesh_Shoe_L_20.userData.sculptComponent = {"id": "Shoe_L", "name": "Shoe_L", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "red vamp and cream sole L", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "ivory"}}, "material": "ivory", "materialLayers": ["ivory"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Shoe_L-detail", "description": "red vamp and cream sole L"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(248, 235, 218, 1)", "secondaryAlbedo": "rgba(248, 235, 218, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Shoe_L_20.add(mesh_Shoe_L_20);
  meshes["Shoe_L"] = mesh_Shoe_L_20;
  colliders["Shoe_L"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Shoe_L_20);

  const endpoint_Sleeve_L_21 = makeAttachmentEndpoint(null);
  const node_Sleeve_L_21 = new THREE.Group();
  node_Sleeve_L_21.name = "Sleeve_L__pivot";
  node_Sleeve_L_21.scale.set(1, 1, 1);
  if (endpoint_Sleeve_L_21) {
    node_Sleeve_L_21.position.copy(endpoint_Sleeve_L_21.start);
    node_Sleeve_L_21.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Sleeve_L_21.position.set(0.0, 0.0, 0.0);
    node_Sleeve_L_21.rotation.set(0.0, 0.0, 0.0);
  }
  node_Sleeve_L_21.userData.sculptComponent = {"id": "Sleeve_L", "name": "Sleeve_L", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "short sleeve with piping L", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Qipao", "attachment": {"parentId": "Qipao", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "cloth"}}, "material": "cloth", "materialLayers": ["cloth"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Sleeve_L-detail", "description": "short sleeve with piping L"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(223, 100, 46, 1)", "secondaryAlbedo": "rgba(223, 100, 46, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Sleeve_L_21.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "cloth"}};
  (nodes["Qipao"] ?? root).add(node_Sleeve_L_21);
  nodes["Sleeve_L"] = node_Sleeve_L_21;
  const mesh_Sleeve_L_21Geometry = endpoint_Sleeve_L_21
    ? new THREE.CylinderGeometry(endpoint_Sleeve_L_21.endRadius, endpoint_Sleeve_L_21.baseRadius, endpoint_Sleeve_L_21.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Sleeve_L_21) {
    mesh_Sleeve_L_21Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Sleeve_L_21 = new THREE.Mesh(
    mesh_Sleeve_L_21Geometry,
    materialMap["cloth"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Sleeve_L_21.name = "Sleeve_L";
  if (endpoint_Sleeve_L_21) {
    mesh_Sleeve_L_21.position.copy(endpoint_Sleeve_L_21.midpoint);
    mesh_Sleeve_L_21.quaternion.copy(endpoint_Sleeve_L_21.quaternion);
  }
  mesh_Sleeve_L_21.castShadow = options.castShadow ?? true;
  mesh_Sleeve_L_21.receiveShadow = options.receiveShadow ?? true;
  mesh_Sleeve_L_21.userData.sculptComponent = {"id": "Sleeve_L", "name": "Sleeve_L", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "short sleeve with piping L", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Qipao", "attachment": {"parentId": "Qipao", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "cloth"}}, "material": "cloth", "materialLayers": ["cloth"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Sleeve_L-detail", "description": "short sleeve with piping L"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(223, 100, 46, 1)", "secondaryAlbedo": "rgba(223, 100, 46, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Sleeve_L_21.add(mesh_Sleeve_L_21);
  meshes["Sleeve_L"] = mesh_Sleeve_L_21;
  colliders["Sleeve_L"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Sleeve_L_21);

  const endpoint_Arm_R_22 = makeAttachmentEndpoint(null);
  const node_Arm_R_22 = new THREE.Group();
  node_Arm_R_22.name = "Arm_R__pivot";
  node_Arm_R_22.scale.set(1, 1, 1);
  if (endpoint_Arm_R_22) {
    node_Arm_R_22.position.copy(endpoint_Arm_R_22.start);
    node_Arm_R_22.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Arm_R_22.position.set(0.0, 0.0, 0.0);
    node_Arm_R_22.rotation.set(0.0, 0.0, 0.0);
  }
  node_Arm_R_22.userData.sculptComponent = {"id": "Arm_R", "name": "Arm_R", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "open hand and thumb R", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Arm_R-detail", "description": "open hand and thumb R"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 224, 197, 1)", "secondaryAlbedo": "rgba(255, 224, 197, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Arm_R_22.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}};
  (nodes["Figure"] ?? root).add(node_Arm_R_22);
  nodes["Arm_R"] = node_Arm_R_22;
  const mesh_Arm_R_22Geometry = endpoint_Arm_R_22
    ? new THREE.CylinderGeometry(endpoint_Arm_R_22.endRadius, endpoint_Arm_R_22.baseRadius, endpoint_Arm_R_22.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Arm_R_22) {
    mesh_Arm_R_22Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Arm_R_22 = new THREE.Mesh(
    mesh_Arm_R_22Geometry,
    materialMap["skin"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Arm_R_22.name = "Arm_R";
  if (endpoint_Arm_R_22) {
    mesh_Arm_R_22.position.copy(endpoint_Arm_R_22.midpoint);
    mesh_Arm_R_22.quaternion.copy(endpoint_Arm_R_22.quaternion);
  }
  mesh_Arm_R_22.castShadow = options.castShadow ?? true;
  mesh_Arm_R_22.receiveShadow = options.receiveShadow ?? true;
  mesh_Arm_R_22.userData.sculptComponent = {"id": "Arm_R", "name": "Arm_R", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "open hand and thumb R", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Arm_R-detail", "description": "open hand and thumb R"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 224, 197, 1)", "secondaryAlbedo": "rgba(255, 224, 197, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Arm_R_22.add(mesh_Arm_R_22);
  meshes["Arm_R"] = mesh_Arm_R_22;
  colliders["Arm_R"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Arm_R_22);

  const endpoint_Leg_R_23 = makeAttachmentEndpoint(null);
  const node_Leg_R_23 = new THREE.Group();
  node_Leg_R_23.name = "Leg_R__pivot";
  node_Leg_R_23.scale.set(1, 1, 1);
  if (endpoint_Leg_R_23) {
    node_Leg_R_23.position.copy(endpoint_Leg_R_23.start);
    node_Leg_R_23.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Leg_R_23.position.set(0.0, 0.0, 0.0);
    node_Leg_R_23.rotation.set(0.0, 0.0, 0.0);
  }
  node_Leg_R_23.userData.sculptComponent = {"id": "Leg_R", "name": "Leg_R", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "tapered lower leg R", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Leg_R-detail", "description": "tapered lower leg R"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 224, 197, 1)", "secondaryAlbedo": "rgba(255, 224, 197, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Leg_R_23.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}};
  (nodes["Figure"] ?? root).add(node_Leg_R_23);
  nodes["Leg_R"] = node_Leg_R_23;
  const mesh_Leg_R_23Geometry = endpoint_Leg_R_23
    ? new THREE.CylinderGeometry(endpoint_Leg_R_23.endRadius, endpoint_Leg_R_23.baseRadius, endpoint_Leg_R_23.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Leg_R_23) {
    mesh_Leg_R_23Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Leg_R_23 = new THREE.Mesh(
    mesh_Leg_R_23Geometry,
    materialMap["skin"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Leg_R_23.name = "Leg_R";
  if (endpoint_Leg_R_23) {
    mesh_Leg_R_23.position.copy(endpoint_Leg_R_23.midpoint);
    mesh_Leg_R_23.quaternion.copy(endpoint_Leg_R_23.quaternion);
  }
  mesh_Leg_R_23.castShadow = options.castShadow ?? true;
  mesh_Leg_R_23.receiveShadow = options.receiveShadow ?? true;
  mesh_Leg_R_23.userData.sculptComponent = {"id": "Leg_R", "name": "Leg_R", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "tapered lower leg R", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Leg_R-detail", "description": "tapered lower leg R"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(255, 224, 197, 1)", "secondaryAlbedo": "rgba(255, 224, 197, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Leg_R_23.add(mesh_Leg_R_23);
  meshes["Leg_R"] = mesh_Leg_R_23;
  colliders["Leg_R"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Leg_R_23);

  const endpoint_Shoe_R_24 = makeAttachmentEndpoint(null);
  const node_Shoe_R_24 = new THREE.Group();
  node_Shoe_R_24.name = "Shoe_R__pivot";
  node_Shoe_R_24.scale.set(1, 1, 1);
  if (endpoint_Shoe_R_24) {
    node_Shoe_R_24.position.copy(endpoint_Shoe_R_24.start);
    node_Shoe_R_24.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Shoe_R_24.position.set(0.0, 0.0, 0.0);
    node_Shoe_R_24.rotation.set(0.0, 0.0, 0.0);
  }
  node_Shoe_R_24.userData.sculptComponent = {"id": "Shoe_R", "name": "Shoe_R", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "red vamp and cream sole R", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "ivory"}}, "material": "ivory", "materialLayers": ["ivory"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Shoe_R-detail", "description": "red vamp and cream sole R"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(248, 235, 218, 1)", "secondaryAlbedo": "rgba(248, 235, 218, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Shoe_R_24.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "ivory"}};
  (nodes["Figure"] ?? root).add(node_Shoe_R_24);
  nodes["Shoe_R"] = node_Shoe_R_24;
  const mesh_Shoe_R_24Geometry = endpoint_Shoe_R_24
    ? new THREE.CylinderGeometry(endpoint_Shoe_R_24.endRadius, endpoint_Shoe_R_24.baseRadius, endpoint_Shoe_R_24.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Shoe_R_24) {
    mesh_Shoe_R_24Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Shoe_R_24 = new THREE.Mesh(
    mesh_Shoe_R_24Geometry,
    materialMap["ivory"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Shoe_R_24.name = "Shoe_R";
  if (endpoint_Shoe_R_24) {
    mesh_Shoe_R_24.position.copy(endpoint_Shoe_R_24.midpoint);
    mesh_Shoe_R_24.quaternion.copy(endpoint_Shoe_R_24.quaternion);
  }
  mesh_Shoe_R_24.castShadow = options.castShadow ?? true;
  mesh_Shoe_R_24.receiveShadow = options.receiveShadow ?? true;
  mesh_Shoe_R_24.userData.sculptComponent = {"id": "Shoe_R", "name": "Shoe_R", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "red vamp and cream sole R", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Figure", "attachment": {"parentId": "Figure", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "ivory"}}, "material": "ivory", "materialLayers": ["ivory"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Shoe_R-detail", "description": "red vamp and cream sole R"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(248, 235, 218, 1)", "secondaryAlbedo": "rgba(248, 235, 218, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Shoe_R_24.add(mesh_Shoe_R_24);
  meshes["Shoe_R"] = mesh_Shoe_R_24;
  colliders["Shoe_R"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Shoe_R_24);

  const endpoint_Sleeve_R_25 = makeAttachmentEndpoint(null);
  const node_Sleeve_R_25 = new THREE.Group();
  node_Sleeve_R_25.name = "Sleeve_R__pivot";
  node_Sleeve_R_25.scale.set(1, 1, 1);
  if (endpoint_Sleeve_R_25) {
    node_Sleeve_R_25.position.copy(endpoint_Sleeve_R_25.start);
    node_Sleeve_R_25.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_Sleeve_R_25.position.set(0.0, 0.0, 0.0);
    node_Sleeve_R_25.rotation.set(0.0, 0.0, 0.0);
  }
  node_Sleeve_R_25.userData.sculptComponent = {"id": "Sleeve_R", "name": "Sleeve_R", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "short sleeve with piping R", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Qipao", "attachment": {"parentId": "Qipao", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "cloth"}}, "material": "cloth", "materialLayers": ["cloth"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Sleeve_R-detail", "description": "short sleeve with piping R"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(223, 100, 46, 1)", "secondaryAlbedo": "rgba(223, 100, 46, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Sleeve_R_25.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "cloth"}};
  (nodes["Qipao"] ?? root).add(node_Sleeve_R_25);
  nodes["Sleeve_R"] = node_Sleeve_R_25;
  const mesh_Sleeve_R_25Geometry = endpoint_Sleeve_R_25
    ? new THREE.CylinderGeometry(endpoint_Sleeve_R_25.endRadius, endpoint_Sleeve_R_25.baseRadius, endpoint_Sleeve_R_25.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_Sleeve_R_25) {
    mesh_Sleeve_R_25Geometry.scale(1.0, 1.0, 1.0);
  }
  const mesh_Sleeve_R_25 = new THREE.Mesh(
    mesh_Sleeve_R_25Geometry,
    materialMap["cloth"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_Sleeve_R_25.name = "Sleeve_R";
  if (endpoint_Sleeve_R_25) {
    mesh_Sleeve_R_25.position.copy(endpoint_Sleeve_R_25.midpoint);
    mesh_Sleeve_R_25.quaternion.copy(endpoint_Sleeve_R_25.quaternion);
  }
  mesh_Sleeve_R_25.castShadow = options.castShadow ?? true;
  mesh_Sleeve_R_25.receiveShadow = options.receiveShadow ?? true;
  mesh_Sleeve_R_25.userData.sculptComponent = {"id": "Sleeve_R", "name": "Sleeve_R", "level": "meso", "role": "module", "importance": 1.0, "confidence": 0.8, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "short sleeve with piping R", "geometryDescriptor": {"topologyIntent": "stylized character part", "edgeTreatment": {"type": "none", "bevelRadius": 0.0, "segments": 1}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "Qipao", "attachment": {"parentId": "Qipao", "localStart": [0, 0, 0], "localEnd": [0, 1, 0], "contactType": "nested rigid group", "overlap": 1, "gapTolerance": 1}, "dimensions": {"width": 1.0, "height": 1.0, "depth": 1.0, "units": "relative", "confidence": 0.8}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [0, 1, 0], "confidence": 0.7}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0.0, "debrisMaterial": "cloth"}}, "material": "cloth", "materialLayers": ["cloth"], "deformations": [], "joints": [], "seams": [], "localFeatures": [{"id": "Sleeve_R-detail", "description": "short sleeve with piping R"}], "surfaceDetail": {"macroRoughness": 0.0, "microRoughness": 0.0, "bumpAmplitude": 0.0, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "", "edgeWearPattern": "", "notes": ""}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "blockout", "colorMaterialRecipe": {"dominantAlbedo": "rgba(223, 100, 46, 1)", "secondaryAlbedo": "rgba(223, 100, 46, 1)", "materialClass": "plastic", "materialClassConfidence": 0.85}};
  node_Sleeve_R_25.add(mesh_Sleeve_R_25);
  meshes["Sleeve_R"] = mesh_Sleeve_R_25;
  colliders["Sleeve_R"] = {"type": "box", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "box proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_Sleeve_R_25);

  root.userData.sculptRuntime = { nodes, meshes, sockets, colliders, destructionGroups } satisfies ProceduralModelRuntime;
  root.userData.lookDevTargets = {"qualityPriority": "reference-fidelity", "materialPass": {"albedoPaletteRequired": true, "roughnessVariationRequired": true, "normalOrBumpRequired": true, "localOverridesRequired": true, "minimumTextureResolution": 1024, "preferredTextureResolution": 2048, "independentMapChannels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "requiredSurfaceFrequencyBands": ["macro", "meso", "micro"], "geometryReliefRequiredWhenSilhouetteAffected": true, "referencePbrExtraction": {"requiredWhenSourceImagePresent": true, "targetThreshold": 0.7, "stopOnLowConfidence": true, "script": "forge/stage1_intake/extract_pbr_evidence.py", "acceptedLimitation": "single-image extraction is reference-derived inference, not exact photogrammetry"}, "mustAvoid": ["single flat albedo per material", "uniform roughness", "albedo texture reused as roughness/height/normal/AO", "single-frequency random noise", "plastic-looking smooth bark, stone, cloth, foliage, or aged material", "local color/detail described only in prose without material masks", "claiming exact PBR recovery when confidence is below the target threshold"]}, "lightingPass": {"requiredTerms": ["key light", "fill light", "rim or environment light", "exposure", "tone mapping", "background", "contact shadow"], "mustAvoid": ["ambient-only lighting", "flat value range", "missing contact shadow", "reference lighting copied without separating material readability"]}, "screenshotReview": ["Compare albedo palette and local color zones.", "Compare roughness/normal/bump response under light.", "Compare cavity dirt, edge wear, stains, moss, scratches, or other local masks.", "Compare key/fill/rim structure, exposure, tone mapping, background, and contact shadows.", "Capture a neutral-light render to verify material readability without reference lighting.", "Capture a grazing-light close-up to expose flat normals, uniform roughness, tiling, and plastic highlights.", "Capture a reference-matched render from the same camera framing as the source."]};
  root.userData.actionReadiness = {
    note: 'Use root.userData.sculptRuntime.nodes for transforms, sockets for attachments, colliders for physics proxies, and destructionGroups for breakable sets.',
  };
  return root;
}

export function createXinghuaLookDevLights(
  mode: 'neutral' | 'grazing' | 'reference' = 'neutral',
): THREE.Group {
  const lights = new THREE.Group();
  lights.name = "Xinghua look-dev lights";
  const hemi = new THREE.HemisphereLight(
    mode === 'reference' ? 0xfff0d6 : 0xf2f4ff,
    0x363b42,
    mode === 'grazing' ? 0.28 : mode === 'reference' ? 0.72 : 0.85,
  );
  lights.add(hemi);
  const key = new THREE.DirectionalLight(
    mode === 'reference' ? 0xffcf8a : 0xfff4e8,
    mode === 'grazing' ? 4.2 : mode === 'reference' ? 2.6 : 2.15,
  );
  if (mode === 'grazing') key.position.set(7.5, 1.1, 4.0);
  else if (mode === 'reference') key.position.set(-4.5, 7.5, 5.0);
  else key.position.set(-4.0, 6.0, 5.5);
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 4096);
  key.shadow.bias = -0.00025;
  key.shadow.normalBias = 0.018;
  key.shadow.radius = 7;
  key.shadow.blurSamples = 24;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 30;
  key.shadow.camera.left = -2.6;
  key.shadow.camera.right = 2.6;
  key.shadow.camera.top = 2.6;
  key.shadow.camera.bottom = -2.6;
  key.shadow.camera.updateProjectionMatrix();
  lights.add(key);
  const fill = new THREE.DirectionalLight(0xa8c4ff, mode === 'grazing' ? 0.12 : 0.42);
  fill.position.set(4.0, 3.0, 3.5);
  lights.add(fill);
  const rim = new THREE.DirectionalLight(0xfff1c4, mode === 'grazing' ? 0.28 : 0.85);
  rim.position.set(0.5, 4.5, -6.0);
  lights.add(rim);
  lights.userData.reviewMode = mode;
  lights.userData.lightingFromPhoto = ["Large warm key, upper left/front, exposure 1", "Broad cool fill from the right", "Soft rear rim; contact shadow intended at soles"];
  lights.userData.lookDevTargets = {"qualityPriority": "reference-fidelity", "materialPass": {"albedoPaletteRequired": true, "roughnessVariationRequired": true, "normalOrBumpRequired": true, "localOverridesRequired": true, "minimumTextureResolution": 1024, "preferredTextureResolution": 2048, "independentMapChannels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "requiredSurfaceFrequencyBands": ["macro", "meso", "micro"], "geometryReliefRequiredWhenSilhouetteAffected": true, "referencePbrExtraction": {"requiredWhenSourceImagePresent": true, "targetThreshold": 0.7, "stopOnLowConfidence": true, "script": "forge/stage1_intake/extract_pbr_evidence.py", "acceptedLimitation": "single-image extraction is reference-derived inference, not exact photogrammetry"}, "mustAvoid": ["single flat albedo per material", "uniform roughness", "albedo texture reused as roughness/height/normal/AO", "single-frequency random noise", "plastic-looking smooth bark, stone, cloth, foliage, or aged material", "local color/detail described only in prose without material masks", "claiming exact PBR recovery when confidence is below the target threshold"]}, "lightingPass": {"requiredTerms": ["key light", "fill light", "rim or environment light", "exposure", "tone mapping", "background", "contact shadow"], "mustAvoid": ["ambient-only lighting", "flat value range", "missing contact shadow", "reference lighting copied without separating material readability"]}, "screenshotReview": ["Compare albedo palette and local color zones.", "Compare roughness/normal/bump response under light.", "Compare cavity dirt, edge wear, stains, moss, scratches, or other local masks.", "Compare key/fill/rim structure, exposure, tone mapping, background, and contact shadows.", "Capture a neutral-light render to verify material readability without reference lighting.", "Capture a grazing-light close-up to expose flat normals, uniform roughness, tiling, and plastic highlights.", "Capture a reference-matched render from the same camera framing as the source."]};
  return lights;
}

// PBR materials (clearcoat/iridescence/transmission/anisotropy) need an environment
// map to visually behave as intended — call this once per renderer and assign the
// result to scene.environment before rendering. No external HDR asset required.
export function createXinghuaEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  return texture;
}

// Plan 1.3 §3.2 — auto-framing by bounding box. The Divine Eye can only compare a
// render to the reference if the object is FRAMED consistently (an object framed
// differently scores as wrong even when its shape is right). This positions the camera
// deterministically from the object's bounding box so it fills the frame at a stable
// margin, and sets near/far to the object scale. Call after adding the model to the
// scene, and again on resize (after updating camera.aspect).
export function frameXinghuaCamera(
  camera: THREE.PerspectiveCamera,
  object: THREE.Object3D,
  options: { margin?: number; azimuthDeg?: number; elevationDeg?: number } = {},
): void {
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const margin = options.margin ?? 1.15;
  const maxDim = Math.max(size.x, size.y, size.z) * margin;
  const fov = (camera.fov * Math.PI) / 180;
  // distance so the largest object dimension fits vertically in the frame
  const distance = (maxDim / 2) / Math.tan(fov / 2);
  const az = ((options.azimuthDeg ?? 0) * Math.PI) / 180;
  const el = ((options.elevationDeg ?? 0) * Math.PI) / 180;
  const dir = new THREE.Vector3(
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
    Math.cos(az) * Math.cos(el),
  );
  camera.position.copy(center).addScaledVector(dir, distance);
  camera.near = Math.max(0.01, distance - maxDim);
  camera.far = distance + maxDim * 2;
  camera.lookAt(center);
  camera.updateProjectionMatrix();
}

// Plan 1.3 §3.2c — PRESENTATION composer (DOF + bloom). CRITICAL (R-POSTFX): this is
// for the showcase/hero render ONLY. The Divine Eye's EVALUATION render MUST use a
// plain renderer with NO composer — bloom blows highlights and DOF blurs edges, which
// would corrupt the deterministic IoU/DCD/edge/blowout signals. Enable dof/bloom ONLY
// when the reference photo actually exhibits them (detect_reference_effects.py authorizes).
export function createXinghuaPresentationComposer(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  options: { dof?: boolean; bloom?: boolean; bloomStrength?: number; dofFocus?: number; dofAperture?: number } = {},
): EffectComposer {
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  if (options.dof) {
    composer.addPass(new BokehPass(scene, camera, {
      focus: options.dofFocus ?? 10.0,
      aperture: options.dofAperture ?? 0.0002,
      maxblur: 0.01,
    }));
  }
  if (options.bloom) {
    const size = new THREE.Vector2();
    renderer.getSize(size);
    composer.addPass(new UnrealBloomPass(size, options.bloomStrength ?? 0.4, 0.4, 0.85));
  }
  return composer;
}

export function configureXinghuaRenderer(renderer: THREE.WebGLRenderer): void {
  // Load-bearing for view-dependent finishes (anodized / Doppler): without ACES + sRGB
  // the environment reflection reads flat/washed instead of a believable metal response.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
}

export function createXinghuaInspectControls(
  camera: THREE.Camera,
  domElement: HTMLElement,
): OrbitControls {
  // View-dependent finishes only read correctly once the user orbits — their color
  // comes from the environment reflection, not albedo, so free rotation matters here.
  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = true;
  controls.minDistance = 1.0;
  controls.maxDistance = 8.0;
  controls.autoRotate = false;
  return controls;
}
