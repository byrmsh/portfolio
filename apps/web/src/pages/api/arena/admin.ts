// POST /api/arena/admin: ban, unban or kick by login, admins only (lib/arena-auth/admin.ts).
import type { APIRoute } from 'astro';
import { admin } from '../../../lib/arena-auth/admin';

export const prerender = false;

export const POST: APIRoute = ({ request }) => admin(request);
