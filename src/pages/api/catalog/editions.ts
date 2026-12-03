import type { APIRoute } from 'astro';
import { answerEditions } from '../../../lib/catalog/api';
import { catalog, catalogAccess } from '../../../lib/catalog/instance';

// The Editions of many ISBNs at once (api.ts). Signed-in readers only: no IP
// limit counts a batch, and its book data is the same for every reader.
export const POST: APIRoute = async ({ request }) =>
  answerEditions(catalog(), request, { signedIn: (await catalogAccess()).signedIn(request) });
