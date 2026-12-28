/**
 * @name 波点音乐直连音源（LX / AnhePlayer / MELUNE 自定音源 v2 版）
 * @description 基于波点音乐官方 API (bd-api.kuwo.cn) 获取音频直链，内置 LRU 缓存、并发去重、7s 超时预算、20012/407 快速熔断与登录失效匿名兜底
 * @version 2.0.0
 * @author huoom
 */

const { EVENT_NAMES, request, on, send } = globalThis.lx;
const cryptoApi = globalThis.lx.utils && globalThis.lx.utils.crypto;

// ---------------- 可选配置 ----------------
// 不登录（游客）可直接播放免费歌曲。
// 若需播放会员/付费歌曲，填入你波点账号同一设备下的 uid / token / devid。
const BODIAN_CONFIG = {
  uid: '',
  token: '',
  devid: '',
  // 留空即可；若已知某首歌的 freeSign 可留空自动跳过
};

const API_BASE = 'https://bd-api.kuwo.cn/api/play/music/v2/audioUrl';
const BODIAN_UA = 'Dart/3.3 (dart:io)';
const QUALS = ['128k', '320k', 'flac', 'flac24bit'];

// 波点 br 档位映射（严格由高到低回落，避免 320k 误拉 DRM/高延迟档位）
const BR_MAP = {
  '128k': [128],
  '320k': [320, 128],
  flac: [2000, 320, 128],
  flac24bit: [20000, 2000, 320, 128],
};

// 波点返回无播放权限/下线的业务码
const NO_STREAM_CODES = [20012, 20018, 20019];
const SIGNED_OUT_CODES = [-101, 11012];
const OFFLINE_CODE = 20012;

// 缓存与超时控制
const CACHE_MAX = 120;
const CACHE_TTL_OK_MS = 8 * 60 * 1000;
const CACHE_TTL_NEG_MS = 45 * 1000;
const BUDGET_MS = 7000;
const urlCache = new Map();
const inFlight = new Map();

// ---------------- 基础工具 ----------------

const randomHex = (len) => {
  if (cryptoApi && typeof cryptoApi.randomBytes === 'function') {
    try {
      const raw = cryptoApi.randomBytes(Math.ceil(len / 2));
      if (typeof raw === 'string') {
        const s = raw.replace(/[^0-9a-f]/gi, '').toLowerCase();
        if (s.length >= len) return s.slice(0, len);
      } else if (raw && typeof raw.length === 'number') {
        let out = '';
        for (let i = 0; i < raw.length && out.length < len; i++) {
          out += (raw[i] & 0xff).toString(16).padStart(2, '0');
        }
        if (out.length >= len) return out.slice(0, len);
      }
    } catch (e) {}
  }
  const chars = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < len; i++) out += chars.charAt(Math.floor(Math.random() * 16));
  return out;
};

const deviceId = BODIAN_CONFIG.devid || randomHex(32);

const toText = (value) => {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch (e) {
      return '';
    }
  }
  return String(value);
};

const parseJson = (raw, label) => {
  if (raw && typeof raw === 'object') return raw;
  const text = toText(raw);
  try {
    return JSON.parse(text);
  } catch (e) {
    const err = new Error(label + '响应不是合法 JSON: ' + text.slice(0, 120));
    err.code = 'parse';
    throw err;
  }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cacheGet = (key) => {
  const entry = urlCache.get(key);
  if (!entry) return null;
  const ttl = entry.miss ? CACHE_TTL_NEG_MS : CACHE_TTL_OK_MS;
  if (Date.now() - entry.ts > ttl) {
    urlCache.delete(key);
    return null;
  }
  urlCache.delete(key);
  urlCache.set(key, entry);
  return entry;
};

const cacheSet = (key, url, errorMsg) => {
  if (urlCache.has(key)) urlCache.delete(key);
  else if (urlCache.size >= CACHE_MAX) {
    const oldest = urlCache.keys().next().value;
    if (oldest !== undefined) urlCache.delete(oldest);
  }
  urlCache.set(key, { url: url || '', errorMsg: errorMsg || '', miss: !url, ts: Date.now() });
};

// 兼容 AnhePlayer (Rust 端固定返回文本且要求 method 大写)、MELUNE 自定音源 v2 与洛雪桌面端
const httpRequest = (url, options) =>
  new Promise((resolve, reject) => {
    const opts = Object.assign({}, options);
    if (opts.method) opts.method = String(opts.method).toUpperCase();
    request(url, opts, (err, resp, body) => {
      if (err) {
        reject(err);
        return;
      }
      const payload = body !== undefined && body !== null ? body : resp && resp.body;
      const status = Number((resp && (resp.statusCode || resp.status)) || 0);
      if (payload == null || payload === '') {
        const e = new Error('empty response' + (status ? ' (HTTP ' + status + ')' : ''));
        e.httpStatus = status;
        reject(e);
        return;
      }
      resolve(toText(payload));
    });
  });

const buildHeaders = (useAnon) => {
  const h = {
    'User-Agent': BODIAN_UA,
    Accept: 'application/json',
    plat: 'win',
    channel: 'W1',
    ver: '1.1.7',
    svrver: '13',
    'api-ver': 'application/json',
    brand: 'Windows',
    net: 'wifi',
    devid: deviceId,
    qimei36: deviceId,
  };
  if (!useAnon && BODIAN_CONFIG.uid && BODIAN_CONFIG.token) {
    h.uid = String(BODIAN_CONFIG.uid);
    h.token = BODIAN_CONFIG.token;
  }
  return h;
};

const safeURL = (val) => {
  const s = String(val || '');
  return /^https?:\/\//i.test(s) ? s : '';
};

const isAllowedFormat = (fmt) => {
  if (!fmt) return true;
  return fmt === 'mp3' || fmt === 'flac' || fmt === 'm4a' || fmt === 'aac' || fmt === 'wav' || fmt === 'ogg';
};

const pick = (...values) => {
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return '';
};

// ---------------- 波点取链（带缓存 / 熔断 / 匿名兜底） ----------------

const fetchBodianAudio = async (rid, br, timeoutMs, useAnon) => {
  let query =
    'devId=' + encodeURIComponent(deviceId) +
    '&musicId=' + encodeURIComponent(rid) +
    '&br=' + encodeURIComponent(br) +
    '&freeSign=';
  if (!useAnon && BODIAN_CONFIG.uid && BODIAN_CONFIG.token) {
    query += '&uid=' + encodeURIComponent(BODIAN_CONFIG.uid) + '&token=' + encodeURIComponent(BODIAN_CONFIG.token);
  }
  const url = API_BASE + '?' + query;
  const raw = await httpRequest(url, {
    method: 'GET',
    headers: buildHeaders(useAnon),
    timeout: timeoutMs || 4500,
  });
  return parseJson(raw, '波点取链');
};

const resolveBodianUrlUncached = async (rid, type) => {
  const brList = BR_MAP[type];
  if (!brList) throw new Error('不支持的音质: ' + type);

  const deadline = Date.now() + BUDGET_MS;
  const hasAuth = Boolean(BODIAN_CONFIG.uid && BODIAN_CONFIG.token);
  let lastErr = null;
  let forceAnon = false;
  let sawRegion = false;
  let sawOffline = false;
  let retriedTransient = false;

  for (let i = 0; i < brList.length; i++) {
    const rem = deadline - Date.now();
    if (rem < 800) break;
    const br = brList[i];
    let res;
    try {
      res = await fetchBodianAudio(rid, br, Math.min(i === 0 ? 4500 : 3200, rem), false);
    } catch (e) {
      lastErr = e;
      if (!retriedTransient && deadline - Date.now() > 1600) {
        retriedTransient = true;
        await sleep(180);
        i -= 1;
      }
      continue;
    }

    if (!res || typeof res !== 'object') {
      lastErr = new Error('波点返回无效数据');
      continue;
    }

    const code = Number(res.code);
    if (code !== 200) {
      const msg = res.msg ? ' ' + res.msg : '';
      if (SIGNED_OUT_CODES.indexOf(code) !== -1) {
        lastErr = new Error('波点登录已失效，请检查 uid/token');
        if (hasAuth) {
          forceAnon = true;
          break;
        }
        break;
      }
      if (code === 407) {
        sawRegion = true;
        lastErr = new Error('波点地区限制 (code: 407)' + msg);
        break;
      }
      if (code === OFFLINE_CODE) {
        sawOffline = true;
        lastErr = new Error('波点歌曲已下线 (code: 20012)' + msg);
        break;
      }
      if (NO_STREAM_CODES.indexOf(code) !== -1) {
        lastErr = new Error('波点无播放权限 (code: ' + code + ')' + msg);
        continue;
      }
      lastErr = new Error('波点接口错误 (code: ' + code + ')' + msg);
      continue;
    }

    const data = res.data || {};
    const fmt = String(data.format || '').toLowerCase();
    const audioUrl = safeURL(data.audioHttpsUrl) || safeURL(data.audioUrl);
    if (audioUrl && isAllowedFormat(fmt)) {
      return { url: audioUrl, negCache: false };
    }
    lastErr = new Error('波点未返回可用的音频直链');
  }

  // 若配置了登录态但遇失效或无流，在预算内自动降级匿名直连再探一次 320/128
  if ((forceAnon || hasAuth) && !sawRegion && !sawOffline && deadline - Date.now() > 1000) {
    const anonBrs = [320, 128];
    for (let j = 0; j < anonBrs.length; j++) {
      const rem = deadline - Date.now();
      if (rem < 900) break;
      try {
        const res = await fetchBodianAudio(rid, anonBrs[j], Math.min(2800, rem), true);
        const code = Number(res && res.code);
        if (code === 407) {
          sawRegion = true;
          lastErr = new Error('波点地区限制 (code: 407)');
          break;
        }
        if (code === OFFLINE_CODE) {
          sawOffline = true;
          lastErr = new Error('波点歌曲已下线 (code: 20012)');
          break;
        }
        if (code === 200 && res.data) {
          const fmt = String(res.data.format || '').toLowerCase();
          const audioUrl = safeURL(res.data.audioHttpsUrl) || safeURL(res.data.audioUrl);
          if (audioUrl && isAllowedFormat(fmt)) {
            return { url: audioUrl, negCache: false };
          }
        }
      } catch (e) {
        lastErr = e;
      }
    }
  }

  const err = lastErr || new Error('获取波点音乐链接失败');
  err.negCache = sawRegion || sawOffline;
  throw err;
};

const getBodianUrl = async (rid, type) => {
  const key = rid + '|' + type + '|' + (BODIAN_CONFIG.uid || 'anon');
  const hit = cacheGet(key);
  if (hit) {
    if (hit.miss) throw new Error(hit.errorMsg || '波点暂无可用直链');
    return hit.url;
  }
  if (inFlight.has(key)) return inFlight.get(key);

  const task = resolveBodianUrlUncached(rid, type)
    .then((out) => {
      inFlight.delete(key);
      cacheSet(key, out.url, '');
      return out.url;
    })
    .catch((err) => {
      inFlight.delete(key);
      if (err && err.negCache) {
        cacheSet(key, '', err.message);
      }
      throw err;
    });
  inFlight.set(key, task);
  return task;
};

// ---------------- 业务分派 ----------------

const getMusicUrl = async (source, musicInfo, type) => {
  if (!musicInfo) throw new Error('缺少歌曲信息');
  if (source !== 'kw') throw new Error('不支持的音源: ' + source);
  const meta = (musicInfo && musicInfo.meta) || {};
  const rid = pick(musicInfo.songmid, meta.songId, musicInfo.rid, musicInfo.hash, musicInfo.id);
  if (!rid || !/^\d+$/.test(String(rid))) throw new Error('无效的酷我/波点歌曲 ID');
  return getBodianUrl(String(rid), type);
};

// ---------------- 洛雪事件注册 ----------------

on(EVENT_NAMES.request, ({ source, action, info }) => {
  if (action !== 'musicUrl') return Promise.reject(new Error('不支持的操作'));
  return getMusicUrl(source, info.musicInfo, info.type)
    .then((url) => {
      console.log('[波点直连音源 v2.0.0] ' + source + ' ' + info.type + ' 取链成功');
      return url;
    })
    .catch((err) => {
      console.log('[波点直连音源 v2.0.0] ' + source + ' ' + info.type + ' 取链失败: ' + err.message);
      return Promise.reject(err);
    });
});

// 波点与酷我共用歌曲 ID，因此在 LX/AnhePlayer/MELUNE 自定音源 中注册为 kw 源
send(EVENT_NAMES.inited, {
  openDevTools: false,
  sources: {
    kw: { name: '波点音乐 (酷我 v2)', type: 'music', actions: ['musicUrl'], qualitys: QUALS },
  },
});
