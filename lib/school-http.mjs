const allowed = new Set(['https://cas.jlu.edu.cn', 'https://iedu.jlu.edu.cn', 'https://vpn.jlu.edu.cn']);
export const service = 'https://iedu.jlu.edu.cn/jwapp/sys/emaphome/portal/index.do';
export const loginUrl = 'https://cas.jlu.edu.cn/tpass/login?service=' + encodeURIComponent(service);
export class SchoolError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}
export function cookieHeader(jar, url, now = Date.now()) {
  return jar.filter(c => (!c.expires || c.expires > now)
    && (c.hostOnly ? url.hostname === c.domain : url.hostname === c.domain || url.hostname.endsWith('.' + c.domain))
    && (url.pathname === c.path || url.pathname.startsWith(c.path.endsWith('/') ? c.path : c.path + '/'))
    && (!c.secure || url.protocol === 'https:'))
    .sort((a, b) => b.path.length - a.path.length)
    .map(c => `${c.name}=${c.value}`).join('; ');
}
export function mergeCookies(jar, lines, url) {
  for (const line of lines) {
    const [pair, ...attributes] = line.split(';');
    const pos = pair.indexOf('=');
    if (pos < 1) continue;
    const c = {name: pair.slice(0, pos).trim(), value: pair.slice(pos + 1).trim(), domain: url.hostname, hostOnly: true,
      path: url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1) || '/', secure: false};
    let maxAge;
    for (const attribute of attributes) {
      const [key, ...rest] = attribute.trim().split('=');
      const value = rest.join('=');
      switch (key.toLowerCase()) {
        case 'domain': c.domain = value.toLowerCase().replace(/^\./, ''); c.hostOnly = false; break;
        case 'path': if (value.startsWith('/')) c.path = value; break;
        case 'secure': c.secure = true; break;
        case 'expires': { const time = Date.parse(value); if (Number.isFinite(time)) c.expires = time; break; }
        case 'max-age': if (/^-?\d+$/.test(value)) maxAge = Number(value); break;
      }
    }
    if (url.hostname !== c.domain && !url.hostname.endsWith('.' + c.domain)) continue;
    if (c.domain !== 'jlu.edu.cn' && !c.domain.endsWith('.jlu.edu.cn')) continue;
    if (maxAge !== undefined) c.expires = Date.now() + maxAge * 1000;
    const index = jar.findIndex(x => x.name === c.name && x.domain === c.domain && x.path === c.path);
    if (index >= 0) jar.splice(index, 1);
    if (!c.expires || c.expires > Date.now()) jar.push(c);
  }
}
export function schoolClient(jar, transport = fetch) {
  return async function visit(input, {data, ajax = false, redirects = true, referer} = {}) {
    let url = new URL(input, 'https://iedu.jlu.edu.cn');
    let body = data === undefined ? undefined : new URLSearchParams(data).toString();
    for (let hop = 0; hop < 12; hop++) {
      if (!allowed.has(url.origin)) throw new SchoolError('学校登录跳转到了暂不支持的地址。');
      const headers = new Headers({Accept: ajax ? 'application/json, text/javascript, */*; q=0.01' : 'text/html,application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; JLU-Classroom/1.0)',
        Referer: referer || (url.origin === 'https://vpn.jlu.edu.cn' ? url.origin + '/' : url.origin === 'https://iedu.jlu.edu.cn' ? 'https://iedu.jlu.edu.cn/jwapp/sys/kxjas/*default/index.do' : loginUrl)});
      const cookies = cookieHeader(jar, url);
      if (cookies) headers.set('Cookie', cookies);
      if (ajax) headers.set('X-Requested-With', 'XMLHttpRequest');
      if (body !== undefined) {
        headers.set('Content-Type', 'application/x-www-form-urlencoded; charset=UTF-8');
        headers.set('Origin', url.origin);
      }
      let response;
      try { response = await transport(url.href, {method: body === undefined ? 'GET' : 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(20000)}); }
      catch { throw new SchoolError('暂时无法连接吉大教务系统，请稍后重试。', 503); }
      mergeCookies(jar, response.headers.getSetCookie(), url);
      const location = response.headers.get('Location');
      if (redirects && [301,302,303,307,308].includes(response.status) && location) {
        await response.arrayBuffer();
        url = new URL(location, url);
        if ([301,302,303].includes(response.status)) body = undefined;
        continue;
      }
      return {status: response.status, text: await response.text(), url: url.href};
    }
    throw new SchoolError('学校登录跳转次数过多，请重新登录。');
  };
}
export function classroomRequest(client, prefix = '') {
  return async (path, data) => {
    const result = await client(prefix + path, {data, ajax: data !== undefined,
      referer: (prefix || 'https://iedu.jlu.edu.cn') + '/jwapp/sys/kxjas/*default/index.do'});
    if (result.url.startsWith('https://cas.jlu.edu.cn/') || result.url.includes('/tpass/login') || (prefix && !result.url.startsWith(prefix + '/jwapp/')) || [401,403].includes(result.status)) {
      throw new SchoolError('学校登录已失效，请重新登录。', 401);
    }
    if (result.status !== 200) throw new SchoolError('教务系统暂时无法完成查询，请稍后重试。');
    if (data !== undefined && !result.text.trim().startsWith('{')) throw new SchoolError('学校登录已失效，请重新登录。', 401);
    return result.text;
  };
}
