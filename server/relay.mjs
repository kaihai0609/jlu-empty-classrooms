import {deviceIdentity} from './identity.mjs';
const allowed = new Set(['/api/status','/api/login','/api/login/poll','/api/logout','/api/options','/api/buildings','/api/query']);
const readEnv = key => globalThis.Netlify?.env.get(key) || process.env[key];

export function createRelay({read = readEnv, transport = fetch} = {}) {
  return async request => {
    const incoming = new URL(request.url);
    if(!allowed.has(incoming.pathname))return Response.json({error:'找不到这个请求。'},{status:404});
    if(!['GET','POST'].includes(request.method))return new Response(null,{status:405});
    if(request.method==='POST' && (request.headers.get('Origin')!==incoming.origin || request.headers.get('X-Classroom-Request')!=='1'))return Response.json({error:'请从本站页面操作。'},{status:403});
    const base=read('CLASSROOM_BACKEND_URL'),token=read('CLASSROOM_BACKEND_TOKEN'),key=read('CLASSROOM_GATEWAY_KEY');
    if(!base || !token || !key)return Response.json({error:'网站尚未完成配置，请稍后再试。'},{status:503});
    const target=new URL(base);
    if(target.origin!=='https://jlu-classrooms-mobile.kaihai0609.chatgpt.site')return new Response(null,{status:503});
    const identity=deviceIdentity(request);
    target.pathname=incoming.pathname;target.search=incoming.search;
    const headers={'Accept':'application/json','OAI-Sites-Authorization':'Bearer '+token,
      Authorization:'Bearer '+key,'X-Classroom-Device':identity.id};
    if(request.method==='POST'){headers.Origin=target.origin;headers['X-Classroom-Request']='1';}
    let payload,status;
    try {
      const response=await transport(target,{method:request.method,headers,redirect:'manual',signal:AbortSignal.timeout(55000)});
      if(!(response.headers.get('Content-Type')||'').includes('application/json'))throw new Error('Backend response');
      payload=await response.json();status=response.status;
      if(payload.siteSignIn){payload={error:'云端连接配置尚未就绪，请稍后重试。'};status=503;}
    } catch {payload={error:'云端连接暂时中断，请稍后重试。'};status=503;}
    const output={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
    if(identity.cookie)output['Set-Cookie']=identity.cookie;
    return Response.json(payload,{status,headers:output});
  };
}
