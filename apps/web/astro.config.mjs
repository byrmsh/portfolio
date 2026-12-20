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
      // The guess game's (/api/geo/*) and the arena's (/api/arena/*) endpoints are Astro's
      // own, so they stay here. /arena/ws goes to a local arena server (apps/arena) on 3100.
      proxy: {
        '^/api/(?!geo/|arena/)': 'http://localhost:3000',
        '/arena/ws': { target: 'ws://127.0.0.1:3100', ws: true },
      },
    },
  },
});
