// POST /auth/logout: deletes the arena session (lib/arena-auth/routes.ts).
import type { APIRoute } from 'astro';
import { logout } from '../../lib/arena-auth/routes';

export const prerender = false;

export const POST: APIRoute = ({ request }) => logout(request);
