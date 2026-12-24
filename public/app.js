const form = document.querySelector('#query');
const notice = document.querySelector('#notice');
const results = document.querySelector('#results');
const placeholder = document.querySelector('#result-placeholder');
const submit = form.querySelector('button[type=submit]');
const field = name => form.elements.namedItem(name);
let mode = 'free';
let ready = false;
let version = 0;
let buildingVersion = 0;

async function api(endpoint, method = 'GET') {
  const response = await fetch(endpoint, {method, headers: method === 'POST' ? {'X-Classroom-Request': '1'} : {}});
  let payload;
  try { payload = await response.json(); } catch { throw new Error('暂时无法访问站点，请刷新页面。'); }
  if (!response.ok) {
    if (response.status === 401) {
      showLogin();
      if (payload.siteSignIn) document.querySelector('#site-signin').hidden = false;
    }
    throw new Error(payload.error || '查询失败，请稍后重试。');
  }
  return payload;
}

function message(text, error = false) {
  notice.textContent = text;
  notice.classList.toggle('error', error);
}

function showPlaceholder(title, description) {
  results.hidden = true;
  placeholder.hidden = false;
  placeholder.querySelector('h2').textContent = title;
  placeholder.querySelector('p').textContent = description;
}

function invalidateResults() {
  version++;
  message('');
  showPlaceholder('查询条件已更新', '点击「查询教室」，查看当前条件下的结果。');
}

function setOptions(element, choices, selected, allLabel) {
  element.replaceChildren();
  if (allLabel) element.add(new Option(allLabel, ''));
  for (const choice of choices) element.add(new Option(choice.name, choice.id));
  if (selected) element.value = selected;
  element.disabled = false;
}

async function updateBuildings() {
  const current = ++buildingVersion;
  ready = false;
  submit.disabled = true;
  field('building').disabled = true;
  const choices = await api(`/api/buildings?campus=${encodeURIComponent(field('campus').value)}`);
  if (current !== buildingVersion) return;
  setOptions(field('building'), choices, '', '全部教学楼');
  ready = true;
  submit.disabled = false;
}

for (const button of document.querySelectorAll('[data-mode]')) {
  button.addEventListener('click', () => {
    const enteringChange = mode !== 'change' && button.dataset.mode === 'change';
    mode = button.dataset.mode;
    if (enteringChange) field('bStart').value = field('aEnd').value;
    document.querySelectorAll('[data-mode]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    document.querySelector('#earlier').hidden = mode === 'free';
    document.querySelector('#earlier').disabled = mode === 'free';
    document.querySelector('#later-label').textContent = mode === 'free' ? '空闲节次' : '时段 02 · 全程空闲';
    document.querySelector('#explanation').textContent = mode === 'free' ? '所选节次内全程空闲的教室。' : '时段 01 内至少一节被占用，并且时段 02 全程空闲的教室。';
    invalidateResults();
  });
}

field('aEnd').addEventListener('input', () => {
  field('bStart').value = field('aEnd').value;
});

form.addEventListener('input', invalidateResults);
field('campus').addEventListener('change', async () => {
  try { await updateBuildings(); message(''); } catch (error) { message(error.message, true); }
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!ready) return;
  const current = ++version;
  const parameters = new URLSearchParams(new FormData(form));
  parameters.set('mode', mode);
  results.hidden = true;
  submit.disabled = true;
  submit.setAttribute('aria-busy', 'true');
  showPlaceholder('正在查询教务系统', '正在读取所选日期与节次的空闲教室，请稍候。');
  message('正在查询教务系统，请稍候…');
  try {
    const data = await api(`/api/query?${parameters}`);
    if (version !== current) { message('查询条件已改变，请重新查询。'); return; }
    const container = document.querySelector('#rooms');
    container.replaceChildren();
    document.querySelector('#count').textContent = `${data.rooms.length} 间空闲教室`;
    document.querySelector('#updated').textContent = `${new Date(data.queriedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} 查询`;
    for (const room of data.rooms) {
      const card = document.createElement('article');
      card.className = 'room';
      card.setAttribute('aria-label', room.name);
      const identity = document.createElement('div');
      identity.className = 'room-identity';
      const name = document.createElement('h3');
      const shortName = room.name.startsWith(room.building)
        ? room.name.slice(room.building.length).replace(/^-+/, '')
        : room.name;
      name.textContent = shortName || room.name;
      identity.append(name);
      const capacity = document.createElement('p');
      capacity.className = 'room-capacity';
      const seats = document.createElement('strong');
      seats.textContent = room.seats == null ? '—' : room.seats;
      const unit = document.createElement('span');
      unit.textContent = room.seats == null ? '座位数未提供' : '个座位';
      capacity.append(seats, unit);
      card.append(identity, capacity);
      container.append(card);
    }
    if (!data.rooms.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = '没有符合条件的教室，请调整日期、教学楼或节次。';
      container.append(empty);
    }
    results.hidden = false;
    placeholder.hidden = true;
    message('');
  } catch (error) {
    if (version === current) {
      message(error.message, true);
      showPlaceholder('暂时无法查询', '查询条件已保留，请根据提示调整后重试。');
    }
  } finally {
    submit.disabled = !ready;
    submit.setAttribute('aria-busy', 'false');
  }
});

field('date').value = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });

const panel = document.querySelector('#login-panel');
const loginButton = document.querySelector('#login');
const loginMessage = document.querySelector('#login-message');
const logoutButton = document.querySelector('#logout');
const accountStatus = document.querySelector('#account-status');
const resumeButton = document.querySelector('#resume-login');
let challenge;
let pollTimer;
let polling = false;
let initializing = false;
let autoErrors = 0;
function showLogin() {
  ready = false; version++; buildingVersion++;
  submit.disabled = true;
  document.querySelector('#query-workspace').hidden = true;
  panel.hidden = false;
  logoutButton.hidden = true;
  resumeButton.hidden = true;
  accountStatus.textContent = '尚未登录';
  results.hidden = true;
}
async function loadOptions() {
  if (initializing) return;
  initializing = true;
  try {
    const data = await api('/api/options');
    setOptions(field('campus'), data.campuses, '01');
    setOptions(field('type'), data.types, '01');
    await updateBuildings();
    message('');
  } catch (error) { message(error.message, true); }
  finally { initializing = false; }
}
async function signedIn() {
  clearTimeout(pollTimer); challenge = null;
  panel.hidden = true;
  document.querySelector('#login-challenge').hidden = true;
  document.querySelector('#query-workspace').hidden = false;
  accountStatus.textContent = '已连接教务系统';
  logoutButton.hidden = false;
  showPlaceholder('找一个适合自习的位置', '选择日期和节次，查询可用教室。也可以对比两个时段的占用变化。');
  await loadOptions();
}
function showChallenge(data) {
  autoErrors = 0;
  challenge = data;
  document.querySelector('#login-qr').src = data.qr;
  document.querySelector('#auth-link').href = data.authUrl;
  document.querySelector('#login-challenge').hidden = data.phase && data.phase !== 'scan';
  loginButton.hidden = true;
  loginMessage.textContent = data.phase && data.phase !== 'scan' ? '微信已确认，正在连接教务系统…' : '等待在微信中确认…';
  accountStatus.textContent = data.phase && data.phase !== 'scan' ? '微信已确认' : '等待微信确认';
  logoutButton.hidden = false;
  schedulePoll(500);
}
function schedulePoll(delay = 3000) {
  clearTimeout(pollTimer);
  if (challenge && !document.hidden) pollTimer = setTimeout(pollLogin, delay);
}
async function pollLogin() {
  if (!challenge || polling) return;
  if (Date.now() >= challenge.expiresAt) {
    const confirmed = challenge.phase && challenge.phase !== 'scan';
    challenge = null;
    document.querySelector('#login-challenge').hidden = true;
    loginButton.hidden = false;
    loginButton.textContent = '重新获取二维码';
    resumeButton.hidden = true;
    loginMessage.textContent = confirmed ? '连接等待已超时，请重新登录。' : '二维码已过期，请重新登录。';
    return;
  }
  polling = true;
  const current = challenge.state;
  try {
    const result = await api('/api/login/poll?state=' + encodeURIComponent(current), 'POST');
    if (challenge?.state !== current) return;
    if (result.loggedIn) { await signedIn(); return; }
    if (result.phase) challenge.phase = result.phase;
    if (result.expiresAt) challenge.expiresAt = result.expiresAt;
    const confirmed = challenge.phase && challenge.phase !== 'scan';
    document.querySelector('#login-challenge').hidden = confirmed;
    accountStatus.textContent = confirmed ? '微信已确认' : '等待微信确认';
    if (result.expired) {
      challenge = null; document.querySelector('#login-challenge').hidden = true;
      loginButton.hidden = false; resumeButton.hidden = true;
      loginMessage.textContent = confirmed ? '连接等待已超时，请重新登录。' : '二维码已过期，请重新登录。'; return;
    }
    loginMessage.textContent = result.message || (confirmed ? '微信已确认，正在连接教务系统…' : '等待在微信中确认…');
    if (result.retryable) { autoErrors++; resumeButton.hidden = false; }
    else { autoErrors = 0; resumeButton.hidden = true; }
  } catch (error) { loginMessage.textContent = error.message; autoErrors++; resumeButton.hidden = false; }
  finally {
    polling = false;
    resumeButton.disabled = false;
    if (autoErrors < 2) schedulePoll();
  }
}
resumeButton.addEventListener('click', () => { autoErrors = 0; resumeButton.disabled = true; void pollLogin(); });
loginButton.addEventListener('click', async () => {
  loginButton.disabled = true;
  loginMessage.textContent = '正在连接吉大登录服务…';
  try { showChallenge(await api('/api/login', 'POST')); }
  catch (error) { loginMessage.textContent = error.message; }
  finally { loginButton.disabled = false; }
});
logoutButton.addEventListener('click', async () => {
  logoutButton.disabled = true;
  try {
    await api('/api/logout', 'POST');
    challenge = null; clearTimeout(pollTimer);
    showLogin();
    document.querySelector('#login-challenge').hidden = true;
    document.querySelector('#rooms').replaceChildren();
    loginButton.hidden = false; loginButton.textContent = '微信扫码登录';
    autoErrors = 0;
    loginMessage.textContent = '已删除云端登录状态。';
  } catch (error) { message(error.message, true); loginMessage.textContent = error.message; }
  finally { logoutButton.disabled = false; }
});
document.querySelector('#copy-link').addEventListener('click', async () => {
  if (!challenge) return;
  try { await navigator.clipboard.writeText(challenge.authUrl); loginMessage.textContent = '已复制。请在微信中打开链接并确认，再返回此页。'; }
  catch { loginMessage.textContent = '请长按二维码保存后，在微信扫一扫中选择。'; }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) schedulePoll(100); else clearTimeout(pollTimer); });
try {
  const state = await api('/api/status');
  if (state.loggedIn) await signedIn();
  else { showLogin(); if (state.pending) showChallenge(state); }
} catch (error) { showLogin(); loginMessage.textContent = error.message; }
