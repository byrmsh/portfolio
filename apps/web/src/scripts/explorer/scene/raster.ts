// Block to facade texture through modern-screenshot (DOM to SVG foreignObject
// to canvas). One screenshot context is reused for every block, so fonts and
// images are fetched and embedded once per session. Fonts are the site's
// self-hosted IBM Plex (same-origin, allowed by connect-src 'self');
// cross-origin images become a neutral placeholder so no request leaves the
// origin and the canvas is never tainted.
//
// A split block (a long article) is rasterised once as a whole element and
// cropped into its chunks; a chunk is never rasterised on its own. Resolution
// is budgeted per chunk (each chunk is one texture), and the whole-element
// canvas is kept under the browsers' canvas limits.
//
// Lazy images below the fold are loaded first, and images mid fade-in
// (FadeImage) are drawn at full opacity, so no facade shows a blank picture.
// Everything modern-screenshot produces is a data: URL (no blob:, no workers),
// which the site's CSP (img-src 'self' data: https:) allows.

import { createContext, destroyContext, domToCanvas, type Context } from 'modern-screenshot';
import { MAX_BLOCK_H } from '../../../lib/explorer/constants';
import type { BlockSpec } from '../../../lib/explorer/types';

export interface RasterOptions {
  /** Texels per CSS px, before the size caps. */
  scale: number;
  maxPixels: number;
  maxTexture: number;
  /** Fill behind blocks that have no background of their own. */
  pageBg: string;
  placeholder: string;
}

/** iOS Safari refuses canvases above 16,777,216 px; keep a margin. */
const CANVAS_MAX_PX = 16e6;
/** Longest canvas side every engine accepts. */
const CANVAS_MAX_SIDE = 32000;
const IMAGE_WAIT_MS = 3000;

/** Loads the element's lazy images and waits (briefly) for them to decode. */
async function settleImages(el: Element) {
  const images = [...el.querySelectorAll('img')];
  for (const img of images) if (img.loading === 'lazy') img.loading = 'eager';
  const loads = images.filter((img) => !img.complete).map((img) => img.decode().catch(() => {}));
  await Promise.race([Promise.all(loads), new Promise((r) => setTimeout(r, IMAGE_WAIT_MS))]);
}

/** In the clone only: images mid fade-in are drawn as they will look once loaded. */
function unfade(node: Node) {
  if (node instanceof HTMLImageElement && node.classList.contains('fade-image-img')) {
    node.style.setProperty('opacity', '1');
    node.style.setProperty('filter', 'none');
    node.style.setProperty('transform', 'none');
  }
}

interface Whole {
  canvas: HTMLCanvasElement;
  scale: number;
  pending: number;
}

const isOpaqueKind = (block: BlockSpec) =>
  block.kind === 'text' || block.kind === 'nav' || block.kind === 'footer';

export class Rasterizer {
  private context: Promise<Context> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private wholes = new Map<number, Promise<Whole>>();
  private closed = false;

  constructor(private readonly options: RasterOptions) {}

  /** Texels per CSS px for an element w x h px: the chunk budget, then the whole-canvas limits. */
  private scaleFor(w: number, h: number): number {
    const { scale, maxPixels, maxTexture } = this.options;
    w = Math.max(1, w);
    h = Math.max(1, h);
    const chunkH = Math.min(h, MAX_BLOCK_H * 1.4);
    const perChunk = Math.max(
      0.5,
      Math.min(scale, Math.sqrt(maxPixels / (w * chunkH)), maxTexture / w, maxTexture / chunkH),
    );
    return Math.min(perChunk, Math.sqrt(CANVAS_MAX_PX / (w * h)), CANVAS_MAX_SIDE / h);
  }

  private contextFor(el: Element): Promise<Context> {
    this.context ??= createContext(el, {
      scale: 1,
      timeout: 10000,
      filter: (node) =>
        !(node instanceof Element && node.matches('[data-explorer-ui], [data-explorer-skip]')),
      fetchFn: async (url) => {
        try {
          if (new URL(url, location.href).origin !== location.origin)
            return this.options.placeholder;
        } catch {
          return this.options.placeholder;
        }
        return false;
      },
      fetch: { placeholderImage: this.options.placeholder },
      features: { copyScrollbar: false },
      onCloneEachNode: unfade,
      drawImageInterval: 20,
    });
    return this.context;
  }

  /** Serialises renders: the shared context renders one node at a time. */
  private serial<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => {});
    return run;
  }

  private renderElement(el: Element, background: string | null): Promise<Whole> {
    return this.serial(async () => {
      if (this.closed) throw new Error('aborted');
      await settleImages(el);
      if (this.closed) throw new Error('aborted');
      const context = await this.contextFor(el);
      const rect = el.getBoundingClientRect();
      const scale = this.scaleFor(rect.width, rect.height);
      context.node = el;
      context.width = rect.width;
      context.height = rect.height;
      context.scale = scale;
      context.dpi = scale === 1 ? null : 96 * scale;
      context.backgroundColor = background;
      const canvas = await domToCanvas(context);
      if (this.closed) {
        canvas.width = canvas.height = 0;
        throw new Error('aborted');
      }
      return { canvas, scale, pending: 0 };
    });
  }

  /** The block's facade image; a chunk is cut out of its element's raster. */
  async block(block: BlockSpec, el: Element): Promise<HTMLCanvasElement> {
    const background = isOpaqueKind(block) ? this.options.pageBg : null;
    let whole = this.wholes.get(block.nodeId);
    if (!whole) {
      whole = this.renderElement(el, background);
      whole.then((w) => (w.pending = block.part.count)).catch(() => {});
      this.wholes.set(block.nodeId, whole);
    }
    const w = await whole;
    if (block.part.count === 1) {
      this.wholes.delete(block.nodeId);
      return w.canvas;
    }
    const y0 = Math.round(block.crop.y0 * w.scale);
    const y1 = Math.min(w.canvas.height, Math.round(block.crop.y1 * w.scale));
    const chunk = document.createElement('canvas');
    chunk.width = w.canvas.width;
    chunk.height = Math.max(1, y1 - y0);
    chunk
      .getContext('2d')
      ?.drawImage(w.canvas, 0, y0, chunk.width, chunk.height, 0, 0, chunk.width, chunk.height);
    w.pending -= 1;
    if (w.pending <= 0) {
      w.canvas.width = w.canvas.height = 0;
      this.wholes.delete(block.nodeId);
    }
    return chunk;
  }

  dispose() {
    this.closed = true;
    for (const whole of this.wholes.values()) {
      whole.then((w) => (w.canvas.width = w.canvas.height = 0)).catch(() => {});
    }
    this.wholes.clear();
    this.context?.then(destroyContext).catch(() => {});
  }
}
