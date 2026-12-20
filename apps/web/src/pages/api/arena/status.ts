// GET /api/arena/status: whether the arena is up, in every mode (lib/arena-auth/routes.ts).
import type { APIRoute } from 'astro';
import { status } from '../../../lib/arena-auth/routes';

export const prerender = false;

export const GET: APIRoute = ({ request }) => status(request);
