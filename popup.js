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

const TABS = ['follow', 'unfollow', 'audit', 'keyword', 'notify'];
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
    if (res && res.username) {
      $('account').textContent = `当前账号：@${res.username}`;
      $('manual-acct-row').classList.add('hidden');
    } else if (res && res.loggedIn === false) {
      $('account').textContent = '当前 X 页面未登录，请先登录 x.com';
      $('manual-acct-row').classList.add('hidden');
    } else {
      $('account').textContent = '未自动识别到账号，可点此重试或下方手动填：';
      $('manual-acct-row').classList.remove('hidden');
    }
    // 自愈：若页面脚本实际未运行任务，但本地残留了上次中断的 running:true，自动解锁按钮
    if (res && res.running === false) {
      const { followFreeProgress: p } = await chrome.storage.local.get('followFreeProgress');
      const isRecentRedirect = p && p.phase === 'redirecting' && p.updatedAt && (Date.now() - p.updatedAt < 15000);
      if (p && p.running && !isRecentRedirect) {
        const fixed = { ...p, running: false, phase: p.phase === 'starting' || p.phase === 'redirecting' ? 'done' : p.phase };
        await chrome.storage.local.set({ followFreeProgress: fixed });
        renderProgressData(fixed);
      }
    }
  } catch {
    $('account').textContent = '请先刷新 X 页面（F5），再点此重试';
  }
}
$('account').style.cursor = 'pointer';
$('account').title = '点击重新识别当前账号';
$('account').onclick = () => {
  $('account').textContent = '正在识别账号…';
  refreshAccount();
};
$('manual-acct-save').onclick = async () => {
  const raw = $('manual-acct-input').value.trim().replace(/^@/, '');
  if (!/^[A-Za-z0-9_]{1,15}$/.test(raw)) {
    showToast('请输入有效的 X 用户名（字母/数字/下划线）', 'error');
    return;
  }
  await chrome.storage.local.set({
    followFreeKnownUser: { username: raw, userId: '', manual: true, updatedAt: Date.now() },
  });
  $('account').textContent = `当前账号：@${raw}`;
  $('manual-acct-row').classList.add('hidden');
  showToast(`已设置当前账号为 @${raw}`, 'ok');
};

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
      scanLimit: nonNegInt('f-scanLimit', 100000),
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
      scanLimit: nonNegInt('k-scanLimit', 100000),
      maxActions: num('k-maxActions', 15, 100),
      maxPerWindow: 15,
      intervalSec: nonNegInt('k-interval', 600),
      onlyVerified: $('k-onlyVerified').checked,
    };
  }
  if (mode === 'notify') {
    return {
      scanLimit: nonNegInt('n-scanLimit', 100000),
      maxActions: num('n-maxActions', 200, 500),
      maxPerWindow: 15,
      intervalSec: nonNegInt('n-interval', 600),
    };
  }
  return {
    scanLimit: nonNegInt('u-scanLimit', 100000),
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
  // 兜底：若原任务标签页已关闭导致无法响应，1.5 秒后自动复位状态防止按钮永久锁死
  setTimeout(async () => {
    const { followFreeProgress: p } = await chrome.storage.local.get('followFreeProgress');
    if (p && p.running) {
      const fixed = { ...p, running: false, phase: 'done' };
      await chrome.storage.local.set({ followFreeProgress: fixed });
      renderProgressData(fixed);
    }
  }, 1500);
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
  isTaskRunning = !!p.running;
  for (const btn of document.querySelectorAll('.start-btn')) {
    btn.disabled = isTaskRunning;
  }
  $('stop').disabled = !isTaskRunning;
  updateAuditBatchBar();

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

  const a = c.audit;
  if (a) {
    if (typeof a.scanLimit === 'number') $('a-scanLimit').value = a.scanLimit;
    if (typeof a.onlyVerified === 'boolean') $('a-onlyVerified').checked = a.onlyVerified;
    if (a.subTab === 'unfollowed' || a.subTab === 'nonfollowers') auditSubTab = a.subTab;
  }

  toggleCustomDates();
  togglePostFilters();
}

// ============================================================
// 掉粉检测 / 未回关可视化关系审计面板
// ============================================================
let isTaskRunning = false;
let auditSubTab = 'nonfollowers'; // 'unfollowed' | 'nonfollowers'
let auditData = null;
const auditSelected = new Set(); // lowercase usernames

const VERIFIED_SVG = '<svg class="audit-v-icon" viewBox="0 0 22 22" aria-label="已认证"><path fill="#1d9bf0" d="M20.396 11c-.018-.646-.215-1.275-.57-1.816-.354-.54-.852-.972-1.438-1.246.223-.607.27-1.264.14-1.897-.131-.634-.437-1.218-.882-1.687-.47-.445-1.053-.75-1.687-.882-.633-.13-1.29-.083-1.897.14-.273-.587-.704-1.086-1.245-1.44S11.647 1.62 11 1.604c-.646.017-1.273.213-1.813.568s-.969.854-1.24 1.44c-.608-.223-1.267-.272-1.902-.14-.635.13-1.22.436-1.69.882-.445.47-.749 1.055-.878 1.688-.13.633-.08 1.29.144 1.896-.587.274-1.087.705-1.443 1.245-.356.54-.555 1.17-.574 1.817.02.647.218 1.276.574 1.817.356.54.856.972 1.443 1.245-.224.606-.274 1.263-.144 1.896.13.634.433 1.218.877 1.688.47.443 1.054.747 1.687.878.633.132 1.29.084 1.897-.136.274.586.705 1.084 1.246 1.439.54.354 1.17.551 1.816.569.647-.016 1.276-.213 1.817-.567s.972-.854 1.245-1.44c.604.239 1.266.296 1.903.164.636-.132 1.22-.447 1.68-.907.46-.46.776-1.044.908-1.681s.075-1.299-.165-1.903c.586-.274 1.084-.705 1.439-1.246.354-.54.551-1.17.569-1.816zM9.662 14.85l-3.429-3.428 1.293-1.302 2.072 2.072 4.4-4.794 1.347 1.246z"/></svg>';

function formatTime(ts) {
  if (!ts) return '未扫描';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `上次扫描：${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getAuditBuckets() {
  const d = auditData || {};
  const ignoredSet = new Set((d.ignored || []).map((x) => x.toLowerCase()));
  const unfollowedAll = (d.unfollowedMe || []).filter((u) => !ignoredSet.has(u.username.toLowerCase()));
  const nonFollowersAll = (d.nonFollowers || []).filter((u) => !ignoredSet.has(u.username.toLowerCase()));
  return { unfollowedAll, nonFollowersAll, ignoredSet };
}

function getAuditVisibleItems() {
  const { unfollowedAll, nonFollowersAll } = getAuditBuckets();
  const base = auditSubTab === 'unfollowed' ? unfollowedAll : nonFollowersAll;
  const onlyV = $('a-onlyVerified').checked;
  const kw = $('a-search').value.trim().toLowerCase();
  return base.filter((u) => {
    if (onlyV && !u.verified) return false;
    if (kw) {
      const hay = `${u.name || ''} @${u.username || ''}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}

function updateAuditBatchBar() {
  const visible = getAuditVisibleItems();
  const visibleKeys = new Set(visible.map((u) => u.username.toLowerCase()));
  // 移除已不在当前视图里的选中项
  for (const k of [...auditSelected]) {
    if (!visibleKeys.has(k)) auditSelected.delete(k);
  }
  const bar = $('a-batch-bar');
  if (!visible.length) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  $('a-sel-cnt').textContent = auditSelected.size;
  $('a-select-all').checked = visible.length > 0 && auditSelected.size === visible.length;
  $('a-batch-ignore').disabled = auditSelected.size === 0;
  $('a-batch-unfollow').disabled = isTaskRunning || auditSelected.size === 0;
}

async function saveAuditUiPrefs() {
  const prev = (await chrome.storage.local.get('followFreeUiCfg')).followFreeUiCfg || {};
  const auditCfg = {
    scanLimit: nonNegInt('a-scanLimit', 100000),
    onlyVerified: $('a-onlyVerified').checked,
    subTab: auditSubTab,
  };
  await chrome.storage.local.set({ followFreeUiCfg: { ...prev, audit: auditCfg } });
}

async function ignoreAuditUsers(usernames) {
  const { followFreeAuditData } = await chrome.storage.local.get('followFreeAuditData');
  const d = followFreeAuditData || { nonFollowers: [], unfollowedMe: [], knownFollowers: {}, ignored: [] };
  const set = new Set((d.ignored || []).map((x) => x.toLowerCase()));
  for (const u of usernames) {
    const k = (u || '').toLowerCase();
    if (k) {
      set.add(k);
      auditSelected.delete(k);
    }
  }
  const next = { ...d, ignored: [...set] };
  auditData = next;
  await chrome.storage.local.set({ followFreeAuditData: next });
  renderAuditPanel();
  showToast(usernames.length === 1 ? `已忽略 @${usernames[0]}` : `已忽略 ${usernames.length} 个账号`, 'ok');
}

async function unfollowSingleAuditUser(rec, btnEl) {
  btnEl.disabled = true;
  const origText = btnEl.textContent;
  btnEl.textContent = '…';
  try {
    const tab = await activeXTab();
    await waitForTabReady(tab.id);
    const res = await sendToTab(tab.id, {
      type: 'FOLLOW_FREE_UNFOLLOW_ONE',
      target: { userId: rec.userId, username: rec.username },
    });
    if (res && res.ok) {
      auditSelected.delete(rec.username.toLowerCase());
      showToast(`已取关 @${rec.username}`, 'ok');
    } else {
      btnEl.disabled = false;
      btnEl.textContent = origText;
      showToast(`取关失败：${(res && res.message) || '未知错误'}`, 'error');
    }
  } catch {
    btnEl.disabled = false;
    btnEl.textContent = origText;
    showToast('脚本未注入，请刷新 X 页面后再试', 'error');
  }
}

function renderAuditPanel() {
  const { unfollowedAll, nonFollowersAll, ignoredSet } = getAuditBuckets();
  const onlyV = $('a-onlyVerified').checked;

  const unfVerified = unfollowedAll.filter((u) => u.verified).length;
  const nonVerified = nonFollowersAll.filter((u) => u.verified).length;

  $('a-sub-unfollowed').classList.toggle('active', auditSubTab === 'unfollowed');
  $('a-sub-nonfollowers').classList.toggle('active', auditSubTab === 'nonfollowers');
  $('a-cnt-unfollowed').textContent = onlyV ? unfVerified : unfollowedAll.length;
  $('a-cnt-nonfollowers').textContent = onlyV ? nonVerified : nonFollowersAll.length;

  $('a-updated').textContent = formatTime(auditData && auditData.updatedAt);
  const ignWrap = $('a-ignored-wrap');
  if (ignoredSet.size > 0) {
    ignWrap.classList.remove('hidden');
    $('a-ignored-cnt').textContent = ignoredSet.size;
  } else {
    ignWrap.classList.add('hidden');
  }

  const summary = $('a-summary');
  if (!auditData || !auditData.updatedAt) {
    summary.textContent = '尚未扫描。点击下方「扫描 / 刷新名单」即可分析你关注了但未回关的账号；首次扫描后会建立快照基准，下次再扫可自动检出「取关了我」的账号。结果已保存在本地，不用每次都重新扫描。';
  } else if (auditSubTab === 'nonfollowers') {
    const modeHint = onlyV
      ? '当前只显示蓝V，取消勾选“仅蓝V”可看全部。'
      : '当前显示全部，勾选“仅蓝V”可只看蓝V。';
    summary.textContent = `你关注了、但目前没有关注你的账号（包括从来没回关的）：共 ${nonFollowersAll.length} 个，其中蓝V ${nonVerified} 个。${modeHint}结果已保存，打开面板就能看，不用每次都重新扫描。`;
  } else {
    const modeHint = onlyV
      ? '当前只显示蓝V，取消勾选“仅蓝V”可看全部。'
      : '当前显示全部，勾选“仅蓝V”可只看蓝V。';
    summary.textContent = unfollowedAll.length
      ? `上次扫描时关注了你、本次发现已取关你的账号：共 ${unfollowedAll.length} 个，其中蓝V ${unfVerified} 个。${modeHint}结果已保存，打开面板就能看。`
      : '暂未检测到取关了你的账号。每次点击「扫描 / 刷新名单」时，会自动对比上次保存的互关快照，揪出悄悄取关你的人。';
  }

  const listEl = $('a-list');
  const visible = getAuditVisibleItems();
  listEl.textContent = '';

  if (!visible.length) {
    const empty = document.createElement('div');
    empty.className = 'audit-empty';
    empty.textContent = !auditData || !auditData.updatedAt
      ? '点击上方「扫描 / 刷新名单」开始检测'
      : (auditSubTab === 'unfollowed' ? '目前没有取关了你的账号' : '没有符合当前筛选条件的账号');
    listEl.appendChild(empty);
    updateAuditBatchBar();
    return;
  }

  const frag = document.createDocumentFragment();
  for (const rec of visible) {
    const key = rec.username.toLowerCase();
    const row = document.createElement('div');
    row.className = 'audit-item';

    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.className = 'audit-item-chk';
    chk.checked = auditSelected.has(key);
    chk.onchange = () => {
      if (chk.checked) auditSelected.add(key);
      else auditSelected.delete(key);
      updateAuditBatchBar();
    };
    row.appendChild(chk);

    const avWrap = document.createElement('div');
    avWrap.className = 'audit-avatar-wrap';
    const initial = ((rec.name || rec.username || '?')[0] || '?').toUpperCase();
    if (rec.avatar) {
      const img = document.createElement('img');
      img.src = rec.avatar;
      img.alt = rec.username;
      img.loading = 'lazy';
      img.onerror = () => { img.remove(); avWrap.textContent = initial; };
      avWrap.appendChild(img);
    } else {
      avWrap.textContent = initial;
    }
    row.appendChild(avWrap);

    const info = document.createElement('div');
    info.className = 'audit-info';

    const nameRow = document.createElement('div');
    nameRow.className = 'audit-name-row';
    const nameEl = document.createElement('span');
    nameEl.className = 'audit-name';
    nameEl.textContent = rec.name || rec.username;
    nameRow.appendChild(nameEl);
    if (rec.verified) {
      const vSpan = document.createElement('span');
      vSpan.innerHTML = VERIFIED_SVG;
      nameRow.appendChild(vSpan.firstChild);
    }
    info.appendChild(nameRow);

    const handle = document.createElement('a');
    handle.className = 'audit-handle';
    handle.href = `https://x.com/${encodeURIComponent(rec.username)}`;
    handle.textContent = `@${rec.username}`;
    handle.onclick = (e) => {
      e.preventDefault();
      chrome.tabs.create({ url: `https://x.com/${encodeURIComponent(rec.username)}` });
    };
    info.appendChild(handle);

    if (rec.detectedAt && auditSubTab === 'unfollowed') {
      const sub = document.createElement('div');
      sub.className = 'audit-submeta';
      const dt = new Date(rec.detectedAt);
      sub.textContent = `检出于 ${dt.getMonth() + 1}/${dt.getDate()} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      info.appendChild(sub);
    }
    row.appendChild(info);

    const actions = document.createElement('div');
    actions.className = 'audit-actions';

    const btnUnf = document.createElement('button');
    btnUnf.type = 'button';
    btnUnf.className = 'pill-btn pill-unfollow';
    btnUnf.textContent = '取关';
    btnUnf.onclick = () => unfollowSingleAuditUser(rec, btnUnf);

    const btnIgn = document.createElement('button');
    btnIgn.type = 'button';
    btnIgn.className = 'pill-btn pill-ignore';
    btnIgn.textContent = '忽略';
    btnIgn.onclick = () => ignoreAuditUsers([rec.username]);

    actions.appendChild(btnUnf);
    actions.appendChild(btnIgn);
    row.appendChild(actions);

    frag.appendChild(row);
  }
  listEl.appendChild(frag);
  updateAuditBatchBar();
}

async function loadAuditData() {
  const { followFreeAuditData } = await chrome.storage.local.get('followFreeAuditData');
  auditData = followFreeAuditData || null;
  renderAuditPanel();
}

$('a-sub-unfollowed').onclick = () => {
  auditSubTab = 'unfollowed';
  auditSelected.clear();
  renderAuditPanel();
  saveAuditUiPrefs();
};
$('a-sub-nonfollowers').onclick = () => {
  auditSubTab = 'nonfollowers';
  auditSelected.clear();
  renderAuditPanel();
  saveAuditUiPrefs();
};
$('a-onlyVerified').onchange = () => {
  renderAuditPanel();
  saveAuditUiPrefs();
};
$('a-search').oninput = () => renderAuditPanel();

$('a-select-all').onchange = () => {
  const visible = getAuditVisibleItems();
  if ($('a-select-all').checked) {
    for (const u of visible) auditSelected.add(u.username.toLowerCase());
  } else {
    auditSelected.clear();
  }
  renderAuditPanel();
};

$('a-batch-ignore').onclick = () => {
  if (!auditSelected.size) return;
  ignoreAuditUsers([...auditSelected]);
};

$('a-batch-unfollow').onclick = async () => {
  if (!auditSelected.size) return;
  const visible = getAuditVisibleItems();
  const targets = visible
    .filter((u) => auditSelected.has(u.username.toLowerCase()))
    .map((u) => ({ username: u.username, userId: u.userId }));
  if (!targets.length) return;
  const prev = (await chrome.storage.local.get('followFreeUiCfg')).followFreeUiCfg || {};
  await chrome.storage.local.set({ followFreeUiCfg: { ...prev, lastTab: 'audit' }, followFreeStopSignal: 0 });
  const tab = await activeXTab();
  await waitForTabReady(tab.id);
  try {
    const res = await sendToTab(tab.id, {
      type: 'FOLLOW_FREE_START',
      mode: 'audit_unfollow',
      cfg: { targets, maxPerWindow: 15, intervalSec: 0 },
    });
    if (res && res.ok === false && res.reason === 'already_running') {
      showToast('当前已有任务正在运行，请先停止后再试', 'error');
    } else {
      auditSelected.clear();
      renderAuditPanel();
      showToast(`已启动批量安全取关（${targets.length} 人）`, 'ok');
    }
  } catch {
    showToast('脚本未注入，请按 F5 刷新 X 页面后再试', 'error');
  }
};

$('a-scan').onclick = async () => {
  const cfg = { scanLimit: nonNegInt('a-scanLimit', 100000) };
  await saveAuditUiPrefs();
  const prev = (await chrome.storage.local.get('followFreeUiCfg')).followFreeUiCfg || {};
  await chrome.storage.local.set({ followFreeUiCfg: { ...prev, lastTab: 'audit' }, followFreeStopSignal: 0 });
  const tab = await activeXTab();
  await waitForTabReady(tab.id);
  try {
    const res = await sendToTab(tab.id, { type: 'FOLLOW_FREE_START', mode: 'audit', cfg });
    if (res && res.ok === false && res.reason === 'already_running') {
      showToast('当前已有任务正在运行，请先停止后再试', 'error');
    }
  } catch {
    showToast('脚本未注入，请按 F5 刷新 X 页面后再试', 'error');
  }
};

$('a-ignored-reset').onclick = async () => {
  if (!auditData) return;
  const next = { ...auditData, ignored: [] };
  auditData = next;
  await chrome.storage.local.set({ followFreeAuditData: next });
  renderAuditPanel();
  showToast('已恢复全部被忽略账号', 'ok');
};

// 实时监听 storage 变更，替代盲目定时轮询
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.followFreeProgress) renderProgressData(changes.followFreeProgress.newValue);
  if (changes.followFreeBlocklist) loadBlocklist();
  if (changes.followFreeAuditData) {
    auditData = changes.followFreeAuditData.newValue || null;
    renderAuditPanel();
  }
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
  loadAuditData();
  checkUpdate();
})();
