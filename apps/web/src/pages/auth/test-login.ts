// GET /auth/test-login: a session without GitHub, only with ARENA_TEST_LOGIN=1 on a
// loopback host (lib/arena-auth/routes.ts). Production answers 404.
import type { APIRoute } from 'astro';
import { testLogin } from '../../lib/arena-auth/routes';

export const prerender = false;

export const GET: APIRoute = ({ request, clientAddress }) => testLogin(request, clientAddress);
