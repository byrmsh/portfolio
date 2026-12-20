import { defineConfig } from 'astro/config';
import svelte from '@astrojs/svelte';
import node from '@astrojs/node';
import tailwindcss from '@tailwindcss/vite';
import { SITE } from './site.config.mjs';

// https://astro.build/config
export default defineConfig({
  site: `https://${SITE.domain}`,
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  integrations: [svelte()],
  vite: {
    plugins: [tailwindcss()],
    server: {
      // Local dev: let the browser call /api/* on the Astro origin, then proxy to the API.
      // The guess game's endpoints (/api/geo/*) are Astro's own, so they stay here.
      proxy: {
        '^/api/(?!geo/)': 'http://localhost:3000',
      },
    },
  },
});
