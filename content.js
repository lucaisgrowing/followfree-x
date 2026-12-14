(() => {
  if (globalThis.__followFreeLoaded) return;
  globalThis.__followFreeLoaded = true;

  // X 网页端公开 Bearer（所有网页访客共用，非任何人的私钥）
  const X_WEB_BEARER = 'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
  const RECENT_UNFOLLOW_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const RATE_WINDOW_MS = 15 * 60 * 1000;
  const BLOCK_THRESHOLD = 5;

  const RESERVED_PATHS = new Set([
    'home', 'explore', 'notifications', 'messages', 'search', 'settings', 'i', 'compose',
    'bookmarks', 'lists', 'tos', 'privacy', 'jobs', 'communities', 'premium', 'grok',
    'money', 'chat', 'calls', 'history', 'articles', 'logout', 'login', 'signup',
  ]);
  const PROFILE_ARIA_LABELS = new Set([
    'profile', '个人资料', '個人資料', 'プロフィール', '프로필', 'perfil', 'profil', 'профиль',
  ]);
  const FOLLOW_YOU_LABELS = new Set([
    'follows you', '关注你', '关注了你', '關注你', '關注了你', '跟隨你',
    'te sigue', 'se abona a ti', 'vous suit', 'folgt dir', 'segue você',
    'フォローされています', '나를 팔로우합니다', 'читает вас',
  ]);
  const FOLLOWING_BTN_TEXTS = new Set([
    'following', 'unfollow', 'pending', '正在关注', '取消关注', '正在關注', '取消關注',
    '跟隨中', 'フォロー中', 'フォロー解除', '팔로잉', '언팔로우', 'siguiendo', 'abonné',
  ]);
  const FOLLOW_BTN_TEXTS = new Set([
    'follow', 'follow back', '关注', '回关', '關注', '回關', '跟隨',
    'フォロー', 'フォローバック', '팔로우', '맞팔로우', 'seguir', 'suivre',
  ]);

  const S = {
    running: false,
    stopRequested: false,
    stopSignalSeen: 0,
    notifWarned: false,
    blocklist: {},
    cachedUsername: '',
    cachedUserId: '',
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const cookie = (name) => (document.cookie.split(';').map((x) => x.trim()).find((x) => x.startsWith(name + '=')) || '').slice(name.length + 1);

  // 实时监听停止信号与拉黑名单变更，避免长等待时点停止延迟，也避免覆盖面板刚保存的拉黑名单
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.followFreeStopSignal) {
      const val = changes.followFreeStopSignal.newValue;
      if (val && val !== S.stopSignalSeen) {
        S.stopSignalSeen = val;
        S.stopRequested = true;
      }
    }
    if (changes.followFreeBlocklist) {
      S.blocklist = changes.followFreeBlocklist.newValue || {};
    }
  });

  function myUserId() {
    try {
      const twid = decodeURIComponent(cookie('twid') || '');
      const m = twid.match(/u=(\d+)/);
      return m ? m[1] : '';
    } catch { return ''; }
  }
  function isValidHandle(u) {
    return typeof u === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(u) && !RESERVED_PATHS.has(u.toLowerCase());
  }

  function extractFromComposer() {
    // 首页发帖框左边的头像链接就是当前登录用户的 /<username>
    const textarea = document.querySelector('[data-testid="tweetTextarea_0"], [data-testid="tweetTextarea_0RichTextInputContainer"]');
    if (!textarea) return '';
    let node = textarea.parentElement;
    for (let depth = 0; depth < 12 && node && node !== document.body; depth += 1) {
      const av = node.querySelector('[data-testid^="UserAvatar-Container-"]');
      if (av) {
        const u = (av.getAttribute('data-testid') || '').slice('UserAvatar-Container-'.length);
        if (isValidHandle(u)) return u;
      }
      const link = node.querySelector('a[href^="/"][role="link"]');
      if (link) {
        const href = link.getAttribute('href') || '';
        const m = href.match(/^\/([A-Za-z0-9_]{1,15})$/);
        if (m && isValidHandle(m[1])) return m[1];
      }
      node = node.parentElement;
    }
    return '';
  }

  function extractFromInitialState(uid) {
    if (!uid) return '';
    try {
      const escapedUid = uid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re1 = new RegExp(`"id_str"\\s*:\\s*"${escapedUid}"[^{}]{0,600}"screen_name"\\s*:\\s*"([A-Za-z0-9_]{1,15})"`);
      const re2 = new RegExp(`"screen_name"\\s*:\\s*"([A-Za-z0-9_]{1,15})"[^{}]{0,600}"id_str"\\s*:\\s*"${escapedUid}"`);
      for (const s of document.scripts) {
        const txt = s.textContent || '';
        if (!txt.includes(uid) || !txt.includes('screen_name')) continue;
        const m = txt.match(re1) || txt.match(re2);
        if (m && isValidHandle(m[1])) return m[1];
      }
    } catch { /* ignore */ }
    return '';
  }

  function myUsername() {
    const uid = myUserId();
    if (S.cachedUsername && (!uid || !S.cachedUserId || S.cachedUserId === uid)) return S.cachedUsername;
    const link = document.querySelector('[data-testid="AppTabBar_Profile_Link"]');
    const href = link && link.getAttribute('href');
    if (href && /^\/[A-Za-z0-9_]{1,15}$/.test(href) && isValidHandle(href.slice(1))) {
      S.cachedUsername = href.slice(1);
      S.cachedUserId = uid;
      return S.cachedUsername;
    }
    // 适配新版 𝕏：移除 data-testid 后，左侧导航栏仍保留 <a href="/<handle>" aria-label="Profile">
    const navLinks = document.querySelectorAll('header a[href^="/"], nav a[href^="/"]');
    let navFallback = '';
    for (const a of navLinks) {
      const h = a.getAttribute('href') || '';
      const mh = h.match(/^\/([A-Za-z0-9_]{1,15})$/);
      if (!mh || !isValidHandle(mh[1])) continue;
      const aria = (a.getAttribute('aria-label') || '').trim().toLowerCase();
      if (PROFILE_ARIA_LABELS.has(aria)) {
        S.cachedUsername = mh[1];
        S.cachedUserId = uid;
        return S.cachedUsername;
      }
      if (!navFallback) navFallback = mh[1];
    }
    if (navFallback) {
      S.cachedUsername = navFallback;
      S.cachedUserId = uid;
      return S.cachedUsername;
    }
    const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    if (switcher) {
      const m = (switcher.textContent || '').match(/@([A-Za-z0-9_]{1,15})/);
      if (m && isValidHandle(m[1])) {
        S.cachedUsername = m[1];
        S.cachedUserId = uid;
        return S.cachedUsername;
      }
    }
    const navAvatar = document.querySelector('header [data-testid^="UserAvatar-Container-"], nav [data-testid^="UserAvatar-Container-"]');
    if (navAvatar) {
      const u = (navAvatar.getAttribute('data-testid') || '').slice('UserAvatar-Container-'.length);
      if (isValidHandle(u)) {
        S.cachedUsername = u;
        S.cachedUserId = uid;
        return S.cachedUsername;
      }
    }
    const fromComposer = extractFromComposer();
    if (fromComposer) {
      S.cachedUsername = fromComposer;
      S.cachedUserId = uid;
      return S.cachedUsername;
    }
    const fromScript = extractFromInitialState(uid);
    if (fromScript) {
      S.cachedUsername = fromScript;
      S.cachedUserId = uid;
      return S.cachedUsername;
    }
    const m = location.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/(verified_followers|followers|following)/);
    if (m && isValidHandle(m[1])) return m[1];
    return '';
  }

  async function saveKnownUsername(username) {
    if (!isValidHandle(username)) return;
    const uid = myUserId();
    S.cachedUsername = username;
    S.cachedUserId = uid;
    await storeSet({ followFreeKnownUser: { username, userId: uid, updatedAt: Date.now() } });
  }

  // 多端点 API 兜底获取当前登录用户名，完全不依赖页面 DOM 结构
  async function fetchMyUsernameFromApi() {
    if (!cookie('ct0')) return '';
    const uid = myUserId();
    const endpoints = [
      'account/settings.json',
      'account/verify_credentials.json',
      ...(uid ? [`users/show.json?user_id=${encodeURIComponent(uid)}`] : []),
    ];
    for (const ep of endpoints) {
      try {
        const res = await xFetch(ep);
        if (!res.ok) continue;
        const data = await res.json();
        const name = data && typeof data.screen_name === 'string' ? data.screen_name : '';
        if (isValidHandle(name)) {
          await saveKnownUsername(name);
          return name;
        }
      } catch { /* try next */ }
    }
    return '';
  }

  async function resolveMyUsername() {
    const domName = myUsername();
    if (domName) {
      await saveKnownUsername(domName);
      return domName;
    }
    const apiName = await fetchMyUsernameFromApi();
    if (apiName) return apiName;
    // 读取本地缓存（若 userId 一致，或用户手动填过）
    const { followFreeKnownUser } = await storeGet('followFreeKnownUser');
    const uid = myUserId();
    if (followFreeKnownUser && isValidHandle(followFreeKnownUser.username)) {
      if (followFreeKnownUser.manual || !uid || !followFreeKnownUser.userId || followFreeKnownUser.userId === uid) {
        S.cachedUsername = followFreeKnownUser.username;
        S.cachedUserId = uid;
        return S.cachedUsername;
      }
    }
    return '';
  }

  async function waitForMyUsername(timeoutMs = 8000) {
    const first = await resolveMyUsername();
    if (first) return first;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const me = myUsername();
      if (me) {
        await saveKnownUsername(me);
        return me;
      }
      if (await checkStop()) return '';
      await sleep(500);
    }
    return resolveMyUsername();
  }

  async function storeGet(keys) { return chrome.storage.local.get(keys); }
  async function storeSet(obj) { return chrome.storage.local.set(obj); }

  let progress = null;
  async function setProgress(patch) {
    progress = { ...(progress || {}), ...patch, updatedAt: Date.now() };
    await storeSet({ followFreeProgress: progress });
  }
  async function logLine(text) {
    const log = [...((progress && progress.log) || []), `[${new Date().toLocaleTimeString()}] ${text}`].slice(-80);
    await setProgress({ log });
  }

  async function checkStop() {
    if (S.stopRequested) return true;
    const { followFreeStopSignal } = await storeGet('followFreeStopSignal');
    if (followFreeStopSignal && followFreeStopSignal !== S.stopSignalSeen) {
      S.stopSignalSeen = followFreeStopSignal;
      S.stopRequested = true;
      return true;
    }
    return false;
  }

  // 可中断休眠：每 300ms 检查一次停止信号，点“停止任务”立即响应
  async function interruptibleSleep(ms) {
    let remaining = Math.max(0, ms);
    while (remaining > 0) {
      if (S.stopRequested) return false;
      const chunk = Math.min(remaining, 300);
      await sleep(chunk);
      remaining -= chunk;
    }
    return !S.stopRequested;
  }

  // 清理超过 30 天的取关记录，防止本地存储无限增长
  function pruneRecentUnfollows(map) {
    const now = Date.now();
    const out = {};
    for (const [k, ts] of Object.entries(map || {})) {
      if (typeof ts === 'number' && now - ts < RECENT_UNFOLLOW_TTL_MS) out[k] = ts;
    }
    return out;
  }

  // 网络层失败（Failed to fetch 这类浏览器网络错误）自动重试 3 次再交出去
  async function xFetch(path, options = {}) {
    const ct0 = cookie('ct0');
    if (!ct0) {
      throw new Error('未检测到登录凭证（ct0），请确认已登录 X 并刷新页面');
    }
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (S.stopRequested) throw new Error('任务已手动停止');
      try {
        const headers = {
          authorization: 'Bearer ' + X_WEB_BEARER,
          'x-csrf-token': ct0,
          'x-twitter-auth-type': 'OAuth2Session',
          'x-twitter-active-user': 'yes',
          ...(options.method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
          ...(options.headers || {}),
        };
        return await fetch(`${location.origin}/i/api/1.1/${path}`, {
          credentials: 'include',
          ...options,
          headers,
        });
      } catch (e) {
        lastErr = e;
        if (attempt < 2) {
          const ok = await interruptibleSleep(2000 * (attempt + 1));
          if (!ok) throw new Error('任务已手动停止');
        }
      }
    }
    throw lastErr;
  }

  async function parseXResponse(res) {
    let data = null;
    try { data = await res.json(); } catch { /* empty */ }
    if (res.ok) return { ok: true, data };
    const errs = (data && data.errors) || [];
    const code = errs[0] && errs[0].code;
    const rateLimited = res.status === 429 || code === 88 || code === 185 || code === 344;
    return { ok: false, status: res.status, code, message: (errs[0] && errs[0].message) || `HTTP ${res.status}`, rateLimited };
  }

  async function friendshipsCreate(target) {
    const body = new URLSearchParams({ follow: 'true' });
    if (target.userId) body.set('user_id', target.userId);
    else body.set('screen_name', target.username);
    try {
      const res = await xFetch('friendships/create.json', { method: 'POST', body });
      return parseXResponse(res);
    } catch (e) {
      return { ok: false, message: '网络请求失败（已重试 3 次）：' + (e && e.message ? e.message : String(e)), rateLimited: false };
    }
  }

  async function friendshipsDestroy(target) {
    const body = new URLSearchParams();
    if (typeof target === 'string') body.set('user_id', target);
    else if (target && target.userId) body.set('user_id', target.userId);
    else if (target && target.username) body.set('screen_name', target.username);
    try {
      const res = await xFetch('friendships/destroy.json', { method: 'POST', body });
      return parseXResponse(res);
    } catch (e) {
      return { ok: false, message: '网络请求失败（已重试 3 次）：' + (e && e.message ? e.message : String(e)), rateLimited: false };
    }
  }

  async function friendshipsShow(sourceId, targetId) {
    let res;
    try {
      res = await xFetch(`friendships/show.json?source_id=${encodeURIComponent(sourceId)}&target_id=${encodeURIComponent(targetId)}`);
    } catch { return null; }
    if (!res.ok) return null;
    try { return await res.json(); } catch { return null; }
  }

  async function friendshipsShowByNames(sourceName, targetName) {
    let res;
    try {
      res = await xFetch(`friendships/show.json?source_screen_name=${encodeURIComponent(sourceName)}&target_screen_name=${encodeURIComponent(targetName)}`);
    } catch { return null; }
    if (!res.ok) return null;
    try { return await res.json(); } catch { return null; }
  }

  // 关注会顺带打开对方的发帖通知（device 通知开关）：关注成功后立刻关掉，只关通知、
  // 显式保留转帖可见（retweets=true），不改动时间线内容。失败不影响关注计数，每轮只提示一次。
  async function disablePostNotifications(target) {
    const body = new URLSearchParams({ device: 'false', retweets: 'true' });
    if (target.userId) body.set('user_id', target.userId);
    else body.set('screen_name', target.username);
    try {
      const res = await xFetch('friendships/update.json', { method: 'POST', body });
      const r = await parseXResponse(res);
      if (!r.ok && !S.notifWarned) {
        S.notifWarned = true;
        await logLine(`发帖通知关闭接口无返回（${r.message}），受影响的账号请手动在对方主页点铃铛关闭`);
      }
      return r.ok;
    } catch (e) {
      if (!S.notifWarned) {
        S.notifWarned = true;
        await logLine(`发帖通知关闭接口网络失败（已重试 3 次）：${e && e.message ? e.message : String(e)}，受影响的账号请手动在对方主页点铃铛关闭`);
      }
      return false;
    }
  }

  function isVerifiedIn(root) {
    if (!root) return false;
    if (root.querySelector('[data-testid="icon-verified"]')) return true;
    return !!root.querySelector('[aria-label*="Verified" i], [aria-label*="认证"], [aria-label*="認證"], [aria-label*="認証"], [aria-label*="인증"], [aria-label*="Verificad" i], [aria-label*="Vérifié" i], [aria-label*="Verifiziert" i]');
  }

  function inspectFollowButton(btn) {
    if (!btn) return null;
    const testid = btn.getAttribute('data-testid') || '';
    const aria = (btn.getAttribute('aria-label') || '').trim();
    const ariaLower = aria.toLowerCase();
    const txt = (btn.textContent || '').trim().toLowerCase();
    const handleMatch = aria.match(/@([A-Za-z0-9_]{1,15})/);
    const ariaHandle = handleMatch && isValidHandle(handleMatch[1]) ? handleMatch[1] : '';

    let userId = '';
    let state = '';
    if (testid.endsWith('-following') || testid.endsWith('-unfollow')) {
      userId = testid.split('-')[0];
      state = 'following';
    } else if (testid.endsWith('-follow')) {
      userId = testid.split('-')[0];
      state = 'not-following';
    } else if (ariaHandle) {
      if (
        ariaLower.includes('unfollow') || ariaLower.includes('following')
        || ariaLower.includes('取消关注') || ariaLower.includes('取消關注')
        || ariaLower.includes('正在关注') || ariaLower.includes('正在關注')
        || ariaLower.includes('フォロー解除') || ariaLower.includes('언팔로우')
        || FOLLOWING_BTN_TEXTS.has(txt)
      ) {
        state = 'following';
      } else if (
        ariaLower.includes('follow') || ariaLower.includes('关注') || ariaLower.includes('關注')
        || ariaLower.includes('フォロー') || ariaLower.includes('팔로우')
        || FOLLOW_BTN_TEXTS.has(txt)
      ) {
        state = 'not-following';
      }
    }
    if (!state) return null;
    return { btn, userId, state, ariaHandle };
  }

  function findUserRows() {
    const classic = document.querySelectorAll('[data-testid="UserCell"]');
    if (classic.length > 0) return [...classic];
    // 新版 𝕏 移除了 data-testid="UserCell"，改为从 main 内带 @handle 的关注/取关按钮向上定位单条用户行
    const main = document.querySelector('main') || document;
    const btns = [...main.querySelectorAll('button[aria-label*="@"], [role="button"][aria-label*="@"]')];
    const rows = [];
    const seenEls = new Set();
    for (const btn of btns) {
      const info = inspectFollowButton(btn);
      if (!info || !info.ariaHandle) continue;
      const targetHref = '/' + info.ariaHandle.toLowerCase();
      let el = btn.parentElement;
      let matched = null;
      for (let depth = 0; depth < 12 && el && el !== main && el !== document.body; depth += 1) {
        const hasSelfLink = [...el.querySelectorAll('a[href^="/"]')].some(
          (a) => (a.getAttribute('href') || '').toLowerCase() === targetHref,
        );
        if (hasSelfLink) {
          matched = el;
          break;
        }
        el = el.parentElement;
      }
      if (!matched) continue;
      // 再向上最多 3 层，确保把同属该用户的 bio / "Follows you" 标签包进来，且绝不跨入多用户容器
      let best = matched;
      for (let up = 0; up < 3 && best.parentElement && best.parentElement !== main && best.parentElement !== document.body; up += 1) {
        const p = best.parentElement;
        if (p.tagName === 'SECTION' || p.getAttribute('role') === 'region') break;
        if (p.querySelector('a[href$="/following"], a[href$="/followers"], a[href$="/verified_followers"]')) break;
        const followBtnsInP = [...p.querySelectorAll('button[aria-label*="@"], [role="button"][aria-label*="@"]')]
          .filter((b) => inspectFollowButton(b));
        if (followBtnsInP.length !== 1) break;
        if (p.offsetHeight > 420) break;
        best = p;
      }
      if (!seenEls.has(best)) {
        seenEls.add(best);
        rows.push(best);
      }
    }
    return rows;
  }

  function parseRow(row) {
    let btnInfo = null;
    for (const b of row.querySelectorAll('[data-testid$="-follow"], [data-testid$="-following"], [data-testid$="-unfollow"], button[aria-label*="@"], [role="button"][aria-label*="@"]')) {
      btnInfo = inspectFollowButton(b);
      if (btnInfo) break;
    }
    const links = row.querySelectorAll('a[href^="/"]');
    let username = (btnInfo && btnInfo.ariaHandle) || '';
    if (!username) {
      for (const a of links) {
        const href = a.getAttribute('href') || '';
        const m = href.match(/^\/([A-Za-z0-9_]{1,15})$/);
        if (m && !RESERVED_PATHS.has(m[1].toLowerCase())) { username = m[1]; break; }
      }
    }
    if (!username) return null;
    const userId = (btnInfo && btnInfo.userId) || '';
    const state = (btnInfo && btnInfo.state) || '';
    const verified = isVerifiedIn(row);
    // 提取头像和显示名，供「掉粉/未回关」可视化面板展示
    const avatarImg = row.querySelector('img[src*="profile_images"]') || row.querySelector('img[src*="pbs.twimg.com"]');
    const avatar = avatarImg ? (avatarImg.getAttribute('src') || '') : '';
    let name = '';
    const lowerUser = username.toLowerCase();
    for (const a of links) {
      const href = (a.getAttribute('href') || '').toLowerCase();
      if (href !== '/' + lowerUser) continue;
      const txt = (a.textContent || '').trim();
      if (txt && !txt.startsWith('@') && txt.toLowerCase() !== '@' + lowerUser) {
        name = txt;
        break;
      }
    }
    if (!name) name = username;
    // 优先认 X 官方的 userFollowIndicator 属性，再兜底匹配多语言独立标签文案
    let followsYou = !!row.querySelector('[data-testid="userFollowIndicator"]');
    if (!followsYou) {
      for (const el of row.querySelectorAll('span, div')) {
        if (el.children.length === 0 && FOLLOW_YOU_LABELS.has((el.textContent || '').trim().toLowerCase())) {
          followsYou = true;
          break;
        }
      }
    }
    return { username, userId, name, avatar, state, verified, followsYou };
  }

  async function scanList({ limit, onCandidate, onBatch }) {
    const maxCount = limit > 0 ? limit : Infinity;
    const seen = new Map();
    let stall = 0;
    let lastCount = -1;
    while (seen.size < maxCount) {
      if (await checkStop()) break;
      const rows = findUserRows();
      let addedInPass = 0;
      for (const row of rows) {
        const rec = parseRow(row);
        if (!rec || seen.has(rec.username.toLowerCase())) continue;
        seen.set(rec.username.toLowerCase(), rec);
        addedInPass += 1;
        if (seen.size <= 3) {
          await logLine(`样本${seen.size}：@${rec.username} id=${rec.userId || '未读到'} 状态=${rec.state || '未知'} 蓝V=${rec.verified} 回关我=${rec.followsYou}`);
        }
        if (onCandidate) await onCandidate(rec, seen.size);
        if (seen.size >= maxCount) break;
      }
      if (addedInPass > 0 && onBatch) await onBatch(seen.size);
      if (seen.size === lastCount) stall += 1; else stall = 0;
      lastCount = seen.size;
      if (stall >= 8) break; // 连续 8 次滚动无新增 = 到底
      // 渐进滚动（85% 视口高度），降低 X 虚拟列表跳行漏扫的概率；若已到底则滚到最底触发加载
      const nearBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 40;
      if (nearBottom) {
        window.scrollTo(0, document.documentElement.scrollHeight);
      } else {
        window.scrollBy(0, Math.max(Math.floor(window.innerHeight * 0.85), 500));
      }
      if (!(await interruptibleSleep(1200))) break;
    }
    return [...seen.values()];
  }

  const WINDOW_KEYS = {
    follow: 'followFreeFollowWindow',
    unfollow: 'followFreeUnfollowWindow',
    notify: 'followFreeNotifyWindow',
  };

  async function waitForWindowSlot(kind, maxPerWindow) {
    const key = WINDOW_KEYS[kind] || 'followFreeUnfollowWindow';
    while (true) {
      if (await checkStop()) return false;
      const data = await storeGet(key);
      const now = Date.now();
      const win = (data[key] || []).filter((t) => now - t < RATE_WINDOW_MS);
      if (win.length < maxPerWindow) return true;
      const waitMs = Math.min(win[0] + RATE_WINDOW_MS - now + 1000, 60000);
      await logLine(`已达 ${maxPerWindow} 次/15分钟 上限，等 ${Math.ceil(waitMs / 1000)} 秒滑出窗口…`);
      if (!(await interruptibleSleep(Math.max(waitMs, 5000)))) return false;
    }
  }

  async function recordAction(kind) {
    const key = WINDOW_KEYS[kind] || 'followFreeUnfollowWindow';
    const data = await storeGet(key);
    const now = Date.now();
    const win = [...(data[key] || []), now].filter((t) => now - t < RATE_WINDOW_MS);
    await storeSet({ [key]: win });
  }

  function actionDelayMs(cfg) {
    if (cfg.intervalSec && cfg.intervalSec > 0) return cfg.intervalSec * 1000;
    return 5000 + Math.floor(Math.random() * 3000); // 随机 5–8 秒
  }

  // 永久拉黑：同一个账号关注和取关各满 5 次就不再碰他
  function isBlocked(username) {
    const e = S.blocklist[(username || '').toLowerCase()];
    return !!(e && e.blocked);
  }

  async function recordHistory(username, field) {
    const key = (username || '').toLowerCase();
    if (!key) return;
    const prev = S.blocklist[key];
    const e = prev ? { ...prev } : { f: 0, u: 0 };
    e[field] = (e[field] || 0) + 1;
    if (!e.blocked && e.f >= BLOCK_THRESHOLD && e.u >= BLOCK_THRESHOLD) {
      e.blocked = true;
      e.blockedAt = Date.now();
      await logLine(`@${username} 关注/取关各满 ${BLOCK_THRESHOLD} 次，已永久拉黑，之后不再回关/关注`);
    }
    S.blocklist[key] = e;
    await storeSet({ followFreeBlocklist: S.blocklist });
  }
  async function recordFollowHistory(username) { await recordHistory(username, 'f'); }
  async function recordUnfollowHistory(username) { await recordHistory(username, 'u'); }

  // 统一的关注执行循环（回关、关键词用户资料、关键词发帖作者共用）
  async function executeFollowQueue({ queue, cfg, me, myId, useUsername = false, verb = '关注', doneLabel = '关注任务' }) {
    await setProgress({ phase: 'acting' });
    let acted = 0;
    for (const rec of queue) {
      if (acted >= cfg.maxActions) { await logLine(`已达本轮上限 ${cfg.maxActions} 人，停止。`); break; }
      if (await checkStop()) { await logLine('已手动停止。'); break; }
      if (!(await waitForWindowSlot('follow', cfg.maxPerWindow))) {
        if (await checkStop()) await logLine('已手动停止。');
        break;
      }
      const target = useUsername || !rec.userId ? { username: rec.username } : { userId: rec.userId };
      const r = await friendshipsCreate(target);
      if (!r.ok) {
        await setProgress({ failed: (progress.failed || 0) + 1 });
        await logLine(`${verb} @${rec.username} 失败：${r.message}`);
        if (r.rateLimited) { await logLine('𝕏 返回限流，本轮结束。等 15 分钟后再跑。'); break; }
        continue;
      }
      // 只读复核一次，确认关系真的建立
      await interruptibleSleep(1500);
      let confirmed = true;
      if (!S.stopRequested) {
        let rel = null;
        if (!useUsername && myId && rec.userId) rel = await friendshipsShow(myId, rec.userId);
        else if (me) rel = await friendshipsShowByNames(me, rec.username);
        if (rel && rel.relationship && rel.relationship.source) {
          confirmed = Boolean(rel.relationship.source.following);
        }
      }
      acted += 1;
      await recordAction('follow');
      await recordFollowHistory(rec.username);
      await disablePostNotifications(target);
      await setProgress({ acted, list: [...(progress.list || []), rec.username] });
      await logLine(confirmed ? `✅ 已${verb} @${rec.username}（${acted}/${cfg.maxActions}）` : `⚠️ @${rec.username} 已发送但复核未确认，计入本轮防重复`);
      if (acted < cfg.maxActions) {
        if (!(await interruptibleSleep(actionDelayMs(cfg)))) {
          await logLine('已手动停止。');
          break;
        }
      }
    }
    await setProgress({ phase: 'done', running: false });
    await logLine(`${doneLabel}结束：成功 ${acted}，失败 ${progress.failed || 0}，跳过 ${progress.skipped || 0}。`);
  }

  async function redirectForTask(mode, cfg, targetUrl, expectedPath, message) {
    await storeSet({
      followFreePendingTask: { mode, cfg, expectedPath, ts: Date.now() },
    });
    await setProgress({ mode, phase: 'redirecting', running: true });
    await logLine(message);
    location.href = targetUrl;
  }

  async function runFollowBack(cfg) {
    const me = await waitForMyUsername();
    if (!me) {
      await setProgress({ phase: 'error', running: false });
      await logLine('没识别到当前账号，请先在 𝕏 页面停留几秒再试。');
      return;
    }
    const targetPath = cfg.onlyVerified ? 'verified_followers' : 'followers';
    if (!location.pathname.includes(`/${targetPath}`)) {
      await redirectForTask(
        'follow',
        cfg,
        `${location.origin}/${me}/${targetPath}`,
        `/${targetPath}`,
        `正在跳转到你的 ${cfg.onlyVerified ? '已认证粉丝' : '粉丝'}列表…`,
      );
      return;
    }
    const { followFreeRecentUnfollows } = await storeGet('followFreeRecentUnfollows');
    const recentUnfollows = pruneRecentUnfollows(followFreeRecentUnfollows);
    const queue = [];
    let skipped = 0;
    let blockedSkips = 0;
    await setProgress({ mode: 'follow', phase: 'scanning', checked: 0, acted: 0, failed: 0, skipped: 0, list: [] });
    const limitDesc = cfg.scanLimit > 0 ? `上限 ${cfg.scanLimit} 人` : '不限人数，扫完全部';
    await logLine(`开始扫描 ${cfg.onlyVerified ? '已认证粉丝' : '粉丝'}（${limitDesc}）…`);
    await scanList({
      limit: cfg.scanLimit,
      onCandidate: async (rec) => {
        if (isBlocked(rec.username)) { blockedSkips += 1; skipped += 1; return; }
        if (rec.state !== 'not-following') { skipped += 1; return; }
        if (recentUnfollows[rec.username.toLowerCase()]) {
          skipped += 1;
          await logLine(`跳过 @${rec.username}（30 天内取关过，防反复横跳）`);
          return;
        }
        queue.push(rec);
      },
      onBatch: async (count) => {
        await setProgress({ checked: count, skipped });
      },
    });
    await setProgress({ skipped });
    if (await checkStop()) {
      await setProgress({ phase: 'done', running: false });
      await logLine('已手动停止。');
      return;
    }
    await logLine(`扫描完成：检查 ${progress.checked} 人，待回关 ${queue.length} 人${blockedSkips ? `，永久拉黑跳过 ${blockedSkips} 人` : ''}。开始回关…`);
    await executeFollowQueue({ queue, cfg, me, myId: myUserId(), verb: '回关', doneLabel: '回关任务' });
  }

  async function runUnfollow(cfg) {
    const me = await waitForMyUsername();
    if (!me) {
      await setProgress({ phase: 'error', running: false });
      await logLine('没识别到当前账号，请先在 𝕏 页面停留几秒再试。');
      return;
    }
    if (!location.pathname.endsWith('/following')) {
      await redirectForTask(
        'unfollow',
        cfg,
        `${location.origin}/${me}/following`,
        '/following',
        '正在跳转到你的正在关注列表…',
      );
      return;
    }
    const whitelist = new Set((cfg.whitelist || []).map((x) => x.replace(/^@/, '').toLowerCase()));
    const queue = [];
    const skipReasons = { noHit: 0, whitelist: 0, noId: 0, topSkip: 0 };
    let skipped = 0;
    await setProgress({ mode: 'unfollow', phase: 'scanning', checked: 0, acted: 0, failed: 0, skipped: 0, list: [] });
    const limitDesc = cfg.scanLimit > 0 ? `上限 ${cfg.scanLimit} 人` : '不限人数，扫完全部';
    await logLine(`开始扫描正在关注（${limitDesc}${cfg.skipTop ? `，跳过列表前 ${cfg.skipTop} 位` : ''}）…`);
    await scanList({
      limit: cfg.scanLimit,
      onCandidate: async (rec, count) => {
        if (cfg.skipTop && count <= cfg.skipTop) {
          skipReasons.topSkip += 1;
          skipped += 1;
          return;
        }
        const hitNonFollower = cfg.includeNonFollowers && !rec.followsYou;
        const hitUnverified = cfg.includeUnverified && !rec.verified;
        if (!hitNonFollower && !hitUnverified) { skipReasons.noHit += 1; skipped += 1; return; }
        if (whitelist.has(rec.username.toLowerCase())) {
          skipReasons.whitelist += 1;
          skipped += 1;
          await logLine(`白名单跳过 @${rec.username}`);
          return;
        }
        queue.push({ ...rec, reason: [hitNonFollower ? '未回关' : '', hitUnverified ? '无蓝V' : ''].filter(Boolean).join('+') });
      },
      onBatch: async (count) => {
        await setProgress({ checked: count, skipped });
      },
    });
    await setProgress({ skipped });
    if (await checkStop()) {
      await setProgress({ phase: 'done', running: false });
      await logLine('已手动停止。');
      return;
    }
    await logLine(`跳过明细：未命中条件 ${skipReasons.noHit}，白名单 ${skipReasons.whitelist}，没读到用户ID ${skipReasons.noId}${skipReasons.topSkip ? `，列表前 ${cfg.skipTop} 位保护 ${skipReasons.topSkip}` : ''}`);
    await logLine(`扫描完成：检查 ${progress.checked} 人，命中 ${queue.length} 人${cfg.scanOnly ? '（只扫不取关）' : ''}。`);
    await setProgress({ list: queue.map((q) => q.username), candidates: queue.map((q) => ({ u: q.username, r: q.reason })) });
    if (cfg.scanOnly) {
      await setProgress({ phase: 'done', running: false });
      await logLine('名单已保存，在插件面板可导出 CSV。');
      return;
    }
    await setProgress({ phase: 'acting', list: [] });
    let acted = 0;
    const { followFreeRecentUnfollows } = await storeGet('followFreeRecentUnfollows');
    const recentUnfollows = pruneRecentUnfollows(followFreeRecentUnfollows);
    for (const rec of queue) {
      if (acted >= cfg.maxActions) { await logLine(`已达本轮上限 ${cfg.maxActions} 人，停止。`); break; }
      if (await checkStop()) { await logLine('已手动停止。'); break; }
      if (!(await waitForWindowSlot('unfollow', cfg.maxPerWindow))) {
        if (await checkStop()) await logLine('已手动停止。');
        break;
      }
      const r = await friendshipsDestroy(rec);
      if (!r.ok) {
        await setProgress({ failed: (progress.failed || 0) + 1 });
        await logLine(`取关 @${rec.username} 失败：${r.message}`);
        if (r.rateLimited) { await logLine('𝕏 返回限流，本轮结束。等 15 分钟后再跑。'); break; }
        continue;
      }
      acted += 1;
      recentUnfollows[rec.username.toLowerCase()] = Date.now();
      await recordAction('unfollow');
      await recordUnfollowHistory(rec.username);
      await setProgress({ acted, list: [...(progress.list || []), rec.username] });
      await logLine(`✅ 已取关 @${rec.username}（${rec.reason}，${acted}/${cfg.maxActions}）`);
      if (acted < cfg.maxActions) {
        if (!(await interruptibleSleep(actionDelayMs(cfg)))) {
          await logLine('已手动停止。');
          break;
        }
      }
    }
    await storeSet({ followFreeRecentUnfollows: recentUnfollows });
    await setProgress({ phase: 'done', running: false });
    await logLine(`取关任务结束：成功 ${acted}，失败 ${progress.failed || 0}，跳过 ${progress.skipped || 0}。`);
  }

  // 帖子里的作者：兼容旧版 User-Name 与新版无 data-testid 结构
  function parseTweetAuthor(article) {
    const nameBox = article.querySelector('[data-testid="User-Name"]');
    let username = '';
    const scope = nameBox || article;
    if (!nameBox) {
      const statusLink = article.querySelector('a[href*="/status/"]');
      const ms = statusLink && (statusLink.getAttribute('href') || '').match(/^\/([A-Za-z0-9_]{1,15})\/status\//);
      if (ms && isValidHandle(ms[1])) username = ms[1];
    }
    if (!username) {
      for (const a of scope.querySelectorAll('a[href^="/"]')) {
        const href = a.getAttribute('href') || '';
        const m = href.match(/^\/([A-Za-z0-9_]{1,15})$/);
        if (m && !RESERVED_PATHS.has(m[1].toLowerCase())) { username = m[1]; break; }
      }
    }
    if (!username) return null;
    const verified = isVerifiedIn(nameBox || article);
    return { username, verified };
  }

  // 关键词搜索条件：关键词 + 可选 since: / until: / min_faves: 运算符，𝕏 服务端直接筛
  function buildKeywordQuery(cfg) {
    const parts = [cfg.keyword];
    if (cfg.timeRange === 'custom') {
      if (cfg.customSince) parts.push('since:' + cfg.customSince);
      if (cfg.customUntil) parts.push('until:' + cfg.customUntil);
    } else if (cfg.timeRange && cfg.timeRange !== 'any') {
      const days = parseInt(cfg.timeRange, 10);
      if (Number.isFinite(days) && days > 0) {
        const d = new Date(Date.now() - days * 86400000);
        parts.push('since:' + d.toISOString().slice(0, 10));
      }
    }
    if (cfg.minFaves && cfg.minFaves > 0) parts.push('min_faves:' + cfg.minFaves);
    return parts.join(' ');
  }

  async function runKeywordPostFollow(cfg) {
    const me = await waitForMyUsername();
    if (!me) {
      await setProgress({ phase: 'error', running: false });
      await logLine('没识别到当前账号，请先在 𝕏 页面停留几秒再试。');
      return;
    }
    const query = buildKeywordQuery(cfg);
    const expectedF = cfg.sort === 'top' ? 'top' : 'live';
    const params = new URLSearchParams(location.search);
    const onSearchPage = location.pathname === '/search' && params.get('f') === expectedF && params.get('q') === query;
    if (!onSearchPage) {
      await redirectForTask(
        'keyword',
        cfg,
        `${location.origin}/search?q=${encodeURIComponent(query)}&src=typed_query&f=${expectedF}`,
        '/search',
        `正在跳转到关键词「${cfg.keyword}」的${expectedF === 'top' ? '热门' : '最新'}帖子搜索页…`,
      );
      return;
    }
    const authors = new Map();
    const seenTweets = new Set();
    let scanned = 0;
    let stall = 0;
    let lastCount = -1;
    await setProgress({ mode: 'keyword', phase: 'scanning', checked: 0, acted: 0, failed: 0, skipped: 0, list: [] });
    const filterDesc = [
      cfg.timeRange === 'custom' ? `自定义时间 ${cfg.customSince || '不限'}~${cfg.customUntil || '不限'}` : (cfg.timeRange && cfg.timeRange !== 'any' ? `${cfg.timeRange}天内` : ''),
      cfg.minFaves && cfg.minFaves > 0 ? `点赞≥${cfg.minFaves}` : '',
    ].filter(Boolean).join('，');
    const maxPosts = cfg.scanLimit > 0 ? cfg.scanLimit : 1000;
    await logLine(`开始按发帖关键词「${cfg.keyword}」扫描${expectedF === 'top' ? '热门' : '最新'}帖子（上限 ${maxPosts} 条${filterDesc ? `，筛选：${filterDesc}` : ''}）…`);
    while (scanned < maxPosts) {
      if (await checkStop()) break;
      const classicArticles = document.querySelectorAll('article[data-testid="tweet"]');
      const articles = classicArticles.length ? classicArticles : document.querySelectorAll('main article');
      for (const article of articles) {
        if (scanned >= maxPosts) break;
        const statusLink = article.querySelector('a[href*="/status/"]');
        const tweetKey = statusLink ? statusLink.getAttribute('href') : '';
        if (tweetKey) {
          if (seenTweets.has(tweetKey)) continue;
          seenTweets.add(tweetKey);
        }
        scanned += 1;
        const rec = parseTweetAuthor(article);
        if (!rec || authors.has(rec.username.toLowerCase())) continue;
        authors.set(rec.username.toLowerCase(), rec);
        if (authors.size <= 3) {
          await logLine(`样本${authors.size}：@${rec.username} 蓝V=${rec.verified}`);
        }
      }
      await setProgress({ checked: scanned });
      if (scanned === lastCount) stall += 1; else stall = 0;
      lastCount = scanned;
      if (stall >= 8) break;
      const nearBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 40;
      if (nearBottom) {
        window.scrollTo(0, document.documentElement.scrollHeight);
      } else {
        window.scrollBy(0, Math.max(Math.floor(window.innerHeight * 0.85), 500));
      }
      if (!(await interruptibleSleep(1200))) break;
    }
    if (await checkStop()) {
      await setProgress({ phase: 'done', running: false });
      await logLine('已手动停止。');
      return;
    }
    const { followFreeRecentUnfollows } = await storeGet('followFreeRecentUnfollows');
    const recentUnfollows = pruneRecentUnfollows(followFreeRecentUnfollows);
    const queue = [];
    let skipped = 0;
    let showNulls = 0;
    let blockedSkips = 0;
    await setProgress({ phase: 'filtering' });
    await logLine(`帖子采集完成（${scanned} 条，去重作者 ${authors.size} 人），正在核对关注状态…`);
    for (const rec of authors.values()) {
      if (queue.length >= cfg.maxActions) break;
      if (await checkStop()) break;
      if (isBlocked(rec.username)) { skipped += 1; blockedSkips += 1; continue; }
      if (rec.username.toLowerCase() === me.toLowerCase()) { skipped += 1; continue; }
      if (cfg.onlyVerified && !rec.verified) { skipped += 1; continue; }
      if (recentUnfollows[rec.username.toLowerCase()]) {
        skipped += 1;
        await logLine(`跳过 @${rec.username}（30 天内取关过，防反复横跳）`);
        continue;
      }
      const rel = await friendshipsShowByNames(me, rec.username);
      if (!(await interruptibleSleep(300))) break;
      if (!rel) { showNulls += 1; }
      else if (rel.relationship && rel.relationship.source && rel.relationship.source.following) {
        skipped += 1;
        await setProgress({ skipped });
        continue;
      }
      queue.push(rec);
    }
    if (showNulls > 0) await logLine(`关系查询 ${showNulls} 次无返回，已按未关注处理`);
    await setProgress({ skipped });
    if (await checkStop()) {
      await setProgress({ phase: 'done', running: false });
      await logLine('已手动停止。');
      return;
    }
    await logLine(`筛选完成：待关注 ${queue.length} 人${blockedSkips ? `，永久拉黑跳过 ${blockedSkips} 人` : ''}。开始关注…`);
    await executeFollowQueue({ queue, cfg, me, myId: myUserId(), useUsername: true, verb: '关注', doneLabel: '关键词关注' });
  }

  async function runKeywordFollow(cfg) {
    if (cfg.source === 'posts') { await runKeywordPostFollow(cfg); return; }
    const me = await waitForMyUsername();
    if (!me) {
      await setProgress({ phase: 'error', running: false });
      await logLine('没识别到当前账号，请先在 𝕏 页面停留几秒再试。');
      return;
    }
    const params = new URLSearchParams(location.search);
    const onUserSearch = location.pathname === '/search' && params.get('f') === 'user' && params.get('q') === cfg.keyword;
    if (!onUserSearch) {
      await redirectForTask(
        'keyword',
        cfg,
        `${location.origin}/search?q=${encodeURIComponent(cfg.keyword)}&src=typed_query&f=user`,
        '/search',
        `正在跳转到关键词「${cfg.keyword}」的用户搜索页…`,
      );
      return;
    }
    const { followFreeRecentUnfollows } = await storeGet('followFreeRecentUnfollows');
    const recentUnfollows = pruneRecentUnfollows(followFreeRecentUnfollows);
    const queue = [];
    let skipped = 0;
    let blockedSkips = 0;
    await setProgress({ mode: 'keyword', phase: 'scanning', checked: 0, acted: 0, failed: 0, skipped: 0, list: [] });
    const limitDesc = cfg.scanLimit > 0 ? `上限 ${cfg.scanLimit} 人` : '不限人数，扫完全部';
    await logLine(`开始按关键词「${cfg.keyword}」扫描用户搜索页（${limitDesc}）…`);
    await scanList({
      limit: cfg.scanLimit,
      onCandidate: async (rec) => {
        if (isBlocked(rec.username)) { blockedSkips += 1; skipped += 1; return; }
        if (rec.username.toLowerCase() === me.toLowerCase()) { skipped += 1; return; }
        if (rec.state !== 'not-following') { skipped += 1; return; }
        if (cfg.onlyVerified && !rec.verified) { skipped += 1; return; }
        if (recentUnfollows[rec.username.toLowerCase()]) {
          skipped += 1;
          await logLine(`跳过 @${rec.username}（30 天内取关过，防反复横跳）`);
          return;
        }
        queue.push(rec);
      },
      onBatch: async (count) => {
        await setProgress({ checked: count, skipped });
      },
    });
    await setProgress({ skipped });
    if (await checkStop()) {
      await setProgress({ phase: 'done', running: false });
      await logLine('已手动停止。');
      return;
    }
    await logLine(`扫描完成：检查 ${progress.checked} 人，待关注 ${queue.length} 人${blockedSkips ? `，永久拉黑跳过 ${blockedSkips} 人` : ''}。开始关注…`);
    await executeFollowQueue({ queue, cfg, me, myId: myUserId(), verb: '关注', doneLabel: '关键词关注' });
  }

  // 批量关通知：扫正在关注列表，铃铛明确关着的跳过，开着（或状态读不到）的关掉；不取关任何人
  async function runNotifyCleanup(cfg) {
    const me = await waitForMyUsername();
    if (!me) {
      await setProgress({ phase: 'error', running: false });
      await logLine('没识别到当前账号，请先在 𝕏 页面停留几秒再试。');
      return;
    }
    if (!location.pathname.endsWith('/following')) {
      await redirectForTask(
        'notify',
        cfg,
        `${location.origin}/${me}/following`,
        '/following',
        '正在跳转到你的正在关注列表…',
      );
      return;
    }
    await setProgress({ mode: 'notify', phase: 'scanning', checked: 0, acted: 0, failed: 0, skipped: 0, list: [] });
    const limitDesc = cfg.scanLimit > 0 ? `上限 ${cfg.scanLimit} 人` : '不限人数，扫完全部';
    await logLine(`开始扫描正在关注（${limitDesc}），逐个检查发帖通知开关…`);
    const rows = await scanList({
      limit: cfg.scanLimit,
      onBatch: async (count) => { await setProgress({ checked: count }); },
    });
    if (await checkStop()) {
      await setProgress({ phase: 'done', running: false });
      await logLine('已手动停止。');
      return;
    }
    await logLine(`扫描完成：检查 ${rows.length} 人，开始关通知…`);
    await setProgress({ phase: 'acting' });
    const myId = myUserId();
    let acted = 0;
    let alreadyOff = 0;
    let failed = 0;
    const failedNames = [];
    for (const rec of rows) {
      if (acted >= cfg.maxActions) { await logLine(`已达本轮上限 ${cfg.maxActions} 人，停止。`); break; }
      if (await checkStop()) { await logLine('已手动停止。'); break; }
      let rel = null;
      if (myId && rec.userId) rel = await friendshipsShow(myId, rec.userId);
      else rel = await friendshipsShowByNames(me, rec.username);
      if (!(await interruptibleSleep(300))) { await logLine('已手动停止。'); break; }
      if (rel && rel.relationship && rel.relationship.source && rel.relationship.source.notifications_enabled === false) {
        alreadyOff += 1;
        await setProgress({ skipped: (progress.skipped || 0) + 1 });
        continue;
      }
      if (!(await waitForWindowSlot('notify', cfg.maxPerWindow))) {
        if (await checkStop()) await logLine('已手动停止。');
        break;
      }
      const ok = await disablePostNotifications(rec.userId ? { userId: rec.userId } : { username: rec.username });
      if (ok) {
        acted += 1;
        await recordAction('notify');
        await setProgress({ acted, list: [...(progress.list || []), rec.username] });
      } else {
        failed += 1;
        if (failedNames.length < 10) failedNames.push(rec.username);
        await setProgress({ failed });
      }
      if (acted < cfg.maxActions) {
        if (!(await interruptibleSleep(actionDelayMs(cfg)))) {
          await logLine('已手动停止。');
          break;
        }
      }
    }
    await setProgress({ phase: 'done', running: false });
    await logLine(`通知清理结束：已关闭 ${acted} 人，本来就是关的 ${alreadyOff} 人，失败 ${failed} 人${failedNames.length ? `（如 @${failedNames.join('、@')}）` : ''}。`);
  }

  // 从持久化审计名单中移除已取关账号
  async function removeFromAuditList(username) {
    const key = (username || '').toLowerCase();
    if (!key) return;
    const { followFreeAuditData } = await storeGet('followFreeAuditData');
    if (!followFreeAuditData) return;
    const nonFollowers = (followFreeAuditData.nonFollowers || []).filter((u) => u.username.toLowerCase() !== key);
    const unfollowedMe = (followFreeAuditData.unfollowedMe || []).filter((u) => u.username.toLowerCase() !== key);
    const knownFollowers = { ...(followFreeAuditData.knownFollowers || {}) };
    delete knownFollowers[key];
    await storeSet({
      followFreeAuditData: { ...followFreeAuditData, nonFollowers, unfollowedMe, knownFollowers },
    });
  }

  // 关系审计扫描：扫正在关注列表，对比上次互关快照，生成并持久化「取关了我」与「未回关」名单
  async function runAuditScan(cfg) {
    const me = await waitForMyUsername();
    if (!me) {
      await setProgress({ phase: 'error', running: false });
      await logLine('没识别到当前账号，请先在 𝕏 页面停留几秒再试。');
      return;
    }
    if (!location.pathname.endsWith('/following')) {
      await redirectForTask(
        'audit',
        cfg,
        `${location.origin}/${me}/following`,
        '/following',
        '正在跳转到你的正在关注列表进行关系扫描…',
      );
      return;
    }
    await setProgress({ mode: 'audit', phase: 'scanning', checked: 0, acted: 0, failed: 0, skipped: 0, list: [] });
    const limitDesc = cfg.scanLimit > 0 ? `上限 ${cfg.scanLimit} 人` : '不限人数，扫完全部';
    await logLine(`开始扫描正在关注以生成「取关了我 / 未回关」名单（${limitDesc}）…`);
    const rows = await scanList({
      limit: cfg.scanLimit,
      onBatch: async (count) => { await setProgress({ checked: count }); },
    });
    if (await checkStop()) {
      await setProgress({ phase: 'done', running: false });
      await logLine('已手动停止。');
      return;
    }
    const { followFreeAuditData } = await storeGet('followFreeAuditData');
    const oldAudit = followFreeAuditData || {};
    const prevKnown = oldAudit.knownFollowers || {};
    const nextKnown = { ...prevKnown };
    const unfollowedMap = {};
    for (const item of (oldAudit.unfollowedMe || [])) {
      if (item && item.username) unfollowedMap[item.username.toLowerCase()] = item;
    }
    const nonFollowers = [];
    let newlyUnfollowed = 0;
    const now = Date.now();
    for (const rec of rows) {
      const key = rec.username.toLowerCase();
      const item = {
        username: rec.username,
        userId: rec.userId || '',
        name: rec.name || rec.username,
        avatar: rec.avatar || '',
        verified: !!rec.verified,
      };
      if (rec.followsYou) {
        nextKnown[key] = item;
        if (unfollowedMap[key]) delete unfollowedMap[key];
      } else {
        nonFollowers.push(item);
        if (prevKnown[key]) {
          unfollowedMap[key] = { ...item, detectedAt: now };
          delete nextKnown[key];
          newlyUnfollowed += 1;
        }
      }
    }
    const unfollowedMe = Object.values(unfollowedMap).sort((a, b) => (b.detectedAt || 0) - (a.detectedAt || 0));
    const auditData = {
      updatedAt: now,
      hasBaseline: true,
      scannedCount: rows.length,
      nonFollowers,
      unfollowedMe,
      knownFollowers: nextKnown,
      ignored: Array.isArray(oldAudit.ignored) ? oldAudit.ignored : [],
    };
    await storeSet({ followFreeAuditData: auditData });
    await setProgress({ phase: 'done', running: false, checked: rows.length, acted: nonFollowers.length });
    await logLine(`关系扫描完成：共扫描 ${rows.length} 人，未回关 ${nonFollowers.length} 人，检出取关了我 ${unfollowedMe.length} 人${newlyUnfollowed ? `（本次新增 ${newlyUnfollowed} 人）` : ''}。结果已保存。`);
  }

  // 关系面板勾选批量安全取关（走 15 次/15 分钟限流 + 随机间隔 + 可随时停止）
  async function runAuditBatchUnfollow(cfg) {
    const targets = Array.isArray(cfg.targets) ? cfg.targets : [];
    if (!targets.length) {
      await setProgress({ phase: 'done', running: false });
      return;
    }
    await setProgress({ mode: 'audit_unfollow', phase: 'acting', checked: targets.length, acted: 0, failed: 0, skipped: 0, list: [] });
    await logLine(`开始批量取关已勾选的 ${targets.length} 个账号…`);
    const { followFreeRecentUnfollows } = await storeGet('followFreeRecentUnfollows');
    const recentUnfollows = pruneRecentUnfollows(followFreeRecentUnfollows);
    let acted = 0;
    for (const rec of targets) {
      if (await checkStop()) { await logLine('已手动停止。'); break; }
      if (!(await waitForWindowSlot('unfollow', cfg.maxPerWindow || 15))) {
        if (await checkStop()) await logLine('已手动停止。');
        break;
      }
      const r = await friendshipsDestroy(rec);
      if (!r.ok) {
        await setProgress({ failed: (progress.failed || 0) + 1 });
        await logLine(`取关 @${rec.username} 失败：${r.message}`);
        if (r.rateLimited) { await logLine('𝕏 返回限流，本轮结束。等 15 分钟后再跑。'); break; }
        continue;
      }
      acted += 1;
      recentUnfollows[rec.username.toLowerCase()] = Date.now();
      await recordAction('unfollow');
      await recordUnfollowHistory(rec.username);
      await removeFromAuditList(rec.username);
      await setProgress({ acted, list: [...(progress.list || []), rec.username] });
      await logLine(`✅ 已取关 @${rec.username}（${acted}/${targets.length}）`);
      if (acted < targets.length) {
        if (!(await interruptibleSleep(actionDelayMs(cfg)))) {
          await logLine('已手动停止。');
          break;
        }
      }
    }
    await storeSet({ followFreeRecentUnfollows: recentUnfollows });
    await setProgress({ phase: 'done', running: false });
    await logLine(`批量取关结束：成功 ${acted}，失败 ${progress.failed || 0}。`);
  }

  // 关系面板单人即时取关
  async function unfollowOneDirect(target) {
    const r = await friendshipsDestroy(target);
    if (!r.ok) return r;
    const { followFreeRecentUnfollows, followFreeBlocklist } = await storeGet(['followFreeRecentUnfollows', 'followFreeBlocklist']);
    S.blocklist = followFreeBlocklist || {};
    const recentUnfollows = pruneRecentUnfollows(followFreeRecentUnfollows);
    recentUnfollows[target.username.toLowerCase()] = Date.now();
    await storeSet({ followFreeRecentUnfollows: recentUnfollows });
    await recordAction('unfollow');
    await recordUnfollowHistory(target.username);
    await removeFromAuditList(target.username);
    return { ok: true };
  }

  async function startTask(mode, cfg) {
    if (S.running) return;
    S.running = true;
    S.stopRequested = false;
    S.notifWarned = false;
    const { followFreeBlocklist, followFreeStopSignal } = await storeGet(['followFreeBlocklist', 'followFreeStopSignal']);
    S.blocklist = followFreeBlocklist || {};
    S.stopSignalSeen = followFreeStopSignal || 0;
    progress = { running: true, mode, phase: 'starting', checked: 0, acted: 0, failed: 0, skipped: 0, list: [], log: [] };
    await storeSet({ followFreeProgress: progress, followFreePendingTask: null });
    try {
      if (mode === 'follow') await runFollowBack(cfg);
      else if (mode === 'keyword') await runKeywordFollow(cfg);
      else if (mode === 'notify') await runNotifyCleanup(cfg);
      else if (mode === 'audit') await runAuditScan(cfg);
      else if (mode === 'audit_unfollow') await runAuditBatchUnfollow(cfg);
      else await runUnfollow(cfg);
    } catch (e) {
      await logLine('任务异常停止：' + (e && e.message ? e.message : String(e)));
      await setProgress({ phase: 'error', running: false });
    } finally {
      S.running = false;
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'FOLLOW_FREE_START') {
      if (S.running) {
        sendResponse({ ok: false, reason: 'already_running' });
      } else {
        startTask(msg.mode, msg.cfg);
        sendResponse({ ok: true });
      }
    } else if (msg && msg.type === 'FOLLOW_FREE_UNFOLLOW_ONE') {
      unfollowOneDirect(msg.target).then(sendResponse).catch((e) => {
        sendResponse({ ok: false, message: e && e.message ? e.message : String(e) });
      });
    } else if (msg && msg.type === 'FOLLOW_FREE_WHO_AM_I') {
      resolveMyUsername()
        .then((username) => sendResponse({
          username,
          userId: myUserId(),
          loggedIn: Boolean(cookie('ct0')),
          running: S.running,
        }))
        .catch(() => sendResponse({
          username: myUsername(),
          userId: myUserId(),
          loggedIn: Boolean(cookie('ct0')),
          running: S.running,
        }));
    }
    return true;
  });

  // 页面跳转后自动续跑（仅在路径匹配目标页时消费 pendingTask，防止其他 X 标签页误抢跑）
  (async () => {
    const { followFreePendingTask } = await storeGet('followFreePendingTask');
    if (!followFreePendingTask || Date.now() - followFreePendingTask.ts >= 5 * 60 * 1000) return;
    const expectedPath = followFreePendingTask.expectedPath;
    if (expectedPath && !location.pathname.includes(expectedPath)) return;
    await storeSet({ followFreePendingTask: null });
    await sleep(1200);
    startTask(followFreePendingTask.mode, followFreePendingTask.cfg);
  })();
})();
