// GET /auth/github/callback?code&state: finishes the GitHub sign-in (lib/arena-auth/routes.ts).
import type { APIRoute } from 'astro';
import { callback } from '../../../lib/arena-auth/routes';

export const prerender = false;

export const GET: APIRoute = ({ request }) => callback(request);
