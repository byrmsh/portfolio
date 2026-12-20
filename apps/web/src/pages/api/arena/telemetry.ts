// POST /api/arena/telemetry: client stats and errors from a signed-in player's arena page;
// GET ?login=<login>: the last records for that player, admins only (lib/arena-auth/telemetry.ts).
import type { APIRoute } from 'astro';
import { telemetryGet, telemetryPost } from '../../../lib/arena-auth/telemetry';

export const prerender = false;

export const POST: APIRoute = ({ request }) => telemetryPost(request);
export const GET: APIRoute = ({ request }) => telemetryGet(request);
