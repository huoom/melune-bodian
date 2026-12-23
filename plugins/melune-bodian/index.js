/**
 * 波点音乐 (Bodian Music) for MELUNE (melune-ext/v1) - v1.3.1
 *
 * 严格遵循 ES2019 语法规范（零可选链 ?. / 零空值合并 ?? / 零 Unicode 属性正则），
 * 适配 Android / iOS / iPadOS / 桌面端与旧版 WebView。
 *
 * 网络透明声明：
 *   - 主业务 API：https://bd-api.kuwo.cn/api/
 *   - 扫码登录：https://bodian-oia.kuwo.cn/bodian/download.html
 *   - 短链展开：仅针对用户主动粘贴的波点/酷我分享链接
 */
'use strict';

var activeCleanup = null;

module.exports = defineMelunePlugin({
  async setup(ctx) {
    // ---------------- 常量 ----------------
    var PLUGIN_VERSION = '1.3.1';
    var API_BASE = 'https://bd-api.kuwo.cn/api/';
    var BODIAN_UA = 'Dart/3.3 (dart:io)';

    var STORE_SESSION = 'bd_session_v1';
    var STORE_PUBLIC = 'bd_public_v1';
    var STORE_DEVID = 'bd_devid_v1';
    var STORE_PREFS = 'bd_prefs_v1';
    var STORE_PINNED = 'bd_pinned_v1';

    var SOURCE_OTHERS = 4; // 公开歌单
    var SOURCE_OWN = 5;    // 自建歌单
    var SOURCE_LIKED = 13; // 我喜欢的音乐

    var SIGNED_OUT_CODES = [-101, 11012];
    var NO_STREAM_CODES = [20012, 20018, 20019];
    var VIP_PROBE_MUSIC_ID = '228908';

    var WRITE_BATCH_SIZE = 30;
    var DETAIL_PAGE_STEP = 100;

    var VERSION_PENALTY_RE = /\b(dj|remix|live|karaoke|instrumental|cover|mashup)\b|伴奏|纯音乐|翻唱|铃声|串烧|慢摇|电音|现场版|吉他版|钢琴版/i;
    var PLAYLIST_CAPACITY_ERROR_RE = /上限|已满|最多|超过|limit|max\s*(?:track|song|size|count)|exceed|full|overflow/i;
    var IGNORED_ARTISTS_RE = /^(?:未知歌手|未知|群星|various\s*artists|unknown)$/i;

    var HOT_KEYWORDS = ['周杰伦', '林俊杰', '陈奕迅', '邓紫棋', '薛之谦', '王菲', '粤语经典', '纯音乐'];

    var QUALITY_OPTIONS = [
      { id: 'standard', label: '标准 128k', short: '128K' },
      { id: 'high', label: '高清 320k', short: '320K' },
      { id: 'lossless', label: '无损 FLAC', short: 'FLAC' },
      { id: 'hires', label: '极品 Hi-Res', short: 'Hi-Res' },
      { id: 'follow', label: '智能跟随', short: '跟随' },
    ];

    var QUALITY_LABELS = {
      standard: '标准 128k',
      high: '高清 320k',
      lossless: '无损 FLAC',
      hires: '极品 Hi-Res',
      follow: '智能跟随',
    };

    var QUALITY_SHORT = {
      standard: '128K',
      high: '320K',
      lossless: 'FLAC',
      hires: 'Hi-Res',
      follow: '跟随',
    };

    // 波点接口 br 档位实测：20000=Hi-Res FLAC，2000=标准无损 FLAC，320=320k，128=128k
    var BR_MAP = {
      standard: [128],
      high: [20000, 320, 128],
      lossless: [2000, 20000, 128],
      hires: [20000, 2000, 128],
    };

    // ---------------- 状态 ----------------
    var prefs = {
      quality: 'lossless',
      enableAudioResolver: true,
      enableGlobalSearch: true,
      filterUnavailable: true,
    };

    var session = null;
    var publicProfile = { uid: '', nickname: '' };
    var deviceId = '';
    var pinnedMap = {};
    var coverReloadNonce = 0;

    // 顶部 4 页导航（对齐官方网易云源：简洁无二级标签拥挤）
    var activeTab = 'browse'; // 'browse' | 'search' | 'connect' | 'settings'

    // 发现与歌单状态
    var browseCache = {
      loaded: false,
      loading: false,
      error: '',
      daily: [],
      featured: [],
      squarePage: 1,
      charts: [],
      showAllCharts: false,
      showAllUserPlaylists: false,
    };

    // 用户歌单（含「我喜欢的音乐」首位卡片 + 自建 + 收藏）
    var userPlaylists = [];
    var loadingPlaylists = false;
    var likedPlaylistId = '';
    var ownPlaylistIdSet = {};
    var savedPlaylistIdSet = {};

    // 当前打开的歌单 / 榜单 / 每日推荐详情
    var selectedPlaylist = null;
    var detailRequestSeq = 0;

    // 一键 4 并发导入弥音状态
    var importing = {
      active: false,
      playlistName: '',
      done: 0,
      total: 0,
      matched: 0,
      statusText: '',
    };
    var lastImportResult = null; // { listId, name, added, total, missedTracks, volumeNames }

    // 搜索状态
    var searchQuery = '';
    var searching = false;
    var searchPage = 1;
    var searchTotal = 0;
    var searchResults = [];

    // 链接直读与登录状态
    var linkInput = '';
    var parsingLink = false;
    var tokenInput = '';
    var qrState = {
      active: false,
      qrCode: '',
      qrUrl: '',
      statusText: '',
      polling: false,
      error: '',
    };
    var qrPollTimer = null;
    var qrDeadline = 0;

    var disposed = false;

    // ---------------- 基础工具（严格 ES2019） ----------------
    function safeStr(v) {
      return v === undefined || v === null ? '' : String(v);
    }

    function safeTrim(v) {
      return safeStr(v).trim();
    }

    function safeLine(v) {
      return safeStr(v).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function safeUrl(v) {
      var s = safeTrim(v);
      return /^https?:\/\//i.test(s) ? s : '';
    }

    function coverUrl(v, bustCache) {
      var u = safeUrl(v);
      if (!u) return '';
      u = u.replace(/^http:\/\//i, 'https://');
      u = u.replace(/\.webp(?=$|[?#])/i, '.jpg');
      if (bustCache && coverReloadNonce > 0) {
        u = u + (u.indexOf('?') === -1 ? '?' : '&') + '_cb=' + coverReloadNonce;
      }
      return u;
    }

    function digitsOnly(v) {
      var s = safeTrim(v);
      return /^\d+$/.test(s) && Number(s) > 0 ? s : '';
    }

    function sleep(ms) {
      return new Promise(function (resolve) {
        setTimeout(resolve, Math.max(0, ms || 0));
      });
    }

    function buildQuery(params) {
      var parts = [];
      if (!params) return '';
      var keys = Object.keys(params);
      for (var i = 0; i < keys.length; i += 1) {
        var k = keys[i];
        var v = params[k];
        if (v === undefined || v === null) continue;
        parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
      }
      return parts.join('&');
    }

    function randomHex(len) {
      var chars = '0123456789abcdef';
      var out = '';
      for (var i = 0; i < len; i += 1) {
        out += chars.charAt(Math.floor(Math.random() * 16));
      }
      return out;
    }

    function formatDuration(sec) {
      var n = Math.max(0, Math.round(Number(sec) || 0));
      if (!n) return '';
      var m = Math.floor(n / 60);
      var s = n % 60;
      return m + ':' + (s < 10 ? '0' : '') + s;
    }

    function formatDateValue(raw) {
      if (raw === undefined || raw === null || raw === '') return '';
      var str = safeTrim(raw);
      if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(str)) {
        return str.replace(/\//g, '-').slice(0, 10);
      }
      var num = Number(str);
      if (!isFinite(num) || num <= 0) return '';
      var ms = num < 100000000000 ? num * 1000 : num;
      var d = new Date(ms);
      if (isNaN(d.getTime()) || d.getFullYear() < 2000 || d.getFullYear() > 2100) return '';
      var y = d.getFullYear();
      var mo = d.getMonth() + 1;
      var da = d.getDate();
      return y + '-' + (mo < 10 ? '0' : '') + mo + '-' + (da < 10 ? '0' : '') + da;
    }

    // 保留 ASCII、拉丁扩展（法/西/德）、西里尔（俄语）、中日韩字符
    function normalizeMatchText(input) {
      return safeStr(input)
        .toLowerCase()
        .replace(/[\uFF01-\uFF5E]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xfee0); })
        .replace(/[（(\[【][^）)\]】]{0,40}[）)\]】]/g, ' ')
        .replace(/[^0-9a-zA-Z\u00c0-\u024f\u0400-\u04ff\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    function normalizeCmp(s) {
      return normalizeMatchText(s).replace(/\s+/g, '');
    }

    function splitArtistTokens(artist) {
      var raw = safeStr(artist).split(/\s*(?:\/|、|&|,|，|\||;|\bfeat\.?\b|\bft\.?\b|\bx\b)\s*/i);
      var out = [];
      for (var i = 0; i < raw.length; i += 1) {
        var piece = safeTrim(raw[i]);
        if (!piece || IGNORED_ARTISTS_RE.test(piece)) continue;
        var norm = normalizeMatchText(piece);
        if (norm.length >= 1) out.push(norm);
      }
      return out;
    }

    function extractPrimaryArtist(artistStr) {
      var raw = safeStr(artistStr).split(/[/、&,，]+/)[0] || '';
      var clean = safeTrim(raw);
      return IGNORED_ARTISTS_RE.test(clean) ? '' : clean;
    }

    function trackKeyOf(song) {
      if (!song) return '';
      if (song.id) return String(song.id);
      return normalizeCmp(song.title) + '|' + normalizeCmp(song.artist);
    }

    function toast(msg, durationMs) {
      if (ctx.ui && typeof ctx.ui.toast === 'function') {
        ctx.ui.toast(msg, durationMs);
      }
    }

    function haptic(kind) {
      if (ctx.ui && typeof ctx.ui.haptic === 'function') {
        ctx.ui.haptic(kind);
      }
    }

    function refreshUI() {
      if (!disposed && ctx.ui && typeof ctx.ui.refreshPanel === 'function') {
        ctx.ui.refreshPanel();
      }
    }

    // ---------------- VIP 信息提取 ----------------
    function extractVipInfo(userObj, rootObj) {
      var u = userObj || {};
      var r = rootObj || {};
      var vipContainers = [];
      var candidateKeys = ['vipInfo', 'memberInfo', 'userVip', 'vip', 'svipInfo', 'payInfo'];
      for (var i = 0; i < candidateKeys.length; i += 1) {
        var ck = candidateKeys[i];
        if (u[ck] && typeof u[ck] === 'object') vipContainers.push(u[ck]);
        if (r[ck] && typeof r[ck] === 'object') vipContainers.push(r[ck]);
      }

      var isVip = false;
      var isSvip = false;
      var expireText = '';

      function scanObj(obj) {
        if (!obj || typeof obj !== 'object') return;
        var keys = Object.keys(obj);
        for (var j = 0; j < keys.length; j += 1) {
          var k = keys[j];
          var val = obj[k];
          var lk = k.toLowerCase();
          if (lk === 'isvip' || lk === 'viptype' || lk === 'vipstatus' || lk === 'musicvip' || lk === 'svip' || lk === 'issvip') {
            if (val === true || Number(val) > 0) {
              isVip = true;
              if (lk.indexOf('svip') !== -1) isSvip = true;
            }
          }
          if (!expireText && (lk.indexOf('expire') !== -1 || lk.indexOf('endtime') !== -1 || lk.indexOf('validtime') !== -1)) {
            var formatted = formatDateValue(val);
            if (formatted) expireText = formatted;
          }
        }
      }

      scanObj(u);
      scanObj(r);
      for (var ci = 0; ci < vipContainers.length; ci += 1) {
        var vc = vipContainers[ci];
        scanObj(vc);
        if (Number(vc.status) > 0 || vc.valid === true) isVip = true;
        if (!expireText) {
          var surplus = Number(vc.surplusDays || vc.remainDays || 0);
          if (surplus > 0 && surplus < 36500) {
            expireText = formatDateValue(Date.now() + surplus * 86400000);
            isVip = true;
          }
        }
      }

      if (expireText) {
        var expMs = new Date(expireText + 'T23:59:59').getTime();
        if (!isNaN(expMs) && expMs > Date.now()) isVip = true;
      }

      return {
        isVip: isVip,
        vipLabel: isVip ? (isSvip ? '波点 SVIP' : '波点 VIP') : '普通账号',
        vipExpireText: expireText,
      };
    }

    // ---------------- 持久化存储 ----------------
    async function loadPersistentState() {
      var savedDevid = await ctx.storage.get(STORE_DEVID, '');
      if (savedDevid && typeof savedDevid === 'string' && savedDevid.length >= 16) {
        deviceId = savedDevid;
      } else {
        deviceId = randomHex(32);
        await ctx.storage.set(STORE_DEVID, deviceId);
      }

      var savedPrefs = await ctx.storage.get(STORE_PREFS, null);
      if (savedPrefs && typeof savedPrefs === 'object') {
        var pkeys = Object.keys(prefs);
        for (var i = 0; i < pkeys.length; i += 1) {
          var k = pkeys[i];
          if (savedPrefs[k] !== undefined) prefs[k] = savedPrefs[k];
        }
      }

      var savedSess = await ctx.storage.get(STORE_SESSION, null);
      if (savedSess && savedSess.uid && savedSess.token) {
        session = {
          uid: String(savedSess.uid),
          token: String(savedSess.token),
          nickname: safeStr(savedSess.nickname) || '波点用户',
          avatar: coverUrl(savedSess.avatar, false),
          isVip: Boolean(savedSess.isVip),
          vipLabel: safeStr(savedSess.vipLabel) || (savedSess.isVip ? '波点 VIP' : '普通账号'),
          vipExpireText: safeStr(savedSess.vipExpireText),
        };
      }

      var savedPub = await ctx.storage.get(STORE_PUBLIC, null);
      if (savedPub && savedPub.uid) {
        publicProfile = {
          uid: String(savedPub.uid),
          nickname: safeStr(savedPub.nickname) || ('UID ' + savedPub.uid),
        };
      }

      var savedPins = await ctx.storage.get(STORE_PINNED, {});
      if (savedPins && typeof savedPins === 'object' && !Array.isArray(savedPins)) {
        pinnedMap = savedPins;
      }
    }

    function savePrefs() {
      return ctx.storage.set(STORE_PREFS, prefs);
    }

    function saveSession(next) {
      session = next || null;
      if (session) return ctx.storage.set(STORE_SESSION, session);
      return ctx.storage.remove(STORE_SESSION);
    }

    function savePublicProfile(next) {
      publicProfile = next && next.uid
        ? { uid: String(next.uid), nickname: safeStr(next.nickname) || ('UID ' + next.uid) }
        : { uid: '', nickname: '' };
      if (publicProfile.uid) return ctx.storage.set(STORE_PUBLIC, publicProfile);
      return ctx.storage.remove(STORE_PUBLIC);
    }

    function savePinnedMap() {
      return ctx.storage.set(STORE_PINNED, pinnedMap);
    }

    function clearAccountCaches() {
      ownPlaylistIdSet = {};
      savedPlaylistIdSet = {};
      likedPlaylistId = '';
      userPlaylists = [];
    }

    // ---------------- 波点 HTTP 客户端 ----------------
    function bodianHeaders(extra, devOverride, includeAuth) {
      var dev = devOverride || deviceId;
      var h = {
        'User-Agent': BODIAN_UA,
        Accept: 'application/json',
        plat: 'win',
        channel: 'W1',
        ver: '1.1.7',
        svrver: '13',
        'api-ver': 'application/json',
        brand: 'Windows',
        net: 'wifi',
        devid: dev,
        qimei36: dev,
      };
      if (includeAuth && session && session.uid && session.token) {
        h.uid = String(session.uid);
        h.token = String(session.token);
      }
      if (extra) {
        var keys = Object.keys(extra);
        for (var i = 0; i < keys.length; i += 1) h[keys[i]] = extra[keys[i]];
      }
      return h;
    }

    async function apiRequest(path, options) {
      var opts = options || {};
      var method = opts.method ? String(opts.method).toUpperCase() : 'GET';
      var qObj = {};
      if (opts.query) {
        var qk = Object.keys(opts.query);
        for (var i = 0; i < qk.length; i += 1) {
          if (opts.query[qk[i]] !== undefined && opts.query[qk[i]] !== null) {
            qObj[qk[i]] = opts.query[qk[i]];
          }
        }
      }
      var useAuth = opts.sessionInQuery !== false && !opts.freshDevice;
      var usedSess = useAuth && session ? { uid: session.uid, token: session.token } : null;
      if (usedSess) {
        qObj.uid = String(usedSess.uid);
        qObj.token = String(usedSess.token);
      }
      var qs = buildQuery(qObj);
      var url = API_BASE + path + (qs ? '?' + qs : '');
      var reqHeaders = bodianHeaders(opts.headers, opts.freshDevice ? randomHex(32) : deviceId, useAuth);
      var reqPayload = {
        method: method,
        url: url,
        headers: reqHeaders,
        connectTimeoutMs: 5000,
        readTimeoutMs: opts.timeoutMs || 10000,
      };
      if (opts.body !== undefined) {
        reqHeaders['Content-Type'] = 'application/json';
        reqPayload.body = JSON.stringify(opts.body);
      }

      var res;
      try {
        res = await ctx.http.request(reqPayload);
      } catch (e) {
        throw new Error('无法连接波点音乐，请检查网络');
      }
      var bodyText = res && res.body ? String(res.body) : '';
      if (!bodyText) {
        throw new Error('波点接口返回空内容 (HTTP ' + (res && res.status ? res.status : '?') + ')');
      }
      var envJson = null;
      try {
        envJson = JSON.parse(bodyText);
      } catch (e2) {
        throw new Error('波点接口响应异常 (HTTP ' + (res && res.status ? res.status : '?') + ')');
      }
      if (!envJson || typeof envJson !== 'object') {
        throw new Error('波点接口返回无效数据');
      }
      var code = Number(envJson.code);
      if (code !== 200) {
        var msg = safeStr(envJson.msg);
        if (SIGNED_OUT_CODES.indexOf(code) !== -1) {
          if (session && (!usedSess || (session.uid === usedSess.uid && session.token === usedSess.token))) {
            await saveSession(null);
            clearAccountCaches();
          }
          var authErr = new Error('波点登录已失效，请重新登录');
          authErr.code = 'signIn';
          throw authErr;
        }
        if (code === 407) {
          var geoErr = new Error('仅限中国大陆地区播放 (407)');
          geoErr.code = 'region';
          throw geoErr;
        }
        if (NO_STREAM_CODES.indexOf(code) !== -1) {
          var noErr = new Error(msg || '暂无该歌曲播放权限 (' + code + ')');
          noErr.code = 'unavailable';
          throw noErr;
        }
        var apiErr = new Error((msg ? msg + ' ' : '') + '(' + code + ')');
        apiErr.code = 'api';
        throw apiErr;
      }
      return envJson.data;
    }

    function apiGet(path, query, opts) {
      var o = opts ? Object.assign({}, opts) : {};
      o.method = 'GET';
      o.query = query;
      return apiRequest(path, o);
    }

    function apiPost(path, body, opts) {
      var o = opts ? Object.assign({}, opts) : {};
      o.method = 'POST';
      o.body = body;
      return apiRequest(path, o);
    }

    // ---------------- 数据映射 ----------------
    function extractArtistNames(wire) {
      if (!wire) return '未知歌手';
      if (Array.isArray(wire.artists) && wire.artists.length) {
        var names = [];
        for (var i = 0; i < wire.artists.length; i += 1) {
          var n = safeTrim(wire.artists[i] && wire.artists[i].name);
          if (n) names.push(n);
        }
        if (names.length) return names.join(' / ');
      }
      return safeTrim(wire.artist) || '未知歌手';
    }

    function toSong(wire) {
      var w = wire || {};
      var rawId = safeStr(w.id !== undefined ? w.id : w.rid);
      var pay = w.payInfo || {};
      var unavail = Number(w.online) === 0 || Number(pay.cannotOnlinePlay) === 1;
      return {
        id: 'bd:' + rawId,
        _bdId: rawId,
        hash: '',
        title: safeLine(w.name || w.songName) || '未知歌曲',
        artist: safeLine(extractArtistNames(w)) || '未知歌手',
        album: safeLine(w.album || ''),
        albumId: safeStr(w.albumId || ''),
        duration: Math.max(0, Number(w.duration) || 0),
        coverUrl: coverUrl(w.albumPic || w.pic, false),
        sourcePluginId: 'melune-bodian',
        sourceTag: session && session.isVip ? '波点 VIP 源' : '波点音源',
        unavailable: unavail,
      };
    }

    function toPlaylistCard(wire, forcedSource, badgeOverride) {
      var w = wire || {};
      var src = forcedSource !== undefined ? Number(forcedSource) : Number(w.sourceType !== undefined ? w.sourceType : w.source || 0);
      var raw = safeStr(w.id !== undefined ? w.id : w.playlistId);
      var cnt = Number(w.musicCount !== undefined ? w.musicCount : (w.musicnum !== undefined ? w.musicnum : w.total)) || 0;
      return {
        id: 'pl-' + (src || 0) + '-' + raw,
        rawId: raw,
        source: src || 0,
        name: safeTrim(w.name || w.title) || '未命名歌单',
        coverUrl: coverUrl(w.pic || w.cover || w.imgUrl || w.albumPic, true),
        owner: safeTrim(w.creatorName || w.creator_name || w.nickname || ''),
        trackCount: cnt,
        badge: badgeOverride || (src === SOURCE_OWN ? '自建' : (src === SOURCE_LIKED ? '红心' : '精选')),
        saved: src === SOURCE_OTHERS && Boolean(w.collect),
        isLiked: false,
      };
    }

    function toChartCard(wire) {
      var w = wire || {};
      var raw = safeStr(w.id);
      var cnt = Number(w.total) || (Array.isArray(w.musics) ? w.musics.length : 0);
      return {
        id: 'bang-' + raw,
        rawId: raw,
        name: safeTrim(w.name) || '官方榜单',
        coverUrl: coverUrl(w.pic, true),
        subtitle: cnt ? (cnt + ' 首') : '官方热榜',
        trackCount: cnt,
      };
    }

    function filterTracksList(tracks) {
      var list = Array.isArray(tracks) ? tracks.slice() : [];
      if (prefs.filterUnavailable) {
        list = list.filter(function (s) { return s && !s.unavailable; });
      }
      return list;
    }

    function formatTracksForCopy(tracks) {
      var list = Array.isArray(tracks) ? tracks : [];
      var lines = [];
      for (var i = 0; i < list.length; i += 1) {
        var t = list[i];
        if (!t) continue;
        var title = safeLine(t.title);
        if (!title) continue;
        var artist = safeLine(t.artist);
        if (artist && !IGNORED_ARTISTS_RE.test(artist)) {
          lines.push(title + ' - ' + artist);
        } else {
          lines.push(title);
        }
      }
      return lines;
    }

    // ---------------- 音频直链解析（择优获取最高可用音质） ----------------
    function resolveTargetProfile(hostQuality) {
      var pref = prefs.quality;
      var hq = safeStr(hostQuality).toLowerCase();
      var mode = pref === 'follow' ? hq : pref;

      if (mode === '128' || mode === '128k' || mode === 'standard') {
        return { brs: BR_MAP.standard, wantedRank: 1 };
      }
      if (mode === '320' || mode === '320k') {
        return { brs: BR_MAP.high, wantedRank: 2 };
      }
      if (mode === 'flac' || mode === 'lossless' || mode === 'sq') {
        return { brs: BR_MAP.lossless, wantedRank: 3 };
      }
      return { brs: BR_MAP.hires, wantedRank: 4 };
    }

    function classifyAudioResult(fmt, bitrateNum) {
      if (fmt === 'flac') {
        if (bitrateNum >= 2500) return { quality: 'high', rank: 4, label: '波点 · Hi-Res' };
        return { quality: 'flac', rank: 3, label: '波点 · 无损' };
      }
      if (bitrateNum >= 300) return { quality: '320', rank: 2, label: '波点 · 320k' };
      return { quality: '128', rank: 1, label: '波点 · 128k' };
    }

    async function fetchAudioById(rawId, preferredQuality) {
      var clean = digitsOnly(rawId);
      if (!clean) return null;
      var profile = resolveTargetProfile(preferredQuality);
      var brs = profile.brs;
      var best = null;
      var bestRank = 0;
      var bestBitrate = 0;
      var lastErr = null;

      for (var i = 0; i < brs.length; i += 1) {
        var br = brs[i];
        try {
          var data = await apiGet('play/music/v2/audioUrl', {
            devId: deviceId,
            musicId: clean,
            br: br,
            freeSign: '',
          }, { timeoutMs: i === 0 ? 9000 : 6000 });
          if (!data || !data.audioUrl) continue;
          var fmt = safeStr(data.format).toLowerCase();
          if (fmt && fmt !== 'mp3' && fmt !== 'flac') continue;
          var streamUrl = safeUrl(data.audioHttpsUrl) || safeUrl(data.audioUrl);
          if (!streamUrl) continue;

          var bitrateNum = Number(data.bitrate) || br;
          var cls = classifyAudioResult(fmt, bitrateNum);
          if (!best || cls.rank > bestRank || (cls.rank === bestRank && bitrateNum > bestBitrate)) {
            bestRank = cls.rank;
            bestBitrate = bitrateNum;
            best = {
              url: streamUrl,
              quality: cls.quality,
              headers: { 'User-Agent': BODIAN_UA },
              sourceTag: session && session.isVip ? (cls.label + ' VIP') : cls.label,
              sourcePlatform: 'bodian',
              externalId: clean,
            };
          }
          if (bestRank >= profile.wantedRank) break;
        } catch (err) {
          lastErr = err;
          if (err && (err.code === 'region' || err.code === 'signIn')) throw err;
        }
      }

      if (!best && lastErr) {
        ctx.log('warn', '波点取链失败 #' + clean + ': ' + lastErr.message);
      }
      return best;
    }

    async function playBodianTrackList(tracks, startIndex) {
      var list = Array.isArray(tracks) ? tracks : [];
      if (!list.length) {
        toast('暂无可播放曲目');
        return;
      }
      if (!ctx.player || typeof ctx.player.playTracks !== 'function') {
        toast('当前客户端版本不支持插件直播，请升级弥音');
        return;
      }
      var safeIdx = Math.max(0, Math.min(list.length - 1, Number(startIndex) || 0));
      var target = list[safeIdx];
      var firstUrl = '';
      if (target && target._bdId && !target.unavailable) {
        var direct = await fetchAudioById(target._bdId, prefs.quality).catch(function () { return null; });
        if (direct && direct.url) firstUrl = direct.url;
      }
      var queueSongs = list.map(function (t, idx) {
        var row = {
          id: t.id || ('bd:' + t._bdId),
          hash: '',
          sourcePluginId: 'melune-bodian',
          sourceTag: session && session.isVip ? '波点 VIP 源' : '波点音源',
          title: t.title,
          artist: t.artist,
          album: t.album || '',
          coverUrl: t.coverUrl || '',
          duration: t.duration || 0,
        };
        if (idx === safeIdx && firstUrl) {
          row.resolvedUrl = firstUrl;
        }
        return row;
      });
      await ctx.player.playTracks(queueSongs, safeIdx);
      haptic('light');
    }

    // ---------------- 标准解灰 / 换源搜索 ----------------
    async function searchBodianCandidates(song) {
      if (!song || !song.title) return [];
      var primaryArtist = extractPrimaryArtist(song.artist);
      var kw = safeTrim(song.title + (primaryArtist ? ' ' + primaryArtist : ''));
      if (!kw) return [];
      var data = await apiGet('search/music/list', { keyword: kw, pn: 0, rn: 8, correct: 1 }).catch(function () { return null; });
      var list = (data && data.resultList) || [];
      var targetT = normalizeCmp(song.title);
      var srcArtists = splitArtistTokens(song.artist);
      var expectedQuality = (prefs.quality === 'hires' || prefs.quality === 'follow')
        ? 'high'
        : (prefs.quality === 'lossless' ? 'flac' : (prefs.quality === 'high' ? '320' : '128'));
      var out = [];

      for (var i = 0; i < list.length; i += 1) {
        var item = toSong(list[i]);
        if (item.unavailable) continue;
        var ct = normalizeCmp(item.title);
        var score = 0;
        if (targetT && ct === targetT) score += 0.55;
        else if (targetT && (ct.indexOf(targetT) !== -1 || targetT.indexOf(ct) !== -1)) score += 0.38;
        else continue;

        if (srcArtists.length > 0) {
          var candArtists = splitArtistTokens(item.artist);
          var artistHit = false;
          for (var si = 0; si < srcArtists.length && !artistHit; si += 1) {
            for (var ci = 0; ci < candArtists.length; ci += 1) {
              if (candArtists[ci] === srcArtists[si] ||
                  candArtists[ci].indexOf(srcArtists[si]) !== -1 ||
                  srcArtists[si].indexOf(candArtists[ci]) !== -1) {
                artistHit = true;
                break;
              }
            }
          }
          if (artistHit) score += 0.35;
          else continue;
        } else {
          score += 0.15;
        }

        if (song.duration > 0 && item.duration > 0) {
          var diff = Math.abs(song.duration - item.duration);
          if (diff > 18) continue;
          score += diff <= 4 ? 0.1 : 0.05;
        }
        if (VERSION_PENALTY_RE.test(item.title) && !VERSION_PENALTY_RE.test(song.title)) {
          score -= 0.25;
        }
        if (score < 0.5) continue;

        out.push({
          id: 'external:bodian:' + item._bdId,
          channel: 'external',
          channelLabel: session ? (session.isVip ? '波点 VIP 源' : '波点登录源') : '波点直连',
          provider: 'custom',
          sourcePlatform: 'bodian',
          externalId: item._bdId,
          title: item.title,
          artist: item.artist,
          album: item.album,
          duration: item.duration,
          quality: expectedQuality,
          score: Math.min(1, Number(score.toFixed(3))),
        });
      }
      out.sort(function (a, b) { return b.score - a.score; });
      return out.slice(0, 4);
    }

    ctx.registerAudioResolver({
      id: 'melune-bodian',
      label: '波点音乐扩展源',
      async searchCandidates(song, quality) {
        var rawId = safeStr(song && song.id);
        if (rawId.indexOf('bd:') === 0) {
          var clean = rawId.slice(3);
          if (/^\d+$/.test(clean)) {
            var qOut = (prefs.quality === 'hires' || quality === 'high') ? 'high' : (prefs.quality === 'standard' ? '128' : 'flac');
            return [
              {
                id: 'external:bodian:' + clean,
                channel: 'external',
                channelLabel: session && session.isVip ? '波点 VIP 直通' : '波点直通',
                provider: 'custom',
                sourcePlatform: 'bodian',
                externalId: clean,
                title: (song && song.title) || '',
                artist: (song && song.artist) || '',
                album: (song && song.album) || '',
                duration: (song && song.duration) || 0,
                quality: qOut,
                score: 1,
              },
            ];
          }
        }
        if (!prefs.enableAudioResolver) return [];
        return searchBodianCandidates(song).catch(function () { return []; });
      },
      async resolveCandidate(cand, quality) {
        if (!cand || cand.sourcePlatform !== 'bodian' || !cand.externalId) return null;
        return fetchAudioById(cand.externalId, quality);
      },
      async resolveFallback(song, quality) {
        var rawId = safeStr(song && song.id);
        if (rawId.indexOf('bd:') === 0) {
          return fetchAudioById(rawId.slice(3), quality);
        }
        if (!prefs.enableAudioResolver) return null;
        var tkey = trackKeyOf(song);
        var pinned = tkey && pinnedMap[tkey];
        if (pinned && pinned.externalId) {
          var pinnedRes = await fetchAudioById(pinned.externalId, quality).catch(function () { return null; });
          if (pinnedRes && pinnedRes.url) return pinnedRes;
        }
        var cands = await searchBodianCandidates(song).catch(function () { return []; });
        for (var i = 0; i < cands.length && i < 2; i += 1) {
          var resolved = await fetchAudioById(cands[i].externalId, quality).catch(function () { return null; });
          if (resolved && resolved.url) return resolved;
        }
        return null;
      },
      async getPinned(song) {
        var tkey = trackKeyOf(song);
        return (tkey && pinnedMap[tkey]) ? pinnedMap[tkey] : null;
      },
      async pin(song, candidate, resolvedUrl, headers) {
        var tkey = trackKeyOf(song);
        if (!tkey || !candidate) return;
        pinnedMap[tkey] = {
          trackKey: tkey,
          channel: 'external',
          provider: 'custom',
          sourcePlatform: 'bodian',
          externalId: safeStr(candidate.externalId),
          title: safeStr(candidate.title || (song && song.title)),
          artist: safeStr(candidate.artist || (song && song.artist)),
          quality: candidate.quality || 'flac',
          url: safeUrl(resolvedUrl),
          headers: headers || { 'User-Agent': BODIAN_UA },
          urlCachedAt: Date.now(),
        };
        await savePinnedMap();
      },
      async unpin(song) {
        var tkey = trackKeyOf(song);
        if (tkey && pinnedMap[tkey]) {
          delete pinnedMap[tkey];
          await savePinnedMap();
        }
      },
    });

    if (typeof ctx.registerSearchProvider === 'function') {
      ctx.registerSearchProvider({
        id: 'melune-bodian',
        label: '波点音乐',
        badge: 'BD',
        async search(query, page, pageSize) {
          if (!prefs.enableGlobalSearch) return { songs: [], total: 0 };
          var kw = safeTrim(query);
          if (!kw) return { songs: [], total: 0 };
          var pn = Math.max(0, (Number(page) || 1) - 1);
          var rn = Math.max(1, Math.min(50, Number(pageSize) || 30));
          var data = await apiGet('search/music/list', { keyword: kw, pn: pn, rn: rn, correct: 1 }).catch(function () { return null; });
          var list = (data && data.resultList) || [];
          var songs = filterTracksList(list.map(toSong));
          return { songs: songs, total: Number((data && data.total) || songs.length) };
        },
      });
    }

    // ---------------- 业务数据拉取 ----------------
    async function probeVipPlayback() {
      if (!session || !session.uid || !session.token) return false;
      try {
        var data = await apiGet('play/music/v2/audioUrl', {
          devId: deviceId,
          musicId: VIP_PROBE_MUSIC_ID,
          br: 128,
          freeSign: '',
        }, { timeoutMs: 6000 });
        return Boolean(data && data.audioUrl);
      } catch (e) {
        return false;
      }
    }

    async function loadProfile(uid, checkProbe) {
      var data = await apiGet('ucenter/users/pub/' + uid, { fromUid: uid, platform: 'ios' });
      var user = (data && data.userInfo) || data || {};
      var vip = extractVipInfo(user, data);
      if (checkProbe && !vip.isVip) {
        var canPlayVip = await probeVipPlayback();
        if (canPlayVip) {
          vip.isVip = true;
          vip.vipLabel = '波点 VIP';
        }
      }
      return {
        uid: String(user.id || uid),
        nickname: safeTrim(user.nickname || user.name) || ('用户 ' + uid),
        avatar: coverUrl(user.headImg || user.avatar, false),
        isVip: vip.isVip,
        vipLabel: vip.vipLabel,
        vipExpireText: vip.vipExpireText,
      };
    }

    async function loadBrowseHome(force) {
      if (browseCache.loading) return;
      if (browseCache.loaded && !force) return;
      if (force) coverReloadNonce += 1;
      browseCache.loading = true;
      browseCache.error = '';
      refreshUI();
      try {
        var res = await Promise.all([
          apiGet('service/home/module', { moduleId: 3 }).catch(function () { return {}; }),
          apiGet('service/home/module', { moduleId: 2 }).catch(function () { return {}; }),
          apiGet('service/home/bangNew').catch(function () { return []; }),
        ]);

        var dailyRaw = (res[0] && res[0].musicList) || [];
        if (!dailyRaw.length) {
          var fallbackBang = await apiGet('service/bang/16/musics', { pn: 1, rn: 25 }).catch(function () { return {}; });
          dailyRaw = (fallbackBang && fallbackBang.musics) || [];
        }
        browseCache.daily = filterTracksList(dailyRaw.map(toSong));

        browseCache.featured = ((res[1] && res[1].songList) || []).map(function (w) {
          return toPlaylistCard(w, undefined, '精选');
        });
        browseCache.squarePage = 1;

        var groups = Array.isArray(res[2]) ? res[2] : [];
        var charts = [];
        for (var i = 0; i < groups.length; i += 1) {
          var bangs = (groups[i] && groups[i].bangList) || [];
          for (var j = 0; j < bangs.length; j += 1) {
            if (bangs[j] && bangs[j].id) charts.push(toChartCard(bangs[j]));
          }
        }
        browseCache.charts = charts;

        if (!browseCache.daily.length && !browseCache.featured.length && !browseCache.charts.length) {
          browseCache.error = '暂时无法获取波点推荐，请稍后重试';
        }
        browseCache.loaded = true;
      } catch (e) {
        browseCache.error = (e && e.message) || '加载失败，请检查网络';
      } finally {
        browseCache.loading = false;
        refreshUI();
      }
    }

    async function loadNextFeaturedPage() {
      var nextPage = (browseCache.squarePage || 1) + 1;
      browseCache.loading = true;
      refreshUI();
      try {
        var data = await apiGet('service/category/playlist', { pn: nextPage, rn: 12 });
        var list = ((data && data.playLists) || []).map(function (w) {
          return toPlaylistCard(w, SOURCE_OTHERS, '精选');
        });
        if (list.length) {
          browseCache.featured = list;
          browseCache.squarePage = nextPage;
        } else {
          browseCache.squarePage = 0;
          await loadBrowseHome(true);
        }
      } catch (e) {
        toast('切换推荐歌单失败，请稍后重试');
      } finally {
        browseCache.loading = false;
        refreshUI();
      }
    }

    function extractPlaylistArray(payload) {
      if (!payload) return [];
      if (Array.isArray(payload)) return payload;
      var keys = ['playLists', 'playlists', 'list', 'result', 'resultList', 'data'];
      for (var i = 0; i < keys.length; i += 1) {
        if (Array.isArray(payload[keys[i]])) return payload[keys[i]];
      }
      return [];
    }

    async function fetchAllOwnPlaylists(uid) {
      var mine = [];
      var seen = {};
      for (var pn = 1; pn <= 5; pn += 1) {
        var resp = await apiGet('service/playlist/userCreate', { userId: uid, pn: pn, rn: 100 }).catch(function () { return null; });
        var arr = extractPlaylistArray(resp);
        if (!arr.length) break;
        var added = 0;
        for (var i = 0; i < arr.length; i += 1) {
          var w = arr[i];
          if (!w || typeof w !== 'object') continue;
          var card = toPlaylistCard(w, SOURCE_OWN, '自建');
          if (!card.rawId || seen[card.rawId]) continue;
          seen[card.rawId] = 1;
          mine.push(card);
          added += 1;
        }
        if (added === 0) break;
      }
      return { mine: mine, ownSet: seen };
    }

    async function fetchAllCollectedPlaylists(uid, ownSet) {
      var sourcesToTry = [SOURCE_OTHERS, SOURCE_OWN];
      var saved = [];
      var seen = {};
      for (var si = 0; si < sourcesToTry.length; si += 1) {
        var st = sourcesToTry[si];
        for (var pn = 1; pn <= 10; pn += 1) {
          var resp = await apiGet('service/collect/' + st + '/list', { userId: uid, pn: pn, rn: 100 }).catch(function () { return null; });
          var arr = extractPlaylistArray(resp);
          if (!arr.length) break;
          var addedPage = 0;
          for (var i = 0; i < arr.length; i += 1) {
            var raw = arr[i];
            if (!raw || typeof raw !== 'object') continue;
            var pid = safeStr(raw.id !== undefined ? raw.id : raw.playlistId);
            if (!pid || seen[pid] || ownSet[pid]) continue;
            var itemSrc = Number(raw.sourceType !== undefined ? raw.sourceType : (raw.source !== undefined ? raw.source : st));
            if (!itemSrc || isNaN(itemSrc)) itemSrc = st;
            var card = toPlaylistCard(raw, itemSrc, '收藏');
            card.saved = true;
            seen[pid] = 1;
            saved.push(card);
            addedPage += 1;
          }
          if (addedPage === 0) break;
        }
      }
      return { saved: saved, seenSet: seen };
    }

    async function loadUserPlaylists(targetUidOverride) {
      var targetUid = safeTrim(targetUidOverride || (session && session.uid) || (publicProfile && publicProfile.uid));
      if (!targetUid) return false;
      loadingPlaylists = true;
      refreshUI();
      try {
        var fondRes = await apiGet('service/playlist/fond', { userId: targetUid }).catch(function () { return {}; });
        var fondId = safeStr(fondRes && fondRes.id);
        var fondCount = Number((fondRes && (fondRes.musicCount !== undefined ? fondRes.musicCount : fondRes.total)) || 0);
        var fondCover = coverUrl(fondRes && (fondRes.pic || fondRes.cover || fondRes.imgUrl), true);
        if (session && String(session.uid) === targetUid) {
          likedPlaylistId = fondId;
        }

        var ownRes = await fetchAllOwnPlaylists(targetUid);
        var savedRes = await fetchAllCollectedPlaylists(targetUid, ownRes.ownSet);
        ownPlaylistIdSet = ownRes.ownSet;
        savedPlaylistIdSet = savedRes.seenSet;

        var combined = [];
        if (fondId) {
          combined.push({
            id: 'pl-liked-' + fondId,
            rawId: fondId,
            source: SOURCE_OWN,
            name: '我喜欢的音乐',
            coverUrl: fondCover,
            owner: (session && session.nickname) || publicProfile.nickname || '',
            trackCount: fondCount,
            badge: '红心',
            saved: false,
            isLiked: true,
          });
        }
        for (var i = 0; i < ownRes.mine.length; i += 1) {
          if (fondId && ownRes.mine[i].rawId === fondId) continue;
          combined.push(ownRes.mine[i]);
        }
        for (var j = 0; j < savedRes.saved.length; j += 1) {
          if (fondId && savedRes.saved[j].rawId === fondId) continue;
          combined.push(savedRes.saved[j]);
        }

        userPlaylists = combined;
        if (!session && combined.length > 0) {
          var prof = await loadProfile(targetUid, false).catch(function () { return null; });
          var nick = (prof && prof.nickname) || publicProfile.nickname || ('UID ' + targetUid);
          await savePublicProfile({ uid: targetUid, nickname: nick });
        }
        return combined.length > 0;
      } catch (e) {
        toast('同步波点歌单失败：' + ((e && e.message) || '请检查网络'));
        return false;
      } finally {
        loadingPlaylists = false;
        refreshUI();
      }
    }

    /**
     * 全量分页拉取波点歌单曲目（绕过波点后端先切片再过滤导致的单页 <100 截断问题）
     */
    async function fetchAllPlaylistTracks(rawId, source, expectedCount) {
      var rn = 100;
      var maxPages = 50;
      var tracks = [];
      var seen = {};
      var reportedTotal = Number(expectedCount || 0);
      var emptyStreak = 0;
      var dupStreak = 0;

      for (var pn = 1; pn <= maxPages; pn += 1) {
        var pageData = null;
        var pageErr = null;
        for (var att = 0; att < 3; att += 1) {
          try {
            pageData = await apiGet('service/playlist/' + rawId + '/musicList', {
              pn: pn,
              rn: rn,
              source: source,
            }, { timeoutMs: 12000 });
            pageErr = null;
            break;
          } catch (err) {
            pageErr = err;
            if (err && err.code === 'signIn') throw err;
            if (att < 2) await sleep(att === 0 ? 400 : 900);
          }
        }
        if (pageErr) {
          if (pn === 1) throw pageErr;
          break;
        }
        var pageTotal = Number((pageData && pageData.total) || 0);
        if (pageTotal > reportedTotal) reportedTotal = pageTotal;

        var list = (pageData && (pageData.list || pageData.musicList || pageData.resultList)) || [];
        if (!list.length) {
          emptyStreak += 1;
          var estPages = reportedTotal > 0 ? Math.ceil(reportedTotal / rn) : 0;
          if (emptyStreak >= 2 || !estPages || pn >= estPages) break;
          continue;
        }
        emptyStreak = 0;

        var addedThisPage = 0;
        for (var k = 0; k < list.length; k += 1) {
          var s = toSong(list[k]);
          if (!s._bdId || seen[s._bdId]) continue;
          seen[s._bdId] = 1;
          tracks.push(s);
          addedThisPage += 1;
        }
        if (addedThisPage === 0 && pn > 1) {
          dupStreak += 1;
          var estPagesDup = reportedTotal > 0 ? Math.ceil(reportedTotal / rn) : 0;
          if (dupStreak >= 2 || !estPagesDup || pn >= estPagesDup) break;
        } else {
          dupStreak = 0;
        }
      }

      return { tracks: tracks, total: reportedTotal || tracks.length };
    }

    async function loadPlaylistInfoAndTracks(rawId, hintSource, isLiked) {
      var order = [];
      var candidates = isLiked ? [SOURCE_OWN, SOURCE_LIKED, SOURCE_OTHERS] : [hintSource, SOURCE_OWN, SOURCE_OTHERS, SOURCE_LIKED];
      for (var i = 0; i < candidates.length; i += 1) {
        var st = Number(candidates[i] || 0);
        if (st && order.indexOf(st) === -1) order.push(st);
      }
      var fallbackFound = null;
      var foundInfo = null;
      var foundSource = 0;
      var foundResult = null;

      for (var j = 0; j < order.length; j += 1) {
        var candidateSrc = order[j];
        var info = null;
        try {
          info = await apiGet('service/playlist/info/' + rawId, { source: candidateSrc });
        } catch (err) {
          if (err && err.code === 'api') continue;
          throw err;
        }
        if (!info || !info.id) continue;

        var expectedCnt = Number(info.musicCount !== undefined ? info.musicCount : (info.musicnum !== undefined ? info.musicnum : info.total)) || 0;
        var resTracks = await fetchAllPlaylistTracks(rawId, candidateSrc, expectedCnt).catch(function () {
          return { tracks: [], total: expectedCnt };
        });

        if (resTracks.tracks.length > 0 || expectedCnt === 0) {
          foundInfo = info;
          foundSource = candidateSrc;
          foundResult = resTracks;
          break;
        }
        if (!fallbackFound) {
          fallbackFound = { info: info, source: candidateSrc, result: resTracks };
        }
      }

      if (!foundInfo && fallbackFound) {
        foundInfo = fallbackFound.info;
        foundSource = fallbackFound.source;
        foundResult = fallbackFound.result;
      }
      if (!foundInfo) {
        // 兜底：部分「我喜欢」歌单 info 接口不返回，但 musicList 可直接读取
        if (isLiked) {
          var directLiked = await fetchAllPlaylistTracks(rawId, SOURCE_OWN, 0).catch(function () { return { tracks: [], total: 0 }; });
          if (!directLiked.tracks.length) {
            directLiked = await fetchAllPlaylistTracks(rawId, SOURCE_LIKED, 0).catch(function () { return { tracks: [], total: 0 }; });
          }
          return {
            info: { id: rawId, name: '我喜欢的音乐' },
            source: SOURCE_OWN,
            tracks: directLiked.tracks,
            total: directLiked.total,
            mine: true,
            saved: false,
          };
        }
        throw new Error('歌单不存在或未公开');
      }

      var isMine = Boolean(isLiked) || Boolean(ownPlaylistIdSet[String(rawId)]) ||
        (session && Number(foundInfo.creatorId) > 0 && Number(foundInfo.creatorId) === Number(session.uid));
      var isSaved = Boolean(savedPlaylistIdSet[String(rawId)]) || (foundSource === SOURCE_OTHERS && Boolean(foundInfo.collect));
      return {
        info: foundInfo,
        source: foundSource,
        tracks: foundResult.tracks,
        total: foundResult.total,
        mine: isMine,
        saved: isSaved,
      };
    }

    async function openBodianPlaylist(rawId, sourceHint, fallbackName, isLiked, coverHint) {
      var reqId = detailRequestSeq + 1;
      detailRequestSeq = reqId;
      selectedPlaylist = {
        kind: 'playlist',
        id: String(rawId),
        source: Number(sourceHint || 0),
        name: fallbackName || (isLiked ? '我喜欢的音乐' : '波点歌单'),
        coverUrl: coverHint || '',
        badge: isLiked ? '我喜欢' : '波点歌单',
        isLiked: Boolean(isLiked),
        isMine: Boolean(isLiked || ownPlaylistIdSet[String(rawId)]),
        saved: Boolean(savedPlaylistIdSet[String(rawId)]),
        tracks: [],
        allTracks: [],
        reportedTotal: 0,
        displayLimit: DETAIL_PAGE_STEP,
        loading: true,
      };
      activeTab = 'browse';
      refreshUI();
      try {
        var res = await loadPlaylistInfoAndTracks(rawId, sourceHint, isLiked);
        if (detailRequestSeq !== reqId || !selectedPlaylist) return;
        var filtered = filterTracksList(res.tracks);
        var plCover = coverUrl(res.info.pic || res.info.cover || res.info.imgUrl, true) ||
          selectedPlaylist.coverUrl ||
          (filtered[0] ? filtered[0].coverUrl : '') ||
          (res.tracks[0] ? res.tracks[0].coverUrl : '');
        if (isLiked && plCover) {
          for (var ui = 0; ui < userPlaylists.length; ui += 1) {
            if (userPlaylists[ui].isLiked && !userPlaylists[ui].coverUrl) {
              userPlaylists[ui].coverUrl = plCover;
            }
          }
        }
        selectedPlaylist = {
          kind: 'playlist',
          id: String(rawId),
          source: res.source,
          name: isLiked ? '我喜欢的音乐' : (safeTrim(res.info.name) || selectedPlaylist.name),
          coverUrl: plCover,
          badge: isLiked ? '我喜欢' : (res.mine ? '我的歌单' : '波点歌单'),
          isLiked: Boolean(isLiked),
          isMine: res.mine,
          saved: res.saved,
          tracks: filtered,
          allTracks: res.tracks,
          reportedTotal: res.total,
          displayLimit: DETAIL_PAGE_STEP,
          loading: false,
        };
      } catch (e) {
        if (detailRequestSeq !== reqId) return;
        toast('加载歌单失败：' + ((e && e.message) || '请稍后重试'));
        if (selectedPlaylist) selectedPlaylist.loading = false;
      } finally {
        if (detailRequestSeq === reqId) refreshUI();
      }
    }

    async function openBodianChart(rawId, fallbackName, coverHint) {
      var reqId = detailRequestSeq + 1;
      detailRequestSeq = reqId;
      selectedPlaylist = {
        kind: 'chart',
        id: String(rawId),
        source: 0,
        name: fallbackName || '波点热榜',
        coverUrl: coverHint || '',
        badge: '波点热榜',
        isLiked: false,
        isMine: false,
        saved: false,
        tracks: [],
        allTracks: [],
        reportedTotal: 0,
        displayLimit: DETAIL_PAGE_STEP,
        loading: true,
      };
      activeTab = 'browse';
      refreshUI();
      try {
        var allTracks = [];
        var seen = {};
        var firstData = null;
        for (var pn = 1; pn <= 3; pn += 1) {
          var data = await apiGet('service/bang/' + rawId + '/musics', { pn: pn, rn: 100 });
          if (pn === 1) firstData = data;
          var list = (data && data.musics) || [];
          if (!list.length) break;
          var added = 0;
          for (var i = 0; i < list.length; i += 1) {
            var s = toSong(list[i]);
            if (s._bdId && !seen[s._bdId]) {
              seen[s._bdId] = 1;
              allTracks.push(s);
              added += 1;
            }
          }
          var total = Number((firstData && firstData.total) || 0);
          if (added === 0 || (total > 0 && allTracks.length >= total)) break;
        }
        if (detailRequestSeq !== reqId || !selectedPlaylist) return;
        var filtered = filterTracksList(allTracks);
        selectedPlaylist = {
          kind: 'chart',
          id: String(rawId),
          source: 0,
          name: safeTrim(firstData && firstData.name) || selectedPlaylist.name,
          coverUrl: coverUrl(firstData && firstData.pic, true) || selectedPlaylist.coverUrl || (filtered[0] ? filtered[0].coverUrl : ''),
          badge: '波点热榜',
          isLiked: false,
          isMine: false,
          saved: false,
          tracks: filtered,
          allTracks: allTracks,
          reportedTotal: Number((firstData && firstData.total) || allTracks.length),
          displayLimit: DETAIL_PAGE_STEP,
          loading: false,
        };
      } catch (e) {
        if (detailRequestSeq !== reqId) return;
        toast('加载榜单失败：' + ((e && e.message) || '请稍后重试'));
        if (selectedPlaylist) selectedPlaylist.loading = false;
      } finally {
        if (detailRequestSeq === reqId) refreshUI();
      }
    }

    function openDailyDetail() {
      detailRequestSeq += 1;
      selectedPlaylist = {
        kind: 'daily',
        id: 'daily',
        source: 0,
        name: '波点 · 每日推荐',
        coverUrl: (browseCache.daily[0] && browseCache.daily[0].coverUrl) || '',
        badge: '每日推荐',
        isLiked: false,
        isMine: false,
        saved: false,
        tracks: browseCache.daily.slice(),
        allTracks: browseCache.daily.slice(),
        reportedTotal: browseCache.daily.length,
        displayLimit: DETAIL_PAGE_STEP,
        loading: false,
      };
      activeTab = 'browse';
      refreshUI();
    }

    // ---------------- 搜索 ----------------
    async function runSearch(keyword, page) {
      var kw = safeTrim(keyword !== undefined && keyword !== null ? keyword : searchQuery);
      var targetPage = Math.max(1, Number(page) || 1);
      searchQuery = kw;
      if (!kw) {
        searchResults = [];
        searchTotal = 0;
        searchPage = 1;
        refreshUI();
        return;
      }
      searching = true;
      refreshUI();
      try {
        var data = await apiGet('search/music/list', { keyword: kw, pn: targetPage - 1, rn: 30, correct: 1 });
        var list = (data && data.resultList) || [];
        var mapped = filterTracksList(list.map(toSong));
        if (targetPage === 1) {
          searchResults = mapped;
        } else {
          var seen = {};
          for (var i = 0; i < searchResults.length; i += 1) seen[searchResults[i]._bdId] = 1;
          for (var j = 0; j < mapped.length; j += 1) {
            if (!seen[mapped[j]._bdId]) {
              seen[mapped[j]._bdId] = 1;
              searchResults.push(mapped[j]);
            }
          }
        }
        searchPage = targetPage;
        searchTotal = Number((data && data.total) || searchResults.length);
      } catch (e) {
        if (targetPage === 1) searchResults = [];
        toast('搜索波点曲库失败，请稍后重试');
      } finally {
        searching = false;
        refreshUI();
      }
    }

    // ---------------- 分享链接 / UID 免登录直读 ----------------
    async function expandShortUrlIfNeeded(rawText) {
      var text = safeTrim(rawText);
      var shortMatch = /https?:\/\/(?:[a-z0-9-]+\.)?kuwo\.cn\/[^\s"'<>]+/i.exec(text);
      if (!shortMatch) return text;
      var url = shortMatch[0];
      // 已经包含明确歌单/用户 ID 参数时直接返回，避免无谓请求
      if (/(?:playlist_detail|playlist\/info)\/\d+/i.test(url) || /(?:^|[?&])(?:playlistId|playListId|pid)=\d+/i.test(url)) {
        return text;
      }
      try {
        var res = await ctx.http.request({
          method: 'GET',
          url: url,
          headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15' },
          connectTimeoutMs: 6000,
          readTimeoutMs: 8000,
        });
        var loc = (res && res.finalUrl) || (res && res.headers && (res.headers.location || res.headers.Location)) || '';
        var bodyUrl = '';
        if (res && typeof res.body === 'string') {
          var bm = res.body.match(/https?:\/\/(?:[a-z0-9-]+\.)?kuwo\.cn\/[^\s"'<>]+/i);
          if (bm) bodyUrl = bm[0];
        }
        return safeTrim(text + ' ' + loc + ' ' + bodyUrl);
      } catch (e) {
        return text;
      }
    }

    function parseLinkTarget(expandedText) {
      var text = safeTrim(expandedText);
      if (!text) return null;

      // 1. 明确的波点/酷我歌单链接或参数（避免误匹配 fromUid / userId）
      var plMatch =
        /playlist_detail\/(\d{4,})/i.exec(text) ||
        /playlist\/(?:info\/)?(\d{4,})/i.exec(text) ||
        /(?:^|[?&/#])(?:playlistId|playListId|pid)[=\/:](\d{4,})/i.exec(text) ||
        (/playlist/i.test(text) && /(?:^|[?&])id=(\d{4,})/i.exec(text));
      if (plMatch && plMatch[1]) {
        return { kind: 'playlist', id: plMatch[1] };
      }

      // 2. 明确的用户主页 / UID 参数
      var userMatch =
        /user(?:\/profile|\/home)?\/(\d{4,})/i.exec(text) ||
        /(?:^|[?&/#])(?:userId|uid)[=\/:](\d{4,})/i.exec(text);
      if (userMatch && userMatch[1]) {
        return { kind: 'user', id: userMatch[1] };
      }

      // 3. 纯数字 ID（或文本中提取唯一长数字 ID）
      var pure = /^\d{4,}$/.exec(text);
      if (pure) return { kind: 'auto', id: pure[0] };

      var fallbackDigits = /(\d{6,})/.exec(text);
      if (fallbackDigits) return { kind: 'auto', id: fallbackDigits[1] };

      return null;
    }

    async function handlePublicLinkOrUidSubmit(rawValue) {
      var initial = safeTrim(rawValue);
      if (!initial) {
        toast('请粘贴波点/酷我歌单链接、分享文案或 UID');
        return;
      }
      parsingLink = true;
      refreshUI();
      try {
        var expanded = await expandShortUrlIfNeeded(initial);
        var target = parseLinkTarget(expanded);
        if (!target) {
          toast('未识别到歌单链接或 UID，请在波点点击「分享 → 复制链接」');
          return;
        }

        if (target.kind === 'playlist') {
          linkInput = '';
          await openBodianPlaylist(target.id, SOURCE_OTHERS, '波点分享歌单', false, '');
          return;
        }

        if (target.kind === 'user') {
          linkInput = '';
          selectedPlaylist = null;
          activeTab = 'browse';
          var okUser = await loadUserPlaylists(target.id);
          toast(okUser ? ('已载入 ' + userPlaylists.length + ' 个公开歌单') : '未读取到公开歌单，请确认歌单已公开');
          return;
        }

        // kind === 'auto'：先尝试按歌单读取，再回退为用户 UID
        try {
          var plRes = await loadPlaylistInfoAndTracks(target.id, SOURCE_OTHERS, false);
          if (plRes && plRes.info) {
            linkInput = '';
            var filtered = filterTracksList(plRes.tracks);
            var plCover = coverUrl(plRes.info.pic || plRes.info.cover || plRes.info.imgUrl, true) || (filtered[0] ? filtered[0].coverUrl : '');
            detailRequestSeq += 1;
            selectedPlaylist = {
              kind: 'playlist',
              id: String(target.id),
              source: plRes.source,
              name: safeTrim(plRes.info.name) || '波点歌单',
              coverUrl: plCover,
              badge: plRes.mine ? '我的歌单' : '波点歌单',
              isLiked: false,
              isMine: plRes.mine,
              saved: plRes.saved,
              tracks: filtered,
              allTracks: plRes.tracks,
              reportedTotal: plRes.total,
              displayLimit: DETAIL_PAGE_STEP,
              loading: false,
            };
            activeTab = 'browse';
            refreshUI();
            return;
          }
        } catch (ignored) {
          // 回退为 UID 读取
        }

        selectedPlaylist = null;
        activeTab = 'browse';
        var okUid = await loadUserPlaylists(target.id);
        if (okUid) {
          linkInput = '';
          toast('已载入 UID ' + target.id + ' 的 ' + userPlaylists.length + ' 个公开歌单');
          return;
        }
        toast('未找到对应的波点歌单或公开用户');
      } finally {
        parsingLink = false;
        refreshUI();
      }
    }

    // ---------------- 智能匹配与 4 并发一键导入弥音（仿网易云源 v1.6.3） ----------------
    function scoreKugouCandidate(source, candidate) {
      if (!candidate || !candidate.hash) return -999;
      var srcTitleRaw = safeStr(source && source.title);
      var srcTitle = normalizeMatchText(srcTitleRaw);
      var candTitleRaw = safeStr(candidate.title);
      var candTitle = normalizeMatchText(candTitleRaw);
      if (!srcTitle || !candTitle) return 0;

      var score = 0;
      if (candTitle === srcTitle) {
        score += 52;
      } else if (candTitle.indexOf(srcTitle) !== -1 || srcTitle.indexOf(candTitle) !== -1) {
        var ratio = Math.min(candTitle.length, srcTitle.length) / Math.max(candTitle.length, srcTitle.length, 1);
        score += Math.round(24 + ratio * 20);
      } else {
        var srcWords = srcTitle.split(' ').filter(Boolean);
        var hits = 0;
        for (var wi = 0; wi < srcWords.length; wi += 1) {
          if (candTitle.indexOf(srcWords[wi]) !== -1) hits += 1;
        }
        if (srcWords.length > 0 && hits > 0) {
          score += Math.round((hits / srcWords.length) * 26);
        }
      }

      var srcArtists = splitArtistTokens(source && source.artist);
      var candArtists = splitArtistTokens(candidate.artist);
      if (srcArtists.length > 0 && candArtists.length > 0) {
        var artistMatched = false;
        for (var si = 0; si < srcArtists.length && !artistMatched; si += 1) {
          for (var ci = 0; ci < candArtists.length; ci += 1) {
            if (candArtists[ci] === srcArtists[si] ||
                candArtists[ci].indexOf(srcArtists[si]) !== -1 ||
                srcArtists[si].indexOf(candArtists[ci]) !== -1) {
              artistMatched = true;
              break;
            }
          }
        }
        score += artistMatched ? 34 : -10;
      } else if (srcArtists.length === 0) {
        score += 10;
      }

      var srcDur = Number((source && source.duration) || 0);
      var candDur = Number(candidate.duration || 0);
      if (srcDur > 20 && candDur > 20) {
        var diff = Math.abs(srcDur - candDur);
        if (diff <= 4) score += 16;
        else if (diff <= 12) score += 8;
        else if (diff > 45) score -= 18;
      }

      if (VERSION_PENALTY_RE.test(candTitleRaw) && !VERSION_PENALTY_RE.test(srcTitleRaw)) {
        score -= 34;
      }
      if (candidate.isGray) {
        score -= 12;
      }
      return score;
    }

    function pickBestKugouCandidate(source, candidates) {
      if (!Array.isArray(candidates) || !candidates.length) return null;
      var best = null;
      var bestScore = -999;
      for (var i = 0; i < candidates.length; i += 1) {
        var s = scoreKugouCandidate(source, candidates[i]);
        if (s > bestScore) {
          bestScore = s;
          best = candidates[i];
        }
      }
      return bestScore >= 38 ? { song: best, score: bestScore } : null;
    }

    async function searchKugouWithRetry(keyword) {
      var kw = safeTrim(keyword);
      if (!kw || !ctx.kugou || typeof ctx.kugou.searchSongs !== 'function') return [];
      for (var att = 0; att < 2; att += 1) {
        try {
          var res = await ctx.kugou.searchSongs(kw, 1, 8);
          return (res && res.songs) || [];
        } catch (err) {
          if (att === 0) await sleep(350);
        }
      }
      return [];
    }

    async function matchToKugouSong(track) {
      var rawTitle = safeLine(track.title);
      var cleanTitle = safeLine(rawTitle.replace(/[（(\[【][^）)\]】]{0,40}[）)\]】]/g, ' '));
      var primaryArtist = safeLine(extractPrimaryArtist(track.artist));
      var queries = [];
      var q1 = safeTrim(rawTitle + (primaryArtist ? ' ' + primaryArtist : ''));
      var q2 = safeTrim(cleanTitle + (primaryArtist ? ' ' + primaryArtist : ''));
      if (q1) queries.push(q1);
      if (q2 && q2 !== q1) queries.push(q2);
      if (cleanTitle && queries.indexOf(cleanTitle) === -1) queries.push(cleanTitle);

      var bestHit = null;
      for (var qi = 0; qi < queries.length; qi += 1) {
        var songs = await searchKugouWithRetry(queries[qi]);
        var hit = pickBestKugouCandidate(track, songs);
        if (hit && (!bestHit || hit.score > bestHit.score)) {
          bestHit = hit;
        }
        if (bestHit && bestHit.score >= 70) break;
      }
      return bestHit ? bestHit.song : null;
    }

    async function resolveSafeImportName(rawName) {
      var clean = safeTrim(rawName) || '波点歌单';
      var reservedRe = /^(?:我喜欢|我喜欢的音乐|我喜欢的歌曲|我收藏的|我收藏的音乐|我的喜欢|我的收藏|默认收藏|默认列表|本地音乐|红心歌单|喜欢|每日推荐|likes?|favorites?)$/i;
      if (reservedRe.test(clean) || (/喜欢的音乐$/.test(clean) && clean.indexOf('波点') === -1)) {
        clean = '波点 · ' + clean;
      }
      var existing = [];
      try {
        if (ctx.kugou && typeof ctx.kugou.listUserPlaylists === 'function') {
          existing = (await ctx.kugou.listUserPlaylists()) || [];
        }
      } catch (e) {
        existing = [];
      }
      var existingNames = {};
      for (var i = 0; i < existing.length; i += 1) {
        var nm = safeTrim(existing[i] && existing[i].name).toLowerCase();
        if (nm) existingNames[nm] = 1;
      }
      var candidate = clean.slice(0, 40);
      if (existingNames[candidate.toLowerCase()]) {
        candidate = (clean + '（波点导入）').slice(0, 40);
      }
      var seq = 2;
      while (existingNames[candidate.toLowerCase()] && seq <= 20) {
        var suffix = '（' + seq + '）';
        candidate = clean.slice(0, Math.max(1, 40 - suffix.length)) + suffix;
        seq += 1;
      }
      if (existingNames[candidate.toLowerCase()]) {
        var tsSuffix = ' ' + String(Date.now()).slice(-4);
        candidate = clean.slice(0, Math.max(1, 40 - tsSuffix.length)) + tsSuffix;
      }
      return candidate;
    }

    function buildSplitPlaylistName(baseName, volumeIndex) {
      var clean = safeTrim(baseName || '波点歌单') || '波点歌单';
      if (volumeIndex <= 1) return clean.slice(0, 40);
      var suffix = ' (' + volumeIndex + ')';
      return clean.slice(0, Math.max(1, 40 - suffix.length)) + suffix;
    }

    async function writeTracksInBatches(initialListId, baseName, tracksToAdd) {
      var activeListId = String(initialListId);
      var volumeIndex = 1;
      var volumeNames = [baseName];
      var totalAdded = 0;

      for (var offset = 0; offset < tracksToAdd.length; offset += WRITE_BATCH_SIZE) {
        var batch = tracksToAdd.slice(offset, offset + WRITE_BATCH_SIZE);
        for (var attempt = 0; attempt < 3; attempt += 1) {
          try {
            var added = await ctx.kugou.addTracksToPlaylist(activeListId, batch);
            totalAdded += (typeof added === 'number' && added >= 0) ? added : batch.length;
            break;
          } catch (err) {
            var errMsg = safeStr((err && (err.message || err.errmsg)) || err);
            if (PLAYLIST_CAPACITY_ERROR_RE.test(errMsg) && volumeIndex < 8) {
              volumeIndex += 1;
              var nextVolName = buildSplitPlaylistName(baseName, volumeIndex);
              var nextCreated = await ctx.kugou.createPlaylist(nextVolName, false);
              var nextId = nextCreated && (nextCreated.listId || nextCreated.id);
              if (!nextId) throw err;
              activeListId = String(nextId);
              volumeNames.push(nextVolName);
              importing.statusText = '歌单已满，自动分卷写入「' + nextVolName + '」';
              refreshUI();
              attempt = -1;
              continue;
            }
            if (attempt < 2) await sleep(attempt === 0 ? 600 : 1200);
          }
        }
        var written = Math.min(tracksToAdd.length, offset + batch.length);
        importing.statusText = '写入歌单 ' + written + '/' + tracksToAdd.length + ' 首…';
        refreshUI();
      }
      if (totalAdded === 0 && tracksToAdd.length > 0) {
        throw new Error('写入歌单曲目失败，请检查网络或弥音登录态');
      }
      return { totalAdded: totalAdded, volumeNames: volumeNames, firstListId: String(initialListId) };
    }

    async function importBodianPlaylist(playlistName, tracks) {
      if (importing.active) {
        toast('已有歌单正在导入中，请稍候');
        return;
      }
      if (!ctx.kugou || typeof ctx.kugou.createPlaylist !== 'function' || typeof ctx.kugou.addTracksToPlaylist !== 'function') {
        toast('当前客户端未授予歌单写入权限，请升级弥音');
        return;
      }
      var sourceTracks = Array.isArray(tracks) ? tracks.slice() : [];
      if (!sourceTracks.length) {
        toast('该歌单暂无可导入曲目');
        return;
      }

      lastImportResult = null;
      importing = {
        active: true,
        playlistName: playlistName || '波点歌单',
        done: 0,
        total: sourceTracks.length,
        matched: 0,
        statusText: '准备匹配曲库…',
      };
      refreshUI();

      try {
        var targetPlaylistName = await resolveSafeImportName(playlistName);
        importing.playlistName = targetPlaylistName;
        importing.statusText = '4 并发匹配 0/' + sourceTracks.length;
        refreshUI();

        var results = new Array(sourceTracks.length);
        var cursor = 0;
        var finished = 0;
        var matchedCount = 0;

        async function runWorker() {
          while (true) {
            var idx = cursor;
            cursor += 1;
            if (idx >= sourceTracks.length) break;
            var hit = await matchToKugouSong(sourceTracks[idx]).catch(function () { return null; });
            results[idx] = hit;
            finished += 1;
            if (hit) matchedCount += 1;
            importing.done = finished;
            importing.matched = matchedCount;
            if (finished % 4 === 0 || finished === sourceTracks.length) {
              importing.statusText = '4 并发匹配 ' + finished + '/' + sourceTracks.length + '（命中 ' + matchedCount + ' 首）';
              refreshUI();
            }
          }
        }

        var workerCount = Math.min(4, sourceTracks.length);
        var workers = [];
        for (var w = 0; w < workerCount; w += 1) workers.push(runWorker());
        await Promise.all(workers);

        var matchedSongs = [];
        var missedTracks = [];
        var seenHash = {};
        for (var i = 0; i < sourceTracks.length; i += 1) {
          var matched = results[i];
          if (matched && matched.hash) {
            var hKey = safeStr(matched.hash).toLowerCase();
            if (!seenHash[hKey]) {
              seenHash[hKey] = 1;
              matchedSongs.push(matched);
            }
          } else {
            missedTracks.push(sourceTracks[i]);
          }
        }

        if (!matchedSongs.length) {
          throw new Error('未匹配到可写入曲目，请确认弥音账号已登录');
        }

        importing.statusText = '正在创建歌单「' + targetPlaylistName + '」…';
        refreshUI();

        var created = await ctx.kugou.createPlaylist(targetPlaylistName, false);
        var listId = created && (created.listId || created.id);
        if (!listId) {
          throw new Error('创建歌单失败，请先登录弥音账号');
        }

        var writeRes = await writeTracksInBatches(listId, targetPlaylistName, matchedSongs);
        if (typeof ctx.kugou.refreshPlaylists === 'function') {
          await ctx.kugou.refreshPlaylists().catch(function () {});
        }

        lastImportResult = {
          listId: writeRes.firstListId,
          name: targetPlaylistName,
          added: writeRes.totalAdded,
          total: sourceTracks.length,
          missedTracks: missedTracks,
          volumeNames: writeRes.volumeNames,
        };

        haptic('success');
        toast('已导入歌单「' + targetPlaylistName + '」：写入 ' + writeRes.totalAdded + '/' + sourceTracks.length + ' 首', 3500);
      } catch (e) {
        toast('导入失败：' + ((e && e.message) || '未知错误'), 3500);
      } finally {
        importing = { active: false, playlistName: '', done: 0, total: 0, matched: 0, statusText: '' };
        refreshUI();
      }
    }

    // ---------------- 扫码与凭据登录 ----------------
    function stopQrPolling() {
      if (qrPollTimer) {
        clearInterval(qrPollTimer);
        qrPollTimer = null;
      }
      qrState.polling = false;
    }

    async function startQrLogin() {
      stopQrPolling();
      qrState = {
        active: true,
        qrCode: '',
        qrUrl: '',
        statusText: '正在生成波点登录二维码…',
        polling: false,
        error: '',
      };
      refreshUI();
      try {
        var data = await apiGet('ucenter/login/qrCode', null, { sessionInQuery: false });
        var code = safeStr(data && data.qrCode);
        if (!code) throw new Error('获取登录二维码失败，请重试');
        qrState.qrCode = code;
        qrState.qrUrl = 'https://bodian-oia.kuwo.cn/bodian/download.html?pageName=login_pc&pt=3&id=' + encodeURIComponent(code);
        qrState.statusText = '请打开波点音乐 App 扫一扫确认登录';
        qrState.polling = true;
        qrDeadline = Date.now() + 180000;
        refreshUI();

        qrPollTimer = setInterval(async function () {
          if (disposed || !qrState.polling) {
            stopQrPolling();
            return;
          }
          if (Date.now() > qrDeadline) {
            stopQrPolling();
            qrState.statusText = '二维码已过期，点击刷新重试';
            refreshUI();
            return;
          }
          try {
            var stRes = await apiGet('ucenter/login/qrCodeStatus', { qrCode: qrState.qrCode }, { sessionInQuery: false });
            var st = Number(stRes && stRes.status);
            if (st === 1 || st === 0) return;
            if (st === 2) {
              stopQrPolling();
              qrState.statusText = '二维码已过期，点击刷新重试';
              refreshUI();
              return;
            }
            if (st === 3) {
              stopQrPolling();
              qrState.statusText = '已确认，正在获取账号资料…';
              refreshUI();
              var loginData = await apiPost('ucenter/users/login', { authType: 10, qrCode: qrState.qrCode }, { sessionInQuery: false });
              var uid = safeStr(loginData && (loginData.id || (loginData.userInfo && loginData.userInfo.id)));
              var token = safeStr(loginData && loginData.token);
              if (!uid || !token) throw new Error('未获取到有效登录凭证');
              var initVip = extractVipInfo(loginData.userInfo, loginData);
              var sessObj = {
                uid: uid,
                token: token,
                nickname: safeTrim(loginData.userInfo && loginData.userInfo.nickname) || '波点用户',
                avatar: coverUrl(loginData.userInfo && loginData.userInfo.headImg, false),
                isVip: initVip.isVip,
                vipLabel: initVip.vipLabel,
                vipExpireText: initVip.vipExpireText,
              };
              await saveSession(sessObj);
              try {
                var prof = await loadProfile(uid, true);
                sessObj.nickname = prof.nickname || sessObj.nickname;
                sessObj.avatar = prof.avatar || sessObj.avatar;
                if (prof.vipExpireText) sessObj.vipExpireText = prof.vipExpireText;
                if (prof.isVip) {
                  sessObj.isVip = true;
                  sessObj.vipLabel = prof.vipLabel || sessObj.vipLabel;
                }
                await saveSession(sessObj);
              } catch (ignored) {}
              clearAccountCaches();
              qrState = { active: false, qrCode: '', qrUrl: '', statusText: '', polling: false, error: '' };
              activeTab = 'browse';
              haptic('success');
              toast('波点登录成功：' + sessObj.nickname);
              refreshUI();
              loadUserPlaylists();
              return;
            }
            qrState.statusText = '已扫码，请在波点音乐 App 点击确认登录';
            refreshUI();
          } catch (pollErr) {
            // 忽略单次网络抖动
          }
        }, 2000);
      } catch (e) {
        stopQrPolling();
        qrState.error = (e && e.message) || '生成二维码失败';
        qrState.statusText = '';
        refreshUI();
      }
    }

    async function applyCredentialInput(rawValue) {
      var text = safeTrim(rawValue);
      if (!text) {
        toast('请粘贴凭据 JSON 或 uid:token');
        return;
      }
      var uid = '';
      var token = '';
      var dev = '';
      if (text.charAt(0) === '{') {
        try {
          var parsed = JSON.parse(text);
          uid = digitsOnly(parsed.uid || parsed.id);
          token = safeTrim(parsed.token);
          dev = safeTrim(parsed.devid || parsed.deviceId);
        } catch (e) {
          toast('凭据 JSON 格式错误，请重新复制');
          return;
        }
      } else {
        var parts = text.split(/[:\s,|]+/).filter(Boolean);
        uid = digitsOnly(parts[0]);
        token = safeTrim(parts[1]);
        dev = safeTrim(parts[2]);
      }

      if (!uid || !token) {
        toast('请输入有效的凭据 JSON 或 uid:token');
        return;
      }

      if (dev && dev.length >= 16) {
        deviceId = dev;
        await ctx.storage.set(STORE_DEVID, deviceId);
      }

      var oldSession = session;
      session = {
        uid: uid,
        token: token,
        nickname: '波点用户',
        avatar: '',
        isVip: false,
        vipLabel: '普通账号',
        vipExpireText: '',
      };
      try {
        var prof = await loadProfile(uid, true);
        session.nickname = prof.nickname;
        session.avatar = prof.avatar;
        session.isVip = prof.isVip;
        session.vipLabel = prof.vipLabel;
        session.vipExpireText = prof.vipExpireText;
        await saveSession(session);
        clearAccountCaches();
        tokenInput = '';
        activeTab = 'browse';
        haptic('success');
        toast('波点登录成功：' + session.nickname);
        refreshUI();
        await loadUserPlaylists();
      } catch (err) {
        session = oldSession;
        toast('凭据验证失败：' + ((err && err.message) || '请检查后重试'));
        refreshUI();
      }
    }

    async function refreshAccountStatus() {
      if (!session || !session.uid) return;
      try {
        var prof = await loadProfile(session.uid, true);
        var updated = {
          uid: session.uid,
          token: session.token,
          nickname: prof.nickname || session.nickname,
          avatar: prof.avatar || session.avatar,
          isVip: prof.isVip || session.isVip,
          vipLabel: prof.isVip ? prof.vipLabel : (session.vipLabel || '普通账号'),
          vipExpireText: prof.vipExpireText || session.vipExpireText || '',
        };
        await saveSession(updated);
        toast('账号状态已刷新：' + updated.vipLabel);
        refreshUI();
      } catch (e) {
        toast('刷新账号失败：' + ((e && e.message) || '请稍后重试'));
      }
    }

    // ---------------- UI 辅助渲染（严格适配手机窄屏，不截断） ----------------
    function toTrackListItems(tracks, actionName, showRank) {
      var list = Array.isArray(tracks) ? tracks : [];
      var out = [];
      for (var i = 0; i < list.length; i += 1) {
        var t = list[i];
        out.push({
          id: t._bdId || t.id || String(i),
          rank: showRank ? i + 1 : undefined,
          title: t.title || '未知歌曲',
          artist: [t.artist, t.album].filter(Boolean).join(' · '),
          coverUrl: coverUrl(t.coverUrl, false),
          badge: t.unavailable ? '受限' : formatDuration(t.duration),
          badgeTone: t.unavailable ? 'warning' : 'muted',
          action: actionName,
          payload: { index: i },
        });
      }
      return out;
    }

    function renderImportBannerSections() {
      var secs = [];
      if (importing.active) {
        secs.push({
          blocks: [
            {
              type: 'progress',
              label: '正在导入「' + importing.playlistName + '」',
              current: importing.done,
              total: Math.max(1, importing.total),
              detail: importing.statusText,
            },
          ],
        });
      } else if (lastImportResult) {
        var r = lastImportResult;
        var volNote = r.volumeNames && r.volumeNames.length > 1
          ? ('（已自动分卷：' + r.volumeNames.join('、') + '）')
          : '';
        var summary = '已作为波点歌单导入「' + r.name + '」：成功 ' + r.added + '/' + r.total + ' 首' + volNote;
        var btns = [];
        if (r.listId && ctx.ui && typeof ctx.ui.openPlaylist === 'function') {
          btns.push({ id: 'bdOpenNewPl', label: '打开新歌单', action: 'openImportedPlaylist', variant: 'primary' });
        }
        if (r.missedTracks && r.missedTracks.length > 0) {
          btns.push({ id: 'bdCopyMissed', label: '复制未匹配 (' + r.missedTracks.length + ')', action: 'copyImportMissed', variant: 'secondary' });
        } else {
          btns.push({ id: 'bdDismissImport', label: '知道了', action: 'dismissImportResult', variant: 'secondary' });
        }
        var blocks = [{ type: 'notice', tone: 'success', text: summary }];
        if (btns.length) blocks.push({ type: 'button-row', buttons: btns.slice(0, 2) });
        secs.push({ blocks: blocks });
      }
      return secs;
    }

    // ---------------- 注册主面板 ----------------
    ctx.registerPanel({
      getBadge: function () {
        if (importing.active) {
          return { text: '导入 ' + importing.done + '/' + importing.total, tone: 'accent' };
        }
        if (session) {
          return { text: session.isVip ? session.vipLabel : (session.nickname || '已登录'), tone: 'success' };
        }
        if (publicProfile && publicProfile.uid) {
          return { text: publicProfile.nickname || '已绑定', tone: 'accent' };
        }
        return { text: '免登录可用', tone: 'muted' };
      },

      render: function () {
        var loggedIn = Boolean(session && session.uid && session.token);
        var hasPublic = Boolean(publicProfile && publicProfile.uid);

        var sections = [
          {
            blocks: [
              {
                type: 'segmented',
                id: 'bdTab',
                value: activeTab,
                action: 'switchTab',
                options: [
                  { id: 'browse', label: '发现与歌单', badge: userPlaylists.length ? String(userPlaylists.length) : undefined },
                  { id: 'search', label: '搜索' },
                  { id: 'connect', label: loggedIn ? '账号' : '链接/登录' },
                  { id: 'settings', label: '设置' },
                ],
              },
            ],
          },
        ];

        var bannerSecs = renderImportBannerSections();
        for (var bi = 0; bi < bannerSecs.length; bi += 1) {
          sections.push(bannerSecs[bi]);
        }

        if (activeTab === 'browse') {
          if (selectedPlaylist) {
            var sp = selectedPlaylist;
            var heroCover = sp.coverUrl || (sp.tracks[0] && sp.tracks[0].coverUrl) || '';
            var importCount = (sp.allTracks && sp.allTracks.length) ? sp.allTracks.length : sp.tracks.length;
            var shownLimit = sp.displayLimit || DETAIL_PAGE_STEP;
            var shownTracks = sp.tracks.slice(0, shownLimit);

            var detailBlocks = [
              {
                type: 'compact-header',
                title: sp.name,
                subtitle: sp.loading
                  ? '正在读取曲目列表…'
                  : ('共 ' + sp.tracks.length + ' 首 · 点单曲即刻试听'),
                coverUrl: heroCover,
                tone: 'teal',
                badge: sp.badge || '波点歌单',
                backAction: { label: '返回', action: 'closePlaylist' },
                primaryAction: {
                  label: '播放全部',
                  action: 'playPlaylistAt',
                  payload: { index: 0 },
                  loading: sp.loading,
                },
                secondaryAction: {
                  label: '导入弥音',
                  action: 'importCurrentPlaylist',
                  disabled: sp.loading || !importCount || importing.active,
                },
              },
            ];

            // 最多 2 个精简按钮，确保手机窄屏绝不截断
            var actionBtns = [];
            if (sp.kind === 'playlist' && !sp.isLiked && !sp.isMine && loggedIn) {
              actionBtns.push({
                id: 'bdToggleCollect',
                label: sp.saved ? '取消收藏' : '收藏歌单',
                action: 'toggleCollectPlaylist',
                variant: 'secondary',
              });
            }
            if (sp.kind === 'playlist' && sp.id) {
              actionBtns.push({
                id: 'bdCopyPlLink',
                label: '复制歌单链接',
                action: 'copyPlaylistLink',
                variant: 'secondary',
              });
            }
            if (actionBtns.length < 2 && importCount > 0) {
              actionBtns.push({
                id: 'bdCopyPlText',
                label: '复制曲目清单',
                action: 'copyPlaylistText',
                variant: 'secondary',
              });
            }
            if (actionBtns.length > 0) {
              detailBlocks.push({ type: 'button-row', buttons: actionBtns.slice(0, 2) });
            }

            if (!sp.loading && sp.reportedTotal > sp.tracks.length) {
              detailBlocks.push({
                type: 'notice',
                tone: 'info',
                text: '已加载 ' + sp.tracks.length + '/' + sp.reportedTotal + ' 首（其余 ' + (sp.reportedTotal - sp.tracks.length) + ' 首受地区或版权限制）。',
              });
            }

            detailBlocks.push({
              type: 'track-list',
              emptyText: sp.loading ? '正在拉取波点曲目…' : '该歌单暂无可播放曲目',
              items: toTrackListItems(shownTracks, 'playPlaylistAt', sp.kind === 'chart'),
            });

            if (!sp.loading && sp.tracks.length > shownTracks.length) {
              detailBlocks.push({
                type: 'button-row',
                buttons: [
                  {
                    id: 'bdLoadMoreTracks',
                    label: '加载更多 (' + shownTracks.length + '/' + sp.tracks.length + ')',
                    action: 'loadMorePlaylistTracks',
                    variant: 'secondary',
                  },
                ],
              });
            }

            sections.push({ blocks: detailBlocks });
          } else {
            // 顶部紧凑横幅
            sections.push({
              blocks: [
                loggedIn
                  ? {
                      type: 'hero-banner',
                      compact: true,
                      tone: 'teal',
                      avatarUrl: session.avatar || undefined,
                      title: session.nickname || '波点用户',
                      badge: session.isVip ? session.vipLabel : '已登录',
                      subtitle: '已同步 ' + userPlaylists.length + ' 个歌单 · ' + (QUALITY_LABELS[prefs.quality] || '无损 FLAC'),
                      primaryAction: { label: '刷新', action: 'refreshPlaylists', loading: loadingPlaylists },
                      secondaryAction: { label: '账号', action: 'switchTab', payload: { value: 'connect' } },
                    }
                  : hasPublic
                    ? {
                        type: 'hero-banner',
                        compact: true,
                        tone: 'teal',
                        title: publicProfile.nickname || ('UID ' + publicProfile.uid),
                        badge: '免登录直读',
                        subtitle: '已挂载 ' + userPlaylists.length + ' 个公开歌单 · 可一键导入弥音',
                        primaryAction: { label: '刷新', action: 'refreshPlaylists', loading: loadingPlaylists },
                        secondaryAction: { label: '管理', action: 'switchTab', payload: { value: 'connect' } },
                      }
                    : {
                        type: 'hero-banner',
                        compact: true,
                        tone: 'teal',
                        title: '波点音源已就绪',
                        badge: '免登录可用',
                        subtitle: '支持链接/UID 免登录读歌单并导入弥音，或扫码同步个人歌单',
                        primaryAction: { label: '绑定/登录', action: 'switchTab', payload: { value: 'connect' } },
                      },
              ],
            });

            if (browseCache.error) {
              sections.push({ blocks: [{ type: 'notice', tone: 'warning', text: browseCache.error }] });
            }

            // 我的歌单 / 公开歌单
            if (loggedIn || hasPublic) {
              var shownUserPls = browseCache.showAllUserPlaylists ? userPlaylists : userPlaylists.slice(0, 12);
              var myPlBlocks = [
                {
                  type: 'compact-header',
                  title: loggedIn ? ((session.nickname || '我') + ' 的歌单') : ((publicProfile.nickname || '公开') + ' 的歌单'),
                  subtitle: loadingPlaylists ? '正在同步歌单…' : ('共 ' + userPlaylists.length + ' 个歌单'),
                  primaryAction: { label: '刷新', action: 'refreshPlaylists', loading: loadingPlaylists },
                  secondaryAction: userPlaylists.length > 12
                    ? { label: browseCache.showAllUserPlaylists ? '收起' : '全部', action: 'toggleShowAllUserPlaylists' }
                    : undefined,
                },
                {
                  type: 'media-grid',
                  columns: 3,
                  emptyText: loadingPlaylists ? '正在加载歌单…' : '暂无歌单，可前往「链接/登录」粘贴链接',
                  items: shownUserPls.map(function (pl) {
                    return {
                      id: pl.id,
                      title: pl.name,
                      subtitle: pl.trackCount ? (pl.trackCount + ' 首') : '波点歌单',
                      badge: pl.badge || '歌单',
                      coverUrl: coverUrl(pl.coverUrl, true),
                      placeholderColor: pl.isLiked ? '#e11d48' : '#0f766e',
                      action: 'openPlaylist',
                      payload: { id: pl.rawId, source: pl.source, name: pl.name, isLiked: pl.isLiked, coverUrl: pl.coverUrl },
                    };
                  }),
                },
              ];
              sections.push({ blocks: myPlBlocks });
            }

            // 波点官方热榜
            if (browseCache.charts.length || browseCache.loading) {
              var shownCharts = browseCache.showAllCharts ? browseCache.charts : browseCache.charts.slice(0, 6);
              sections.push({
                blocks: [
                  {
                    type: 'compact-header',
                    title: '波点官方热榜',
                    subtitle: '免登录浏览 · 展开即播或一键导入弥音',
                    secondaryAction: browseCache.charts.length > 6
                      ? { label: browseCache.showAllCharts ? '收起' : '全部', action: 'toggleShowAllCharts' }
                      : (!loggedIn && !hasPublic ? { label: '粘贴链接', action: 'switchTab', payload: { value: 'connect' } } : undefined),
                  },
                  {
                    type: 'media-grid',
                    columns: 3,
                    emptyText: browseCache.loading ? '正在加载波点热榜…' : '暂无热榜数据',
                    items: shownCharts.map(function (c) {
                      return {
                        id: c.id,
                        title: c.name,
                        subtitle: c.subtitle,
                        badge: '热榜',
                        coverUrl: coverUrl(c.coverUrl, true),
                        placeholderColor: '#0f766e',
                        action: 'openChart',
                        payload: { id: c.rawId, name: c.name, coverUrl: c.coverUrl },
                      };
                    }),
                  },
                ],
              });
            }

            // 精选歌单
            if (browseCache.featured.length) {
              sections.push({
                blocks: [
                  {
                    type: 'compact-header',
                    title: '波点精选歌单',
                    subtitle: '点开即听 · 一键作为波点歌单导入弥音',
                    secondaryAction: { label: '换一批', action: 'nextFeaturedPage', loading: browseCache.loading },
                  },
                  {
                    type: 'media-grid',
                    columns: 3,
                    items: browseCache.featured.slice(0, 6).map(function (pl) {
                      return {
                        id: pl.id,
                        title: pl.name,
                        subtitle: pl.trackCount ? (pl.trackCount + ' 首') : '精选歌单',
                        badge: '精选',
                        coverUrl: coverUrl(pl.coverUrl, true),
                        placeholderColor: '#0d9488',
                        action: 'openPlaylist',
                        payload: { id: pl.rawId, source: pl.source, name: pl.name, isLiked: false, coverUrl: pl.coverUrl },
                      };
                    }),
                  },
                ],
              });
            }

            // 每日推荐
            if (browseCache.daily.length) {
              sections.push({
                blocks: [
                  {
                    type: 'compact-header',
                    title: '每日推荐',
                    subtitle: '共 ' + browseCache.daily.length + ' 首精选',
                    primaryAction: { label: '播放全部', action: 'playDailyAt', payload: { index: 0 } },
                    secondaryAction: { label: '展开全部', action: 'openDaily' },
                  },
                  {
                    type: 'track-list',
                    items: toTrackListItems(browseCache.daily.slice(0, 6), 'playDailyAt', false),
                  },
                ],
              });
            }
          }
        } else if (activeTab === 'search') {
          var searchBlocks = [
            {
              type: 'search-bar',
              id: 'bdSearch',
              placeholder: '搜索波点歌曲、歌手或专辑…',
              value: searchQuery,
              action: 'search',
              clearAction: 'clearSearch',
              submitLabel: searching ? '搜索中' : '搜索',
            },
            {
              type: 'filter-chips',
              items: HOT_KEYWORDS.map(function (kw) {
                return {
                  id: 'kw-' + kw,
                  label: kw,
                  active: searchQuery === kw,
                  action: 'search',
                  payload: { value: kw },
                };
              }),
            },
            {
              type: 'track-list',
              title: searchResults.length ? ('搜索结果（' + searchResults.length + '）') : undefined,
              emptyText: searching ? '正在检索波点曲库…' : (searchQuery ? '未找到匹配曲目' : '输入关键词或点选热词开始搜歌'),
              items: toTrackListItems(searchResults, 'playSearchAt', false),
            },
          ];
          if (searchResults.length > 0 && searchResults.length < searchTotal && !searching) {
            searchBlocks.push({
              type: 'button-row',
              buttons: [{ id: 'bdSearchMore', label: '加载更多', action: 'searchLoadMore', variant: 'secondary' }],
            });
          }
          sections.push({ blocks: searchBlocks });
        } else if (activeTab === 'connect') {
          if (loggedIn) {
            var vipSub = session.isVip
              ? (session.vipLabel + (session.vipExpireText ? (' · 至 ' + session.vipExpireText) : ' · 已激活'))
              : '普通账号 · 免费无损直连';
            sections.push({
              blocks: [
                {
                  type: 'hero-banner',
                  avatarUrl: session.avatar || undefined,
                  title: session.nickname || '波点用户',
                  subtitle: 'UID ' + session.uid + ' · ' + vipSub,
                  badge: session.isVip ? session.vipLabel : '已登录',
                  tone: 'teal',
                  stats: [
                    { label: '已同步歌单', value: String(userPlaylists.length) },
                    { label: '首选音质', value: QUALITY_SHORT[prefs.quality] || 'FLAC' },
                  ],
                  primaryAction: { label: '查看歌单', action: 'switchTab', payload: { value: 'browse' } },
                  secondaryAction: { label: '退出登录', action: 'logout' },
                },
                {
                  type: 'button-row',
                  buttons: [
                    { id: 'bdRefreshAcc', label: '刷新状态', action: 'refreshAccount', variant: 'secondary' },
                    { id: 'bdCopyCred', label: '复制凭据', action: 'copySessionBundle', variant: 'secondary' },
                  ],
                },
              ],
            });
          } else {
            sections.push({
              blocks: [
                {
                  type: 'hero-banner',
                  compact: true,
                  title: '连接波点歌单与账号',
                  subtitle: '粘贴歌单链接或 UID 即可免登录读取并导入弥音；扫码登录可同步私人歌单与 VIP 无损',
                  badge: '免登录可用',
                  tone: 'teal',
                  primaryAction: { label: '扫码登录', action: 'startQrLogin' },
                },
              ],
            });
          }

          // 免登录链接 / UID 直读卡片（对齐网易云源 v1.6.3）
          var linkBlocks = [
            {
              type: 'text-input',
              id: 'bdPublicLinkInput',
              label: '粘贴波点/酷我歌单链接、分享文案或 UID',
              placeholder: '支持歌单分享链接、歌单 ID 或用户 UID',
              value: linkInput,
              action: 'openPublicLink',
              submitLabel: parsingLink ? '解析中' : '立即读取',
              clearable: true,
            },
          ];
          if (hasPublic) {
            linkBlocks.push({
              type: 'button-row',
              buttons: [
                { id: 'bdGoPublic', label: '查看公开歌单', action: 'viewPublicPlaylists', variant: 'primary' },
                { id: 'bdUnbindPublic', label: '解绑 UID', action: 'clearPublicUid', variant: 'secondary' },
              ],
            });
          }
          sections.push({ blocks: linkBlocks });

          if (!loggedIn) {
            var qrBlocks = qrState.qrUrl
              ? [
                  {
                    type: 'qr-card',
                    id: 'bdQrCard',
                    value: qrState.qrUrl,
                    title: '波点音乐 App 扫码',
                    statusText: qrState.statusText || '请使用波点音乐 App 扫一扫',
                    subtitle: '打开手机波点音乐扫一扫并确认登录；登录后可复制凭据在多端复用。',
                    actionLabel: '刷新二维码',
                    action: 'startQrLogin',
                  },
                  {
                    type: 'button-row',
                    buttons: [{ id: 'bdCancelQr', label: '取消扫码', action: 'cancelQrLogin', variant: 'secondary' }],
                  },
                ]
              : [
                  ...(qrState.error ? [{ type: 'notice', tone: 'error', text: qrState.error }] : []),
                  {
                    type: 'button-row',
                    buttons: [{ id: 'bdGenQr', label: '生成登录二维码', action: 'startQrLogin', variant: 'primary' }],
                  },
                ];

            sections.push({
              blocks: [
                {
                  type: 'collapsible',
                  id: 'bdQrFold',
                  title: '波点 App 扫码登录',
                  badge: '推荐',
                  defaultOpen: Boolean(qrState.active || qrState.qrUrl || qrState.error),
                  blocks: qrBlocks,
                },
                {
                  type: 'collapsible',
                  id: 'bdCredFold',
                  title: '跨端凭据快速登录',
                  badge: '多端同步',
                  blocks: [
                    {
                      type: 'text-input',
                      id: 'bdTokenInput',
                      label: '凭据 JSON 或 uid:token',
                      placeholder: '{"uid":"123456","token":"xxx"}',
                      value: tokenInput,
                      action: 'loginWithCredential',
                      submitLabel: '验证登录',
                      clearable: true,
                    },
                  ],
                },
              ],
            });
          }
        } else {
          // 设置页（精简清晰）
          sections.push({
            blocks: [
              {
                type: 'toggle',
                id: 'bdEnableSource',
                label: '作为弥音解灰 / 换源通道',
                sub: '灰歌或换源面板可自动检索并锁定波点曲库',
                value: Boolean(prefs.enableAudioResolver),
                action: 'togglePref',
                payload: { key: 'enableAudioResolver' },
              },
              {
                type: 'toggle',
                id: 'bdEnableSearch',
                label: '接入弥音全局搜索栏',
                sub: '在 App 主搜索界面直接检索波点曲库',
                value: Boolean(prefs.enableGlobalSearch),
                action: 'togglePref',
                payload: { key: 'enableGlobalSearch' },
              },
              {
                type: 'toggle',
                id: 'bdFilterUnavail',
                label: '自动隐藏受限 / 无版权歌曲',
                sub: '列表自动过滤无法在线播放的曲目',
                value: Boolean(prefs.filterUnavailable),
                action: 'togglePref',
                payload: { key: 'filterUnavailable' },
              },
              {
                type: 'filter-chips',
                title: '首选波点播流音质',
                items: QUALITY_OPTIONS.map(function (q) {
                  return {
                    id: 'bd-q-' + q.id,
                    label: q.label,
                    active: prefs.quality === q.id,
                    action: 'setQuality',
                    payload: { value: q.id },
                  };
                }),
              },
              {
                type: 'collapsible',
                id: 'bdAdvFold',
                title: '缓存与设备管理',
                summary: 'v' + PLUGIN_VERSION,
                defaultOpen: false,
                blocks: [
                  {
                    type: 'button-row',
                    buttons: [
                      { id: 'bdRefreshCov', label: '刷新封面', action: 'refreshCovers', variant: 'secondary' },
                      { id: 'bdResetDev', label: '刷新指纹', action: 'resetDeviceId', variant: 'secondary' },
                    ],
                  },
                  {
                    type: 'button-row',
                    buttons: [
                      { id: 'bdClearPins', label: '清空换源锁定', action: 'clearPins', variant: 'secondary' },
                      { id: 'bdClearCache', label: '清理缓存', action: 'clearCaches', variant: 'danger' },
                    ],
                  },
                  {
                    type: 'notice',
                    tone: 'info',
                    text: '仅直连波点官方域名 bd-api.kuwo.cn，零第三方中转。当前版本 v' + PLUGIN_VERSION + '。',
                  },
                ],
              },
            ],
          });
        }

        return { displayMode: 'page', sections: sections };
      },

      onAction: async function (action, payload) {
        var p = payload || {};
        try {
          if (action === 'switchTab' && (p.value || p.tab)) {
            var nextTab = String(p.value || p.tab);
            if (nextTab !== 'connect') stopQrPolling();
            activeTab = nextTab;
            if (nextTab === 'browse' && !browseCache.loaded) void loadBrowseHome(false);
            refreshUI();
            return;
          }

          // 发现与歌单
          if (action === 'refreshPlaylists') {
            selectedPlaylist = null;
            if ((session && session.uid) || (publicProfile && publicProfile.uid)) {
              await loadUserPlaylists();
            }
            await loadBrowseHome(true);
            return;
          }
          if (action === 'toggleShowAllUserPlaylists') {
            browseCache.showAllUserPlaylists = !browseCache.showAllUserPlaylists;
            refreshUI();
            return;
          }
          if (action === 'toggleShowAllCharts') {
            browseCache.showAllCharts = !browseCache.showAllCharts;
            refreshUI();
            return;
          }
          if (action === 'nextFeaturedPage') {
            await loadNextFeaturedPage();
            return;
          }
          if (action === 'openPlaylist' && p.id) {
            await openBodianPlaylist(String(p.id), p.source, String(p.name || '波点歌单'), Boolean(p.isLiked), safeStr(p.coverUrl));
            return;
          }
          if (action === 'openChart' && p.id) {
            await openBodianChart(String(p.id), String(p.name || '波点热榜'), safeStr(p.coverUrl));
            return;
          }
          if (action === 'openDaily') {
            openDailyDetail();
            return;
          }
          if (action === 'closePlaylist') {
            detailRequestSeq += 1;
            selectedPlaylist = null;
            refreshUI();
            return;
          }
          if (action === 'loadMorePlaylistTracks' && selectedPlaylist) {
            selectedPlaylist.displayLimit = (selectedPlaylist.displayLimit || DETAIL_PAGE_STEP) + DETAIL_PAGE_STEP;
            refreshUI();
            return;
          }
          if (action === 'playPlaylistAt' && selectedPlaylist) {
            await playBodianTrackList(selectedPlaylist.tracks, Number(p.index || 0));
            return;
          }
          if (action === 'playDailyAt') {
            await playBodianTrackList(browseCache.daily, Number(p.index || 0));
            return;
          }
          if (action === 'importCurrentPlaylist' && selectedPlaylist) {
            var importList = (selectedPlaylist.allTracks && selectedPlaylist.allTracks.length) ? selectedPlaylist.allTracks : selectedPlaylist.tracks;
            await importBodianPlaylist(selectedPlaylist.name, importList);
            return;
          }
          if (action === 'toggleCollectPlaylist' && selectedPlaylist && selectedPlaylist.kind === 'playlist') {
            if (!session || !session.uid || !session.token) {
              toast('请先登录波点账号');
              return;
            }
            var nextSaved = !selectedPlaylist.saved;
            var saveSrc = Number(selectedPlaylist.source || SOURCE_OTHERS);
            await apiPost('service/collect', {
              source: saveSrc,
              sourceId: [Number(selectedPlaylist.id)],
              op: nextSaved ? 1 : 2,
              uid: Number(session.uid),
              token: session.token,
            });
            selectedPlaylist.saved = nextSaved;
            if (nextSaved) savedPlaylistIdSet[selectedPlaylist.id] = 1;
            else delete savedPlaylistIdSet[selectedPlaylist.id];
            toast(nextSaved ? '已收藏到波点歌单' : '已取消收藏');
            refreshUI();
            void loadUserPlaylists();
            return;
          }
          if (action === 'copyPlaylistLink' && selectedPlaylist && selectedPlaylist.id) {
            var shareUrl = 'https://www.kuwo.cn/playlist_detail/' + encodeURIComponent(String(selectedPlaylist.id));
            if (ctx.ui && typeof ctx.ui.copy === 'function') {
              await ctx.ui.copy(shareUrl);
              haptic('success');
              toast('已复制波点歌单链接');
            }
            return;
          }
          if (action === 'copyPlaylistText' && selectedPlaylist) {
            var copySrc = (selectedPlaylist.allTracks && selectedPlaylist.allTracks.length) ? selectedPlaylist.allTracks : selectedPlaylist.tracks;
            if (!copySrc.length) return;
            var copyLines = formatTracksForCopy(copySrc);
            if (ctx.ui && typeof ctx.ui.copy === 'function') {
              await ctx.ui.copy(copyLines.join('\n'));
              haptic('success');
              toast('已复制 ' + copyLines.length + ' 首曲目清单');
            }
            return;
          }

          // 导入结果条操作
          if (action === 'openImportedPlaylist' && lastImportResult && lastImportResult.listId) {
            if (ctx.ui && typeof ctx.ui.openPlaylist === 'function') {
              ctx.ui.openPlaylist(lastImportResult.listId);
            }
            return;
          }
          if (action === 'copyImportMissed' && lastImportResult && lastImportResult.missedTracks && lastImportResult.missedTracks.length) {
            var missLines = formatTracksForCopy(lastImportResult.missedTracks);
            if (ctx.ui && typeof ctx.ui.copy === 'function') {
              await ctx.ui.copy(missLines.join('\n'));
              haptic('success');
              toast('已复制 ' + missLines.length + ' 首未匹配曲目');
            }
            return;
          }
          if (action === 'dismissImportResult') {
            lastImportResult = null;
            refreshUI();
            return;
          }

          // 搜索
          if (action === 'search') {
            await runSearch(p.value, 1);
            return;
          }
          if (action === 'searchLoadMore') {
            await runSearch(searchQuery, searchPage + 1);
            return;
          }
          if (action === 'clearSearch') {
            searchQuery = '';
            searchResults = [];
            searchTotal = 0;
            searchPage = 1;
            refreshUI();
            return;
          }
          if (action === 'playSearchAt') {
            await playBodianTrackList(searchResults, Number(p.index || 0));
            return;
          }

          // 链接与登录
          if (action === 'openPublicLink') {
            linkInput = safeTrim(p.value);
            await handlePublicLinkOrUidSubmit(linkInput);
            return;
          }
          if (action === 'viewPublicPlaylists') {
            selectedPlaylist = null;
            activeTab = 'browse';
            await loadUserPlaylists(publicProfile.uid);
            return;
          }
          if (action === 'clearPublicUid') {
            await savePublicProfile(null);
            if (!session) {
              clearAccountCaches();
              selectedPlaylist = null;
            }
            toast('已解绑免登录 UID');
            refreshUI();
            return;
          }
          if (action === 'startQrLogin') {
            await startQrLogin();
            return;
          }
          if (action === 'cancelQrLogin') {
            stopQrPolling();
            qrState = { active: false, qrCode: '', qrUrl: '', statusText: '', polling: false, error: '' };
            refreshUI();
            return;
          }
          if (action === 'loginWithCredential') {
            tokenInput = safeStr(p.value);
            await applyCredentialInput(tokenInput);
            return;
          }
          if (action === 'refreshAccount') {
            await refreshAccountStatus();
            return;
          }
          if (action === 'copySessionBundle' && session) {
            if (ctx.ui && typeof ctx.ui.copy === 'function') {
              await ctx.ui.copy(JSON.stringify({ uid: session.uid, token: session.token, devid: deviceId }));
              haptic('success');
              toast('已复制多端凭据 JSON');
            }
            return;
          }
          if (action === 'logout') {
            stopQrPolling();
            await saveSession(null);
            clearAccountCaches();
            selectedPlaylist = null;
            qrState = { active: false, qrCode: '', qrUrl: '', statusText: '', polling: false, error: '' };
            if (publicProfile && publicProfile.uid) void loadUserPlaylists(publicProfile.uid);
            toast('已退出波点登录');
            refreshUI();
            return;
          }

          // 设置
          if (action === 'togglePref' && p.key) {
            prefs[p.key] = p.value !== undefined ? Boolean(p.value) : !prefs[p.key];
            await savePrefs();
            refreshUI();
            return;
          }
          if (action === 'setQuality' && p.value) {
            prefs.quality = String(p.value);
            await savePrefs();
            toast('首选音质：' + (QUALITY_LABELS[prefs.quality] || prefs.quality));
            refreshUI();
            return;
          }
          if (action === 'refreshCovers') {
            coverReloadNonce += 1;
            toast('已刷新封面缓存');
            refreshUI();
            return;
          }
          if (action === 'resetDeviceId') {
            stopQrPolling();
            deviceId = randomHex(32);
            await ctx.storage.set(STORE_DEVID, deviceId);
            qrState = { active: false, qrCode: '', qrUrl: '', statusText: '', polling: false, error: '' };
            toast('已刷新设备指纹');
            refreshUI();
            return;
          }
          if (action === 'clearPins') {
            pinnedMap = {};
            await savePinnedMap();
            toast('已清空单曲换源锁定');
            refreshUI();
            return;
          }
          if (action === 'clearCaches') {
            browseCache.loaded = false;
            coverReloadNonce += 1;
            lastImportResult = null;
            toast('已清理本地缓存');
            refreshUI();
            void loadBrowseHome(true);
          }
        } catch (err) {
          var emsg = (err && err.message) ? err.message : String(err);
          ctx.log('error', emsg);
          toast(emsg);
          refreshUI();
        }
      },
    });

    activeCleanup = function () {
      disposed = true;
      stopQrPolling();
    };

    // ---------------- 初始化 ----------------
    await loadPersistentState();
    ctx.log('info', '波点音乐 v' + PLUGIN_VERSION + ' 已就绪');
    void loadBrowseHome(false);
    if ((session && session.uid) || (publicProfile && publicProfile.uid)) {
      void loadUserPlaylists();
    }
  },

  teardown: function () {
    if (typeof activeCleanup === 'function') {
      activeCleanup();
      activeCleanup = null;
    }
  },
});
