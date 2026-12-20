// GET /auth/github/start?return=<path>: begins the GitHub sign-in (lib/arena-auth/routes.ts).
import type { APIRoute } from 'astro';
import { start } from '../../../lib/arena-auth/routes';

export const prerender = false;

export const GET: APIRoute = ({ request }) => start(request);
