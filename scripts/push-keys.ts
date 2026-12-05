// Prints a new VAPID key pair for Web Push (ADR 0023, RFC 8292), as the two
// settings PUSH_PUBLIC_KEY and PUSH_PRIVATE_KEY. Give both to the instance;
// with neither, push is off. A new pair ends every push subscription: each
// device must turn its alerts on again. Never commit the private key.
// Node runs it with type stripping alone, as check-settings.ts.
//
// Usage: bun scripts/push-keys.ts (or node scripts/push-keys.ts)
import { makePushKeys } from '../src/lib/server/web-push.ts';

const { publicKey, privateKey } = makePushKeys();
console.log(`PUSH_PUBLIC_KEY=${publicKey}\nPUSH_PRIVATE_KEY=${privateKey}`);
