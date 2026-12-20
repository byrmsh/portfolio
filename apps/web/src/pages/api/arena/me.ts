// GET /api/arena/me: the signed-in arena user, or 401 (lib/arena-auth/routes.ts).
import type { APIRoute } from 'astro';
import { me } from '../../../lib/arena-auth/routes';

export const prerender = false;

export const GET: APIRoute = ({ request }) => me(request);
