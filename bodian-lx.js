/**
 * @name 波点音乐直连音源（LX / AnhePlayer 版）
 * @description 基于波点音乐官方 API (bd-api.kuwo.cn) 获取音频直链，适配洛雪音乐 (globalThis.lx) 与 AnhePlayer
 * @version 1.0.0
 * @author custom
 */

const { EVENT_NAMES, request, on, send } = globalThis.lx;
const cryptoApi = globalThis.lx.utils && globalThis.lx.utils.crypto;

// ---------------- 可选配置 ----------------
// 不登录（游客）可直接播放免费歌曲（含 FLAC / Hi-Res）。
// 若需播放会员/付费歌曲，填入你波点账号同一设备下的 uid / token / devid。
const BODIAN_CONFIG = {
  uid: '',
  token: '',
  devid: '',
};

const API_BASE = 'https://bd-api.kuwo.cn/api/play/music/v2/audioUrl';
const BODIAN_UA = 'Dart/3.3 (dart:io)';
const QUALS = ['128k', '320k', 'flac', 'flac24bit'];

// 波点 br 档位映射（按优先级降级尝试）
// 实测规律：20000 = Hi-Res FLAC (RS01)，2000 = 无损 FLAC (F000)，320 常返回 128k MP3，128 = 128k MP3
const BR_MAP = {
  '128k': [128],
  '320k': [20000, 320, 128],
  flac: [2000, 20000, 128],
  flac24bit: [20000, 2000, 128],
};

// 波点返回无播放权限的业务码（可尝试降级音质）
const NO_STREAM_CODES = [20012, 20018, 20019];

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
    throw new Error(label + '响应不是合法 JSON: ' + text.slice(0, 120));
  }
};

// 兼容 AnhePlayer (Rust 端固定返回文本且要求 method 大写) 与洛雪桌面端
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
      const status = resp && (resp.statusCode || resp.status);
      if (payload == null || payload === '') {
        reject(new Error('empty response' + (status ? ' (HTTP ' + status + ')' : '')));
        return;
      }
      resolve(toText(payload));
    });
  });

const buildHeaders = () => {
  const h = {
    'User-Agent': BODIAN_UA,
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
  if (BODIAN_CONFIG.uid && BODIAN_CONFIG.token) {
    h.uid = String(BODIAN_CONFIG.uid);
    h.token = BODIAN_CONFIG.token;
  }
  return h;
};

const safeURL = (val) => {
  const s = String(val || '');
  return /^https?:\/\//i.test(s) ? s : '';
};

const pick = (...values) => {
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return '';
};

// ---------------- 波点取链 ----------------

const fetchBodianAudio = async (rid, br, timeoutMs) => {
  let query =
    'devId=' + encodeURIComponent(deviceId) +
    '&musicId=' + encodeURIComponent(rid) +
    '&br=' + encodeURIComponent(br) +
    '&freeSign=';
  if (BODIAN_CONFIG.uid && BODIAN_CONFIG.token) {
    query += '&uid=' + encodeURIComponent(BODIAN_CONFIG.uid) + '&token=' + encodeURIComponent(BODIAN_CONFIG.token);
  }
  const url = API_BASE + '?' + query;
  const raw = await httpRequest(url, {
    method: 'GET',
    headers: buildHeaders(),
    timeout: timeoutMs || 8000,
  });
  return parseJson(raw, '波点取链');
};

const getBodianUrl = async (rid, type) => {
  const brList = BR_MAP[type];
  if (!brList) throw new Error('不支持的音质: ' + type);

  let lastErr = null;
  for (let i = 0; i < brList.length; i++) {
    const br = brList[i];
    let res;
    try {
      res = await fetchBodianAudio(rid, br, i === 0 ? 8000 : 5000);
    } catch (e) {
      lastErr = e;
      continue;
    }

    if (!res || typeof res !== 'object') {
      lastErr = new Error('波点返回无效数据');
      continue;
    }

    const code = Number(res.code);
    if (code !== 200) {
      const msg = res.msg ? ' ' + res.msg : '';
      if (code === -101 || code === 11012) {
        throw new Error('波点登录已失效，请检查 uid/token');
      }
      if (code === 407) {
        throw new Error('波点地区限制 (code: 407)' + msg);
      }
      if (NO_STREAM_CODES.indexOf(code) !== -1) {
        lastErr = new Error('波点无播放权限 (code: ' + code + ')' + msg);
        continue;
      }
      throw new Error('波点接口错误 (code: ' + code + ')' + msg);
    }

    const data = res.data || {};
    const fmt = String(data.format || '').toLowerCase();
    const audioUrl = safeURL(data.audioHttpsUrl) || safeURL(data.audioUrl);
    if (audioUrl && (fmt === 'mp3' || fmt === 'flac' || !fmt)) {
      return audioUrl;
    }
    lastErr = new Error('波点未返回可用的音频直链');
  }

  throw lastErr || new Error('获取波点音乐链接失败');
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
      console.log('[波点直连音源] ' + source + ' ' + info.type + ' 取链成功');
      return url;
    })
    .catch((err) => {
      console.log('[波点直连音源] ' + source + ' ' + info.type + ' 取链失败: ' + err.message);
      return Promise.reject(err);
    });
});

// 波点与酷我共用歌曲 ID，因此在 LX/AnhePlayer 中注册为 kw 源
send(EVENT_NAMES.inited, {
  openDevTools: false,
  sources: {
    kw: { name: '波点音乐 (酷我)', type: 'music', actions: ['musicUrl'], qualitys: QUALS },
  },
});
