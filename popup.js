const $ = (id) => document.getElementById(id);

const PHASE_LABELS = {
  starting: '启动中',
  redirecting: '跳转中',
  scanning: '扫描中',
  filtering: '核对中',
  acting: '执行中',
  done: '已完成',
  error: '异常停止',
};

let toastTimer = null;
function showToast(msg, type = 'info') {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'toast' + (type === 'error' ? ' is-error' : type === 'ok' ? ' is-ok' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3000);
}

function toggleCustomDates() {
  $('k-customDates').classList.toggle('hidden', $('k-timeRange').value !== 'custom');
}
function togglePostFilters() {
  $('k-post-filters').classList.toggle('hidden', !$('k-source-posts').checked);
}
$('k-timeRange').onchange = toggleCustomDates;
$('k-source-posts').onchange = togglePostFilters;
$('k-source-users').onchange = togglePostFilters;

const TABS = ['follow', 'unfollow', 'keyword', 'notify'];
function showTab(which) {
  const target = TABS.includes(which) ? which : 'follow';
  for (const t of TABS) {
    $(`tab-${t}`).classList.toggle('active', t === target);
    $(`panel-${t}`).classList.toggle('hidden', t !== target);
  }
}
for (const t of TABS) {
  $(`tab-${t}`).onclick = () => showTab(t);
}

async function activeXTab() {
  let tabs = await chrome.tabs.query({ active: true, currentWindow: true, url: ['https://x.com/*', 'https://twitter.com/*'] });
  if (!tabs.length) tabs = await chrome.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*'] });
  if (tabs.length) return tabs[0];
  return chrome.tabs.create({ url: 'https://x.com/home' });
}

// 等标签页加载完成（新开的页、刚跳转的页都需要）
async function waitForTabReady(tabId) {
  for (let i = 0; i < 20; i++) {
    try {
      const t = await chrome.tabs.get(tabId);
      if (t.status === 'complete') return;
    } catch { return; }
    await new Promise((r) => setTimeout(r, 500));
  }
}

// 发消息失败 = 页面里还没有插件脚本（刚更新/重装扩展后，已打开的标签页就是这样）：
// 先自动注入一次再重发；注入也失败才让用户刷新页面
async function sendToTab(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    await new Promise((r) => setTimeout(r, 400));
    return await chrome.tabs.sendMessage(tabId, msg);
  }
}

async function refreshAccount() {
  try {
    const tab = await activeXTab();
    await waitForTabReady(tab.id);
    const res = await sendToTab(tab.id, { type: 'FOLLOW_FREE_WHO_AM_I' });
    $('account').textContent = res && res.username ? `当前账号：@${res.username}` : '已打开 X，但还没识别到账号（页面加载完再试）';
  } catch {
    $('account').textContent = '正在打开 X…稍等页面加载后重开面板';
  }
}

function num(id, fallback, max = Infinity) {
  const v = parseInt($(id).value, 10);
  return Number.isFinite(v) && v > 0 ? Math.min(v, max) : fallback;
}
function nonNegInt(id, max = Infinity) {
  const v = parseInt($(id).value, 10);
  return Number.isFinite(v) && v >= 0 ? Math.min(v, max) : 0;
}

function readModeCfg(mode) {
  if (mode === 'follow') {
    return {
      scanLimit: num('f-scanLimit', 200, 500),
      maxActions: num('f-maxActions', 15, 100),
      maxPerWindow: 15,
      intervalSec: nonNegInt('f-interval', 600),
      onlyVerified: $('f-scope-verified').checked,
      scope: $('f-scope-verified').checked ? 'verified' : 'all',
    };
  }
  if (mode === 'keyword') {
    return {
      keyword: $('k-keyword').value.trim(),
      source: $('k-source-posts').checked ? 'posts' : 'users',
      sort: $('k-sort-top').checked ? 'top' : 'live',
      timeRange: $('k-timeRange').value,
      customSince: $('k-sinceDate').value,
      customUntil: $('k-untilDate').value,
      minFaves: nonNegInt('k-minFaves', 1000000),
      scanLimit: num('k-scanLimit', 200, 1000),
      maxActions: num('k-maxActions', 15, 100),
      maxPerWindow: 15,
      intervalSec: nonNegInt('k-interval', 600),
      onlyVerified: $('k-onlyVerified').checked,
    };
  }
  if (mode === 'notify') {
    return {
      scanLimit: num('n-scanLimit', 200, 2000),
      maxActions: num('n-maxActions', 200, 500),
      maxPerWindow: 15,
      intervalSec: nonNegInt('n-interval', 600),
    };
  }
  return {
    scanLimit: num('u-scanLimit', 200, 2000),
    maxActions: num('u-maxActions', 15, 200),
    maxPerWindow: 15,
    intervalSec: nonNegInt('u-interval', 600),
    skipTop: nonNegInt('u-skipTop', 500),
    includeNonFollowers: $('u-nonfollowers').checked,
    includeUnverified: $('u-unverified').checked,
    scanOnly: $('u-scanOnly').checked,
    whitelist: $('u-whitelist').value.split('\n').map((s) => s.trim()).filter(Boolean),
  };
}

async function start(mode) {
  const cfg = readModeCfg(mode);
  if (mode === 'keyword') {
    if (!cfg.keyword) {
      showToast('请先填写一个关键词或话题', 'error');
      $('k-keyword').focus();
      return;
    }
    if (cfg.source === 'posts' && cfg.timeRange === 'custom' && cfg.customSince && cfg.customUntil && cfg.customSince > cfg.customUntil) {
      showToast('开始日期不能晚于结束日期', 'error');
      return;
    }
  }
  if (mode === 'unfollow' && !cfg.includeNonFollowers && !cfg.includeUnverified && !cfg.scanOnly) {
    showToast('未回关、无蓝V 至少勾一个（或勾选只生成名单）', 'error');
    return;
  }
  const prev = (await chrome.storage.local.get('followFreeUiCfg')).followFreeUiCfg || {};
  // 按模式分命名空间持久化，避免不同模式的同名字段（如 scanLimit / onlyVerified）互相覆盖
  const nextUiCfg = { ...prev, lastTab: mode, [mode]: cfg };
  await chrome.storage.local.set({ followFreeUiCfg: nextUiCfg, followFreeStopSignal: 0 });
  const tab = await activeXTab();
  await waitForTabReady(tab.id);
  try {
    const res = await sendToTab(tab.id, { type: 'FOLLOW_FREE_START', mode, cfg });
    if (res && res.ok === false && res.reason === 'already_running') {
      showToast('当前已有任务正在运行，请先停止后再试', 'error');
    }
  } catch {
    showToast('脚本未注入，请按 F5 刷新 X 页面后再试', 'error');
  }
}

$('f-start').onclick = () => start('follow');
$('u-start').onclick = () => start('unfollow');
$('k-start').onclick = () => start('keyword');
$('n-start').onclick = () => start('notify');
$('stop').onclick = async () => {
  await chrome.storage.local.set({ followFreeStopSignal: Date.now() });
  showToast('已发送停止信号，正在停止任务…');
};

$('log-clear').onclick = async () => {
  const { followFreeProgress: p } = await chrome.storage.local.get('followFreeProgress');
  if (!p) return;
  await chrome.storage.local.set({ followFreeProgress: { ...p, log: [] } });
};

function csvEscape(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

$('u-export').onclick = async () => {
  const { followFreeProgress } = await chrome.storage.local.get('followFreeProgress');
  const rows = (followFreeProgress && followFreeProgress.candidates) || [];
  const list = (followFreeProgress && followFreeProgress.list) || [];
  if (!rows.length && !list.length) {
    showToast('暂无可导出的名单，请先执行一次取关扫描', 'error');
    return;
  }
  // 添加 UTF-8 BOM，避免 Windows Excel 直接打开中文乱码
  const body = '\uFEFF' + (rows.length
    ? 'username,reason\n' + rows.map((r) => `${csvEscape(r.u)},${csvEscape(r.r)}`).join('\n')
    : 'username\n' + list.map((u) => csvEscape(u)).join('\n'));
  const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `followfree-x-list-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  showToast(`已导出 ${rows.length || list.length} 条记录`, 'ok');
};

async function loadBlocklist() {
  const { followFreeBlocklist } = await chrome.storage.local.get('followFreeBlocklist');
  const map = followFreeBlocklist || {};
  const blocked = Object.keys(map).filter((k) => map[k] && map[k].blocked).sort();
  $('bl-list').value = blocked.join('\n');
  $('bl-count').textContent = `${blocked.length} 人`;
}

// 保存拉黑名单时保留尚未满次的历史计数，避免误清空未拉黑账号的累计记录
$('bl-save').onclick = async () => {
  const { followFreeBlocklist } = await chrome.storage.local.get('followFreeBlocklist');
  const old = followFreeBlocklist || {};
  const names = $('bl-list').value.split('\n').map((s) => s.trim().replace(/^@/, '').toLowerCase()).filter(Boolean);
  const next = {};
  for (const [k, v] of Object.entries(old)) {
    if (v && !v.blocked) next[k] = v;
  }
  for (const n of new Set(names)) {
    next[n] = old[n] ? { ...old[n], blocked: true } : { f: 5, u: 5, blocked: true, blockedAt: Date.now(), manual: true };
  }
  await chrome.storage.local.set({ followFreeBlocklist: next });
  await loadBlocklist();
  showToast('拉黑名单已保存', 'ok');
};

const REPO = 'lucaisgrowing/followfree-x';

function cmpVer(a, b) {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}

// 手动加载的本地扩展无法走商店静默升级：只联网查最新 Release，有新版就给下载页入口
async function checkUpdate() {
  const cur = chrome.runtime.getManifest().version;
  $('cur-version').textContent = 'v' + cur;
  $('upd-download').classList.add('hidden');
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const rel = await res.json();
    const latest = (rel.tag_name || '').replace(/^v/, '');
    if (!latest) throw new Error('no tag');
    if (cmpVer(latest, cur) > 0) {
      $('upd-status').textContent = `发现新版本 v${latest}`;
      const btn = $('upd-download');
      btn.textContent = `下载最新版 v${latest}`;
      btn.classList.remove('hidden');
      btn.onclick = () => chrome.tabs.create({ url: rel.html_url });
    } else {
      $('upd-status').textContent = '当前已是最新版本';
    }
  } catch {
    $('upd-status').textContent = '检查失败，稍后再试';
  }
}

$('upd-check').onclick = () => { $('upd-status').textContent = '正在检查更新…'; checkUpdate(); };
$('star-btn').onclick = () => chrome.tabs.create({ url: `https://github.com/${REPO}` });

let lastLogText = '';
function renderProgressData(p) {
  if (!p) return;
  $('st-checked').textContent = p.checked || 0;
  $('st-acted').textContent = p.acted || 0;
  $('st-skipped').textContent = p.skipped || 0;
  $('st-failed').textContent = p.failed || 0;

  const pill = $('st-phase');
  const phaseLabel = PHASE_LABELS[p.phase] || p.phase || '';
  pill.className = 'status-pill';
  if (p.running) {
    pill.textContent = `运行中·${phaseLabel}`;
    pill.classList.add('is-running');
  } else if (p.phase === 'done') {
    pill.textContent = '已完成';
    pill.classList.add('is-done');
  } else if (p.phase === 'error') {
    pill.textContent = '异常停止';
    pill.classList.add('is-error');
  } else {
    pill.textContent = '空闲';
  }

  // 运行时禁用开始按钮、启用停止按钮，避免重复启动
  for (const btn of document.querySelectorAll('.start-btn')) {
    btn.disabled = !!p.running;
  }
  $('stop').disabled = !p.running;

  const logEl = $('log');
  const nextLog = (p.log || []).join('\n');
  if (nextLog !== lastLogText) {
    const nearBottom = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 30;
    logEl.textContent = nextLog;
    lastLogText = nextLog;
    if (nearBottom) logEl.scrollTop = logEl.scrollHeight;
  }
}

async function renderProgress() {
  const { followFreeProgress: p } = await chrome.storage.local.get('followFreeProgress');
  renderProgressData(p);
}

function restoreUiCfg(c) {
  if (!c) return;
  if (c.lastTab) showTab(c.lastTab);

  // 兼容旧版平铺配置与新版分模式配置
  const f = c.follow || c;
  if (typeof f.scanLimit === 'number' && c.follow) $('f-scanLimit').value = f.scanLimit;
  if (typeof f.maxActions === 'number' && c.follow) $('f-maxActions').value = f.maxActions;
  if (typeof f.intervalSec === 'number' && c.follow) $('f-interval').value = f.intervalSec;
  if (f.scope) {
    $('f-scope-verified').checked = f.scope === 'verified';
    $('f-scope-all').checked = f.scope !== 'verified';
  }

  const u = c.unfollow || c;
  if (typeof u.scanLimit === 'number' && c.unfollow) $('u-scanLimit').value = u.scanLimit;
  if (typeof u.maxActions === 'number' && c.unfollow) $('u-maxActions').value = u.maxActions;
  if (typeof u.intervalSec === 'number' && c.unfollow) $('u-interval').value = u.intervalSec;
  if (typeof u.skipTop === 'number') $('u-skipTop').value = u.skipTop;
  if (typeof u.includeNonFollowers === 'boolean') $('u-nonfollowers').checked = u.includeNonFollowers;
  if (typeof u.includeUnverified === 'boolean') $('u-unverified').checked = u.includeUnverified;
  if (typeof u.scanOnly === 'boolean') $('u-scanOnly').checked = u.scanOnly;
  if (Array.isArray(u.whitelist)) $('u-whitelist').value = u.whitelist.join('\n');

  const k = c.keyword || c;
  if (k.keyword) $('k-keyword').value = k.keyword;
  if (k.source) {
    $('k-source-posts').checked = k.source === 'posts';
    $('k-source-users').checked = k.source !== 'posts';
  }
  if (k.sort) {
    $('k-sort-top').checked = k.sort === 'top';
    $('k-sort-live').checked = k.sort !== 'top';
  }
  if (k.timeRange) $('k-timeRange').value = k.timeRange;
  if (k.customSince) $('k-sinceDate').value = k.customSince;
  if (k.customUntil) $('k-untilDate').value = k.customUntil;
  if (typeof k.minFaves === 'number') $('k-minFaves').value = k.minFaves;
  if (typeof k.scanLimit === 'number' && c.keyword) $('k-scanLimit').value = k.scanLimit;
  if (typeof k.maxActions === 'number' && c.keyword) $('k-maxActions').value = k.maxActions;
  if (typeof k.intervalSec === 'number' && c.keyword) $('k-interval').value = k.intervalSec;
  if (c.keyword && typeof k.onlyVerified === 'boolean') $('k-onlyVerified').checked = k.onlyVerified;
  else if (!c.keyword && c.mode === 'keyword' && typeof c.onlyVerified === 'boolean') $('k-onlyVerified').checked = c.onlyVerified;

  const n = c.notify;
  if (n) {
    if (typeof n.scanLimit === 'number') $('n-scanLimit').value = n.scanLimit;
    if (typeof n.maxActions === 'number') $('n-maxActions').value = n.maxActions;
    if (typeof n.intervalSec === 'number') $('n-interval').value = n.intervalSec;
  }

  toggleCustomDates();
  togglePostFilters();
}

// 实时监听 storage 变更，替代盲目定时轮询
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.followFreeProgress) renderProgressData(changes.followFreeProgress.newValue);
  if (changes.followFreeBlocklist) loadBlocklist();
});

(async () => {
  const ver = chrome.runtime.getManifest().version;
  $('hero-version').textContent = 'v' + ver;
  $('footer-version').textContent = 'v' + ver;
  const { followFreeUiCfg: c } = await chrome.storage.local.get('followFreeUiCfg');
  restoreUiCfg(c);
  refreshAccount();
  renderProgress();
  loadBlocklist();
  checkUpdate();
})();
