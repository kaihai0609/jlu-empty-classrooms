import {randomBytes,createHash} from 'node:crypto';
export function deviceIdentity(request) {
  const found=(request.headers.get('Cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith('__Host-jlu_device='));
  let token=found.length===1 ? found[0].slice('__Host-jlu_device='.length) : '';
  const fresh=!/^[A-Za-z0-9_-]{43}$/.test(token);
  if(fresh)token=randomBytes(32).toString('base64url');
  return {id:createHash('sha256').update(token).digest('hex'),cookie:fresh ? `__Host-jlu_device=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000` : null};
}
