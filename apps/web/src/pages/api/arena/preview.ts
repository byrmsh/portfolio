// GET /api/arena/preview?on=1: reveals the crowbar in admin mode (lib/arena-auth/routes.ts).
import type { APIRoute } from 'astro';
import { preview } from '../../../lib/arena-auth/routes';

export const prerender = false;

export const GET: APIRoute = ({ request }) => preview(request);
