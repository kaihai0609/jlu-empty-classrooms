import QRCode from 'qrcode';
import { createClassroomService } from './classrooms.mjs';
import { schoolClient, classroomRequest, SchoolError, loginUrl, service } from './school-http.mjs';
import { sessionStore } from './session-store.mjs';
import { beginVpnLogin, pollVpnLogin, vpnService } from './vpn-auth.mjs';

const json = (value, status = 200) => Response.json(value, {status, headers: {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'}});
const conflict = () => new SchoolError('登录状态已在另一页面更新，请刷新页面。', 409);
const publicState = value => ({loggedIn: value?.state === 'ready', pending: value?.state === 'pending'});

async function loginDetails(value) {
  const authUrl = 'https://cas.jlu.edu.cn/tpass/qyQrLogin?uuid=' + value.uuid + '&service=' + encodeURIComponent(vpnService).slice(0,100);
  return {state: value.uuid, expiresAt: value.expiresAt, authUrl,
    phase: value.phase || 'scan', message: value.loginError || '',
    qr: await QRCode.toDataURL(authUrl, {width: 320, margin: 3, errorCorrectionLevel: 'L'})};
}

export async function handleApi(request, env, {storeFactory = sessionStore} = {}) {
  const url = new URL(request.url);
  try {
    // This diagnostic is protected by the private Site's platform access policy.
    // It never reads visitor records or school credentials.
    if (url.pathname === '/api/connectivity' && request.method === 'GET') {
      const results = await Promise.all([
        ['登录', loginUrl], ['教务', service],
        ['学校 VPN', 'https://vpn.jlu.edu.cn/'], ['学校 WebVPN', 'https://webvpn.jlu.edu.cn/login'],
        ['学校官网', 'https://nic.jlu.edu.cn/'],
      ].map(async ([name, target]) => {
        const start = Date.now();
        try {
          const r = await fetch(target, {redirect: 'manual', signal: AbortSignal.timeout(8000)});
          await r.arrayBuffer();
          return {name, reachable: r.status >= 200 && r.status < 400, status: r.status, ms: Date.now()-start};
        } catch (error) { return {name, reachable: false, error: error.name, ms: Date.now()-start}; }
      }));
      try {
        const gateway = await beginVpnLogin(schoolClient([]));
        results.push({name: '统一认证校外入口', reachable: Boolean(gateway.casPrefix)});
      } catch { results.push({name: '统一认证校外入口', reachable: false}); }
      let sessionsReady = false;
      try { await env.DB.prepare('SELECT user_id FROM school_sessions LIMIT 1').first(); sessionsReady = Boolean(env.SESSION_KEY); } catch {}
      let qrReady = false;
      try {qrReady = (await QRCode.toDataURL('JLU classroom connectivity check', {width: 320})).startsWith('data:image/png;base64,');} catch {}
      return json({checks: results, sessionsReady, qrReady, checkedAt: new Date().toISOString()});
    }
    const userId = request.headers.get('oai-authenticated-user-id');
    if (!userId) return json({error: '请先登录此站点。', siteSignIn: '/signin-with-chatgpt?return_to=%2F'}, 401);
    if (request.method !== 'GET' && request.method !== 'POST') return json({error: '请求方式不支持。'}, 405);
    if (request.method === 'POST' && (request.headers.get('Origin') !== url.origin || request.headers.get('X-Classroom-Request') !== '1')) {
      return json({error: '请从本站页面操作。'}, 403);
    }
    const store = storeFactory(env, userId);
    if (url.pathname === '/api/logout' && request.method === 'POST') {
      await store.remove(); return json({loggedIn: false});
    }
    let session = await store.load();
    if (url.pathname === '/api/status' && request.method === 'GET') {
      return json({...publicState(session?.value), ...(session?.value.state === 'pending' ? await loginDetails(session.value) : {})});
    }
    if (url.pathname === '/api/login' && request.method === 'POST') {
      // Reuse a still valid challenge to avoid accidental refresh loops across tabs.
      if (session?.value.state === 'pending') return json(await loginDetails(session.value));
      const jar = [];
      const client = schoolClient(jar);
      const gateway = await beginVpnLogin(client);
      const value = {state: 'pending', phase: 'scan', uuid: crypto.randomUUID(), jar, ...gateway, expiresAt: Date.now() + 180000};
      // Establish the same CAS session before the QR is presented.
      await client(value.casPrefix + '/tpass/checkQRCodeScan?random=' + Math.random() + '&uuid=' + value.uuid, {ajax: true, redirects: false});
      if (!await store.save(value, value.expiresAt, session?.version)) throw conflict();
      return json(await loginDetails(value));
    }
    if (url.pathname === '/api/login/poll' && request.method === 'POST') {
      if (session?.value.state === 'ready') return json({loggedIn: true});
      if (!session) return json({expired: true});
      if (url.searchParams.get('state') !== session.value.uuid) throw conflict();
      if (session.value.phase && session.value.phase !== 'scan') session.value.expiresAt = Date.now() + 10 * 60 * 1000;
      const lease = await store.claim(session.version);
      if (!lease) return json({loggedIn: false, phase: session.value.phase, busy: true});
      session.version = lease;
      const deadline = AbortSignal.timeout(45000);
      const client = schoolClient(session.value.jar, (url, init) => fetch(url, {...init, signal: AbortSignal.any([deadline, init.signal])}));
      let ieduPrefix;
      let loginError;
      try { ieduPrefix = await pollVpnLogin(client, session.value, async () => {
        if (!await store.checkpoint(session.value, session.value.expiresAt, lease)) throw conflict();
      }); }
      catch (error) {
        loginError = error instanceof SchoolError ? error.message : '连接学校系统时遇到问题，请点击继续连接重试。';
      }
      session.value.loginError = loginError || '';
      const loggedIn = Boolean(ieduPrefix);
      if (loggedIn) {
        session.value = {state: 'ready', jar: session.value.jar, ieduPrefix};
        session.expiresAt = Date.now() + 24 * 60 * 60 * 1000;
      }
      else session.expiresAt = session.value.expiresAt;
      // CAS scan approval can be consumed once. Persist its cookies and phase
      // even when a later VPN or teaching-service request fails.
      if (!await store.save(session.value, session.expiresAt, session.version)) throw conflict();
      return json({loggedIn, phase: session.value.phase, expiresAt: session.expiresAt, message: loginError || '', retryable: Boolean(loginError)});
    }
    if (!['/api/options','/api/buildings','/api/query'].includes(url.pathname) || request.method !== 'GET') return json({error: '找不到这个请求。'}, 404);
    if (session?.value.state !== 'ready') return json({error: '请先登录吉大教务系统。', schoolLogin: true}, 401);
    const client = schoolClient(session.value.jar);
    const classrooms = createClassroomService(classroomRequest(client, session.value.ieduPrefix));
    let result;
    try {
      if (url.pathname === '/api/options') result = await classrooms.options();
      if (url.pathname === '/api/buildings') {
        const campus = url.searchParams.get('campus');
        if (!/^\d{2}$/.test(campus || '')) throw new SchoolError('请选择有效校区。', 400);
        result = await classrooms.buildings(campus);
      }
      if (url.pathname === '/api/query') {
        let input;
        try { input = classrooms.validate(url.searchParams); } catch (e) { throw new SchoolError(e.message, 400); }
        result = await classrooms.query(input);
      }
    } catch (error) {
      if (error.status === 401) await store.remove(session.version);
      throw error;
    }
    if (!await store.save(session.value, session.expiresAt, session.version)) throw conflict();
    return json(result);
  } catch (error) {
    // Upstream body, redirects, cookies and exception details must not reach logs or clients.
    return json({error: error instanceof SchoolError ? error.message : '服务暂时不可用，请稍后重试。', schoolLogin: error.status === 401}, error instanceof SchoolError ? error.status : 503);
  }
}
