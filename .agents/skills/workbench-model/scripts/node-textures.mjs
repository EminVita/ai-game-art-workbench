import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';

const require = createRequire(process.env.WORKBENCH_ROOT ? resolve(process.env.WORKBENCH_ROOT, 'package.json') : import.meta.url);
const {createCanvas, CanvasElement, Image, ImageData, loadImage} = require('@napi-rs/canvas');

function element(tag) {
  if (tag === 'canvas') return createCanvas(1, 1);
  throw Error('Unsupported DOM element during offline GLB processing: ' + tag);
}

export function installCanvas() {
  globalThis.document ??= {createElement: element, createElementNS: (_, tag) => element(tag)};
  globalThis.HTMLCanvasElement ??= CanvasElement;
  globalThis.HTMLImageElement ??= Image;
  globalThis.ImageData ??= ImageData;
  globalThis.self ??= globalThis;
  globalThis.createImageBitmap ??= async (source, options = {}) => {
    const image = source instanceof Blob ? await loadImage(Buffer.from(await source.arrayBuffer())) : source;
    if (options.imageOrientation !== 'flipY') return image;
    const canvas = createCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d');
    ctx.translate(0, image.height);
    ctx.scale(1, -1);
    ctx.drawImage(image, 0, 0);
    return canvas;
  };
}

// Upstream factories may use TextureLoader.load() for extracted reference maps.
// Wait for those decodes before GLTFExporter snapshots any materials.
export function trackLocalImages(three) {
  const jobs = [];
  three.ImageLoader.prototype.load = function(url, onLoad, onProgress, onError) {
    const name = this.manager.resolveURL((this.path || '') + url);
    const image = new Image();
    this.manager.itemStart(name);
    const job = (async () => {
      const data = name.startsWith('data:') ? await (await fetch(name)).arrayBuffer()
        : await readFile(name.startsWith('file:') ? fileURLToPath(name) : name);
      image.src = Buffer.from(data);
      await image.decode();
      onLoad?.(image);
    })().catch(err => {
      this.manager.itemError(name);
      onError?.(err);
      throw err;
    }).finally(() => this.manager.itemEnd(name));
    job.catch(() => {}); // Retain failures until the factory has returned.
    jobs.push(job);
    return image;
  };
  return async () => { for (const job of jobs) await job; };
}
