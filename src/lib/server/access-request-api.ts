// POST /api/access-request (ADR 0025): the form of /request-access.
//   { email, message?, website? } -> 204 for every address | 400 BadAddress | 400 TooLong
//                                    | 409 Full | 429 TooMany | 404 when the instance takes no Access Request.
// The answer never tells whether an address has an Account or a pending
// request, and no mail leaves: the mail goes when an Admin approves. `website`
// is a field a person never sees: a request that fills it gets 204 and is not
// stored. The middleware refuses a write from another site (security.ts).
// No address reaches a log line.
import { requestLanguage } from '../i18n/i18n';
import { requestLimits, type AccessRequests } from './access-requests';
import { clientIp } from './client-ip';
import { normalEmail, type SignInCodes } from './sign-in-codes';

export interface AccessRequestDeps {
  // ACCESS_REQUESTS=on (settings.ts).
  on: boolean;
  requests: Pick<AccessRequests, 'ask'>;
  // The limit store that sign-in uses (auth.sqlite).
  limits: Pick<SignInCodes, 'allow'>;
}

// Requests from one IP in one hour.
export const askLimit = { max: 5, windowMs: 3600 * 1000 } as const;

const noStore = { 'cache-control': 'no-store' };
const answer = (status: number, error?: string) =>
  error ? Response.json({ error }, { status, headers: noStore }) : new Response(null, { status, headers: noStore });

export async function askForAccess(request: Request, deps: AccessRequestDeps, peer: string | undefined): Promise<Response> {
  if (!deps.on) return new Response(null, { status: 404 });
  const body: unknown = await request.json().catch(() => undefined);
  const { email, message, website } = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  if (!deps.limits.allow(`access-ip:${clientIp(request, peer) ?? 'unknown'}`, askLimit.max, askLimit.windowMs)) return answer(429, 'TooMany');
  if (typeof website === 'string' && website.trim() !== '') return answer(204);
  const address = normalEmail(email);
  if (!address) return answer(400, 'BadAddress');
  if (message !== undefined && message !== null && typeof message !== 'string') return answer(400, 'TooLong');
  const text = (message ?? '').trim();
  if (text.length > requestLimits.maxMessage) return answer(400, 'TooLong');
  const kept = deps.requests.ask(address, text || null, requestLanguage(request));
  return kept === 'full' ? answer(409, 'Full') : answer(204);
}
