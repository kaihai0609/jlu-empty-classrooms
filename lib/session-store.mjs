const encoder = new TextEncoder();
const b64 = bytes => btoa(String.fromCharCode(...bytes));
const bytes = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
export async function seal(value, secret, userId) {
  const key = await crypto.subtle.importKey('raw', bytes(secret), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: encoder.encode(userId)}, key, encoder.encode(JSON.stringify(value)));
  return b64(iv) + '.' + b64(new Uint8Array(encrypted));
}
export async function unseal(value, secret, userId) {
  const [iv, encrypted] = value.split('.');
  const key = await crypto.subtle.importKey('raw', bytes(secret), 'AES-GCM', false, ['decrypt']);
  const result = await crypto.subtle.decrypt({name: 'AES-GCM', iv: bytes(iv), additionalData: encoder.encode(userId)}, key, bytes(encrypted));
  return JSON.parse(new TextDecoder().decode(result));
}
export function sessionStore(env, userId) {
  if (!env.DB || !env.SESSION_KEY) throw new Error('Cloud storage is not configured');
  return {
    async load() {
      const row = await env.DB.prepare('SELECT payload, version, expires_at FROM school_sessions WHERE user_id = ?').bind(userId).first();
      if (!row || row.expires_at <= Date.now()) return null;
      return {value: await unseal(row.payload, env.SESSION_KEY, userId), version: row.version, expiresAt: row.expires_at};
    },
    async save(value, expiresAt, expectedVersion) {
      const payload = await seal(value, env.SESSION_KEY, userId);
      const version = crypto.randomUUID();
      if (expectedVersion !== undefined) {
        const result = await env.DB.prepare('UPDATE school_sessions SET payload = ?, version = ?, expires_at = ? WHERE user_id = ? AND version = ?')
          .bind(payload, version, expiresAt, userId, expectedVersion).run();
        if (!result.meta.changes) return false;
      } else {
        await env.DB.prepare('INSERT INTO school_sessions (user_id,payload,version,expires_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET payload=excluded.payload,version=excluded.version,expires_at=excluded.expires_at')
          .bind(userId, payload, version, expiresAt).run();
      }
      return true;
    },
    async claim(version) {
      // One CAS approval must only be consumed by one device/tab at a time.
      const deadline = /^lease:(\d+):/.exec(version)?.[1];
      if (deadline && Number(deadline) > Date.now()) return null;
      const lease = `lease:${Date.now() + 90000}:${crypto.randomUUID()}`;
      const result = await env.DB.prepare('UPDATE school_sessions SET version = ? WHERE user_id = ? AND version = ?')
        .bind(lease, userId, version).run();
      return result.meta.changes ? lease : null;
    },
    async checkpoint(value, expiresAt, lease) {
      const payload = await seal(value, env.SESSION_KEY, userId);
      const result = await env.DB.prepare('UPDATE school_sessions SET payload = ?, expires_at = ? WHERE user_id = ? AND version = ?')
        .bind(payload, expiresAt, userId, lease).run();
      return Boolean(result.meta.changes);
    },
    async remove(version) {
      if (version === undefined) await env.DB.prepare('DELETE FROM school_sessions WHERE user_id = ?').bind(userId).run();
      else await env.DB.prepare('DELETE FROM school_sessions WHERE user_id = ? AND version = ?').bind(userId, version).run();
    },
  };
}
