// Fetches and projects the world atlas off the page's main thread (see
// atlas.ts); the page sends the atlas URL and gets the projected rings back,
// their buffers handed over rather than copied.

import { atlasBuffers, projectAtlas } from './atlas';

self.onmessage = async (event: MessageEvent<{ url: string }>) => {
  try {
    const response = await fetch(event.data.url);
    if (!response.ok) throw new Error(`atlas ${response.status}`);
    const atlas = projectAtlas(await response.json());
    (self as unknown as Worker).postMessage({ atlas }, atlasBuffers(atlas));
  } catch (error) {
    (self as unknown as Worker).postMessage({ error: String(error) });
  }
};
