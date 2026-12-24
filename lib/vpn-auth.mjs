import {service, SchoolError, classroomRequest} from './school-http.mjs';
import {createClassroomService} from './classrooms.mjs';
export const vpnService = 'https://vpn.jlu.edu.cn/login?cas_login=true';
const proxyPrefix = (url, suffix) => {
  const parsed = new URL(url);
  if (parsed.origin !== 'https://vpn.jlu.edu.cn') return null;
  const path = parsed.pathname;
  const index = path.indexOf(suffix);
  if (index < 0 || !/^\/https?\/[a-f0-9]+$/.test(path.slice(0,index))) return null;
  return parsed.origin + path.slice(0,index);
};
export async function beginVpnLogin(client) {
  let response = await client(vpnService);
  let casPrefix = proxyPrefix(response.url, '/tpass/login');
  // Some gateway nodes first establish their own browser session and return
  // the VPN page. Complete that normal entry step before retrying CAS once.
  if (response.status !== 200 || !casPrefix || !response.text.includes('loginForm')) {
    await client('https://vpn.jlu.edu.cn/login');
    response = await client(vpnService);
    casPrefix = proxyPrefix(response.url, '/tpass/login');
  }
  report('vpn-start', response);
  if (response.status !== 200 || !casPrefix || !response.text.includes('loginForm')) {
    throw new SchoolError('学校校外访问入口暂不可用，请稍后重试。', 503);
  }
  return {casPrefix, casLogin: response.url};
}
export async function pollVpnLogin(client, value, checkpoint = async () => {}) {
  if (!value.phase || value.phase === 'scan') {
    const scan = await client(value.casPrefix + '/tpass/checkQRCodeScan?random=' + Math.random() + '&uuid=' + value.uuid, {ajax: true, redirects: false});
    try {JSON.parse(scan.text);} catch {return null;}
    if (scan.status !== 200) return null;
    value.phase = 'vpn';
    value.expiresAt = Date.now() + 10 * 60 * 1000;
    await checkpoint();
  }
  // Follow the normal, school-issued CAS service ticket back to the official VPN.
  if (value.phase === 'vpn') {
    const vpn = await client(value.casLogin);
    await checkpoint();
    report('vpn', vpn);
    const parsed = new URL(vpn.url);
    if (vpn.status !== 200 || parsed.origin !== 'https://vpn.jlu.edu.cn' || parsed.pathname.includes('/tpass/login') || vpn.text.includes('id="cas-login"')) {
      throw new SchoolError('微信已确认，学校校外访问通道尚未完成登录。请点击继续连接重试。', 409);
    }
    value.phase = 'teaching';
    await checkpoint();
  }
  // Reuse CAS SSO for the teaching service. The official gateway supplies its
  // resource URL in Location; no proxy host mappings are reconstructed here.
  const landing = await client(value.casPrefix + '/tpass/login?service=' + encodeURIComponent(service));
  report('teaching', landing);
  const ieduPrefix = proxyPrefix(landing.url, '/jwapp/');
  if (landing.status !== 200 || !ieduPrefix) {
    throw new SchoolError('微信已确认，教务系统尚未连接成功。请点击继续连接重试，无需重复扫码。', 409);
  }
  // WebVPN may rewrite the page title and encode its HTML. Verify the actual
  // authenticated classroom API rather than a literal string in that page.
  const probeClient = async (...args) => {const result = await client(...args); report('teaching-data', result); return result;};
  await createClassroomService(classroomRequest(probeClient, ieduPrefix)).options();
  return ieduPrefix;
}

function report(phase, response) {
  const parsed = new URL(response.url);
  // Only fixed route information and booleans. Never log queries, tickets,
  // cookies, upstream HTML, or user information.
  const path = parsed.pathname.replace(/\/https?\/[a-f0-9]+/g, '/resource');
  let shape = {};
  try {
    const payload = JSON.parse(response.text);
    const safeKeys = value => value && typeof value === 'object' ? Object.keys(value).filter(k=>/^[a-zA-Z0-9_*]{1,60}$/.test(k)).slice(0,12) : [];
    shape = {keys: safeKeys(payload), dataKeys: safeKeys(payload.datas),
      code: /^[a-zA-Z0-9_-]{1,60}$/.test(String(payload.code)) ? String(payload.code) : 'other',
      rows: Array.isArray(payload.datas?.code?.rows) ? payload.datas.code.rows.length : null};
  } catch {}
  console.info(JSON.stringify({event: 'school_login_progress', phase, status: response.status,
    host: parsed.hostname, path,
    casForm: response.text.includes('loginForm'), vpnForm: response.text.includes('id="cas-login"'),
    teachingPortal: response.text.includes('吉林大学教务管理系统'), jsonBody: response.text.trim().startsWith('{'), ...shape}));
}
