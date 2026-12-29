/**
 * 波点音乐 (Bodian Music) for MELUNE (melune-ext/v1 · v3.0.0 Flutter 原生 & v2.9 双向适配) - v3.1.0
 * 严格遵循 ES2019 语法（零 ?. / 零 ?? / 零 \p{}），直连波点官方域名 bd-api.kuwo.cn 与 mlyric.kuwo.cn。
 */
'use strict';

var activeCleanup = null;

module.exports = defineMelunePlugin({
  async setup(ctx) {
    var VERSION = '3.1.0';
    var API_BASE = 'https://bd-api.kuwo.cn/api/';
    var LYRIC_API = 'https://mlyric.kuwo.cn/mobi.s';
    var BODIAN_UA = 'Dart/3.3 (dart:io)';
    var IS_IOS = Boolean(ctx.env && ctx.env.platform === 'ios');
    var HOST_APP_VER = String((ctx && ctx.appVersion) || (ctx && ctx.env && ctx.env.appVersion) || '');
    var IS_V3_NATIVE = /^3\./.test(HOST_APP_VER) || Boolean(ctx.ui && typeof ctx.ui.openSelfPanel === 'function' && typeof ctx.ui.openPlugin !== 'function');

    var AUDIO_CACHE_MAX = 120;
    var AUDIO_TTL_OK_MS = 8 * 60 * 1000;
    var AUDIO_TTL_NEG_MS = 45 * 1000;
    var AUDIO_BUDGET_MS = 7200;
    var PREWARM_COUNT = 4;
    var PREWARM_CONCURRENCY = 3;
    var LYRIC_CACHE_MAX = 80;
    var LYRIC_TTL_MS = 20 * 60 * 1000;
    var META_CACHE_MAX = 160;
    var META_TTL_MS = 30 * 60 * 1000;
    var SMS_COOLDOWN_MS = 60 * 1000;

    var K_SESSION = 'bd_session_v1';
    var K_PUBLIC = 'bd_public_v1';
    var K_DEVID = 'bd_devid_v1';
    var K_PREFS = 'bd_prefs_v1';
    var K_PINNED = 'bd_pinned_v1';
    var K_RECENT = 'bd_recent_v1';
    var K_SHIST = 'bd_search_hist_v1';

    var SRC_OTHERS = 4;
    var SRC_OWN = 5;
    var SRC_LIKED = 13;
    var SIGNED_OUT_CODES = [-101, 11012];
    var NO_STREAM_CODES = [20012, 20018, 20019];
    var VIP_PROBE_ID = '228908';
    var WRITE_BATCH = 30;
    var PAGE_STEP = 100;

    var CAP_ERR_RE = /上限|已满|最多|超过|limit|max\s*(?:track|song|size|count)|exceed|full|overflow/i;
    var IGNORED_ARTIST_RE = /^(?:未知歌手|未知|群星|various\s*artists|unknown)$/i;
    var HOT_KW = ['周杰伦', '林俊杰', '陈奕迅', '邓紫棋', '薛之谦', '王菲', '粤语经典', '纯音乐'];
    var RADIO_COLORS = ['#0d9488', '#0ea5e9', '#12b76a', '#059669', '#0891b2', '#10b981'];

    // 版本识别规则：精准分离同首歌的不同版本（原版 / Sped Up / Slowed / Live / DJ / Remix / 伴奏等）
    var VERSION_RULES = [
      { id: 'spedup', kw: 'Sped Up', re: /(?:sped\s*up|speed\s*up|加速版?|倍速|nightcore)/i },
      { id: 'slowed', kw: 'Slowed', re: /(?:super\s*slow(?:ed)?|slow(?:ed)?(?:\s*\+?\s*reverb)?|降调|降速|慢速|放慢)/i },
      { id: 'dj', kw: 'DJ', re: /(?:\bdj\b|慢摇|电音|串烧|蹦迪|舞曲)/i },
      { id: 'remix', kw: 'Remix', re: /(?:\bremix\b|\bmashup\b|混音|重混)/i },
      { id: 'live', kw: 'Live', re: /(?:\blive\b|现场版?|演唱会|音乐节)/i },
      { id: 'inst', kw: '伴奏', re: /(?:\binstrumental\b|\bkaraoke\b|伴奏|纯音乐|卡拉ok|消音)/i },
      { id: 'cover', kw: '翻唱', re: /(?:\bcover\b|翻唱)/i },
      { id: 'acoustic', kw: '吉他版', re: /(?:\bacoustic\b|木吉他|吉他版|不插电)/i },
      { id: 'piano', kw: '钢琴版', re: /(?:\bpiano\b|钢琴版)/i },
      { id: 'reverb', kw: 'Reverb', re: /(?:\breverb\b|\b8d\b|环绕|全景声)/i },
      { id: 'demo', kw: 'Demo', re: /(?:\bdemo\b|小样)/i },
      { id: 'jp', kw: '日语版', re: /(?:日语版|日文版|japanese\s*ver)/i },
      { id: 'yue', kw: '粤语版', re: /(?:粤语版|cantonese\s*ver)/i },
      { id: 'en', kw: '英文版', re: /(?:英文版|英语版|english\s*ver)/i },
    ];
    var VERSION_STRIP_RE = /[-–—]\s*(?:sped\s*up|speed\s*up|super\s*slow(?:ed)?|slow(?:ed)?(?:\s*\+?\s*reverb)?|nightcore|remix|live|dj|instrumental|acoustic|piano|demo|reverb)\b/gi;

    var Q_OPTS = [
      { id: 'standard', label: '标准 128k', short: '128K' },
      { id: 'high', label: '高清 320k', short: '320K' },
      { id: 'lossless', label: '无损 FLAC', short: 'FLAC' },
      { id: 'hires', label: '极品 Hi-Res', short: 'Hi-Res' },
      { id: 'follow', label: '智能跟随', short: '跟随' },
    ];
    var Q_LABEL = { standard: '标准 128k', high: '高清 320k', lossless: '无损 FLAC', hires: '极品 Hi-Res', follow: '智能跟随' };
    var Q_SHORT = { standard: '128K', high: '320K', lossless: 'FLAC', hires: 'Hi-Res', follow: '跟随' };
    var BR_MAP = {
      standard: [{ format: 'mp3', br: '128kmp3', num: 128 }],
      high: [
        { format: 'mp3', br: '320kmp3', num: 320 },
        { format: 'mp3', br: '128kmp3', num: 128 },
      ],
      lossless: [
        { format: 'flac', br: '2000kflac', num: 2000 },
        { format: 'mp3', br: '320kmp3', num: 320 },
        { format: 'mp3', br: '128kmp3', num: 128 },
      ],
      hires: [
        { format: 'flac', br: '2000kflac', num: 2000 },
        { format: 'mp3', br: '320kmp3', num: 320 },
        { format: 'mp3', br: '128kmp3', num: 128 },
      ],
    };
    var TONE_OPTS = [
      { id: 'teal', label: '液态琉璃' },
      { id: 'emerald', label: '波点翠绿' },
      { id: 'accent', label: '跟随弥音' },
    ];

    // ---------------- 状态 ----------------
    var prefs = {
      quality: 'lossless',
      themeTone: 'teal',
      gridColumns: 3,
      showHomeRadios: true,
      importPrivate: false,
      enableAudioResolver: true,
      enableGlobalSearch: true,
      filterUnavailable: true,
    };
    var session = null;
    var publicProfile = { uid: '', nickname: '' };
    var deviceId = '';
    var pinnedMap = {};
    var recentTracks = [];
    var lastPlayQueue = [];
    var lastPlayIdx = -1;
    var searchHistory = [];
    var hotKeywords = [];
    var songCache = {};
    var songCacheKeys = [];
    var audioUrlCache = {};
    var audioUrlCacheKeys = [];
    var audioInFlight = {};
    var freeSignCache = {};
    var freeSignKeys = [];
    var musicMetaCache = {};
    var musicMetaKeys = [];
    var lyricCache = {};
    var lyricCacheKeys = [];
    var diagState = { testing: false, lastText: '', lastTone: 'info' };
    var coverNonce = 0;

    var activeTab = 'browse'; // 'browse' | 'search' | 'connect' | 'settings'
    var home = {
      loaded: false, loading: false, error: '',
      daily: [], guess: [], guessPage: 1,
      featured: [], squarePage: 1, charts: [],
      radios: [], radiosLoaded: false,
      showAllCharts: false, showAllUserPl: false, showAllRadios: false,
      exploreMode: 'off', // 'off' | 'cat' | 'topic' | 'calendar'
      exploreLoading: false,
      cats: [], activeCatId: '', activeCatName: '', catPlaylists: [],
      topics: [], topicsLoaded: false,
      calendar: [], calendarLoaded: false,
    };
    var userPlaylists = [];
    var likedPlaylistId = '';
    var loadingPl = false;
    var ownIdSet = {};
    var savedIdSet = {};
    var selectedPl = null;
    var detailSeq = 0;
    var commentsView = { open: false, songId: '', title: '', artist: '', sort: 'hot', loading: false, items: [], total: 0, error: '' };

    var importing = { active: false, name: '', done: 0, total: 0, matched: 0, detail: '', stage: 1 };
    var lastImport = null;
    var importPicker = null; // { sourceName, tracks, newName, loading, error, meluneSignedIn, favoritePl, customPls, allMelune }

    var searchKind = 'song'; // 'song' | 'playlist' | 'album' | 'artist'
    var searchQuery = '';
    var searching = false;
    var searchPage = 1;
    var searchTotal = 0;
    var searchResults = [];
    var searchPlaylists = [];
    var searchAlbums = [];
    var searchArtists = [];

    var linkInput = '';
    var parsingLink = false;
    var tokenInput = '';
    var newPlName = '';
    var sms = { mobile: '', code: '', sending: false, loggingIn: false, sentAt: 0, status: '', error: '' };
    var stats = { loaded: false, loading: false, playCnt: 0, playSec: 0, monthDesc: '', weekTrack: null, topTracks: [], showAllTop: false };
    var qr = { active: false, code: '', url: '', status: '', polling: false, error: '' };
    var qrTimer = null;
    var qrDeadline = 0;
    var disposed = false;

    // ---------------- 工具函数（严格 ES2019） ----------------
    function str(v) { return v === undefined || v === null ? '' : String(v); }
    function trim(v) { return str(v).trim(); }
    function line(v) { return str(v).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim(); }
    function safeUrl(v) { var s = trim(v); return /^https?:\/\//i.test(s) ? s : ''; }
    function digits(v) { var s = trim(v); return /^\d+$/.test(s) && Number(s) > 0 ? s : ''; }
    function sleep(ms) { return new Promise(function (r) { setTimeout(r, Math.max(0, ms || 0)); }); }
    function toast(msg, ms) { if (ctx.ui && typeof ctx.ui.toast === 'function') ctx.ui.toast(msg, ms); }
    function haptic(k) { if (ctx.ui && typeof ctx.ui.haptic === 'function') ctx.ui.haptic(k); }
    function refresh() { if (!disposed && ctx.ui && typeof ctx.ui.refreshPanel === 'function') ctx.ui.refreshPanel(); }
    function cols() { return prefs.gridColumns === 2 ? 2 : 3; }
    function tone() { return (prefs.themeTone === 'emerald' || prefs.themeTone === 'accent') ? prefs.themeTone : 'teal'; }
    function radioTitle(name) {
      var n = trim(name) || '场景';
      return /电台$/.test(n) ? n : (n + '电台');
    }

    function coverUrl(v, bust) {
      var u = safeUrl(v);
      if (!u) return '';
      u = u.replace(/^http:\/\//i, 'https://').replace(/\.webp(?=$|[?#])/i, '.jpg');
      if (bust && coverNonce > 0) u += (u.indexOf('?') === -1 ? '?' : '&') + '_cb=' + coverNonce;
      return u;
    }

    function randHex(len) {
      var h = '0123456789abcdef', out = '';
      for (var i = 0; i < len; i += 1) out += h.charAt(Math.floor(Math.random() * 16));
      return out;
    }

    function fmtDur(sec) {
      var n = Math.max(0, Math.round(Number(sec) || 0));
      return n ? (Math.floor(n / 60) + ':' + (n % 60 < 10 ? '0' : '') + (n % 60)) : '';
    }

    function fmtHours(sec) {
      var total = Math.max(0, Math.round(Number(sec) || 0));
      var h = Math.floor(total / 3600), m = Math.round((total % 3600) / 60);
      if (m === 60) { h += 1; m = 0; }
      return h > 0 ? (h + ' 小时 ' + m + ' 分') : (m + ' 分钟');
    }

    function fmtDate(raw) {
      if (raw === undefined || raw === null || raw === '') return '';
      var s = trim(raw);
      if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(s)) return s.replace(/\//g, '-').slice(0, 10);
      var num = Number(s);
      if (!isFinite(num) || num <= 0) return '';
      var d = new Date(num < 100000000000 ? num * 1000 : num);
      if (isNaN(d.getTime()) || d.getFullYear() < 2000 || d.getFullYear() > 2100) return '';
      var m = d.getMonth() + 1, da = d.getDate();
      return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (da < 10 ? '0' : '') + da;
    }

    function extractVersionTags(title) {
      var s = str(title), tags = [];
      for (var i = 0; i < VERSION_RULES.length; i += 1) {
        if (VERSION_RULES[i].re.test(s)) tags.push(VERSION_RULES[i].id);
      }
      return tags;
    }

    function versionKeywordOf(title) {
      var s = str(title);
      for (var i = 0; i < VERSION_RULES.length; i += 1) {
        if (VERSION_RULES[i].re.test(s)) return VERSION_RULES[i].kw;
      }
      return '';
    }

    function normBaseTitle(input) {
      return str(input)
        .toLowerCase()
        .replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); })
        .replace(/[（(\[【][^）)\]】]{0,40}[）)\]】]/g, ' ')
        .replace(VERSION_STRIP_RE, ' ')
        .replace(/[^0-9a-zA-Z\u00c0-\u024f\u0400-\u04ff\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }
    function normCmp(s) { return normBaseTitle(s).replace(/\s+/g, ''); }

    function artistTokens(artist) {
      var parts = str(artist).split(/\s*(?:\/|、|&|,|，|\||;|\bfeat\.?\b|\bft\.?\b|\bx\b)\s*/i);
      var out = [];
      for (var i = 0; i < parts.length; i += 1) {
        var p = trim(parts[i]);
        if (!p || IGNORED_ARTIST_RE.test(p)) continue;
        var n = normBaseTitle(p);
        if (n) out.push(n);
      }
      return out;
    }

    function primaryArtist(artist) {
      var clean = trim(str(artist).split(/[/、&,，]+/)[0] || '');
      return IGNORED_ARTIST_RE.test(clean) ? '' : clean;
    }

    function trackKey(song) {
      return !song ? '' : (song.id ? String(song.id) : (normCmp(song.title) + '|' + normCmp(song.artist)));
    }

    function rememberSong(song) {
      if (!song || !song._bdId) return;
      var k = str(song._bdId);
      if (!songCache[k]) {
        songCacheKeys.push(k);
        if (songCacheKeys.length > 400) delete songCache[songCacheKeys.shift()];
      }
      songCache[k] = song;
    }

    function pushRecent(song) {
      if (!song || !song.id) return;
      var entry = {
        id: song.id, _bdId: song._bdId || str(song.id).replace(/^bd:/, ''), hash: '',
        title: song.title || '未知歌曲', artist: song.artist || '未知歌手',
        album: song.album || '', duration: Number(song.duration || 0),
        coverUrl: coverUrl(song.coverUrl, false), sourcePluginId: 'melune-bodian',
        unavailable: Boolean(song.unavailable),
      };
      var next = [entry];
      for (var i = 0; i < recentTracks.length && next.length < 50; i += 1) {
        if (recentTracks[i].id !== entry.id) next.push(recentTracks[i]);
      }
      recentTracks = next;
      ctx.storage.set(K_RECENT, recentTracks);
    }

    function pushSearchHist(kw) {
      var q = trim(kw);
      if (!q) return;
      var next = [q];
      for (var i = 0; i < searchHistory.length && next.length < 6; i += 1) {
        if (searchHistory[i] !== q) next.push(searchHistory[i]);
      }
      searchHistory = next;
      ctx.storage.set(K_SHIST, searchHistory);
    }

    function buildQuery(params) {
      if (!params) return '';
      var ks = Object.keys(params), parts = [];
      for (var i = 0; i < ks.length; i += 1) {
        var v = params[ks[i]];
        if (v !== undefined && v !== null) parts.push(encodeURIComponent(ks[i]) + '=' + encodeURIComponent(String(v)));
      }
      return parts.join('&');
    }

    function extractVip(userObj, rootObj) {
      var u = userObj || {}, r = rootObj || {}, boxes = [u, r];
      var cKeys = ['vipInfo', 'memberInfo', 'userVip', 'vip', 'svipInfo', 'payInfo'];
      for (var i = 0; i < cKeys.length; i += 1) {
        if (u[cKeys[i]] && typeof u[cKeys[i]] === 'object') boxes.push(u[cKeys[i]]);
        if (r[cKeys[i]] && typeof r[cKeys[i]] === 'object') boxes.push(r[cKeys[i]]);
      }
      var isVip = false, isSvip = false, expire = '';
      for (var b = 0; b < boxes.length; b += 1) {
        var obj = boxes[b];
        if (!obj || typeof obj !== 'object') continue;
        if (b >= 2 && (Number(obj.status) > 0 || obj.valid === true)) isVip = true;
        var ks = Object.keys(obj);
        for (var j = 0; j < ks.length; j += 1) {
          var lk = ks[j].toLowerCase(), val = obj[ks[j]];
          if (lk === 'isvip' || lk === 'viptype' || lk === 'vipstatus' || lk === 'musicvip' || lk === 'svip' || lk === 'issvip') {
            if (val === true || Number(val) > 0) { isVip = true; if (lk.indexOf('svip') !== -1) isSvip = true; }
          }
          if (!expire && (lk.indexOf('expire') !== -1 || lk.indexOf('endtime') !== -1 || lk.indexOf('validtime') !== -1)) {
            var fd = fmtDate(val);
            if (fd) expire = fd;
          }
        }
        if (!expire && b >= 2) {
          var days = Number(obj.surplusDays || obj.remainDays || 0);
          if (days > 0 && days < 36500) { expire = fmtDate(Date.now() + days * 86400000); isVip = true; }
        }
      }
      if (expire) {
        var ms = new Date(expire + 'T23:59:59').getTime();
        if (!isNaN(ms) && ms > Date.now()) isVip = true;
      }
      return { isVip: isVip, vipLabel: isVip ? (isSvip ? '波点 SVIP' : '波点 VIP') : '普通账号', vipExpireText: expire };
    }

    // ---------------- 存储 ----------------
    async function loadStorage() {
      var dev = await ctx.storage.get(K_DEVID, '');
      deviceId = (dev && typeof dev === 'string' && dev.length >= 16) ? dev : randHex(32);
      if (deviceId !== dev) await ctx.storage.set(K_DEVID, deviceId);

      var sp = await ctx.storage.get(K_PREFS, null);
      if (sp && typeof sp === 'object') {
        var pk = Object.keys(prefs);
        for (var i = 0; i < pk.length; i += 1) if (sp[pk[i]] !== undefined) prefs[pk[i]] = sp[pk[i]];
      }
      var ss = await ctx.storage.get(K_SESSION, null);
      if (ss && ss.uid && ss.token) {
        session = {
          uid: String(ss.uid), token: String(ss.token),
          nickname: str(ss.nickname) || '波点用户', avatar: coverUrl(ss.avatar, false),
          isVip: Boolean(ss.isVip), vipLabel: str(ss.vipLabel) || (ss.isVip ? '波点 VIP' : '普通账号'),
          vipExpireText: str(ss.vipExpireText),
        };
      }
      var pub = await ctx.storage.get(K_PUBLIC, null);
      if (pub && pub.uid) publicProfile = { uid: String(pub.uid), nickname: str(pub.nickname) || ('UID ' + pub.uid) };
      var pins = await ctx.storage.get(K_PINNED, {});
      if (pins && typeof pins === 'object' && !Array.isArray(pins)) pinnedMap = pins;
      var rec = await ctx.storage.get(K_RECENT, []);
      if (Array.isArray(rec)) recentTracks = rec.slice(0, 50);
      var sh = await ctx.storage.get(K_SHIST, []);
      if (Array.isArray(sh)) searchHistory = sh.slice(0, 6);
    }

    function savePrefs() { return ctx.storage.set(K_PREFS, prefs); }
    function saveSession(next) { session = next || null; return session ? ctx.storage.set(K_SESSION, session) : ctx.storage.remove(K_SESSION); }
    function savePublic(next) {
      publicProfile = next && next.uid ? { uid: String(next.uid), nickname: str(next.nickname) || ('UID ' + next.uid) } : { uid: '', nickname: '' };
      return publicProfile.uid ? ctx.storage.set(K_PUBLIC, publicProfile) : ctx.storage.remove(K_PUBLIC);
    }
    function clearAccountData() {
      ownIdSet = {}; savedIdSet = {}; userPlaylists = []; likedPlaylistId = ''; importPicker = null;
      stats = { loaded: false, loading: false, playCnt: 0, playSec: 0, monthDesc: '', weekTrack: null, topTracks: [], showAllTop: false };
    }

    // ---------------- 纯 ES2019 MD5 & 波点官方 kuwotest 签名 ----------------
    function pureMd5Hex(input) {
      function rotl(x, n) { return (x << n) | (x >>> (32 - n)); }
      function add32(a, b) {
        var lsw = (a & 0xffff) + (b & 0xffff);
        var msw = (a >> 16) + (b >> 16) + (lsw >> 16);
        return (msw << 16) | (lsw & 0xffff);
      }
      function utf8Bytes(strIn) {
        var enc = unescape(encodeURIComponent(str(strIn))), out = [];
        for (var i = 0; i < enc.length; i += 1) out.push(enc.charCodeAt(i) & 0xff);
        return out;
      }
      var bytes = utf8Bytes(input);
      var bitLen = bytes.length * 8;
      bytes.push(0x80);
      while ((bytes.length % 64) !== 56) bytes.push(0);
      for (var bi = 0; bi < 8; bi += 1) bytes.push((bi < 4 ? (bitLen >>> (bi * 8)) : Math.floor(bitLen / 4294967296) >>> ((bi - 4) * 8)) & 0xff);

      var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
      var s = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
        5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
        4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
        6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
      ];
      var K = [
        0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
        0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
        0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
        0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
        0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
        0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
        0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
        0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
      ];
      for (var off = 0; off < bytes.length; off += 64) {
        var M = [];
        for (var j = 0; j < 16; j += 1) {
          var idx = off + j * 4;
          M[j] = bytes[idx] | (bytes[idx + 1] << 8) | (bytes[idx + 2] << 16) | (bytes[idx + 3] << 24);
        }
        var A = a0, B = b0, C = c0, D = d0;
        for (var i = 0; i < 64; i += 1) {
          var F, g;
          if (i < 16) { F = (B & C) | ((~B) & D); g = i; }
          else if (i < 32) { F = (D & B) | ((~D) & C); g = (5 * i + 1) % 16; }
          else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
          else { F = C ^ (B | (~D)); g = (7 * i) % 16; }
          F = add32(add32(F, A), add32(K[i], M[g]));
          A = D; D = C; C = B; B = add32(B, rotl(F, s[i]));
        }
        a0 = add32(a0, A); b0 = add32(b0, B); c0 = add32(c0, C); d0 = add32(d0, D);
      }
      function toHexLE(n) {
        var h = '';
        for (var k = 0; k < 4; k += 1) {
          var v = (n >>> (k * 8)) & 0xff;
          h += (v < 16 ? '0' : '') + v.toString(16);
        }
        return h;
      }
      return toHexLE(a0) + toHexLE(b0) + toHexLE(c0) + toHexLE(d0);
    }

    function md5Hex(text) {
      if (ctx.crypto && typeof ctx.crypto.md5Hex === 'function') {
        try {
          var r = ctx.crypto.md5Hex(str(text));
          if (r && /^[0-9a-f]{32}$/i.test(str(r))) return str(r).toLowerCase();
        } catch (e) {}
      }
      return pureMd5Hex(text);
    }

    function signBodianQuery(fullApiPath, params, bodyText) {
      var qs = buildQuery(params);
      var alnum = [];
      for (var i = 0; i < qs.length; i += 1) {
        var ch = qs.charAt(i);
        if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9')) alnum.push(ch);
      }
      alnum.sort();
      var seed = 'kuwotest' + alnum.join('');
      if (bodyText) seed += md5Hex(bodyText + 'kuwotest');
      return md5Hex(seed + fullApiPath);
    }

    // ---------------- 波点 HTTP 客户端 ----------------
    async function apiReq(path, opts) {
      var o = opts || {};
      var method = o.method ? String(o.method).toUpperCase() : 'GET';
      var q = Object.assign({}, o.query || {});
      var useAuth = o.sessionInQuery !== false && !o.freshDevice;
      var usedSess = useAuth && session ? { uid: session.uid, token: session.token } : null;
      if (usedSess) {
        q.uid = String(usedSess.uid);
        q.token = String(usedSess.token);
      } else if (o.signed) {
        q.uid = '-1';
        q.token = '';
      }

      var bodyText = o.body !== undefined ? JSON.stringify(o.body) : '';
      if (o.signed) {
        q.timestamp = String(Date.now());
        var normPath = path.charAt(0) === '/' ? ('/api' + path) : ('/api/' + path);
        q.sign = signBodianQuery(normPath, q, bodyText);
      }

      var dev = o.freshDevice ? randHex(32) : deviceId;
      var headers = {
        'User-Agent': BODIAN_UA, Accept: 'application/json',
        plat: 'win', channel: 'W1', ver: '1.1.7', svrver: '13', 'api-ver': 'application/json',
        brand: 'Windows', net: 'wifi', devid: dev, qimei36: dev,
      };
      if (usedSess) { headers.uid = String(usedSess.uid); headers.token = String(usedSess.token); }
      if (o.body !== undefined) headers['Content-Type'] = 'application/json';
      if (o.headers && typeof o.headers === 'object') {
        var hk = Object.keys(o.headers);
        for (var hi = 0; hi < hk.length; hi += 1) {
          if (o.headers[hk[hi]] !== undefined && o.headers[hk[hi]] !== null) {
            headers[hk[hi]] = String(o.headers[hk[hi]]);
          }
        }
      }

      var qs = buildQuery(q);
      var req = {
        method: method, url: API_BASE + path + (qs ? '?' + qs : ''),
        headers: headers, connectTimeoutMs: o.connectTimeoutMs || 4000, readTimeoutMs: o.timeoutMs || 8000,
      };
      if (o.body !== undefined) req.body = bodyText;

      var res;
      try { res = await ctx.http.request(req); } catch (e) {
        var ne = new Error('无法连接波点音乐，请检查网络'); ne.code = 'network'; throw ne;
      }
      var httpStatus = Number(res && res.status) || 0;
      var text = res && res.body ? String(res.body) : '';
      if (!text) {
        var ee = new Error('波点接口返回空内容 (HTTP ' + (httpStatus || '?') + ')');
        ee.code = httpStatus >= 500 || httpStatus === 429 ? 'transient' : 'empty';
        ee.httpStatus = httpStatus;
        throw ee;
      }
      var json = null;
      try { json = JSON.parse(text); } catch (e2) {
        var pe = new Error('波点接口响应异常 (HTTP ' + (httpStatus || '?') + ')');
        pe.code = httpStatus >= 500 || httpStatus === 429 ? 'transient' : 'parse';
        pe.httpStatus = httpStatus;
        throw pe;
      }
      if (!json || typeof json !== 'object') {
        var ve = new Error('波点接口返回无效数据'); ve.code = 'parse'; throw ve;
      }

      var code = Number(json.code);
      if (code !== 200) {
        var msg = str(json.msg);
        if (SIGNED_OUT_CODES.indexOf(code) !== -1) {
          if (!o.suppressAutoLogout && session && (!usedSess || (session.uid === usedSess.uid && session.token === usedSess.token))) {
            await saveSession(null);
            clearAccountData();
            refresh();
          }
          var ae = new Error('波点登录已失效，请重新登录'); ae.code = 'signIn'; ae.apiCode = code; throw ae;
        }
        if (code === 407) {
          var re = new Error('仅限中国大陆地区播放 (407)'); re.code = 'region'; re.apiCode = code; throw re;
        }
        if (NO_STREAM_CODES.indexOf(code) !== -1) {
          var ue = new Error(msg || '暂无播放权限 (' + code + ')'); ue.code = 'unavailable'; ue.apiCode = code; throw ue;
        }
        var ie = new Error((msg ? msg + ' ' : '') + '(' + code + ')');
        ie.code = (httpStatus >= 500 || code === -500 || code === 500 || code === 429) ? 'transient' : 'api';
        ie.apiCode = code; ie.httpStatus = httpStatus;
        throw ie;
      }
      return json.data;
    }

    function apiGet(path, query, opts) { return apiReq(path, Object.assign({}, opts || {}, { method: 'GET', query: query })); }
    function apiPost(path, body, opts) { return apiReq(path, Object.assign({}, opts || {}, { method: 'POST', body: body })); }

    // ---------------- 数据映射 ----------------
    function extractArtists(w) {
      if (!w) return '未知歌手';
      if (Array.isArray(w.artists) && w.artists.length) {
        var ns = [];
        for (var i = 0; i < w.artists.length; i += 1) {
          var n = trim(w.artists[i] && w.artists[i].name);
          if (n) ns.push(n);
        }
        if (ns.length) return ns.join(' / ');
      }
      return trim(w.artist) || '未知歌手';
    }

    function detectMaxFileFormat(w) {
      var list = w && Array.isArray(w.audios) ? w.audios : [];
      var hasFlac = false, has320 = false;
      for (var i = 0; i < list.length; i += 1) {
        var a = list[i];
        if (!a) continue;
        var f = str(a.format).toLowerCase();
        var b = parseInt(str(a.bitrate), 10) || 0;
        if (f === 'flac' || f === 'wav' || f === 'mflac' || f === 'ape' || f === 'alac' || f === 'zp' || b >= 1000) hasFlac = true;
        else if ((f === 'mp3' || f === 'ogg' || f === 'mgg' || f === 'm4a') && b >= 300) has320 = true;
      }
      if (hasFlac) return 'flac';
      if (has320) return '320k';
      if (list.length) return '128k';
      // 列表接口省略 audios 时按当前首选/VIP 标注，避免宿主误标为 128K
      if (prefs.quality === 'standard') return '128k';
      if (prefs.quality === 'high') return '320k';
      return 'flac';
    }

    function rememberFreeSign(rid, raw) {
      var clean = digits(rid);
      var fs = trim(raw);
      if (!clean || !fs) return;
      if (freeSignCache[clean] === undefined) {
        freeSignKeys.push(clean);
        if (freeSignKeys.length > 240) {
          var oldKey = freeSignKeys.shift();
          delete freeSignCache[oldKey];
        }
      }
      freeSignCache[clean] = fs;
    }

    function toSong(wire) {
      var w = wire || {}, rid = str(w.id !== undefined ? w.id : w.rid), pay = w.payInfo || {};
      if (w.freeSign || w.fsig) rememberFreeSign(rid, w.freeSign || w.fsig);
      var fmt = detectMaxFileFormat(w);
      var song = {
        id: 'bd:' + rid, _bdId: rid, hash: '',
        title: line(w.name || w.songName) || '未知歌曲',
        artist: line(extractArtists(w)) || '未知歌手',
        album: line(w.album || ''), albumId: str(w.albumId || ''),
        artistId: str(w.artistId || ''),
        duration: Math.max(0, Number(w.duration) || 0),
        coverUrl: coverUrl(w.albumPic || w.pic, false),
        fileFormat: fmt,
        sourcePluginId: 'melune-bodian',
        sourcePlatform: 'bodian',
        sourceTag: session && session.isVip ? '波点 VIP 源' : '波点音源',
        unavailable: Number(w.online) === 0 || Number(pay.cannotOnlinePlay) === 1,
      };
      rememberSong(song);
      return song;
    }

    function toAlbumCard(w) {
      var x = w || {};
      var raw = str(x.albumId !== undefined ? x.albumId : x.id);
      return {
        id: 'alb-' + raw, rawId: raw,
        name: trim(x.name || x.album) || '未命名专辑',
        artist: line(extractArtists(x)),
        releaseDate: trim(x.releaseDate || ''),
        coverUrl: coverUrl(x.pic || x.albumPic || x.artistPic, true),
        trackCount: Number(x.musicCount || x.songNum || 0) || 0,
      };
    }

    function toArtistCard(w) {
      var x = w || {};
      var raw = str(x.artistId !== undefined ? x.artistId : x.id);
      return {
        id: 'art-' + raw, rawId: raw,
        name: trim(x.name || x.artist) || '未知歌手',
        coverUrl: coverUrl(x.pic || x.artistPic, true),
        songNum: Number(x.songNum || x.musicCnt || 0) || 0,
        albumNum: Number(x.albumNum || 0) || 0,
      };
    }

    function toPlCard(w, forcedSrc, badge) {
      var x = w || {};
      var src = forcedSrc !== undefined ? Number(forcedSrc) : Number(x.sourceType !== undefined ? x.sourceType : x.source || 0);
      var raw = str(x.id !== undefined ? x.id : x.playlistId);
      var cnt = Number(x.musicCount !== undefined ? x.musicCount : (x.musicnum !== undefined ? x.musicnum : x.total)) || 0;
      return {
        id: 'pl-' + (src || 0) + '-' + raw, rawId: raw, source: src || 0,
        name: trim(x.name || x.title) || '未命名歌单',
        coverUrl: coverUrl(x.pic || x.cover || x.imgUrl || x.albumPic, true),
        trackCount: cnt, badge: badge || (src === SRC_OWN ? '自建' : '精选'),
        saved: src === SRC_OTHERS && Boolean(x.collect), isLiked: false,
      };
    }

    function filterPlayable(list) {
      var arr = Array.isArray(list) ? list.slice() : [];
      return prefs.filterUnavailable ? arr.filter(function (s) { return s && !s.unavailable; }) : arr;
    }

    function formatCopyLines(tracks) {
      var out = [], seen = {};
      for (var i = 0; i < (tracks || []).length; i += 1) {
        var t = tracks[i], tt = t ? line(t.title) : '';
        if (!tt) continue;
        var ar = line(t.artist);
        var cleanAr = (ar && !IGNORED_ARTIST_RE.test(ar)) ? ar : '';
        var key = tt.toLowerCase() + '::' + cleanAr.toLowerCase();
        if (seen[key]) continue;
        seen[key] = 1;
        out.push(cleanAr ? (tt + ' - ' + cleanAr) : tt);
      }
      return out;
    }

    // ---------------- 音频解析与播放 ----------------
    function targetProfile(hostQ) {
      if (prefs.quality === 'standard') return { brs: BR_MAP.standard, rank: 1 };
      if (prefs.quality === 'high') return { brs: BR_MAP.high, rank: 2 };
      if (prefs.quality === 'lossless') return { brs: BR_MAP.lossless, rank: 3 };
      if (prefs.quality === 'hires') return { brs: BR_MAP.hires, rank: 4 };
      var m = str(hostQ).toLowerCase();
      if (m === '128' || m === '128k' || m === 'standard') return { brs: BR_MAP.standard, rank: 1 };
      if (m === '320' || m === '320k') return { brs: BR_MAP.high, rank: 2 };
      if (m === 'flac' || m === 'lossless' || m === 'sq') return { brs: BR_MAP.lossless, rank: 3 };
      return { brs: BR_MAP.hires, rank: 4 };
    }

    function isAllowedAudioFormat(fmt) {
      if (!fmt) return true;
      if (fmt === 'mp3' || fmt === 'flac' || fmt === 'm4a' || fmt === 'aac' || fmt === 'wav') return true;
      if (fmt === 'ogg' && !IS_IOS) return true;
      return false;
    }

    function audioCacheGet(key) {
      var ent = audioUrlCache[key];
      if (!ent) return null;
      var ttl = ent.miss ? AUDIO_TTL_NEG_MS : AUDIO_TTL_OK_MS;
      if (Date.now() - ent.ts > ttl) {
        delete audioUrlCache[key];
        return null;
      }
      return ent;
    }

    function audioCacheSet(key, value, isMiss) {
      if (audioUrlCache[key] === undefined) {
        audioUrlCacheKeys.push(key);
        if (audioUrlCacheKeys.length > AUDIO_CACHE_MAX) {
          var oldK = audioUrlCacheKeys.shift();
          delete audioUrlCache[oldK];
        }
      }
      audioUrlCache[key] = { value: value || null, miss: Boolean(isMiss), ts: Date.now() };
    }

    function clearAudioAndLyricCaches() {
      audioUrlCache = {};
      audioUrlCacheKeys = [];
      audioInFlight = {};
      lyricCache = {};
      lyricCacheKeys = [];
      musicMetaCache = {};
      musicMetaKeys = [];
    }

    async function ensureMusicMeta(clean) {
      if (!clean) return null;
      var cached = musicMetaCache[clean];
      if (cached && Date.now() - cached.ts < META_TTL_MS) return cached.data;
      try {
        var info = await apiGet('service/music/info', { musicId: clean }, { timeoutMs: 3200, suppressAutoLogout: true });
        if (info && typeof info === 'object') {
          if (info.freeSign || info.fsig) rememberFreeSign(clean, info.freeSign || info.fsig);
          if (musicMetaCache[clean] === undefined) {
            musicMetaKeys.push(clean);
            if (musicMetaKeys.length > META_CACHE_MAX) {
              var oldM = musicMetaKeys.shift();
              delete musicMetaCache[oldM];
            }
          }
          musicMetaCache[clean] = { data: info, ts: Date.now() };
          return info;
        }
      } catch (_me) {}
      return null;
    }

    function parseBitrateNum(raw, fallbackNum) {
      var m = str(raw).match(/(\d+)/);
      var v = m ? parseInt(m[1], 10) : 0;
      if (v > 0 && v < 100000) return v;
      return Math.max(0, Number(fallbackNum) || 0);
    }

    function detectFormatFromResponse(data, url) {
      var fmt = str(data && data.format).toLowerCase();
      if (fmt) return fmt;
      var u = str(url).toLowerCase();
      if (/\.flac(?:$|\?|#)/.test(u)) return 'flac';
      if (/\.wav(?:$|\?|#)/.test(u)) return 'wav';
      if (/\.m4a(?:$|\?|#)/.test(u)) return 'm4a';
      if (/\.aac(?:$|\?|#)/.test(u)) return 'aac';
      if (/\.ogg(?:$|\?|#)/.test(u)) return 'ogg';
      if (/\.mp3(?:$|\?|#)/.test(u)) return 'mp3';
      return '';
    }

    function classifyAudio(fmt, br) {
      var n = parseBitrateNum(br, fmt === 'flac' ? 2000 : 128);
      if (fmt === 'flac' || fmt === 'wav') {
        return n >= 2500 ? { q: 'high', rank: 4, lbl: '波点 · Hi-Res' } : { q: 'flac', rank: 3, lbl: '波点 · 无损' };
      }
      if (fmt === 'ogg' || fmt === 'm4a' || fmt === 'aac') {
        return n >= 240 ? { q: '320', rank: 2, lbl: '波点 · HQ' } : { q: '128', rank: 1, lbl: '波点 · 标准' };
      }
      return n >= 300 ? { q: '320', rank: 2, lbl: '波点 · 320k' } : { q: '128', rank: 1, lbl: '波点 · 128k' };
    }

    async function requestAudioOnce(clean, tier, timeoutMs, useAnon, legacyInt) {
      var opts = {
        connectTimeoutMs: 3200,
        timeoutMs: timeoutMs,
        suppressAutoLogout: true,
        signed: true,
      };
      if (useAnon) opts.sessionInQuery = false;
      var fs = str(freeSignCache[clean] || '');
      if (fs.length > 4096) fs = fs.slice(0, 4096);
      var q = {
        devId: deviceId,
        musicId: clean,
        br: legacyInt ? tier.num : tier.br,
        freeSign: fs,
      };
      if (!legacyInt && tier.format) q.format = tier.format;
      return apiGet('play/music/v2/audioUrl', q, opts);
    }

    function toResolvedStream(data, tier, clean, useAnon) {
      if (!data || (!data.audioHttpsUrl && !data.audioUrl)) return null;
      var url = safeUrl(data.audioHttpsUrl) || safeUrl(data.audioUrl);
      if (!url) return null;
      var fmt = detectFormatFromResponse(data, url);
      if (!isAllowedAudioFormat(fmt)) return null;
      var bnum = parseBitrateNum(data.bitrate, fmt === 'flac' ? 2000 : tier.num);
      var cls = classifyAudio(fmt, bnum);
      return {
        rank: cls.rank,
        br: bnum,
        stream: {
          url: url,
          quality: cls.q,
          headers: { 'User-Agent': BODIAN_UA },
          sourceTag: (!useAnon && session && session.isVip) ? (cls.lbl + ' VIP') : cls.lbl,
          sourcePlatform: 'bodian',
          externalId: clean,
          isTrial: false,
        },
      };
    }

    async function resolveAudioUncached(clean, hostQ) {
      var prof = targetProfile(hostQ);
      var deadline = Date.now() + AUDIO_BUDGET_MS;
      var best = null, bestRank = 0, bestBr = 0;
      var useAnon = false;
      var triedAnon = false;
      var triedMetaRecovery = false;
      var forceAnonProbe = false;
      var retriedTransient = false;
      var sawPaywall = false;
      var sawOffline = false;
      var sawRegion = false;

      for (var i = 0; i < prof.brs.length; i += 1) {
        var remaining = deadline - Date.now();
        if (remaining < 800) break;
        var tier = prof.brs[i];
        var reqTimeout = Math.min(i === 0 ? 4500 : 3200, remaining);
        try {
          var d = await requestAudioOnce(clean, tier, reqTimeout, useAnon, false);
          var parsed = toResolvedStream(d, tier, clean, useAnon);
          if (!parsed) continue;
          if (!best || parsed.rank > bestRank || (parsed.rank === bestRank && parsed.br > bestBr)) {
            bestRank = parsed.rank; bestBr = parsed.br; best = parsed.stream;
          }
          // 本地歌单跨重启后若缺少 freeSign 且出现降档，补拉 service/music/info 恢复 fsig 再重试当前高档位
          if (parsed.rank === 1 && tier.num >= 320 && !freeSignCache[clean] && !triedMetaRecovery && deadline - Date.now() > 2200) {
            triedMetaRecovery = true;
            await ensureMusicMeta(clean);
            if (freeSignCache[clean] && deadline - Date.now() > 1200) {
              try {
                var dRec = await requestAudioOnce(clean, tier, Math.min(2400, deadline - Date.now()), useAnon, false);
                var pRec = toResolvedStream(dRec, tier, clean, useAnon);
                if (pRec && (pRec.rank > bestRank || (pRec.rank === bestRank && pRec.br > bestBr))) {
                  bestRank = pRec.rank; bestBr = pRec.br; best = pRec.stream;
                }
              } catch (_re) {}
            }
          }
          // 若请求无损/320k 但服务端静默降级到了 128k，补试一次整数 br（兼容部分账号/旧节点）
          if (bestRank === 1 && tier.num >= 320 && deadline - Date.now() > 1800) {
            try {
              var dLegacy = await requestAudioOnce(clean, tier, Math.min(2600, deadline - Date.now()), useAnon, true);
              var pLegacy = toResolvedStream(dLegacy, tier, clean, useAnon);
              if (pLegacy && (pLegacy.rank > bestRank || (pLegacy.rank === bestRank && pLegacy.br > bestBr))) {
                bestRank = pLegacy.rank; bestBr = pLegacy.br; best = pLegacy.stream;
              }
            } catch (_le) {}
          }
          if (bestRank >= prof.rank) break;
        } catch (err) {
          var ec = err && err.code;
          var ac = Number(err && err.apiCode) || 0;
          if (ec === 'region' || ac === 407) {
            sawRegion = true;
            break;
          }
          if (ac === 20012) {
            sawOffline = true;
            break;
          }
          if (ec === 'signIn') {
            if (!useAnon && !triedAnon) {
              forceAnonProbe = true;
              break;
            }
            break;
          }
          if (ec === 'unavailable') {
            if (!freeSignCache[clean] && !triedMetaRecovery && deadline - Date.now() > 2200) {
              triedMetaRecovery = true;
              await ensureMusicMeta(clean);
              if (freeSignCache[clean]) {
                i -= 1;
                continue;
              }
            }
            sawPaywall = true;
            continue;
          }
          if (!retriedTransient && deadline - Date.now() > 1800) {
            retriedTransient = true;
            await sleep(180);
            i -= 1;
            continue;
          }
        }
      }

      // 若带登录态受阻（signIn 或 20018/空），在预算内用匿名模式快速补探一次 320kmp3 / 128kmp3
      if (!best && !sawRegion && !sawOffline && (forceAnonProbe || session) && !triedAnon && deadline - Date.now() > 1000) {
        triedAnon = true;
        var fbTiers = [
          { format: 'mp3', br: '320kmp3', num: 320 },
          { format: 'mp3', br: '128kmp3', num: 128 },
        ];
        for (var fi = 0; fi < fbTiers.length; fi += 1) {
          var fbRem = deadline - Date.now();
          if (fbRem < 900) break;
          try {
            var fd = await requestAudioOnce(clean, fbTiers[fi], Math.min(2800, fbRem), true, false);
            var fp = toResolvedStream(fd, fbTiers[fi], clean, true);
            if (!fp) continue;
            best = fp.stream;
            break;
          } catch (ferr) {
            var fac = Number(ferr && ferr.apiCode) || 0;
            if ((ferr && ferr.code === 'region') || fac === 407) { sawRegion = true; break; }
            if (fac === 20012) { sawOffline = true; break; }
          }
        }
      }

      return {
        stream: best,
        negCache: !best && (sawOffline || sawRegion || sawPaywall),
        regionBlocked: sawRegion,
      };
    }

    async function fetchAudioById(rawId, hostQ) {
      var clean = digits(rawId);
      if (!clean) return null;
      var prof = targetProfile(hostQ);
      var key = clean + '|' + prof.rank + '|' + (session ? (session.uid + (session.isVip ? ':v' : ':n')) : 'anon');
      var hit = audioCacheGet(key);
      if (hit) {
        if (hit.miss) return null;
        return hit.value;
      }
      if (audioInFlight[key]) {
        return audioInFlight[key];
      }
      var task = resolveAudioUncached(clean, hostQ).then(function (out) {
        delete audioInFlight[key];
        if (out && out.stream) {
          audioCacheSet(key, out.stream, false);
          return out.stream;
        }
        if (out && out.negCache) {
          audioCacheSet(key, null, true);
        }
        return null;
      }, function () {
        delete audioInFlight[key];
        return null;
      });
      audioInFlight[key] = task;
      return task;
    }

    function findQueueIndexByBdId(list, bdId) {
      if (!Array.isArray(list) || !list.length || !bdId) return -1;
      var targetId = 'bd:' + bdId;
      var start = (lastPlayIdx >= 0 && lastPlayIdx < list.length) ? lastPlayIdx : 0;
      for (var step = 0; step < list.length; step += 1) {
        var i = (start + step) % list.length;
        var it = list[i];
        if (!it) continue;
        if (str(it._bdId) === bdId || str(it.id) === targetId) return i;
      }
      return -1;
    }

    // 并行预热后续 N 首 bd:<rid> 直链写入 LRU 缓存，让宿主 4 首滑窗预取命中 0ms 缓存（减少退后台 WebView 冻结前断播）
    function prewarmUpcomingByIdx(list, startIdx, count) {
      if (!Array.isArray(list) || list.length <= 1) return Promise.resolve();
      var limit = Math.max(1, Math.min(Number(count) || PREWARM_COUNT, list.length - 1));
      var origin = Math.max(0, Math.min(list.length - 1, Number(startIdx) || 0));
      var curItem = list[origin];
      var curId = curItem ? digits(curItem._bdId || (str(curItem.id).indexOf('bd:') === 0 ? str(curItem.id).slice(3) : '')) : '';
      var seen = {};
      if (curId) seen[curId] = 1;
      var targets = [];
      for (var step = 1; step < list.length && targets.length < limit; step += 1) {
        var cand = list[(origin + step) % list.length];
        if (!cand || cand.unavailable) continue;
        var rid = digits(cand._bdId || (str(cand.id).indexOf('bd:') === 0 ? str(cand.id).slice(3) : ''));
        if (!rid || seen[rid]) continue;
        seen[rid] = 1;
        targets.push(rid);
      }
      if (!targets.length) return Promise.resolve();
      var cursor = 0;
      var workers = [];
      var workerCount = Math.min(PREWARM_CONCURRENCY, targets.length);
      function runWorker() {
        if (disposed || cursor >= targets.length) return Promise.resolve();
        var id = targets[cursor];
        cursor += 1;
        return fetchAudioById(id, prefs.quality)
          .catch(function () { return null; })
          .then(runWorker);
      }
      for (var w = 0; w < workerCount; w += 1) {
        workers.push(runWorker());
      }
      return Promise.all(workers).then(function () {}, function () {});
    }

    function openSelfPluginPanel() {
      if (!ctx.ui) return false;
      if (typeof ctx.ui.openSelfPanel === 'function') { ctx.ui.openSelfPanel(); return true; }
      if (typeof ctx.ui.openPanel === 'function') { ctx.ui.openPanel('melune-bodian'); return true; }
      if (typeof ctx.ui.openPlugin === 'function') { ctx.ui.openPlugin(); return true; }
      return false;
    }

    function parseAddedCount(res, fallbackLen) {
      if (typeof res === 'number' && res >= 0) return res;
      if (res && typeof res === 'object') {
        if (typeof res.added === 'number' && res.added >= 0) return res.added;
        if (res.ok === false) return 0;
      }
      return fallbackLen;
    }

    async function playTracks(tracks, startIdx) {
      var list = Array.isArray(tracks) ? tracks : [];
      if (!list.length) { toast('暂无可播放曲目'); return; }
      if (!ctx.player || typeof ctx.player.playTracks !== 'function') { toast('当前客户端版本不支持直播，请升级弥音'); return; }
      var idx = Math.max(0, Math.min(list.length - 1, Number(startIdx) || 0));
      var target = list[idx], firstUrl = '', firstHeaders = null;
      if (target && target._bdId && !target.unavailable) {
        var direct = await fetchAudioById(target._bdId, prefs.quality).catch(function () { return null; });
        if (direct && direct.url) {
          firstUrl = direct.url;
          firstHeaders = direct.headers || { 'User-Agent': BODIAN_UA };
        }
      }
      lastPlayQueue = list.slice(0, 500);
      lastPlayIdx = idx < lastPlayQueue.length ? idx : 0;
      var queue = list.map(function (t, i) {
        var rawDur = Number(t.duration || 0);
        var durSec = rawDur > 10000 ? Math.round(rawDur / 1000) : Math.max(0, Math.round(rawDur));
        var row = {
          id: t.id || ('bd:' + t._bdId), hash: '', sourcePluginId: 'melune-bodian',
          sourcePlatform: 'bodian',
          fileFormat: t.fileFormat || (prefs.quality === 'standard' ? '128k' : (prefs.quality === 'high' ? '320k' : 'flac')),
          sourceTag: session && session.isVip ? '波点 VIP 源' : '波点音源',
          title: t.title, artist: t.artist, album: t.album || '', coverUrl: t.coverUrl || '',
          duration: durSec, durationSec: durSec,
        };
        if (i === idx && firstUrl) {
          row.resolvedUrl = firstUrl;
          row.headers = firstHeaders;
          row.streamHeaders = firstHeaders;
        }
        return row;
      });
      // 在移交宿主起播同时并行预热后续 4 首直链（共享 inFlight 与 LRU 缓存，配合 v3 Media3 后台队列修复 #131）
      void prewarmUpcomingByIdx(lastPlayQueue, lastPlayIdx, PREWARM_COUNT);
      await ctx.player.playTracks(queue, idx);
      if (target) pushRecent(target);
      haptic('light');
    }

    // ---------------- 标准解灰 / 换源与全局搜索 ----------------
    async function searchBodianCands(song) {
      if (!song || !song.title) return [];
      var pa = primaryArtist(song.artist), kw = trim(song.title + (pa ? ' ' + pa : ''));
      if (!kw) return [];
      var data = await apiGet('search/music/list', { keyword: kw, pn: 0, rn: 8, correct: 1 }).catch(function () { return null; });
      var list = (data && data.resultList) || [], targetT = normCmp(song.title), srcA = artistTokens(song.artist);
      var srcTags = extractVersionTags(song.title);
      var expQ = (prefs.quality === 'hires' || prefs.quality === 'follow') ? 'high' : (prefs.quality === 'lossless' ? 'flac' : (prefs.quality === 'high' ? '320' : '128'));
      var out = [];
      for (var i = 0; i < list.length; i += 1) {
        var it = toSong(list[i]);
        if (it.unavailable) continue;
        var ct = normCmp(it.title), score = 0;
        if (targetT && ct === targetT) score += 0.55;
        else if (targetT && (ct.indexOf(targetT) !== -1 || targetT.indexOf(ct) !== -1)) score += 0.38;
        else continue;

        if (srcA.length) {
          var candA = artistTokens(it.artist), hitA = false;
          for (var si = 0; si < srcA.length && !hitA; si += 1) {
            for (var ci = 0; ci < candA.length; ci += 1) {
              if (candA[ci] === srcA[si] || candA[ci].indexOf(srcA[si]) !== -1 || srcA[si].indexOf(candA[ci]) !== -1) { hitA = true; break; }
            }
          }
          if (hitA) score += 0.35; else continue;
        } else { score += 0.15; }

        if (song.duration > 0 && it.duration > 0) {
          var diff = Math.abs(song.duration - it.duration);
          if (diff > 18) continue;
          score += diff <= 4 ? 0.1 : 0.05;
        }
        var candTags = extractVersionTags(it.title);
        if (srcTags.length === 0 && candTags.length > 0) score -= 0.25;
        else if (srcTags.length > 0 && candTags.length === 0) score -= 0.18;
        if (score < 0.5) continue;
        out.push({
          id: 'external:bodian:' + it._bdId, channel: 'external',
          channelLabel: session ? (session.isVip ? '波点 VIP 源' : '波点登录源') : '波点直连',
          provider: 'custom', sourcePlatform: 'bodian', externalId: it._bdId,
          title: it.title, artist: it.artist, album: it.album, duration: it.duration,
          quality: expQ, score: Math.min(1, Number(score.toFixed(3))),
        });
      }
      return out.sort(function (a, b) { return b.score - a.score; }).slice(0, 4);
    }

    ctx.registerAudioResolver({
      id: 'melune-bodian',
      label: '波点音乐扩展源',
      async searchCandidates(song, quality) {
        var rid = str(song && song.id);
        if (rid.indexOf('bd:') === 0 && /^\d+$/.test(rid.slice(3))) {
          var cid = rid.slice(3);
          return [{
            id: 'external:bodian:' + cid, channel: 'external',
            channelLabel: session && session.isVip ? '波点 VIP 直通' : '波点直通',
            provider: 'custom', sourcePlatform: 'bodian', externalId: cid,
            title: (song && song.title) || '', artist: (song && song.artist) || '',
            album: (song && song.album) || '', duration: (song && song.duration) || 0,
            quality: (prefs.quality === 'hires' || quality === 'high') ? 'high' : (prefs.quality === 'standard' ? '128' : 'flac'),
            score: 1,
          }];
        }
        return prefs.enableAudioResolver ? searchBodianCands(song).catch(function () { return []; }) : [];
      },
      async resolveCandidate(cand, quality) {
        return cand && cand.sourcePlatform === 'bodian' && cand.externalId ? fetchAudioById(cand.externalId, quality) : null;
      },
      async resolveFallback(song, quality) {
        var rid = str(song && song.id);
        if (rid.indexOf('bd:') === 0) return fetchAudioById(rid.slice(3), quality).catch(function () { return null; });
        if (!prefs.enableAudioResolver) return null;
        var tk = trackKey(song), pin = tk && pinnedMap[tk];
        if (pin && pin.externalId) {
          var pr = await fetchAudioById(pin.externalId, quality).catch(function () { return null; });
          if (pr && pr.url) return pr;
        }
        var cands = await searchBodianCands(song).catch(function () { return []; });
        for (var i = 0; i < cands.length && i < 3; i += 1) {
          var r = await fetchAudioById(cands[i].externalId, quality).catch(function () { return null; });
          if (r && r.url) return r;
        }
        return null;
      },
      async getPinned(song) { var tk = trackKey(song); return (tk && pinnedMap[tk]) ? pinnedMap[tk] : null; },
      async pin(song, cand, url, headers) {
        var tk = trackKey(song);
        if (!tk || !cand) return;
        pinnedMap[tk] = {
          trackKey: tk, channel: 'external', provider: 'custom', sourcePlatform: 'bodian',
          externalId: str(cand.externalId), title: str(cand.title || (song && song.title)),
          artist: str(cand.artist || (song && song.artist)), quality: cand.quality || 'flac',
          url: safeUrl(url), headers: headers || { 'User-Agent': BODIAN_UA }, urlCachedAt: Date.now(),
        };
        await ctx.storage.set(K_PINNED, pinnedMap);
      },
      async unpin(song) {
        var tk = trackKey(song);
        if (tk && pinnedMap[tk]) { delete pinnedMap[tk]; await ctx.storage.set(K_PINNED, pinnedMap); }
      },
    });

    if (typeof ctx.registerSearchProvider === 'function') {
      ctx.registerSearchProvider({
        id: 'melune-bodian', label: '波点音乐', badge: 'BD',
        async search(query, page, pageSize) {
          if (!prefs.enableGlobalSearch || !trim(query)) return { songs: [], total: 0 };
          var pn = Math.max(0, (Number(page) || 1) - 1), rn = Math.max(1, Math.min(50, Number(pageSize) || 30));
          var d = await apiGet('search/music/list', { keyword: trim(query), pn: pn, rn: rn, correct: 1 }, { suppressAutoLogout: true, timeoutMs: 6000 }).catch(function () { return null; });
          var songs = filterPlayable(((d && d.resultList) || []).map(toSong));
          return { songs: songs, total: Number((d && d.total) || songs.length) };
        },
      });
    }

    // ---------------- 纯 ES2019 Base64 / UTF-8 工具 & 官方歌词提供者（mlyric.kuwo.cn） ----------------
    var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    function base64EncodeAscii(input) {
      var s = str(input), out = '', i = 0;
      while (i < s.length) {
        var c1 = s.charCodeAt(i++) & 255;
        if (i === s.length) {
          out += B64_CHARS.charAt(c1 >> 2) + B64_CHARS.charAt((c1 & 3) << 4) + '==';
          break;
        }
        var c2 = s.charCodeAt(i++) & 255;
        if (i === s.length) {
          out += B64_CHARS.charAt(c1 >> 2) + B64_CHARS.charAt(((c1 & 3) << 4) | (c2 >> 4)) + B64_CHARS.charAt((c2 & 15) << 2) + '=';
          break;
        }
        var c3 = s.charCodeAt(i++) & 255;
        out += B64_CHARS.charAt(c1 >> 2) + B64_CHARS.charAt(((c1 & 3) << 4) | (c2 >> 4)) + B64_CHARS.charAt(((c2 & 15) << 2) | (c3 >> 6)) + B64_CHARS.charAt(c3 & 63);
      }
      return out;
    }

    function base64DecodeUtf8(input) {
      var clean = str(input).replace(/[^A-Za-z0-9+/=]/g, '');
      var bytes = [], i = 0;
      while (i < clean.length) {
        var e1 = B64_CHARS.indexOf(clean.charAt(i++));
        var e2 = B64_CHARS.indexOf(clean.charAt(i++));
        var e3 = B64_CHARS.indexOf(clean.charAt(i++));
        var e4 = B64_CHARS.indexOf(clean.charAt(i++));
        if (e1 < 0 || e2 < 0) break;
        bytes.push((e1 << 2) | (e2 >> 4));
        if (e3 >= 0) bytes.push(((e2 & 15) << 4) | (e3 >> 2));
        if (e4 >= 0) bytes.push(((e3 & 3) << 6) | e4);
      }
      var pct = '';
      for (var bi = 0; bi < bytes.length; bi += 1) {
        var hex = (bytes[bi] & 255).toString(16);
        pct += '%' + (hex.length < 2 ? '0' + hex : hex);
      }
      try { return decodeURIComponent(pct); } catch (e) { return ''; }
    }

    function cleanKuwoLyricToLrc(raw) {
      var text = str(raw).replace(/^\uFEFF/, '');
      if (!text) return '';
      var lines = text.split(/\r?\n/), out = [];
      for (var i = 0; i < lines.length; i += 1) {
        var ln = lines[i].replace(/<-?\d+,-?\d+>/g, '').trim();
        if (!ln) continue;
        if (/^\[(?:kuwo|ver):/i.test(ln)) continue;
        out.push(ln);
      }
      return out.join('\n').trim();
    }

    // 将波点/酷我 [kuwo:octal] 逐字歌词解码为弥音原生 KRC 格式（解锁 v3 120Hz 逐字景深歌词）
    function decodeKuwoToKrc(raw) {
      var text = str(raw).replace(/^\uFEFF/, '');
      if (!text || !/<-?\d+,-?\d+>/.test(text)) return '';
      var tag = /\[kuwo:([0-7]+)(?:\]|\[)/i.exec(text);
      var factors = tag ? parseInt(tag[1], 8) : 11;
      var startFactor = Math.floor(factors / 10);
      var durFactor = factors % 10;
      if (!startFactor || !durFactor) return '';

      var rows = text.split(/\r?\n/);
      var parsed = [];
      var lineRe = /^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\](.*)$/;
      var wordRe = /<(-?\d+),(-?\d+)>([^<]*)/g;
      for (var i = 0; i < rows.length; i += 1) {
        var ln = rows[i].trim();
        if (!ln || /^\[(?:kuwo|ver|ti|ar|al|by|offset):/i.test(ln)) continue;
        var m = lineRe.exec(ln);
        if (!m) continue;
        var min = parseInt(m[1], 10) || 0;
        var sec = parseInt(m[2], 10) || 0;
        var frac = m[3] || '0';
        var ms = frac.length === 2 ? (parseInt(frac, 10) || 0) * 10 : (parseInt((frac + '000').slice(0, 3), 10) || 0);
        var lineStart = min * 60000 + sec * 1000 + ms;
        var body = m[4] || '';
        var tokens = [];
        var maxEnd = 0;
        wordRe.lastIndex = 0;
        var wm;
        while ((wm = wordRe.exec(body)) !== null) {
          var a = Number(wm[1]), b = Number(wm[2]);
          var ch = wm[3] || '';
          if (!ch) continue;
          var wStart = Math.floor(Math.abs((a + b) / (2 * startFactor)));
          var wDur = Math.max(40, Math.floor(Math.abs((a - b) / (2 * durFactor))));
          if (wStart > 180000 || wDur > 60000) continue;
          if (wStart + wDur > maxEnd) maxEnd = wStart + wDur;
          tokens.push('<' + wStart + ',' + wDur + ',0>' + ch);
        }
        if (tokens.length) {
          parsed.push({ start: lineStart, maxEnd: maxEnd, body: tokens.join('') });
        }
      }
      if (parsed.length < 2) return '';
      var out = [];
      for (var pi = 0; pi < parsed.length; pi += 1) {
        var cur = parsed[pi];
        var nextStart = (pi + 1 < parsed.length) ? parsed[pi + 1].start : (cur.start + Math.max(cur.maxEnd, 3500));
        var span = nextStart > cur.start ? (nextStart - cur.start) : 3500;
        var lineDur = Math.max(cur.maxEnd, Math.min(span, 20000), 300);
        out.push('[' + cur.start + ',' + lineDur + ']' + cur.body);
      }
      return out.join('\n');
    }

    async function fetchBodianLyricsById(rawId) {
      var clean = digits(rawId);
      if (!clean) return null;
      var cached = lyricCache[clean];
      if (cached && Date.now() - cached.ts < LYRIC_TTL_MS) {
        return cached.value;
      }
      var qRaw = 'type=lyric&req=2&lrcx=1&rid=' + clean + '&songname=&artist=&corp=kuwo&fromchannel=bodian';
      var qEnc = base64EncodeAscii(encodeURI(qRaw));
      var url = LYRIC_API + '?f=bodian&q=' + encodeURIComponent(qEnc);
      if (session && session.uid && session.token) {
        url += '&uid=' + encodeURIComponent(session.uid) + '&token=' + encodeURIComponent(session.token);
      }
      try {
        var res = await ctx.http.request({
          method: 'GET',
          url: url,
          headers: { 'User-Agent': BODIAN_UA, Accept: 'application/json' },
          connectTimeoutMs: 3200,
          readTimeoutMs: 4500,
        });
        var body = res && res.body ? String(res.body) : '';
        if (!body) return null;
        var json = JSON.parse(body);
        var b64 = json && json.data && json.data.content ? String(json.data.content) : '';
        if (!b64) return null;
        var decoded = base64DecodeUtf8(b64);
        var krc = decodeKuwoToKrc(decoded);
        var lrc = krc || cleanKuwoLyricToLrc(decoded);
        if (!lrc) return null;
        var payload = { lyric: lrc, sourceLabel: krc ? '波点逐字歌词' : '波点歌词' };
        if (lyricCache[clean] === undefined) {
          lyricCacheKeys.push(clean);
          if (lyricCacheKeys.length > LYRIC_CACHE_MAX) {
            var oldLk = lyricCacheKeys.shift();
            delete lyricCache[oldLk];
          }
        }
        lyricCache[clean] = { value: payload, ts: Date.now() };
        return payload;
      } catch (e) {
        return null;
      }
    }

    if (typeof ctx.registerLyricProvider === 'function') {
      ctx.registerLyricProvider({
        id: 'melune-bodian',
        label: '波点官方歌词',
        async getLyrics(song) {
          var rawId = str(song && song.id);
          if (rawId.indexOf('bd:') === 0) {
            return fetchBodianLyricsById(rawId.slice(3));
          }
          return null;
        },
      });
    }

    async function runConnectionDiag() {
      if (diagState.testing) return;
      diagState = { testing: true, lastText: '正在探测波点官方接口连通性与延迟…', lastTone: 'info' };
      refresh();
      var t0 = Date.now();
      var srStatus = '异常', srMs = 0, audioStatus = '未知', audioMs = 0, regionWarn = false;
      try {
        var sr = await apiGet('search/music/list', { keyword: '晴天', pn: 0, rn: 1, correct: 1 }, { connectTimeoutMs: 3500, timeoutMs: 5000, suppressAutoLogout: true });
        srMs = Date.now() - t0;
        srStatus = (sr && Array.isArray(sr.resultList) && sr.resultList.length) ? '正常' : '空结果';
      } catch (e1) {
        srMs = Date.now() - t0;
        srStatus = '失败(' + (e1 && e1.code ? e1.code : 'err') + ')';
      }
      var t1 = Date.now();
      try {
        var ad = await apiGet('play/music/v2/audioUrl', { devId: deviceId, musicId: VIP_PROBE_ID, format: 'flac', br: '2000kflac', freeSign: '' }, { connectTimeoutMs: 3500, timeoutMs: 5000, suppressAutoLogout: true, signed: true });
        audioMs = Date.now() - t1;
        if (ad && (ad.audioHttpsUrl || ad.audioUrl)) {
          var dfmt = detectFormatFromResponse(ad, ad.audioHttpsUrl || ad.audioUrl) || '?';
          var dbr = parseBitrateNum(ad.bitrate, 0);
          audioStatus = '成功(' + dfmt.toUpperCase() + (dbr ? (' ' + dbr + 'k') : '') + ')';
        } else {
          audioStatus = '接口响应但无直链';
        }
      } catch (e2) {
        audioMs = Date.now() - t1;
        var ac = Number(e2 && e2.apiCode) || 0;
        if (ac === 407 || (e2 && e2.code === 'region')) { audioStatus = '地区版权限制(407)'; regionWarn = true; }
        else if (ac === 20018) audioStatus = '签名接口正常(需VIP或免费曲目)';
        else if (ac === 20012) audioStatus = '测试曲目已下线(20012)';
        else if (e2 && e2.code === 'signIn') audioStatus = '登录态已过期(建议重登)';
        else audioStatus = '异常(' + ((e2 && e2.message) || 'err') + ')';
      }
      var cacheOk = 0, cacheNeg = 0;
      for (var ci = 0; ci < audioUrlCacheKeys.length; ci += 1) {
        var ent = audioUrlCache[audioUrlCacheKeys[ci]];
        if (!ent) continue;
        if (ent.miss) cacheNeg += 1; else cacheOk += 1;
      }
      var hostLabel = IS_V3_NATIVE
        ? ('v3 原生' + (HOST_APP_VER ? (' ' + HOST_APP_VER) : ''))
        : ('v2 WebView' + (HOST_APP_VER ? (' ' + HOST_APP_VER) : ''));
      diagState = {
        testing: false,
        lastTone: (srStatus === '正常' && !regionWarn) ? 'success' : 'warning',
        lastText: '宿主：' + hostLabel + ' · 搜索：' + srStatus + ' (' + srMs + 'ms) · 音频：' + audioStatus + ' (' + audioMs + 'ms) · 缓存：有效 ' + cacheOk + ' / 跳过 ' + cacheNeg + (session ? ' · 已登录(' + session.vipLabel + ')' : ' · 游客模式'),
      };
      refresh();
    }

    if (ctx.player && typeof ctx.player.onTrackChange === 'function') {
      ctx.player.onTrackChange(function (track) {
        if (!track || !track.id) return;
        var raw = str(track.id);
        if (raw.indexOf('bd:') === 0) {
          var bdId = raw.slice(3);
          var cached = songCache[bdId];
          pushRecent(cached || {
            id: raw, _bdId: bdId, title: track.title || '未知歌曲',
            artist: track.artist || '未知歌手', album: track.album || '',
            duration: Number(track.duration || 0), coverUrl: track.coverUrl || '',
          });
          var foundIdx = findQueueIndexByBdId(lastPlayQueue, bdId);
          if (foundIdx >= 0) {
            lastPlayIdx = foundIdx;
            void prewarmUpcomingByIdx(lastPlayQueue, foundIdx, PREWARM_COUNT);
          }
        }
      });
    }

    // ---------------- 波点业务数据拉取 ----------------
    async function loadProfile(uid, probe) {
      var data = await apiGet('ucenter/users/pub/' + uid, { fromUid: uid, platform: 'ios' });
      var u = (data && data.userInfo) || data || {}, vip = extractVip(u, data);
      if (probe && !vip.isVip && session && session.token) {
        var okProbe = await apiGet('play/music/v2/audioUrl', { devId: deviceId, musicId: VIP_PROBE_ID, format: 'mp3', br: '128kmp3', freeSign: '' }, { timeoutMs: 6000, signed: true, suppressAutoLogout: true })
          .then(function (r) { return Boolean(r && (r.audioHttpsUrl || r.audioUrl)); }).catch(function () { return false; });
        if (okProbe) { vip.isVip = true; vip.vipLabel = '波点 VIP'; }
      }
      return {
        uid: String(u.id || uid), nickname: trim(u.nickname || u.name) || ('用户 ' + uid),
        avatar: coverUrl(u.headImg || u.avatar, false),
        isVip: vip.isVip, vipLabel: vip.vipLabel, vipExpireText: vip.vipExpireText,
      };
    }

    async function loadGuessBatch(page) {
      var d = await apiGet('service/music/recommendList', { pn: Number(page) || 1, rn: 30, select_card: 1 });
      var raw = (d && d.musicList) || [], out = [], seen = {};
      for (var i = 0; i < raw.length; i += 1) {
        var s = toSong(raw[i]);
        if (s._bdId && !seen[s._bdId]) { seen[s._bdId] = 1; out.push(s); }
      }
      return out;
    }

    async function fetchRadiosList() {
      var d = await apiGet('service/radio/scene_radio').catch(function () { return null; });
      if (!d || !Array.isArray(d.result) || !d.result.length) {
        d = await apiGet('service/radio/scene_radio', null, { freshDevice: true, sessionInQuery: false }).catch(function () { return null; });
      }
      var out = [], seen = {}, raw = (d && d.result) || [];
      for (var i = 0; i < raw.length; i += 1) {
        var sc = raw[i];
        if (sc && sc.id && !seen[str(sc.id)]) {
          seen[str(sc.id)] = 1;
          out.push({ id: str(sc.id), name: trim(sc.name) || '场景电台', coverUrl: coverUrl(sc.pic || sc.imgUrl || sc.cover, true) });
        }
      }
      return out.length ? out : [
        { id: '110', name: '开车', coverUrl: '' },
        { id: '111', name: '运动', coverUrl: '' },
        { id: '112', name: '学习', coverUrl: '' },
        { id: '114', name: '睡前', coverUrl: '' },
        { id: '115', name: '午后', coverUrl: '' },
        { id: '116', name: '夜晚', coverUrl: '' },
      ];
    }

    async function loadHome(force) {
      if (home.loading || (home.loaded && !force)) return;
      if (force) coverNonce += 1;
      home.loading = true; home.error = ''; refresh();
      try {
        var res = await Promise.all([
          apiGet('service/home/module', { moduleId: 3 }).catch(function () { return {}; }),
          apiGet('service/home/module', { moduleId: 2 }).catch(function () { return {}; }),
          apiGet('service/home/bangNew').catch(function () { return []; }),
          loadGuessBatch(home.guessPage).catch(function () { return []; }),
          fetchRadiosList().catch(function () { return []; }),
        ]);
        var dRaw = (res[0] && res[0].musicList) || [];
        if (!dRaw.length) {
          var fb = await apiGet('service/bang/16/musics', { pn: 1, rn: 25 }).catch(function () { return {}; });
          dRaw = (fb && fb.musics) || [];
        }
        home.daily = dRaw.map(toSong);
        home.featured = ((res[1] && res[1].songList) || []).map(function (w) { return toPlCard(w, undefined, '精选'); });
        home.squarePage = 1;
        home.guess = res[3];
        if (res[4].length) { home.radios = res[4]; home.radiosLoaded = true; }

        var charts = [], grps = Array.isArray(res[2]) ? res[2] : [];
        for (var i = 0; i < grps.length; i += 1) {
          var bs = (grps[i] && grps[i].bangList) || [];
          for (var j = 0; j < bs.length; j += 1) {
            if (!bs[j] || !bs[j].id) continue;
            var cnt = Number(bs[j].total) || (Array.isArray(bs[j].musics) ? bs[j].musics.length : 0);
            charts.push({
              id: 'bang-' + bs[j].id, rawId: str(bs[j].id), name: trim(bs[j].name) || '官方热榜',
              coverUrl: coverUrl(bs[j].pic, true), subtitle: cnt ? (cnt + ' 首') : '官方热榜',
            });
          }
        }
        home.charts = charts;
        if (!home.daily.length && !home.featured.length && !home.charts.length) home.error = '暂时无法获取波点推荐，请稍后重试';
        home.loaded = true;
      } catch (e) {
        home.error = (e && e.message) || '加载失败，请检查网络';
      } finally {
        home.loading = false; refresh();
      }
    }

    async function loadNextFeatured() {
      var next = (home.squarePage || 1) + 1;
      home.loading = true; refresh();
      try {
        var d = await apiGet('service/category/playlist', { pn: next, rn: 12 });
        var list = ((d && d.playLists) || []).map(function (w) { return toPlCard(w, SRC_OTHERS, '精选'); });
        if (list.length) { home.featured = list; home.squarePage = next; }
        else { home.squarePage = 0; await loadHome(true); }
      } catch (e) { toast('换一批失败，请稍后重试'); }
      finally { home.loading = false; refresh(); }
    }

    async function setExploreMode(mode) {
      var next = mode === home.exploreMode ? 'off' : mode;
      home.exploreMode = next;
      if (next === 'off') { refresh(); return; }
      home.exploreLoading = true; refresh();
      try {
        if (next === 'cat') {
          if (!home.cats.length) {
            var cRes = await apiGet('service/category/list').catch(function () { return null; });
            var cOut = [], tree = (cRes && cRes.categories) || [];
            for (var g = 0; g < tree.length && cOut.length < 16; g += 1) {
              var subs = (tree[g] && tree[g].subCategories) || [];
              for (var s = 0; s < subs.length && cOut.length < 16; s += 1) {
                if (subs[s] && subs[s].id) cOut.push({ id: str(subs[s].id), name: trim(subs[s].name) });
              }
            }
            home.cats = cOut;
          }
          if (!home.activeCatId && home.cats.length) {
            home.activeCatId = home.cats[0].id;
            home.activeCatName = home.cats[0].name;
          }
          if (home.activeCatId && !home.catPlaylists.length) {
            var cd = await apiGet('service/category/' + home.activeCatId + '/playlist', { pn: 1, rn: 12 }).catch(function () { return null; });
            home.catPlaylists = ((cd && cd.playLists) || []).map(function (w) { return toPlCard(w, SRC_OTHERS, home.activeCatName || '分类'); });
          }
        } else if (next === 'topic' && !home.topicsLoaded) {
          var td = await apiGet('service/music_topics/list', { pn: 1, rn: 12 }).catch(function () { return null; });
          home.topics = ((td && td.lists) || []).slice(0, 9).map(function (w) {
            return {
              id: 'tp-' + str(w.id), rawId: str(w.id), name: trim(w.name) || '热门话题',
              coverUrl: coverUrl(w.pic, true), subtitle: Number(w.musicCnt) ? (w.musicCnt + ' 首') : '话题',
            };
          });
          home.topicsLoaded = true;
        } else if (next === 'calendar' && !home.calendarLoaded) {
          var calRes = await apiGet('service/musicCalendar/list/history', { pn: 1, rn: 24 }).catch(function () { return null; });
          var cal = [], cRaw = (calRes && calRes.list) || [];
          for (var ci = 0; ci < cRaw.length && cal.length < 9; ci += 1) {
            var it = cRaw[ci];
            if (!it || !it.id || !it.source || Number(it.sourceType) !== 2) continue;
            cal.push({
              id: 'cal-' + it.id + '-' + it.source, songId: str(it.source),
              name: trim(it.title) || '音乐日历', coverUrl: coverUrl(it.pic, true),
              subtitle: trim(it.showDate || it.tag || '每日故事'),
            });
          }
          home.calendar = cal;
          home.calendarLoaded = true;
        }
      } catch (e) { /* non-fatal */ }
      finally { home.exploreLoading = false; refresh(); }
    }

    async function loadUserStats(force) {
      if (!session || stats.loading || (stats.loaded && !force)) return;
      stats.loading = true; refresh();
      try {
        var res = await Promise.all([
          apiGet('ucenter/playdata/user_data', { userId: session.uid }).catch(function () { return {}; }),
          apiGet('ucenter/playdata/play_ranking', { userId: session.uid }).catch(function () { return {}; }),
          apiGet('play/month/report/summary').catch(function () { return null; }),
        ]);
        stats.playCnt = Number((res[0] && res[0].playcnt) || 0);
        stats.playSec = Number((res[0] && res[0].playTime) || 0);
        stats.topTracks = ((res[1] && res[1].musicList) || []).map(toSong);
        var rep = res[2];
        if (rep && rep.monthReport) {
          var mr = rep.monthReport;
          stats.monthDesc = [mr.monthDesc || '', mr.listenTotal ? (mr.listenTotal + ' 首') : ''].filter(Boolean).join(' · ');
        }
        if (rep && rep.weekReport && rep.weekReport.id) {
          var wk = await apiGet('service/music/info', { musicId: rep.weekReport.id }).catch(function () { return null; });
          stats.weekTrack = wk && wk.id ? toSong(wk) : null;
        }
        stats.loaded = true;
      } catch (e) {
        if (force) toast('加载听歌统计失败：' + ((e && e.message) || '请稍后重试'));
      } finally {
        stats.loading = false; refresh();
      }
    }

    function pickArray(p) {
      if (!p) return [];
      if (Array.isArray(p)) return p;
      var ks = ['playLists', 'playlists', 'list', 'result', 'resultList', 'data'];
      for (var i = 0; i < ks.length; i += 1) if (Array.isArray(p[ks[i]])) return p[ks[i]];
      return [];
    }

    async function loadUserPlaylists(uidOverride) {
      var uid = trim(uidOverride || (session && session.uid) || (publicProfile && publicProfile.uid));
      if (!uid) return false;
      loadingPl = true; refresh();
      try {
        var fond = await apiGet('service/playlist/fond', { userId: uid }).catch(function () { return {}; });
        var fondId = str(fond && fond.id);
        var fondCnt = Number((fond && (fond.musicCount !== undefined ? fond.musicCount : fond.total)) || 0);
        var fondCov = coverUrl(fond && (fond.pic || fond.cover || fond.imgUrl), true);
        if (session && str(session.uid) === uid) likedPlaylistId = fondId;

        var mine = [], ownSet = {};
        for (var pn = 1; pn <= 5; pn += 1) {
          var arr = pickArray(await apiGet('service/playlist/userCreate', { userId: uid, pn: pn, rn: 100 }).catch(function () { return null; }));
          if (!arr.length) break;
          var added = 0;
          for (var i = 0; i < arr.length; i += 1) {
            var card = toPlCard(arr[i], SRC_OWN, '自建');
            if (card.rawId && !ownSet[card.rawId]) { ownSet[card.rawId] = 1; mine.push(card); added += 1; }
          }
          if (!added) break;
        }

        var saved = [], savedSet = {}, srcs = [SRC_OTHERS, SRC_OWN];
        for (var si = 0; si < srcs.length; si += 1) {
          for (var spn = 1; spn <= 10; spn += 1) {
            var sArr = pickArray(await apiGet('service/collect/' + srcs[si] + '/list', { userId: uid, pn: spn, rn: 100 }).catch(function () { return null; }));
            if (!sArr.length) break;
            var sAdd = 0;
            for (var k = 0; k < sArr.length; k += 1) {
              var raw = sArr[k], pid = str(raw && (raw.id !== undefined ? raw.id : raw.playlistId));
              if (!pid || savedSet[pid] || ownSet[pid]) continue;
              var iSrc = Number(raw.sourceType !== undefined ? raw.sourceType : (raw.source !== undefined ? raw.source : srcs[si])) || srcs[si];
              var sc = toPlCard(raw, iSrc, '收藏');
              sc.saved = true; savedSet[pid] = 1; saved.push(sc); sAdd += 1;
            }
            if (!sAdd) break;
          }
        }
        ownIdSet = ownSet; savedIdSet = savedSet;

        var list = [];
        if (fondId) {
          list.push({
            id: 'pl-liked-' + fondId, rawId: fondId, source: SRC_OWN, name: '我喜欢的音乐',
            coverUrl: fondCov, trackCount: fondCnt, badge: '红心', saved: false, isLiked: true,
          });
        }
        for (var m = 0; m < mine.length; m += 1) if (mine[m].rawId !== fondId) list.push(mine[m]);
        for (var c = 0; c < saved.length; c += 1) if (saved[c].rawId !== fondId) list.push(saved[c]);
        userPlaylists = list;

        if (!session && list.length > 0) {
          var prof = await loadProfile(uid, false).catch(function () { return null; });
          await savePublic({ uid: uid, nickname: (prof && prof.nickname) || publicProfile.nickname || ('UID ' + uid) });
        }
        return list.length > 0;
      } catch (e) {
        toast('同步歌单失败：' + ((e && e.message) || '请检查网络'));
        return false;
      } finally {
        loadingPl = false; refresh();
      }
    }

    async function fetchAllPlaylistTracks(rawId, source, expectedCnt) {
      var rn = 100, tracks = [], seen = {}, total = Number(expectedCnt || 0), emptyRun = 0, dupRun = 0;
      for (var pn = 1; pn <= 50; pn += 1) {
        var page = null, err = null;
        for (var att = 0; att < 3; att += 1) {
          try {
            page = await apiGet('service/playlist/' + rawId + '/musicList', { pn: pn, rn: rn, source: source }, { timeoutMs: 12000 });
            err = null; break;
          } catch (e) {
            err = e;
            if (e && e.code === 'signIn') throw e;
            if (att < 2) await sleep(att === 0 ? 400 : 900);
          }
        }
        if (err) { if (pn === 1) throw err; break; }
        if (Number((page && page.total) || 0) > total) total = Number(page.total);
        var list = (page && (page.list || page.musicList || page.resultList)) || [];
        var est = total > 0 ? Math.ceil(total / rn) : 0;
        if (!list.length) { emptyRun += 1; if (emptyRun >= 2 || !est || pn >= est) break; continue; }
        emptyRun = 0;
        var added = 0;
        for (var i = 0; i < list.length; i += 1) {
          var s = toSong(list[i]);
          if (s._bdId && !seen[s._bdId]) { seen[s._bdId] = 1; tracks.push(s); added += 1; }
        }
        if (added === 0 && pn > 1) { dupRun += 1; if (dupRun >= 2 || !est || pn >= est) break; }
        else dupRun = 0;
      }
      return { tracks: tracks, total: total || tracks.length };
    }

    async function loadPlaylistFull(rawId, hintSrc, isLiked) {
      var order = [], cands = isLiked ? [SRC_OWN, SRC_LIKED, SRC_OTHERS] : [hintSrc, SRC_OWN, SRC_OTHERS, SRC_LIKED];
      for (var i = 0; i < cands.length; i += 1) { var st = Number(cands[i] || 0); if (st && order.indexOf(st) === -1) order.push(st); }
      var best = null, fallback = null;
      for (var j = 0; j < order.length; j += 1) {
        var src = order[j], info = null;
        try { info = await apiGet('service/playlist/info/' + rawId, { source: src }); }
        catch (e) { if (e && e.code === 'api') continue; throw e; }
        if (!info || !info.id) continue;
        var exp = Number(info.musicCount !== undefined ? info.musicCount : (info.musicnum !== undefined ? info.musicnum : info.total)) || 0;
        var tr = await fetchAllPlaylistTracks(rawId, src, exp).catch(function () { return { tracks: [], total: exp }; });
        if (tr.tracks.length > 0 || exp === 0) { best = { info: info, source: src, res: tr }; break; }
        if (!fallback) fallback = { info: info, source: src, res: tr };
      }
      var picked = best || fallback;
      if (!picked) {
        if (isLiked) {
          var dl = await fetchAllPlaylistTracks(rawId, SRC_OWN, 0).catch(function () { return { tracks: [], total: 0 }; });
          if (!dl.tracks.length) dl = await fetchAllPlaylistTracks(rawId, SRC_LIKED, 0).catch(function () { return { tracks: [], total: 0 }; });
          return { info: { id: rawId, name: '我喜欢的音乐' }, source: SRC_OWN, tracks: dl.tracks, total: dl.total, mine: true, saved: false };
        }
        throw new Error('歌单不存在或未公开');
      }
      var isMine = Boolean(isLiked || ownIdSet[str(rawId)] || (session && Number(picked.info.creatorId) > 0 && Number(picked.info.creatorId) === Number(session.uid)));
      var isSaved = Boolean(savedIdSet[str(rawId)] || (picked.source === SRC_OTHERS && picked.info.collect));
      return { info: picked.info, source: picked.source, tracks: picked.res.tracks, total: picked.res.total, mine: isMine, saved: isSaved };
    }

    async function openDetail(kind, id, opts) {
      var o = opts || {}, reqId = detailSeq + 1;
      detailSeq = reqId;
      importPicker = null;
      commentsView.open = false;
      activeTab = 'browse';
      selectedPl = {
        kind: kind, id: str(id), source: Number(o.source || 0),
        name: o.name || '波点歌单', coverUrl: o.coverUrl || '', badge: o.badge || '波点歌单',
        isLiked: Boolean(o.isLiked), isMine: Boolean(o.isLiked || ownIdSet[str(id)]),
        saved: Boolean(savedIdSet[str(id)]), tracks: [], allTracks: [], reportedTotal: 0,
        displayLimit: PAGE_STEP, loading: true,
      };
      refresh();
      try {
        if (kind === 'playlist') {
          var r = await loadPlaylistFull(id, o.source, o.isLiked);
          if (detailSeq !== reqId || !selectedPl) return;
          var playList = filterPlayable(r.tracks);
          var cov = coverUrl(r.info.pic || r.info.cover || r.info.imgUrl, true) || selectedPl.coverUrl || (playList[0] && playList[0].coverUrl) || (r.tracks[0] && r.tracks[0].coverUrl) || '';
          if (o.isLiked && cov) {
            for (var ui = 0; ui < userPlaylists.length; ui += 1) if (userPlaylists[ui].isLiked && !userPlaylists[ui].coverUrl) userPlaylists[ui].coverUrl = cov;
          }
          selectedPl = Object.assign(selectedPl, {
            source: r.source, name: o.isLiked ? '我喜欢的音乐' : (trim(r.info.name) || selectedPl.name),
            coverUrl: cov, badge: o.isLiked ? '我喜欢' : (r.mine ? '我的歌单' : '波点歌单'),
            isMine: r.mine, saved: r.saved, tracks: playList, allTracks: r.tracks, reportedTotal: r.total, loading: false,
          });
        } else if (kind === 'chart') {
          var all = [], seen = {}, first = null;
          for (var pn = 1; pn <= 3; pn += 1) {
            var cd = await apiGet('service/bang/' + id + '/musics', { pn: pn, rn: 100 });
            if (pn === 1) first = cd;
            var ms = (cd && cd.musics) || [], add = 0;
            if (!ms.length) break;
            for (var i = 0; i < ms.length; i += 1) {
              var s = toSong(ms[i]);
              if (s._bdId && !seen[s._bdId]) { seen[s._bdId] = 1; all.push(s); add += 1; }
            }
            var tot = Number((first && first.total) || 0);
            if (!add || (tot > 0 && all.length >= tot)) break;
          }
          if (detailSeq !== reqId || !selectedPl) return;
          var flt = filterPlayable(all);
          selectedPl = Object.assign(selectedPl, {
            name: trim(first && first.name) || selectedPl.name,
            coverUrl: coverUrl(first && first.pic, true) || selectedPl.coverUrl || (flt[0] && flt[0].coverUrl) || '',
            tracks: flt, allTracks: all, reportedTotal: Number((first && first.total) || all.length), loading: false,
          });
        } else if (kind === 'radio') {
          var rd = await apiGet('service/category/' + id + '/musics', { pn: 1, rn: 30 }).catch(function () { return null; });
          var rList = (rd && (rd.musicList || rd.list || rd.resultList)) || [];
          if (!rList.length) {
            var rf = await apiGet('service/category/' + id + '/musics', { pn: 1, rn: 30 }, { freshDevice: true, sessionInQuery: false }).catch(function () { return null; });
            rList = (rf && (rf.musicList || rf.list || rf.resultList)) || [];
          }
          if (detailSeq !== reqId || !selectedPl) return;
          var rAll = rList.map(toSong), rFlt = filterPlayable(rAll);
          selectedPl = Object.assign(selectedPl, {
            coverUrl: selectedPl.coverUrl || (rFlt[0] && rFlt[0].coverUrl) || '',
            tracks: rFlt, allTracks: rAll, reportedTotal: rAll.length, loading: false,
          });
        } else if (kind === 'topic') {
          var tp = await apiGet('service/music_topics/details', { topicId: id });
          var tAll = [];
          if (tp && tp.playlistId) {
            var tpl = await loadPlaylistFull(str(tp.playlistId), SRC_OWN, false).catch(function () { return null; });
            if (tpl && tpl.tracks.length) tAll = tpl.tracks;
          }
          if (!tAll.length) {
            var tl = await apiGet('service/music_topics/music_list', { topicId: id, pn: 1, rn: 25 }).catch(function () { return null; });
            var rows = (tl && tl.lists) || [], mids = [], mSeen = {};
            for (var ti = 0; ti < rows.length && mids.length < 20; ti += 1) {
              var mid = str(rows[ti] && rows[ti].musicId);
              if (mid && !mSeen[mid]) { mSeen[mid] = 1; mids.push(mid); }
            }
            var fetched = await Promise.all(mids.map(function (m) { return apiGet('service/music/info', { musicId: m }).catch(function () { return null; }); }));
            for (var fi = 0; fi < fetched.length; fi += 1) if (fetched[fi] && fetched[fi].id) tAll.push(toSong(fetched[fi]));
          }
          if (detailSeq !== reqId || !selectedPl) return;
          var tFlt = filterPlayable(tAll);
          selectedPl = Object.assign(selectedPl, {
            name: trim(tp && tp.name) || selectedPl.name,
            coverUrl: coverUrl(tp && tp.pic, true) || selectedPl.coverUrl || (tFlt[0] && tFlt[0].coverUrl) || '',
            tracks: tFlt, allTracks: tAll, reportedTotal: tAll.length, loading: false,
          });
        } else if (kind === 'calendar') {
          var info = await apiGet('service/music/info', { musicId: id }).catch(function () { return null; });
          var sim = await apiGet('rec/music/similar/list', { musicId: id, pn: 1, rn: 20, type: 0 }).catch(function () { return {}; });
          var cAll = [], cSeen = {};
          if (info && info.id) { var ms0 = toSong(info); cAll.push(ms0); cSeen[ms0._bdId] = 1; }
          var sList = (sim && sim.musicList) || [];
          for (var si = 0; si < sList.length; si += 1) {
            var ss = toSong(sList[si]);
            if (ss._bdId && !cSeen[ss._bdId]) { cSeen[ss._bdId] = 1; cAll.push(ss); }
          }
          if (detailSeq !== reqId || !selectedPl) return;
          var cFlt = filterPlayable(cAll);
          selectedPl = Object.assign(selectedPl, {
            coverUrl: selectedPl.coverUrl || (cFlt[0] && cFlt[0].coverUrl) || '',
            tracks: cFlt, allTracks: cAll, reportedTotal: cAll.length, loading: false,
          });
        } else if (kind === 'album') {
          var albInfo = await apiGet('service/album/' + encodeURIComponent(id), null, { suppressAutoLogout: true }).catch(function () { return null; });
          var albTracksRes = await apiGet('service/album/music/' + encodeURIComponent(id), { pn: 1, rn: 100 }, { suppressAutoLogout: true }).catch(function () { return null; });
          if (detailSeq !== reqId || !selectedPl) return;
          var aMeta = (albInfo && albInfo.albumInfo) || albInfo || {};
          var aRaw = (albTracksRes && (albTracksRes.resultList || albTracksRes.musicList || albTracksRes.list)) || [];
          var aAll = aRaw.map(toSong), aFlt = filterPlayable(aAll);
          selectedPl = Object.assign(selectedPl, {
            name: trim(aMeta.name || aMeta.album) || selectedPl.name,
            badge: trim(aMeta.releaseDate) ? ('专辑 · ' + trim(aMeta.releaseDate).slice(0, 10)) : '波点专辑',
            coverUrl: coverUrl(aMeta.pic || aMeta.albumPic, true) || selectedPl.coverUrl || (aFlt[0] && aFlt[0].coverUrl) || '',
            tracks: aFlt, allTracks: aAll, reportedTotal: Number((albTracksRes && albTracksRes.total) || aAll.length), loading: false,
          });
        } else if (kind === 'artist') {
          var artInfo = await apiGet('service/artist/' + encodeURIComponent(id), null, { suppressAutoLogout: true }).catch(function () { return null; });
          var artTracksRes = await apiGet('service/artist/music/' + encodeURIComponent(id), { pn: 1, rn: 50 }, { suppressAutoLogout: true }).catch(function () { return null; });
          if (detailSeq !== reqId || !selectedPl) return;
          var arMeta = (artInfo && artInfo.artistInfo) || artInfo || {};
          var arRaw = (artTracksRes && (artTracksRes.resultList || artTracksRes.musicList || artTracksRes.list)) || [];
          var arAll = arRaw.map(toSong), arFlt = filterPlayable(arAll);
          var fans = Number(arMeta.fansCnt || 0);
          var fansTxt = fans >= 10000 ? ((fans / 10000).toFixed(1) + ' 万粉丝') : (fans > 0 ? (fans + ' 粉丝') : '');
          selectedPl = Object.assign(selectedPl, {
            name: trim(arMeta.name) || selectedPl.name,
            badge: fansTxt || '波点歌手',
            coverUrl: coverUrl(arMeta.pic || arMeta.artistPic, true) || selectedPl.coverUrl || (arFlt[0] && arFlt[0].coverUrl) || '',
            tracks: arFlt, allTracks: arAll, reportedTotal: Number((artTracksRes && artTracksRes.total) || arAll.length), loading: false,
          });
        } else if (kind === 'daily' || kind === 'guess' || kind === 'recent') {
          var srcList = kind === 'daily' ? home.daily : (kind === 'guess' ? home.guess : recentTracks);
          if (!srcList.length && kind === 'guess') { home.guess = await loadGuessBatch(home.guessPage); srcList = home.guess; }
          if (detailSeq !== reqId || !selectedPl) return;
          var gFlt = kind === 'recent' ? srcList.slice() : filterPlayable(srcList);
          selectedPl = Object.assign(selectedPl, {
            coverUrl: (gFlt[0] && gFlt[0].coverUrl) || '',
            tracks: gFlt, allTracks: srcList.slice(), reportedTotal: srcList.length, loading: false,
          });
        }
      } catch (e) {
        if (detailSeq !== reqId) return;
        toast('加载失败：' + ((e && e.message) || '请稍后重试'));
        if (selectedPl) selectedPl.loading = false;
      } finally {
        if (detailSeq === reqId) refresh();
      }
    }

    async function fetchHotKeywords() {
      try {
        var d = await apiGet('search/topic/word/list', null, { suppressAutoLogout: true, timeoutMs: 5000 });
        var raw = (d && (d.wordList || d.hotWord || d.hotTopic || d.list)) || [];
        var out = [], seen = {};
        for (var i = 0; i < raw.length && out.length < 10; i += 1) {
          var it = raw[i];
          var w = trim(typeof it === 'string' ? it : (it && (it.word || it.keyword || it.name || it.title)));
          if (!w || w.length > 16 || seen[w]) continue;
          seen[w] = 1;
          out.push(w);
        }
        if (out.length) { hotKeywords = out; refresh(); }
      } catch (_hw) {}
    }

    async function openCommentsFor(rawSongId, title, artist, sort) {
      var rid = digits(str(rawSongId).replace(/^bd:/, ''));
      if (!rid) { toast('仅支持查看波点曲目热评'); return; }
      var nextSort = sort === 'new' ? 'new' : 'hot';
      commentsView = {
        open: true, songId: rid, title: trim(title) || ('歌曲 ' + rid), artist: trim(artist) || '',
        sort: nextSort, loading: true, items: [], total: 0, error: '',
      };
      refresh();
      try {
        var path = nextSort === 'new' ? 'comments/v3/new' : 'comments/v3/hot';
        var data = await apiGet(path, { moduleType: 2, moduleId: rid, pn: 1, rn: 15 }, {
          headers: { plat: 'android' }, suppressAutoLogout: true, timeoutMs: 6500,
        });
        if (!commentsView.open || commentsView.songId !== rid) return;
        var list = (data && data.comment_list) || [];
        var items = [];
        for (var i = 0; i < list.length; i += 1) {
          var c = list[i];
          if (!c || !trim(c.content)) continue;
          var u = c.userInfo || {};
          var nick = Number(c.anonymous) ? '匿名听友' : (trim(c.nickname || u.nickname) || '波点听友');
          var likes = Math.max(0, Number(c.likeCount) || 0);
          var tm = trim(c.publishTime || c.createTime);
          items.push({
            id: str(c.id || i), nickname: nick, content: line(c.content),
            likes: likes, time: tm,
          });
        }
        commentsView.items = items;
        commentsView.total = Math.max(items.length, Number(data && data.comment_total) || 0);
        commentsView.loading = false;
      } catch (e) {
        if (!commentsView.open || commentsView.songId !== rid) return;
        commentsView.loading = false;
        commentsView.error = (e && e.message) || '加载热评失败';
      }
      refresh();
    }

    async function likeBodianTrack(rawSongId, title) {
      if (!session) { toast('请先登录波点账号（支持单机手机号验证码登录）'); activeTab = 'connect'; refresh(); return; }
      var rid = digits(str(rawSongId).replace(/^bd:/, ''));
      if (!rid) { toast('无法识别波点歌曲 ID'); return; }
      try {
        var pid = likedPlaylistId;
        if (!pid) {
          var fond = await apiGet('service/playlist/fond', { userId: session.uid }, { timeoutMs: 6000 });
          pid = str(fond && fond.id);
          if (pid) likedPlaylistId = pid;
        }
        if (!pid) throw new Error('未能获取波点「我喜欢」歌单 ID');
        await apiPost('service/playlist/music', { playListId: Number(pid), musicIdList: [Number(rid)] }, { signed: true });
        for (var li = 0; li < userPlaylists.length; li += 1) {
          if (userPlaylists[li].isLiked) userPlaylists[li].trackCount += 1;
        }
        haptic('success');
        toast('已收藏「' + (trim(title) || rid) + '」到波点我喜欢');
        refresh();
      } catch (e) {
        toast('收藏失败：' + ((e && e.message) || '请稍后重试'));
      }
    }

    // ---------------- 搜索（单曲 + 歌单 + 专辑 + 歌手 + 实时热词） ----------------
    async function runSearch(keyword, page) {
      var kw = trim(keyword !== undefined && keyword !== null ? keyword : searchQuery);
      var pn = Math.max(1, Number(page) || 1);
      searchQuery = kw;
      if (!kw) { searchResults = []; searchPlaylists = []; searchAlbums = []; searchArtists = []; searchTotal = 0; searchPage = 1; refresh(); return; }
      if (pn === 1) pushSearchHist(kw);
      searching = true; refresh();
      try {
        if (searchKind === 'playlist') {
          var pd = await apiGet('search/playlist/list', { keyword: kw, pn: pn - 1, rn: 18, correct: 1 });
          var pArr = ((pd && (pd.resultList || pd.playLists || pd.list)) || []).map(function (w) { return toPlCard(w, SRC_OTHERS, '歌单'); });
          searchPlaylists = pn === 1 ? pArr : searchPlaylists.concat(pArr);
          searchTotal = Number((pd && pd.total) || searchPlaylists.length);
        } else if (searchKind === 'album') {
          var ad = await apiGet('search/album/list', { keyword: kw, pn: pn - 1, rn: 18, correct: 1 });
          var aArr = ((ad && (ad.resultList || ad.albumList || ad.list)) || []).map(toAlbumCard);
          searchAlbums = pn === 1 ? aArr : searchAlbums.concat(aArr);
          searchTotal = Number((ad && ad.total) || searchAlbums.length);
        } else if (searchKind === 'artist') {
          var rd = await apiGet('search/artist/list', { keyword: kw, pn: pn - 1, rn: 18, correct: 1 });
          var rArr = ((rd && (rd.resultList || rd.artistList || rd.list)) || []).map(toArtistCard);
          searchArtists = pn === 1 ? rArr : searchArtists.concat(rArr);
          searchTotal = Number((rd && rd.total) || searchArtists.length);
        } else {
          var d = await apiGet('search/music/list', { keyword: kw, pn: pn - 1, rn: 30, correct: 1 });
          var mapped = filterPlayable(((d && d.resultList) || []).map(toSong));
          if (pn === 1) { searchResults = mapped; }
          else {
            var seen = {};
            for (var i = 0; i < searchResults.length; i += 1) seen[searchResults[i]._bdId] = 1;
            for (var j = 0; j < mapped.length; j += 1) if (!seen[mapped[j]._bdId]) { seen[mapped[j]._bdId] = 1; searchResults.push(mapped[j]); }
          }
          searchTotal = Number((d && d.total) || searchResults.length);
        }
        searchPage = pn;
      } catch (e) {
        if (pn === 1) { searchResults = []; searchPlaylists = []; searchAlbums = []; searchArtists = []; }
        toast('搜索波点曲库失败，请稍后重试');
      } finally {
        searching = false; refresh();
      }
    }

    // ---------------- 分享链接 / UID 免登录直读 ----------------
    async function expandShortUrl(rawText) {
      var text = trim(rawText);
      var m = /https?:\/\/(?:[a-z0-9-]+\.)?kuwo\.cn\/[^\s"'<>]+/i.exec(text);
      if (!m) return text;
      var url = m[0];
      if (/(?:playlist_detail|playlist\/info|album_detail|album|singer_detail|artist)\/\d+/i.test(url) || /(?:^|[?&])(?:playlistId|playListId|pid|albumId|artistId)=\d+/i.test(url)) return text;
      try {
        var res = await ctx.http.request({
          method: 'GET', url: url,
          headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15' },
          connectTimeoutMs: 6000, readTimeoutMs: 8000,
        });
        var loc = (res && res.finalUrl) || (res && res.headers && (res.headers.location || res.headers.Location)) || '';
        var bm = res && typeof res.body === 'string' ? res.body.match(/https?:\/\/(?:[a-z0-9-]+\.)?kuwo\.cn\/[^\s"'<>]+/i) : null;
        return trim(text + ' ' + loc + ' ' + (bm ? bm[0] : ''));
      } catch (e) { return text; }
    }

    function parseLinkTarget(raw) {
      var t = trim(raw);
      if (!t) return null;
      var dec = t;
      try { dec = decodeURIComponent(t); } catch (e) {}
      var hay = dec !== t ? (t + ' ' + dec) : t;

      var alb = /(?:album_detail|album)\/(\d{2,})/i.exec(hay) || /(?:^|[?&/#])albumId[=\/:](\d{2,})/i.exec(hay);
      if (alb && alb[1]) return { kind: 'album', id: alb[1] };

      var art = /(?:singer_detail|artist)\/(\d{2,})/i.exec(hay) || /(?:^|[?&/#])artistId[=\/:](\d{2,})/i.exec(hay);
      if (art && art[1]) return { kind: 'artist', id: art[1] };

      var pl = /playlist_detail\/(\d{4,})/i.exec(hay) ||
        /playlist\/(?:info\/)?(\d{4,})/i.exec(hay) ||
        /(?:^|[?&/#])(?:playlistId|playListId|pid)[=\/:](\d{4,})/i.exec(hay) ||
        (/playlist/i.test(hay) && /(?:^|[?&])id=(\d{4,})/i.exec(hay));
      if (pl && pl[1]) return { kind: 'playlist', id: pl[1] };

      var usr = /user(?:\/profile|\/home)?\/(\d{4,})/i.exec(hay) ||
        /(?:^|[?&/#])(?:userId|uid)[=\/:](\d{4,})/i.exec(hay);
      if (usr && usr[1]) return { kind: 'user', id: usr[1] };

      var pure = /^\d{4,}$/.exec(t);
      if (pure) return { kind: 'auto', id: pure[0] };
      var fb = /(\d{6,})/.exec(hay);
      return fb ? { kind: 'auto', id: fb[1] } : null;
    }

    async function submitPublicLink(val) {
      var initial = trim(val);
      if (!initial) { toast('请粘贴波点/酷我歌单、专辑、歌手链接或 UID'); return; }
      parsingLink = true; refresh();
      try {
        var target = parseLinkTarget(await expandShortUrl(initial));
        if (!target) { toast('未识别到链接或 UID，请在波点点击「分享 → 复制链接」'); return; }
        if (target.kind === 'album') {
          linkInput = '';
          await openDetail('album', target.id, { name: '波点专辑', badge: '波点专辑' });
          return;
        }
        if (target.kind === 'artist') {
          linkInput = '';
          await openDetail('artist', target.id, { name: '波点歌手', badge: '波点歌手' });
          return;
        }
        if (target.kind === 'playlist') {
          linkInput = '';
          await openDetail('playlist', target.id, { source: SRC_OTHERS, name: '波点分享歌单', badge: '波点歌单' });
          return;
        }
        if (target.kind === 'user') {
          linkInput = ''; selectedPl = null; activeTab = 'browse';
          var okU = await loadUserPlaylists(target.id);
          toast(okU ? ('已载入 ' + userPlaylists.length + ' 个公开歌单') : '未读取到公开歌单，请确认已公开');
          return;
        }
        try {
          var r = await loadPlaylistFull(target.id, SRC_OTHERS, false);
          if (r && r.info) {
            linkInput = ''; detailSeq += 1;
            var flt = filterPlayable(r.tracks);
            selectedPl = {
              kind: 'playlist', id: str(target.id), source: r.source,
              name: trim(r.info.name) || '波点歌单',
              coverUrl: coverUrl(r.info.pic || r.info.cover || r.info.imgUrl, true) || (flt[0] && flt[0].coverUrl) || '',
              badge: r.mine ? '我的歌单' : '波点歌单', isLiked: false, isMine: r.mine, saved: r.saved,
              tracks: flt, allTracks: r.tracks, reportedTotal: r.total, displayLimit: PAGE_STEP, loading: false,
            };
            activeTab = 'browse'; refresh(); return;
          }
        } catch (ignored) {}
        selectedPl = null; activeTab = 'browse';
        if (await loadUserPlaylists(target.id)) {
          linkInput = ''; toast('已载入 UID ' + target.id + ' 的 ' + userPlaylists.length + ' 个公开歌单'); return;
        }
        toast('未找到对应的波点歌单、专辑或公开用户');
      } finally { parsingLink = false; refresh(); }
    }

    // ---------------- 版本感知智能匹配与 4 并发一键导入弥音 ----------------
    function scoreKugou(src, cand) {
      if (!cand || !cand.hash) return -999;
      var stRaw = str(src && src.title), st = normBaseTitle(stRaw), ctRaw = str(cand.title), ct = normBaseTitle(ctRaw);
      if (!st || !ct) return 0;

      var sc = 0;
      if (ct === st) sc += 52;
      else if (ct.indexOf(st) !== -1 || st.indexOf(ct) !== -1) sc += Math.round(24 + (Math.min(ct.length, st.length) / Math.max(ct.length, st.length, 1)) * 20);
      else {
        var ws = st.split(' ').filter(Boolean), hits = 0;
        for (var i = 0; i < ws.length; i += 1) if (ct.indexOf(ws[i]) !== -1) hits += 1;
        if (ws.length && hits) sc += Math.round((hits / ws.length) * 26);
      }

      var sa = artistTokens(src && src.artist), ca = artistTokens(cand.artist);
      if (sa.length && ca.length) {
        var hitA = false;
        for (var si = 0; si < sa.length && !hitA; si += 1) {
          for (var ci = 0; ci < ca.length; ci += 1) {
            if (ca[ci] === sa[si] || ca[ci].indexOf(sa[si]) !== -1 || sa[si].indexOf(ca[ci]) !== -1) { hitA = true; break; }
          }
        }
        sc += hitA ? 34 : -10;
      } else if (!sa.length) sc += 10;

      var sd = Number((src && src.duration) || 0), cd = Number(cand.duration || 0);
      if (sd > 20 && cd > 20) {
        var df = Math.abs(sd - cd);
        sc += df <= 4 ? 16 : (df <= 12 ? 8 : (df > 45 ? -18 : 0));
      }

      var sTags = extractVersionTags(stRaw), cTags = extractVersionTags(ctRaw);
      if (sTags.length > 0) {
        var overlap = 0;
        for (var ti = 0; ti < sTags.length; ti += 1) if (cTags.indexOf(sTags[ti]) !== -1) overlap += 1;
        if (overlap === sTags.length) sc += 28;
        else if (overlap > 0) sc += 12;
        else if (cTags.length === 0) sc -= 24;
        else sc -= 34;
      } else if (cTags.length > 0) {
        sc -= 34;
      }
      if (cand.isGray) sc -= 12;
      return sc;
    }

    async function matchKugouTop(track) {
      if (!ctx.kugou || typeof ctx.kugou.searchSongs !== 'function') return [];
      var rt = line(track.title);
      var bt = line(rt.replace(/[（(\[【][^）)\]】]{0,40}[）)\]】]/g, ' ').replace(VERSION_STRIP_RE, ' '));
      var pa = line(primaryArtist(track.artist));
      var vKw = versionKeywordOf(rt);

      var qs = [];
      var q1 = trim(rt + (pa ? ' ' + pa : ''));
      if (q1) qs.push(q1);
      if (vKw && bt) {
        var qv = trim(bt + ' ' + vKw + (pa ? ' ' + pa : ''));
        if (qv && qs.indexOf(qv) === -1) qs.push(qv);
        var qvOnly = trim(bt + ' ' + vKw);
        if (qvOnly && qs.indexOf(qvOnly) === -1) qs.push(qvOnly);
      } else {
        var q2 = trim(bt + (pa ? ' ' + pa : ''));
        if (q2 && qs.indexOf(q2) === -1) qs.push(q2);
        if (bt && qs.indexOf(bt) === -1) qs.push(bt);
      }

      var bestByHash = {}, topScore = -999;
      for (var qi = 0; qi < qs.length; qi += 1) {
        var songs = [];
        for (var att = 0; att < 2; att += 1) {
          try { var res = await ctx.kugou.searchSongs(qs[qi], 1, 8); songs = (res && res.songs) || []; break; }
          catch (e) { if (att === 0) await sleep(350); }
        }
        for (var i = 0; i < songs.length; i += 1) {
          var cand = songs[i];
          if (!cand || !cand.hash) continue;
          var s = scoreKugou(track, cand);
          var hk = str(cand.hash).toLowerCase();
          if (s >= 36 && (!bestByHash[hk] || s > bestByHash[hk].score)) {
            bestByHash[hk] = { song: cand, score: s };
            if (s > topScore) topScore = s;
          }
        }
        if (topScore >= (vKw ? 95 : 76)) break;
      }
      var list = Object.keys(bestByHash).map(function (k) { return bestByHash[k]; });
      return list.sort(function (a, b) { return b.score - a.score; }).slice(0, 4);
    }

    function computeSafeNewName(rawName, existingList, keepUserExact) {
      var clean = trim(rawName) || '波点歌单';
      if (!keepUserExact) {
        var resRe = /^(?:我喜欢|我喜欢的音乐|我喜欢的歌曲|我收藏的|我收藏的音乐|我的喜欢|我的收藏|默认收藏|默认列表|本地音乐|红心歌单|喜欢|每日推荐|猜你想听|最近播放|常听排行|likes?|favorites?)$/i;
        if (resRe.test(clean) || (/喜欢的音乐$/.test(clean) && clean.indexOf('波点') === -1)) clean = '波点 · ' + clean;
      }
      var existing = Array.isArray(existingList) ? existingList : [];
      var set = {};
      for (var i = 0; i < existing.length; i += 1) {
        var n = trim(existing[i] && existing[i].name).toLowerCase();
        if (n) set[n] = 1;
      }
      var cand = clean.slice(0, 40);
      if (set[cand.toLowerCase()]) cand = (clean + '（波点导入）').slice(0, 40);
      for (var seq = 2; set[cand.toLowerCase()] && seq <= 20; seq += 1) {
        var sf = '（' + seq + '）';
        cand = clean.slice(0, Math.max(1, 40 - sf.length)) + sf;
      }
      if (set[cand.toLowerCase()]) {
        var ts = ' ' + String(Date.now()).slice(-4);
        cand = clean.slice(0, Math.max(1, 40 - ts.length)) + ts;
      }
      return cand;
    }

    async function fetchMelunePlaylists(forceRefresh) {
      if (!ctx.kugou) return [];
      try {
        if (forceRefresh && typeof ctx.kugou.refreshPlaylists === 'function') {
          var r = await ctx.kugou.refreshPlaylists();
          if (Array.isArray(r)) return r;
        }
        if (typeof ctx.kugou.listUserPlaylists === 'function') {
          var list = await ctx.kugou.listUserPlaylists();
          return Array.isArray(list) ? list : [];
        }
      } catch (e) {}
      return [];
    }

    function classifyMeluneTargets(list) {
      var fav = null, customs = [];
      var arr = Array.isArray(list) ? list : [];
      var favRe = /^(?:我喜欢|我喜欢的音乐|默认收藏|默认列表|红心歌单)$/i;
      for (var i = 0; i < arr.length; i += 1) {
        var p = arr[i];
        if (!p) continue;
        var lid = str(p.listId || p.id);
        if (!lid) continue;
        var item = {
          id: str(p.id || lid),
          listId: lid,
          globalCollectionId: str(p.globalCollectionId),
          name: trim(p.name) || '未命名歌单',
          trackCount: Math.max(0, Number(p.trackCount) || 0),
          isFavorite: Boolean(p.isFavorite),
          isOwner: p.isOwner !== false,
          isPrivate: Boolean(p.isPrivate),
        };
        if (!fav && (item.isFavorite || (item.isOwner && favRe.test(item.name)))) {
          item.isFavorite = true;
          fav = item;
        } else if (item.isOwner) {
          customs.push(item);
        }
      }
      return { favoritePl: fav, customPls: customs };
    }

    function hasLocalPlaylistsApi() {
      return Boolean(
        ctx.localPlaylists &&
        typeof ctx.localPlaylists.list === 'function' &&
        typeof ctx.localPlaylists.create === 'function' &&
        typeof ctx.localPlaylists.addTracks === 'function'
      );
    }

    async function fetchLocalPlaylists() {
      if (!hasLocalPlaylistsApi()) return [];
      var raw = await ctx.localPlaylists.list();
      if (!Array.isArray(raw)) return [];
      var out = [];
      for (var i = 0; i < raw.length; i += 1) {
        var pl = raw[i];
        if (!pl) continue;
        var lid = str(pl.id || pl.listId);
        if (!lid) continue;
        out.push({
          listId: lid,
          globalCollectionId: str(pl.globalCollectionId || lid),
          name: trim(pl.name) || '本地歌单',
          trackCount: Math.max(0, Number(pl.trackCount) || 0),
          isLocal: true,
        });
      }
      return out;
    }

    function toLocalSongItem(t) {
      var rid = str((t && (t._bdId || t.rid || t.musicrid)) || '');
      var existingId = str((t && t.id) || '');
      var title = trim((t && (t.title || t.name)) || '未知歌曲');
      var artist = trim((t && (t.artist || t.singer)) || '未知歌手');
      var album = trim((t && (t.album || t.albumName)) || '');
      var rawDur = Number((t && t.duration) || 0) || 0;
      var duration = rawDur > 10000 ? Math.round(rawDur / 1000) : Math.max(0, Math.round(rawDur));
      var coverUrlStr = str((t && (t.coverUrl || t.cover || t.pic)) || '');
      var songId = existingId || (rid ? ('bd:' + rid) : ('bd:' + title + ':' + artist + ':' + duration));
      var fmt = str((t && t.fileFormat) || '') || (prefs.quality === 'standard' ? '128k' : (prefs.quality === 'high' ? '320k' : 'flac'));
      return {
        id: songId,
        hash: str((t && t.hash) || ''),
        title: title,
        artist: artist,
        album: album,
        duration: duration,
        durationSec: duration,
        coverUrl: coverUrlStr,
        fileFormat: fmt,
        sourcePluginId: 'melune-bodian',
        sourcePlatform: 'bodian',
        sourceTag: str((t && t.sourceTag) || (session && session.isVip ? '波点 VIP 源' : '波点音源')),
      };
    }

    async function quickImportLocalFav(tracks) {
      if (!hasLocalPlaylistsApi()) { toast('当前客户端未开放本地全源歌单接口'); return; }
      var allLocal = await fetchLocalPlaylists().catch(function () { return []; });
      var existing = null;
      for (var i = 0; i < allLocal.length; i += 1) {
        if (allLocal[i].name === '波点 · 我喜欢') { existing = allLocal[i]; break; }
      }
      if (existing) {
        await importToLocalMelune('波点 · 我喜欢', tracks, { mode: 'existing', listId: existing.listId, name: existing.name, allLocal: allLocal });
      } else {
        await importToLocalMelune('波点 · 我喜欢', tracks, { mode: 'new', customName: '波点 · 我喜欢', allLocal: allLocal });
      }
    }

    function localTrackDedupKey(t) {
      var tid = str(t && t.id).toLowerCase();
      if (tid) return 'id:' + tid;
      return 'sig:' + line(t && t.title).toLowerCase() + '::' + line(t && t.artist).toLowerCase() + '::' + Math.max(0, Number(t && t.duration) || 0);
    }

    async function importToLocalMelune(plName, tracks, targetOpts) {
      if (importing.active) { toast('已有歌单正在导入中，请稍候'); return; }
      if (!hasLocalPlaylistsApi()) {
        toast('当前客户端未开放 local.playlist 接口，请升级至弥音 v2.8.7-beta.6+', 3500); return;
      }
      var opts = targetOpts || { mode: 'new' };
      var isExisting = opts.mode === 'existing' && Boolean(trim(opts.listId));
      var list = Array.isArray(tracks) ? tracks.slice() : [];
      if (!list.length) { toast('该歌单暂无可导入曲目'); return; }

      importPicker = null;
      lastImport = null;
      var displayName = trim(opts.name || plName) || '波点歌单';
      importing = { active: true, name: displayName, done: 0, total: list.length, matched: list.length, detail: '准备无损直存到本地全源歌单…', stage: 2 };
      refresh();
      try {
        var targetName = displayName;
        var targetId = '';
        var allLocal = Array.isArray(opts.allLocal) ? opts.allLocal : await fetchLocalPlaylists().catch(function () { return []; });
        if (isExisting) {
          targetId = trim(opts.listId);
        } else {
          targetName = computeSafeNewName(opts.customName || plName, allLocal, Boolean(trim(opts.customName)));
          importing.name = targetName;
          importing.detail = '正在创建本地全源歌单「' + targetName + '」…';
          refresh();
          var localIntro = '来自波点音乐插件（无损免匹配直存）';
          var created = IS_V3_NATIVE
            ? await ctx.localPlaylists.create(targetName, { intro: localIntro, description: localIntro })
            : await ctx.localPlaylists.create(targetName, localIntro);
          targetId = str(created && (created.id || created.listId));
          if (!targetId) throw new Error('创建本地全源歌单失败');
        }

        // 构建待写入曲目（保留不同版本，仅跳过同一首曲目 ID/完全相同的重复项）
        var converted = [];
        var seenBatch = {};
        for (var i = 0; i < list.length; i += 1) {
          var item = toLocalSongItem(list[i]);
          var bKey = localTrackDedupKey(item);
          if (seenBatch[bKey]) continue;
          seenBatch[bKey] = 1;
          converted.push(item);
        }

        var skippedExisting = 0;
        var toWrite = converted;
        if (isExisting && typeof ctx.localPlaylists.getTracks === 'function') {
          importing.detail = '正在核对本地歌单已有曲目…';
          refresh();
          var existTracks = await ctx.localPlaylists.getTracks(targetId).catch(function () { return []; });
          if (Array.isArray(existTracks) && existTracks.length) {
            var existMap = {};
            for (var ei = 0; ei < existTracks.length; ei += 1) {
              existMap[localTrackDedupKey(existTracks[ei])] = 1;
            }
            var filtered = [];
            for (var ci = 0; ci < converted.length; ci += 1) {
              if (existMap[localTrackDedupKey(converted[ci])]) skippedExisting += 1;
              else filtered.push(converted[ci]);
            }
            toWrite = filtered;
          }
        }

        if (!toWrite.length && skippedExisting > 0) {
          lastImport = {
            listId: targetId, name: targetName, added: 0, skippedExisting: skippedExisting,
            total: list.length, missed: [], vols: [targetName], mode: 'existing', isFavorite: false, targetType: 'local',
          };
          haptic('success');
          toast('本地歌单「' + targetName + '」已包含全部 ' + skippedExisting + ' 首曲目，无需重复导入', 3500);
          return;
        }

        importing.detail = '正在写入 ' + toWrite.length + ' 首曲目到本地全源歌单…';
        refresh();
        var added = await ctx.localPlaylists.addTracks(targetId, toWrite);
        var addedCnt = parseAddedCount(added, toWrite.length);
        importing.done = list.length;

        lastImport = {
          listId: targetId, name: targetName, added: addedCnt, skippedExisting: skippedExisting,
          total: list.length, missed: [], vols: [targetName], mode: isExisting ? 'existing' : 'new',
          isFavorite: false, targetType: 'local',
        };
        haptic('success');
        var actTxt = isExisting ? ('已直存追加到本地歌单「' + targetName + '」') : ('已新建本地全源歌单「' + targetName + '」');
        var skipTxt = skippedExisting > 0 ? ('（跳过已有 ' + skippedExisting + ' 首）') : '';
        toast(actTxt + '：' + addedCnt + '/' + list.length + ' 首' + skipTxt, 3500);
      } catch (e) {
        toast('本地歌单导入失败：' + ((e && e.message) || '未知错误'), 3500);
      } finally {
        importing = { active: false, name: '', done: 0, total: 0, matched: 0, detail: '', stage: 1 };
        refresh();
      }
    }

    async function openImportPicker(sourceName, tracks, forceRefresh) {
      if (importing.active) { toast('已有歌单正在导入中，请稍候'); return; }
      var canLocal = hasLocalPlaylistsApi();
      var canCloud = Boolean(ctx.kugou && typeof ctx.kugou.addTracksToPlaylist === 'function');
      if (!canLocal && !canCloud) {
        toast('当前客户端未授予歌单写入权限，请升级弥音', 3500); return;
      }
      var list = Array.isArray(tracks) ? tracks.slice() : [];
      if (!list.length) { toast('该歌单暂无可导入曲目'); return; }

      var meluneSignedIn = false;
      if (ctx.kugou && typeof ctx.kugou.getActiveAccount === 'function') {
        try { meluneSignedIn = Boolean(ctx.kugou.getActiveAccount()); } catch (e) {}
      }

      lastImport = null;
      var sName = trim(sourceName) || '波点歌单';
      importPicker = {
        sourceName: sName,
        tracks: list,
        newName: computeSafeNewName(sName, [], false),
        newLocalName: computeSafeNewName(sName, [], false),
        loading: true,
        error: '',
        canLocal: canLocal,
        canCloud: canCloud,
        meluneSignedIn: meluneSignedIn,
        localPls: [],
        favoritePl: null,
        customPls: [],
        allMelune: [],
      };
      refresh();

      var errs = [];
      if (canLocal) {
        try {
          var lps = await fetchLocalPlaylists();
          if (!importPicker) return;
          importPicker.localPls = lps;
          importPicker.newLocalName = computeSafeNewName(sName, lps, false);
        } catch (e1) {
          errs.push((e1 && e1.message) || '读取本地歌单失败');
        }
      }
      if (canCloud) {
        try {
          var all = await fetchMelunePlaylists(Boolean(forceRefresh));
          if (!importPicker) return;
          var cls = classifyMeluneTargets(all);
          importPicker.allMelune = all;
          importPicker.favoritePl = cls.favoritePl;
          importPicker.customPls = cls.customPls;
          importPicker.newName = computeSafeNewName(sName, all, false);
        } catch (e2) {
          if (meluneSignedIn) errs.push((e2 && e2.message) || '读取云端歌单失败');
        }
      }
      if (!importPicker) return;
      importPicker.loading = false;
      importPicker.error = errs.join('；');
      refresh();
    }

    async function importToMelune(plName, tracks, targetOpts) {
      if (importing.active) { toast('已有歌单正在导入中，请稍候'); return; }
      if (!ctx.kugou || typeof ctx.kugou.addTracksToPlaylist !== 'function') {
        toast('当前客户端未授予歌单写入权限，请升级弥音'); return;
      }
      var opts = targetOpts || { mode: 'new' };
      var isExisting = opts.mode === 'existing' && Boolean(trim(opts.listId));
      if (!isExisting && typeof ctx.kugou.createPlaylist !== 'function') {
        toast('当前客户端未授予新建歌单权限，请升级弥音'); return;
      }
      var list = Array.isArray(tracks) ? tracks.slice() : [];
      if (!list.length) { toast('该歌单暂无可导入曲目'); return; }

      importPicker = null;
      lastImport = null;
      var displayName = trim(opts.name || plName) || '波点歌单';
      importing = { active: true, name: displayName, done: 0, total: list.length, matched: 0, detail: '准备匹配曲库…', stage: 1 };
      refresh();
      try {
        var targetName = displayName;
        if (!isExisting) {
          var existingList = Array.isArray(opts.allMelune) ? opts.allMelune : await fetchMelunePlaylists(false);
          targetName = computeSafeNewName(opts.customName || plName, existingList, Boolean(trim(opts.customName)));
        }
        importing.name = targetName; importing.detail = '4 并发匹配 0/' + list.length; refresh();

        var resArr = new Array(list.length), cursor = 0, done = 0, hitCnt = 0;
        async function worker() {
          while (true) {
            var idx = cursor; cursor += 1;
            if (idx >= list.length) break;
            var cands = await matchKugouTop(list[idx]).catch(function () { return []; });
            resArr[idx] = cands; done += 1; if (cands.length) hitCnt += 1;
            importing.done = done; importing.matched = hitCnt;
            if (done % 4 === 0 || done === list.length) {
              importing.detail = '4 并发匹配 ' + done + '/' + list.length + '（命中 ' + hitCnt + ' 首）';
              refresh();
            }
          }
        }
        var ws = [];
        for (var w = 0; w < Math.min(4, list.length); w += 1) ws.push(worker());
        await Promise.all(ws);

        var matched = [], missed = [], usedHashToSig = {};
        for (var i = 0; i < list.length; i += 1) {
          var srcTrack = list[i];
          var srcSig = line(srcTrack.title).toLowerCase() + '::' + line(srcTrack.artist).toLowerCase();
          var cands = resArr[i] || [];
          var chosen = null, skippedExactDup = false;
          for (var ci = 0; ci < cands.length; ci += 1) {
            var c = cands[ci], hk = str(c.song.hash).toLowerCase();
            if (!usedHashToSig[hk]) { chosen = c.song; usedHashToSig[hk] = srcSig; break; }
            if (ci === 0 && usedHashToSig[hk] === srcSig) { skippedExactDup = true; break; }
          }
          if (chosen) matched.push(chosen);
          else if (!skippedExactDup) missed.push(srcTrack);
        }
        if (!matched.length) throw new Error('未匹配到可写入曲目，请确认弥音账号已登录');

        importing.stage = 2;
        var firstId = '', curId = '', vol = 1, vols = [targetName], addedTotal = 0, skippedExisting = 0;
        var toWrite = matched;
        var isPriv = Boolean(prefs.importPrivate);

        if (isExisting) {
          firstId = trim(opts.listId);
          curId = firstId;
          // 已有歌单 / 默认收藏去重：若宿主支持读取目标歌单曲目，自动跳过已在歌单中的歌曲
          if (typeof ctx.kugou.getPlaylistTracks === 'function') {
            importing.detail = '正在核对目标歌单已有曲目…'; refresh();
            var existTracks = await ctx.kugou.getPlaylistTracks(firstId, str(opts.globalCollectionId)).catch(function () { return []; });
            if (Array.isArray(existTracks) && existTracks.length) {
              var existHash = {};
              for (var ei = 0; ei < existTracks.length; ei += 1) {
                var eh = str(existTracks[ei] && existTracks[ei].hash).toLowerCase();
                if (eh) existHash[eh] = 1;
              }
              var filtered = [];
              for (var mi = 0; mi < matched.length; mi += 1) {
                var mh = str(matched[mi] && matched[mi].hash).toLowerCase();
                if (mh && existHash[mh]) skippedExisting += 1;
                else filtered.push(matched[mi]);
              }
              toWrite = filtered;
            }
          }
          if (!toWrite.length && skippedExisting > 0) {
            lastImport = {
              listId: firstId, name: targetName, added: 0, skippedExisting: skippedExisting,
              total: list.length, missed: missed, vols: vols, mode: 'existing', isFavorite: Boolean(opts.isFavorite),
            };
            haptic('success');
            toast('「' + targetName + '」已包含全部 ' + skippedExisting + ' 首匹配曲目，无需重复导入', 3500);
            return;
          }
          importing.detail = '正在写入「' + targetName + '」…'; refresh();
        } else {
          importing.detail = '正在创建歌单「' + targetName + '」…'; refresh();
          var created = await ctx.kugou.createPlaylist(targetName, isPriv);
          firstId = str(created && (created.listId || created.id));
          if (!firstId) throw new Error('创建歌单失败，请先登录弥音账号');
          curId = firstId;
        }

        var lastWriteErr = '';
        for (var off = 0; off < toWrite.length; off += WRITE_BATCH) {
          var batch = toWrite.slice(off, off + WRITE_BATCH);
          for (var att = 0; att < 3; att += 1) {
            try {
              var add = await ctx.kugou.addTracksToPlaylist(curId, batch);
              var addCnt = parseAddedCount(add, batch.length);
              if (add && typeof add === 'object' && add.ok === false && addCnt === 0 && add.message) {
                throw new Error(String(add.message));
              }
              addedTotal += addCnt;
              lastWriteErr = '';
              break;
            } catch (err) {
              var em = str((err && (err.message || err.errmsg)) || err);
              lastWriteErr = em;
              if (CAP_ERR_RE.test(em) && vol < 8 && typeof ctx.kugou.createPlaylist === 'function') {
                vol += 1;
                var sf = ' (' + vol + ')', nextNm = targetName.slice(0, Math.max(1, 40 - sf.length)) + sf;
                var nc = await ctx.kugou.createPlaylist(nextNm, isPriv);
                var nid = str(nc && (nc.listId || nc.id));
                if (!nid) throw err;
                curId = nid; vols.push(nextNm);
                importing.detail = '歌单已满，分卷写入「' + nextNm + '」'; refresh();
                att = -1; continue;
              }
              if (att < 2) await sleep(att === 0 ? 600 : 1200);
            }
          }
          importing.detail = '写入歌单 ' + Math.min(toWrite.length, off + batch.length) + '/' + toWrite.length + ' 首…';
          refresh();
        }
        if (addedTotal === 0) throw new Error(lastWriteErr || '写入歌单曲目失败，请检查网络或弥音登录态');
        if (typeof ctx.kugou.refreshPlaylists === 'function') await ctx.kugou.refreshPlaylists().catch(function () {});

        lastImport = {
          listId: firstId, name: targetName, added: addedTotal, skippedExisting: skippedExisting,
          total: list.length, missed: missed, vols: vols, mode: isExisting ? 'existing' : 'new',
          isFavorite: Boolean(opts.isFavorite),
        };
        haptic('success');
        var actTxt = isExisting ? ('已追加到「' + targetName + '」') : ('已新建波点歌单「' + targetName + '」');
        var skipTxt = skippedExisting > 0 ? ('（跳过已有 ' + skippedExisting + ' 首）') : '';
        toast(actTxt + '：写入 ' + addedTotal + '/' + list.length + ' 首' + skipTxt, 3500);
      } catch (e) {
        toast('导入失败：' + ((e && e.message) || '未知错误'), 3500);
      } finally {
        importing = { active: false, name: '', done: 0, total: 0, matched: 0, detail: '', stage: 1 };
        refresh();
      }
    }

    // ---------------- 单机手机号验证码登录 / 扫码 / 凭据登录与会话续期 ----------------
    function stopQr(resetActive) {
      if (qrTimer) { clearInterval(qrTimer); qrTimer = null; }
      qr.polling = false;
      if (resetActive) { qr = { active: false, code: '', url: '', status: '', polling: false, error: '' }; }
    }

    async function adoptBodianLogin(ld, labelPrefix) {
      var uid = str(ld && (ld.id || (ld.userInfo && (ld.userInfo.id || ld.userInfo.uid))));
      var token = str(ld && ld.token);
      if (!uid || uid === '-1' || !token) throw new Error('未获取到有效登录凭证');
      var iv = extractVip(ld.userInfo, ld);
      var sObj = {
        uid: uid, token: token,
        nickname: trim(ld.userInfo && ld.userInfo.nickname) || ('波点用户 ' + uid),
        avatar: coverUrl(ld.userInfo && (ld.userInfo.headImg || ld.userInfo.pic || ld.userInfo.headPic), false),
        isVip: iv.isVip, vipLabel: iv.vipLabel, vipExpireText: iv.vipExpireText,
      };
      await saveSession(sObj);
      try {
        var pr = await loadProfile(uid, true);
        sObj.nickname = pr.nickname || sObj.nickname;
        sObj.avatar = pr.avatar || sObj.avatar;
        if (pr.vipExpireText) sObj.vipExpireText = pr.vipExpireText;
        if (pr.isVip) { sObj.isVip = true; sObj.vipLabel = pr.vipLabel || sObj.vipLabel; }
        await saveSession(sObj);
      } catch (_ig) {}
      clearAccountData();
      clearAudioAndLyricCaches();
      stopQr(true);
      sms = { mobile: '', code: '', sending: false, loggingIn: false, sentAt: 0, status: '', error: '' };
      tokenInput = '';
      activeTab = 'browse';
      haptic('success');
      toast((labelPrefix || '波点登录成功') + '：' + sObj.nickname + (sObj.isVip ? ('（' + sObj.vipLabel + '）') : ''));
      refresh();
      void loadUserPlaylists();
      void loadUserStats(false);
      return sObj;
    }

    async function sendBodianSms(rawMobile) {
      var clean = str(rawMobile !== undefined ? rawMobile : sms.mobile).replace(/\D/g, '');
      sms.mobile = clean;
      sms.error = '';
      if (!/^1\d{10}$/.test(clean)) {
        sms.error = '请输入 11 位中国大陆手机号';
        toast(sms.error); refresh(); return;
      }
      var waitSec = Math.ceil((sms.sentAt + SMS_COOLDOWN_MS - Date.now()) / 1000);
      if (waitSec > 0) {
        sms.status = '验证码已发送，请 ' + waitSec + ' 秒后再重新获取';
        toast(sms.status); refresh(); return;
      }
      if (sms.sending) return;
      sms.sending = true;
      sms.status = '正在向 ' + clean.slice(0, 3) + '****' + clean.slice(-4) + ' 发送波点登录短信验证码…';
      refresh();
      try {
        await apiGet('ucenter/code/sendsms', { uid: '-1', token: '', type: 1, mobile: clean }, {
          sessionInQuery: false, suppressAutoLogout: true, timeoutMs: 9000,
        });
        sms.sentAt = Date.now();
        sms.status = '验证码已发送至 ' + clean.slice(0, 3) + '****' + clean.slice(-4) + '，请在下方输入验证码登录';
        haptic('success');
        toast('短信验证码已发送，请查收');
      } catch (e) {
        sms.error = '发送验证码失败：' + ((e && e.message) || '请稍后重试');
        sms.status = '';
        toast(sms.error, 3500);
      } finally {
        sms.sending = false;
        refresh();
      }
    }

    async function submitBodianSmsLogin(rawCode) {
      var txt = trim(rawCode !== undefined ? rawCode : sms.code);
      sms.error = '';
      var mobile = sms.mobile;
      var code = '';
      // 支持直接在验证码框输入「手机号 验证码」或仅输入 4-8 位验证码
      var pair = /^1\d{10}[\s,:/-]+(\d{4,8})$/.exec(txt);
      if (pair) {
        mobile = txt.slice(0, 11);
        code = pair[1];
        sms.mobile = mobile;
      } else {
        code = txt.replace(/\D/g, '');
      }
      sms.code = code;
      if (!/^1\d{10}$/.test(mobile)) {
        sms.error = '请先在上方输入 11 位手机号并发送验证码';
        toast(sms.error); refresh(); return;
      }
      if (!/^\d{4,8}$/.test(code)) {
        sms.error = '请输入短信收到的数字验证码';
        toast(sms.error); refresh(); return;
      }
      if (sms.loggingIn) return;
      sms.loggingIn = true;
      sms.status = '正在验证短信验证码并登录波点账号…';
      refresh();
      try {
        var ld = await apiPost('ucenter/users/login', { authType: 1, mobile: mobile, verifyCode: code }, {
          query: { uid: '-1', token: '' }, sessionInQuery: false, suppressAutoLogout: true, timeoutMs: 10000,
        });
        await adoptBodianLogin(ld, '手机号登录成功');
      } catch (e) {
        sms.error = '验证码登录失败：' + ((e && e.message) || '验证码可能已过期，请重试');
        sms.status = '';
        toast(sms.error, 3500);
      } finally {
        sms.loggingIn = false;
        refresh();
      }
    }

    async function renewSessionToken(silent) {
      if (!session || !session.uid || !session.token) return false;
      try {
        var ld = await apiPost('ucenter/users/login', { authType: 5, token: session.token, uid: session.uid }, {
          sessionInQuery: false, suppressAutoLogout: true, timeoutMs: 6500,
        });
        var nextTok = str(ld && ld.token);
        var nextUid = str(ld && (ld.id || (ld.userInfo && ld.userInfo.id)));
        if (nextTok && (!nextUid || nextUid === session.uid)) {
          var iv = extractVip(ld.userInfo, ld);
          var merged = Object.assign({}, session, {
            token: nextTok,
            nickname: trim(ld.userInfo && ld.userInfo.nickname) || session.nickname,
            avatar: coverUrl(ld.userInfo && (ld.userInfo.headImg || ld.userInfo.pic), false) || session.avatar,
            isVip: iv.isVip || session.isVip,
            vipLabel: iv.isVip ? iv.vipLabel : session.vipLabel,
            vipExpireText: iv.vipExpireText || session.vipExpireText,
          });
          await saveSession(merged);
          return true;
        }
      } catch (e) {
        if (!silent) ctx.log('warn', '会话续期跳过：' + ((e && e.message) || 'err'));
      }
      return false;
    }

    async function startQrLogin() {
      stopQr(false);
      qr = { active: true, code: '', url: '', status: '正在生成波点登录二维码…', polling: false, error: '' };
      refresh();
      try {
        var d = await apiGet('ucenter/login/qrCode', null, { sessionInQuery: false });
        var code = str(d && d.qrCode);
        if (!code) throw new Error('获取登录二维码失败，请重试');
        qr.code = code;
        qr.url = 'https://bodian-oia.kuwo.cn/bodian/download.html?pageName=login_pc&pt=3&id=' + encodeURIComponent(code);
        qr.status = '请打开波点音乐 App 扫一扫确认登录（单台手机建议直接用上方「手机号验证码登录」）';
        qr.polling = true; qrDeadline = Date.now() + 180000;
        refresh();

        qrTimer = setInterval(async function () {
          if (disposed || !qr.polling) { stopQr(false); return; }
          if (Date.now() > qrDeadline) { stopQr(false); qr.status = '二维码已过期，点击刷新重试'; refresh(); return; }
          try {
            var st = Number((await apiGet('ucenter/login/qrCodeStatus', { qrCode: qr.code }, { sessionInQuery: false }) || {}).status);
            if (st === 0 || st === 1) return;
            if (st === 2) { stopQr(false); qr.status = '二维码已过期，点击刷新重试'; refresh(); return; }
            if (st === 3) {
              stopQr(false); qr.status = '已确认，正在获取账号资料…'; refresh();
              var ld = await apiPost('ucenter/users/login', { authType: 10, qrCode: qr.code }, { sessionInQuery: false });
              await adoptBodianLogin(ld, '波点扫码登录成功');
              return;
            }
            qr.status = '已扫码，请在波点音乐 App 点击确认登录'; refresh();
          } catch (ig2) {}
        }, 2000);
      } catch (e) {
        stopQr(false); qr.error = (e && e.message) || '生成二维码失败'; qr.status = ''; refresh();
      }
    }

    async function loginByCredential(raw) {
      var t = trim(raw), uid = '', token = '', dev = '';
      if (!t) { toast('请粘贴凭据 JSON 或 uid:token'); return; }
      if (t.charAt(0) === '{') {
        try { var p = JSON.parse(t); uid = digits(p.uid || p.id); token = trim(p.token); dev = trim(p.devid || p.deviceId); }
        catch (e) { toast('凭据 JSON 格式错误，请重新复制'); return; }
      } else {
        var ps = t.split(/[:\s,|]+/).filter(Boolean);
        uid = digits(ps[0]); token = trim(ps[1]); dev = trim(ps[2]);
      }
      if (!uid || !token) { toast('请输入有效的凭据 JSON 或 uid:token'); return; }
      if (dev && dev.length >= 16) { deviceId = dev; await ctx.storage.set(K_DEVID, deviceId); }

      var prev = session;
      session = { uid: uid, token: token, nickname: '波点用户', avatar: '', isVip: false, vipLabel: '普通账号', vipExpireText: '' };
      try {
        var pr = await loadProfile(uid, true);
        session = Object.assign(session, { nickname: pr.nickname, avatar: pr.avatar, isVip: pr.isVip, vipLabel: pr.vipLabel, vipExpireText: pr.vipExpireText });
        await saveSession(session);
        clearAccountData(); clearAudioAndLyricCaches(); tokenInput = ''; activeTab = 'browse';
        haptic('success'); toast('波点登录成功：' + session.nickname + (session.isVip ? ('（' + session.vipLabel + '）') : '')); refresh();
        await loadUserPlaylists(); void loadUserStats(false);
      } catch (e) {
        session = prev; toast('凭据验证失败：' + ((e && e.message) || '请检查后重试')); refresh();
      }
    }

    // ---------------- UI 渲染（波点绿无边框海报墙 · 严格遵守宿主 collapsible 子块规范） ----------------
    function trackItems(list, action, showRank, secAction) {
      return (list || []).map(function (t, i) {
        var row = {
          id: t._bdId || t.id || String(i), rank: showRank ? i + 1 : undefined,
          title: t.title || '未知歌曲', artist: [t.artist, t.album].filter(Boolean).join(' · '),
          coverUrl: coverUrl(t.coverUrl, false),
          badge: t.unavailable ? '受限' : fmtDur(t.duration),
          badgeTone: t.unavailable ? 'warning' : 'muted',
          action: action, payload: { index: i },
        };
        if (secAction) {
          row.secondaryAction = { label: secAction.label, icon: secAction.icon || 'check', action: secAction.action, payload: { index: i } };
        }
        return row;
      });
    }

    ctx.registerPanel({
      getBadge: function () {
        if (importing.active) return { text: '导入 ' + importing.done + '/' + importing.total, tone: 'accent' };
        if (session) return { text: session.isVip ? session.vipLabel : (session.nickname || '已登录'), tone: 'success' };
        if (publicProfile.uid) return { text: publicProfile.nickname || '已绑定', tone: 'accent' };
        return { text: '免登录可用', tone: 'muted' };
      },

      render: function () {
        var loggedIn = Boolean(session && session.uid && session.token);
        var hasPublic = Boolean(publicProfile && publicProfile.uid);
        var sections = [{
          blocks: [{
            type: 'segmented', id: 'bdTab', value: activeTab, action: 'switchTab',
            options: [
              { id: 'browse', label: '发现', badge: userPlaylists.length ? String(userPlaylists.length) : undefined },
              { id: 'search', label: '搜索' },
              { id: 'connect', label: loggedIn ? '账号' : '登录' },
              { id: 'settings', label: '设置' },
            ],
          }],
        }];

        if (importing.active) {
          sections.push({
            blocks: [
              {
                type: 'stepper',
                activeIndex: importing.stage === 2 ? 2 : 1,
                steps: [
                  { label: '选择目标', status: 'done' },
                  { label: '并发匹配', status: importing.stage === 2 ? 'done' : 'active' },
                  { label: '写入弥音', status: importing.stage === 2 ? 'active' : 'idle' },
                ],
              },
              {
                type: 'progress', label: '正在导入「' + importing.name + '」',
                current: importing.done, total: Math.max(1, importing.total), detail: importing.detail,
              },
            ],
          });
        } else if (lastImport) {
          var r = lastImport;
          var isLocRes = r.targetType === 'local';
          var volTxt = r.vols.length > 1 ? ('（分卷：' + r.vols.join('、') + '）') : '';
          var skipTxt = r.skippedExisting > 0 ? ('，跳过已有 ' + r.skippedExisting + ' 首') : '';
          var headTxt = r.mode === 'existing'
            ? (r.added > 0
              ? ((isLocRes ? '已无损追加到本地歌单「' : '已追加到「') + r.name + '」：新增 ' + r.added + '/' + r.total + ' 首' + skipTxt + volTxt)
              : ('「' + r.name + '」已包含全部 ' + r.skippedExisting + ' 首曲目，无需重复导入'))
            : ((isLocRes ? '已新建本地全源歌单「' : '已新建波点歌单「') + r.name + '」：成功 ' + r.added + '/' + r.total + ' 首' + volTxt);
          var resBtns = [];
          if (r.listId && ctx.ui && typeof ctx.ui.openPlaylist === 'function') {
            resBtns.push({ id: 'bdOpenNew', label: r.mode === 'existing' ? '打开该歌单' : '打开新歌单', action: 'openImported', variant: 'primary' });
          }
          resBtns.push(r.missed.length
            ? { id: 'bdCopyMiss', label: '复制未匹配 (' + r.missed.length + ')', action: 'copyMissed', variant: 'secondary' }
            : { id: 'bdDoneImp', label: '知道了', action: 'dismissImport', variant: 'secondary' });
          sections.push({
            blocks: [
              { type: 'notice', tone: 'success', text: headTxt },
              { type: 'button-row', buttons: resBtns.slice(0, 2) },
            ],
          });
        }

        // 歌曲热评 / 最新评论视图
        if (commentsView.open && !importing.active) {
          var cv = commentsView;
          var cBlocks = [
            {
              type: 'compact-header',
              title: cv.title || '波点热评',
              subtitle: (cv.artist ? (cv.artist + ' · ') : '') + (cv.loading ? '正在加载波点乐评…' : ('共 ' + cv.total + ' 条乐评')),
              tone: tone(),
              badge: cv.sort === 'new' ? '最新' : '热评',
              backAction: { label: '返回', action: 'closeComments' },
              primaryAction: { label: '刷新', action: 'switchCommentSort', payload: { value: cv.sort }, loading: cv.loading },
            },
            {
              type: 'segmented', id: 'bdCmtSort', value: cv.sort, action: 'switchCommentSort', size: 'sm',
              options: [{ id: 'hot', label: '热门评论' }, { id: 'new', label: '最新评论' }],
            },
          ];
          if (cv.error) {
            cBlocks.push({ type: 'notice', tone: 'warning', text: cv.error });
          } else if (cv.loading) {
            cBlocks.push({ type: 'notice', tone: 'info', text: '正在拉取波点官方歌曲评论…' });
          } else if (!cv.items.length) {
            cBlocks.push({ type: 'notice', tone: 'info', text: '这首歌暂时还没有波点乐评' });
          } else {
            cBlocks.push({
              type: 'action-list',
              title: (cv.sort === 'new' ? '最新乐评' : '精选热评') + '（点击可复制）',
              items: cv.items.map(function (cm, ci) {
                return {
                  id: 'cmt-' + cm.id + '-' + ci,
                  title: cm.nickname,
                  subtitle: cm.content,
                  badge: cm.likes > 0 ? ('赞 ' + cm.likes) : (cm.time ? cm.time.slice(0, 10) : '乐评'),
                  badgeTone: cm.likes >= 50 ? 'success' : 'muted',
                  action: 'copyComment',
                  payload: { text: cm.nickname + '：' + cm.content },
                };
              }),
            });
          }
          sections.push({ blocks: cBlocks });
          return { displayMode: 'page', sections: sections };
        }

        // 二级导入目标选择界面：优先展示原生本地全源歌单（local.playlist），其次为云端歌单匹配导入
        if (importPicker && !importing.active) {
          var ip = importPicker;
          sections.push({
            blocks: [
              {
                type: 'stepper',
                activeIndex: 0,
                steps: ip.canLocal
                  ? [
                    { label: '选择目标', status: 'active' },
                    { label: '无损直存', status: 'idle' },
                    { label: '完成导入', status: 'idle' },
                  ]
                  : [
                    { label: '选择目标', status: 'active' },
                    { label: '并发匹配', status: 'idle' },
                    { label: '写入弥音', status: 'idle' },
                  ],
              },
              {
                type: 'compact-header',
                title: '选择导入目标',
                subtitle: '来源「' + ip.sourceName + '」 · 共 ' + ip.tracks.length + ' 首',
                tone: tone(),
                badge: ip.canLocal ? '全源直存' : '一键导入',
                backAction: { label: '返回', action: 'closeImportPicker' },
                primaryAction: { label: '刷新', action: 'refreshImportTargets', loading: ip.loading },
              },
            ],
          });

          if (ip.error) {
            sections.push({ blocks: [{ type: 'notice', tone: 'warning', text: ip.error }] });
          }

          if (ip.canLocal) {
            var localBlocks = [
              {
                type: 'notice',
                tone: 'success',
                text: '推荐无损方案 · 写入弥音「本地全源歌单」会保留波点音源标记与无损音质（登录波点 VIP 可直取 FLAC），避免被酷狗非 VIP 默认收藏降级为 128K。',
              },
              {
                type: 'button-row',
                buttons: [{
                  id: 'bdImpLocFav',
                  label: '一键存入「波点 · 我喜欢」（本地全源无损）',
                  action: 'confirmImportLocalFav',
                  variant: 'primary',
                }],
              },
              {
                type: 'text-input', id: 'bdImpLocalNewName',
                label: '或新建自定义本地全源歌单',
                placeholder: '输入要新建的本地歌单名称…',
                value: ip.newLocalName || ip.newName,
                action: 'confirmImportLocalNew',
                submitLabel: '直存新建',
                clearable: true,
              },
            ];
            if (ip.localPls && ip.localPls.length) {
              var localItems = [];
              for (var lpi = 0; lpi < ip.localPls.length; lpi += 1) {
                var lpl = ip.localPls[lpi];
                localItems.push({
                  id: 'imp-local-' + lpl.listId,
                  title: lpl.name,
                  subtitle: '本地全源歌单 · 已有 ' + lpl.trackCount + ' 首 · 无损自动去重',
                  badge: '本地全源',
                  badgeTone: 'success',
                  action: 'confirmImportLocalExisting',
                  actionLabel: '直存',
                  variant: 'primary',
                  payload: {
                    listId: lpl.listId,
                    name: lpl.name,
                  },
                });
              }
              localBlocks.push({
                type: 'action-list',
                title: '或追加到已有本地全源歌单',
                items: localItems,
              });
            }
            sections.push({ blocks: localBlocks });
          }

          if (ip.canCloud) {
            if (!ip.meluneSignedIn) {
              sections.push({
                blocks: [{
                  type: 'notice',
                  tone: ip.canLocal ? 'info' : 'warning',
                  text: ip.canLocal
                    ? '云端歌单导入需先登录弥音主账号；上方本地全源歌单无需登录即可直接导入。'
                    : '检测到弥音主账号尚未登录，请先在弥音中登录账号后再写入歌单。',
                }],
              });
            } else if (ip.canLocal) {
              sections.push({
                blocks: [{
                  type: 'notice',
                  tone: 'warning',
                  text: '音质提示：写入下方酷狗云端「默认收藏/自建歌单」后，弥音默认会先走酷狗音源播放；若酷狗非 VIP 可能仅 128K。想要波点无损，请优先使用上方「本地全源歌单」，或在弥音「设置 → 音源优先级」把波点音乐拖到首位。',
                }],
              });
            }

            var newBlocks = [
              {
                type: 'text-input', id: 'bdImpNewName',
                label: (ip.canLocal ? '备选方式 · ' : '方式一 · ') + '新建弥音云端歌单（需匹配曲库）',
                placeholder: '输入要新建的云端歌单名称…',
                value: ip.newName,
                action: 'confirmImportNew',
                submitLabel: '新建并导入',
                clearable: true,
              },
              {
                type: 'toggle', id: 'bdImpPriv',
                label: '云端新建为隐私歌单',
                sub: '开启后仅自己可见，关闭则为公开歌单',
                value: Boolean(prefs.importPrivate),
                action: 'togglePref',
                payload: { key: 'importPrivate' },
              },
            ];
            if (ip.favoritePl) {
              newBlocks.push({
                type: 'button-row',
                buttons: [{
                  id: 'bdImpFavBtn',
                  label: '匹配并导入「' + ip.favoritePl.name + '」（酷狗云端收藏）',
                  action: 'confirmImportExisting',
                  payload: {
                    listId: ip.favoritePl.listId,
                    globalCollectionId: ip.favoritePl.globalCollectionId,
                    name: ip.favoritePl.name,
                    isFavorite: true,
                  },
                  variant: ip.canLocal ? 'secondary' : 'primary',
                }],
              });
            }
            sections.push({ blocks: newBlocks });

            var targetActions = [];
            if (ip.favoritePl) {
              targetActions.push({
                id: 'imp-fav-' + ip.favoritePl.listId,
                title: ip.favoritePl.name,
                subtitle: '酷狗云端默认收藏 · 已有 ' + ip.favoritePl.trackCount + ' 首 · 自动去重',
                badge: '云端收藏',
                badgeTone: 'accent',
                action: 'confirmImportExisting',
                actionLabel: '导入',
                variant: ip.canLocal ? 'secondary' : 'primary',
                payload: {
                  listId: ip.favoritePl.listId,
                  globalCollectionId: ip.favoritePl.globalCollectionId,
                  name: ip.favoritePl.name,
                  isFavorite: true,
                },
              });
            }
            for (var ti = 0; ti < ip.customPls.length; ti += 1) {
              var cpl = ip.customPls[ti];
              targetActions.push({
                id: 'imp-pl-' + cpl.listId,
                title: cpl.name,
                subtitle: '云端自建歌单 · 已有 ' + cpl.trackCount + ' 首' + (cpl.isPrivate ? ' · 隐私' : ''),
                badge: cpl.isPrivate ? '隐私' : '云端',
                badgeTone: 'muted',
                action: 'confirmImportExisting',
                actionLabel: '追加',
                variant: 'secondary',
                payload: {
                  listId: cpl.listId,
                  globalCollectionId: cpl.globalCollectionId,
                  name: cpl.name,
                  isFavorite: false,
                },
              });
            }
            if (targetActions.length) {
              sections.push({
                blocks: [{
                  type: 'action-list',
                  title: '追加到云端默认收藏或已有自建歌单（自动跳过已有曲目）',
                  items: targetActions,
                }],
              });
            } else if (!ip.canLocal) {
              sections.push({
                blocks: [{
                  type: 'notice',
                  tone: 'info',
                  text: ip.loading ? '正在读取弥音歌单列表…' : '暂未读取到已有自建歌单，可直接使用上方「新建并导入」。',
                }],
              });
            }
          }
          return { displayMode: 'page', sections: sections };
        }

        if (activeTab === 'browse') {
          if (selectedPl) {
            var sp = selectedPl;
            var impCnt = (sp.allTracks && sp.allTracks.length) ? sp.allTracks.length : sp.tracks.length;
            var hiddenCnt = Math.max(0, (sp.allTracks ? sp.allTracks.length : 0) - sp.tracks.length);
            var shown = sp.tracks.slice(0, sp.displayLimit || PAGE_STEP);
            var subText = sp.loading
              ? '正在读取曲目列表…'
              : (hiddenCnt > 0
                ? ('可播 ' + sp.tracks.length + ' 首 · 已隐藏 ' + hiddenCnt + ' 首受限')
                : (sp.reportedTotal > sp.tracks.length
                  ? ('已加载 ' + sp.tracks.length + '/' + sp.reportedTotal + ' 首 · 点单曲试听')
                  : ('共 ' + sp.tracks.length + ' 首 · 点单曲即刻试听')));

            var dBlocks = [{
              type: 'compact-header', title: sp.name, subtitle: subText,
              coverUrl: sp.coverUrl || (sp.tracks[0] && sp.tracks[0].coverUrl) || '',
              tone: tone(), badge: sp.badge || '波点歌单',
              backAction: { label: '返回', action: 'closePlaylist' },
              primaryAction: { label: '播放全部', action: 'playPlaylistAt', payload: { index: 0 }, loading: sp.loading },
              secondaryAction: { label: '导入弥音', action: 'importCurrent', disabled: sp.loading || !impCnt || importing.active },
            }];

            var btns = [];
            if (sp.kind === 'guess') {
              btns.push({ id: 'bdNextGuess', label: '换一批推荐', action: 'nextGuess', variant: 'secondary' });
            } else if (sp.kind === 'recent') {
              btns.push({ id: 'bdClrRec', label: '清空记录', action: 'clearRecent', variant: 'secondary' });
            } else if (sp.kind === 'playlist' && !sp.isLiked && !sp.isMine && loggedIn) {
              btns.push({ id: 'bdCollect', label: sp.saved ? '取消收藏' : '收藏歌单', action: 'toggleCollect', variant: 'secondary' });
            }
            if (sp.tracks.length > 0 && sp.tracks[0]._bdId) {
              btns.push({ id: 'bdTopCmt', label: '首曲热评', action: 'commentsPlaylistTop', variant: 'secondary' });
            }
            if (btns.length < 2 && sp.kind === 'playlist' && sp.id) {
              btns.push({ id: 'bdCopyLink', label: '复制歌单链接', action: 'copyLink', variant: 'secondary' });
            }
            if (btns.length < 2 && impCnt > 0) {
              btns.push({ id: 'bdCopyTxt', label: '去重复制清单', action: 'copyText', variant: 'secondary' });
            }
            if (btns.length) dBlocks.push({ type: 'button-row', buttons: btns.slice(0, 2) });

            var rowSecAct = (sp.isLiked && loggedIn)
              ? { label: '移除', icon: 'check', action: 'unlikeAt' }
              : (loggedIn ? { label: '红心', icon: 'heart', action: 'likeAt' } : { label: '热评', icon: 'sparkles', action: 'commentsPlaylistAt' });

            dBlocks.push({
              type: 'track-list',
              emptyText: sp.loading
                ? '正在拉取波点曲目…'
                : (sp.allTracks && sp.allTracks.length > 0 && prefs.filterUnavailable
                  ? '当前歌单曲目均受限，可在设置中关闭「隐藏受限歌曲」或直接导入弥音'
                  : '暂无可播放曲目'),
              items: trackItems(shown, 'playPlaylistAt', sp.kind === 'chart', rowSecAct),
            });
            if (!sp.loading && sp.tracks.length > shown.length) {
              dBlocks.push({
                type: 'button-row',
                buttons: [{ id: 'bdMoreTrk', label: '加载更多 (' + shown.length + '/' + sp.tracks.length + ')', action: 'loadMoreTracks', variant: 'secondary' }],
              });
            }
            sections.push({ blocks: dBlocks });
          } else {
            // 1. 顶部液态琉璃/波点翠绿紧凑状态条（自动适配弥音浅/深色主题）
            sections.push({
              blocks: [
                loggedIn
                  ? {
                      type: 'hero-banner', compact: true, tone: tone(),
                      avatarUrl: session.avatar || undefined, title: session.nickname || '波点用户',
                      badge: session.isVip ? session.vipLabel : '已登录',
                      subtitle: userPlaylists.length + ' 个歌单 · ' + (Q_SHORT[prefs.quality] || 'FLAC') + ' · 逐字歌词',
                      primaryAction: { label: '刷新', action: 'refreshAll', loading: loadingPl },
                      secondaryAction: { label: '账号', action: 'switchTab', payload: { value: 'connect' } },
                    }
                  : hasPublic
                    ? {
                        type: 'hero-banner', compact: true, tone: tone(),
                        title: publicProfile.nickname || ('UID ' + publicProfile.uid), badge: '免登录',
                        subtitle: userPlaylists.length + ' 公开歌单 · 单机可短信登录解锁无损',
                        primaryAction: { label: '登录无损', action: 'switchTab', payload: { value: 'connect' } },
                        secondaryAction: { label: '刷新', action: 'refreshAll', loading: loadingPl },
                      }
                    : {
                        type: 'hero-banner', compact: true, tone: tone(),
                        title: '波点音源已就绪', badge: '单机可登',
                        subtitle: '手机号验证码单机登录 · 逐字歌词 · 无损直存',
                        primaryAction: { label: '短信登录', action: 'switchTab', payload: { value: 'connect' } },
                      },
              ],
            });

            if (home.error) sections.push({ blocks: [{ type: 'notice', tone: 'warning', text: home.error }] });

            // 1.5 正在播放波点曲目快捷操作卡（查看官方热评 / 一键波点红心）
            var nowTrk = null;
            try {
              if (ctx.player && typeof ctx.player.getCurrentTrack === 'function') {
                var ct = ctx.player.getCurrentTrack();
                if (ct && (str(ct.id).indexOf('bd:') === 0 || str(ct.sourcePluginId) === 'melune-bodian')) nowTrk = ct;
              }
            } catch (_nt) {}
            if (!nowTrk && recentTracks.length) nowTrk = recentTracks[0];
            if (nowTrk && digits(str(nowTrk._bdId || nowTrk.id).replace(/^bd:/, ''))) {
              var npRid = digits(str(nowTrk._bdId || nowTrk.id).replace(/^bd:/, ''));
              sections.push({
                blocks: [{
                  type: 'action-list',
                  items: [{
                    id: 'bd-now-playing',
                    title: trim(nowTrk.title) || '当前波点曲目',
                    subtitle: (trim(nowTrk.artist) || '波点音乐') + ' · 支持查看热评与收藏红心',
                    icon: 'music',
                    badge: '热评',
                    badgeTone: 'success',
                    action: 'openComments',
                    actionLabel: '热评',
                    payload: { songId: npRid, title: trim(nowTrk.title), artist: trim(nowTrk.artist) },
                    secondaryAction: {
                      label: '红心',
                      action: 'likeTrack',
                      payload: { songId: npRid, title: trim(nowTrk.title) },
                    },
                  }],
                }],
              });
            }

            // 1.8 液态玻璃四格快捷入口
            sections.push({
              blocks: [{
                type: 'tile-grid',
                columns: 2,
                items: [
                  { id: 'qt-daily', label: '每日推荐', subtitle: home.daily.length ? (home.daily.length + ' 首专属') : '今日精选', icon: 'sparkles', tone: 'emerald', action: 'openDaily' },
                  { id: 'qt-guess', label: '猜你想听', subtitle: '私人漫游切歌', icon: 'music', tone: 'teal', action: 'openGuess' },
                  { id: 'qt-album', label: '专辑与歌手', subtitle: '4 维聚合搜索', icon: 'search', tone: 'accent', action: 'quickGoAlbumSearch' },
                  {
                    id: 'qt-auth',
                    label: loggedIn ? '账号与统计' : '单机短信登录',
                    subtitle: loggedIn ? (session.isVip ? session.vipLabel : '听歌排行/凭据') : '解锁 VIP 无损',
                    icon: loggedIn ? 'star' : 'shield',
                    tone: loggedIn ? 'green' : 'warning',
                    action: 'switchTab',
                    payload: { value: 'connect' },
                  },
                ],
              }],
            });

            // 2. 我的歌单 / 公开歌单海报墙
            if (loggedIn || hasPublic) {
              var uPls = home.showAllUserPl ? userPlaylists : userPlaylists.slice(0, 12);
              sections.push({
                blocks: [
                  {
                    type: 'compact-header',
                    title: (loggedIn ? (session.nickname || '我') : (publicProfile.nickname || '公开')) + ' 的歌单',
                    subtitle: loadingPl ? '正在同步歌单…' : ('共 ' + userPlaylists.length + ' 个歌单'),
                    primaryAction: { label: '刷新', action: 'refreshAll', loading: loadingPl },
                    secondaryAction: userPlaylists.length > 12 ? { label: home.showAllUserPl ? '收起' : '全部', action: 'toggleUserPl' } : undefined,
                  },
                  {
                    type: 'media-grid', columns: cols(),
                    emptyText: loadingPl ? '加载中…' : '暂无歌单，可前往「登录」粘贴链接',
                    items: uPls.map(function (pl) {
                      return {
                        id: pl.id, title: pl.name, subtitle: pl.trackCount ? (pl.trackCount + ' 首') : '波点歌单',
                        badge: pl.badge || '歌单', coverUrl: coverUrl(pl.coverUrl, true),
                        placeholderColor: pl.isLiked ? '#e11d48' : '#0d9488',
                        action: 'openPlaylist', payload: { id: pl.rawId, source: pl.source, name: pl.name, isLiked: pl.isLiked, coverUrl: pl.coverUrl },
                      };
                    }),
                  },
                ],
              });
            }

            // 3. 场景电台图形化海报墙（首页直达，设置可开关，默认开启）
            if (prefs.showHomeRadios && (home.radios.length || home.loading)) {
              var rList = home.showAllRadios ? home.radios : home.radios.slice(0, 6);
              sections.push({
                blocks: [
                  {
                    type: 'compact-header', title: '波点场景电台',
                    subtitle: '按场景随心听 · 点击即播或导入弥音',
                    secondaryAction: home.radios.length > 6
                      ? { label: home.showAllRadios ? '收起' : '全部', action: 'toggleRadios' }
                      : undefined,
                  },
                  {
                    type: 'media-grid', columns: cols(),
                    emptyText: home.loading ? '正在加载场景电台…' : '暂无电台',
                    items: rList.map(function (rd, ri) {
                      return {
                        id: 'rad-' + rd.id, title: radioTitle(rd.name), subtitle: '场景随心听', badge: '电台',
                        coverUrl: rd.coverUrl, placeholderColor: RADIO_COLORS[ri % RADIO_COLORS.length],
                        action: 'openRadio', payload: { id: rd.id, name: rd.name, coverUrl: rd.coverUrl },
                      };
                    }),
                  },
                ],
              });
            }

            // 4. 波点官方热榜海报墙
            if (home.charts.length || home.loading) {
              var cList = home.showAllCharts ? home.charts : home.charts.slice(0, 6);
              sections.push({
                blocks: [
                  {
                    type: 'compact-header', title: '波点官方热榜',
                    subtitle: '免登录浏览 · 展开即播或导入弥音',
                    secondaryAction: home.charts.length > 6
                      ? { label: home.showAllCharts ? '收起' : '全部', action: 'toggleCharts' }
                      : (!loggedIn && !hasPublic ? { label: '粘贴链接', action: 'switchTab', payload: { value: 'connect' } } : undefined),
                  },
                  {
                    type: 'media-grid', columns: cols(),
                    emptyText: home.loading ? '正在加载波点热榜…' : '暂无热榜',
                    items: cList.map(function (c) {
                      return {
                        id: c.id, title: c.name, subtitle: c.subtitle, badge: '热榜',
                        coverUrl: coverUrl(c.coverUrl, true), placeholderColor: '#12b76a',
                        action: 'openChart', payload: { id: c.rawId, name: c.name, coverUrl: c.coverUrl },
                      };
                    }),
                  },
                ],
              });
            }

            // 5. 精选与推荐海报墙（日推 + 猜你想听 + 最近播放 + 精选歌单）
            var recTiles = [];
            if (home.daily.length) {
              recTiles.push({
                id: 'tile-daily', title: '每日推荐', subtitle: home.daily.length + ' 首精选', badge: '日推',
                coverUrl: (home.daily[0] && home.daily[0].coverUrl) || '', placeholderColor: '#10b981', action: 'openDaily',
              });
            }
            if (home.guess.length) {
              recTiles.push({
                id: 'tile-guess', title: '猜你想听', subtitle: '私人漫游', badge: '推荐',
                coverUrl: (home.guess[0] && home.guess[0].coverUrl) || '', placeholderColor: '#059669', action: 'openGuess',
              });
            }
            if (recentTracks.length) {
              recTiles.push({
                id: 'tile-recent', title: '最近播放', subtitle: recentTracks.length + ' 首记录', badge: '历史',
                coverUrl: (recentTracks[0] && recentTracks[0].coverUrl) || '', placeholderColor: '#0d9488', action: 'openRecent',
              });
            }
            var featNeed = Math.max(0, 6 - recTiles.length);
            for (var fi = 0; fi < home.featured.length && fi < featNeed; fi += 1) {
              var fp = home.featured[fi];
              recTiles.push({
                id: fp.id, title: fp.name, subtitle: fp.trackCount ? (fp.trackCount + ' 首') : '精选歌单', badge: '精选',
                coverUrl: coverUrl(fp.coverUrl, true), placeholderColor: '#12b76a',
                action: 'openPlaylist', payload: { id: fp.rawId, source: fp.source, name: fp.name, coverUrl: fp.coverUrl },
              });
            }
            if (recTiles.length) {
              sections.push({
                blocks: [
                  {
                    type: 'compact-header', title: '精选与推荐',
                    subtitle: '日推、漫游、最近播放与精选歌单',
                    secondaryAction: { label: '换一批', action: 'nextFeatured', loading: home.loading },
                  },
                  { type: 'media-grid', columns: cols(), items: recTiles },
                ],
              });
            }

            // 6. 探索更多（顶级无边框区块，绝不放进 collapsible，杜绝空白 Bug！）
            if (prefs.showHomeRadios) {
              var expBlocks = [
                {
                  type: 'compact-header', title: '探索更多',
                  subtitle: '分类歌单 · 热门话题 · 音乐日历',
                  secondaryAction: home.exploreMode !== 'off' ? { label: '收起', action: 'setExplore', payload: { value: 'off' } } : undefined,
                },
                {
                  type: 'filter-chips',
                  items: [
                    { id: 'exp-cat', label: '分类歌单', active: home.exploreMode === 'cat', action: 'setExplore', payload: { value: 'cat' } },
                    { id: 'exp-topic', label: '热门话题', active: home.exploreMode === 'topic', action: 'setExplore', payload: { value: 'topic' } },
                    { id: 'exp-cal', label: '音乐日历', active: home.exploreMode === 'calendar', action: 'setExplore', payload: { value: 'calendar' } },
                  ],
                },
              ];
              if (home.exploreMode === 'cat') {
                if (home.cats.length) {
                  expBlocks.push({
                    type: 'filter-chips',
                    items: home.cats.map(function (c) { return { id: 'cat-' + c.id, label: c.name, active: home.activeCatId === c.id, action: 'selectCat', payload: { id: c.id, name: c.name } }; }),
                  });
                }
                expBlocks.push({
                  type: 'media-grid', columns: cols(),
                  emptyText: home.exploreLoading ? '正在加载分类歌单…' : '暂无分类歌单',
                  items: home.catPlaylists.slice(0, 6).map(function (pl) {
                    return {
                      id: pl.id, title: pl.name, subtitle: pl.trackCount ? (pl.trackCount + ' 首') : '分类歌单',
                      badge: home.activeCatName || '分类', coverUrl: coverUrl(pl.coverUrl, true), placeholderColor: '#12b76a',
                      action: 'openPlaylist', payload: { id: pl.rawId, source: pl.source, name: pl.name, coverUrl: pl.coverUrl },
                    };
                  }),
                });
              } else if (home.exploreMode === 'topic') {
                expBlocks.push({
                  type: 'media-grid', columns: cols(),
                  emptyText: home.exploreLoading ? '正在加载热门话题…' : '暂无热门话题',
                  items: home.topics.map(function (tp) {
                    return {
                      id: tp.id, title: tp.name, subtitle: tp.subtitle, badge: '话题',
                      coverUrl: tp.coverUrl, placeholderColor: '#10b981',
                      action: 'openTopic', payload: { id: tp.rawId, name: tp.name, coverUrl: tp.coverUrl },
                    };
                  }),
                });
              } else if (home.exploreMode === 'calendar') {
                expBlocks.push({
                  type: 'media-grid', columns: cols(),
                  emptyText: home.exploreLoading ? '正在加载音乐日历…' : '暂无音乐日历',
                  items: home.calendar.map(function (cl) {
                    return {
                      id: cl.id, title: cl.name, subtitle: cl.subtitle, badge: '日历',
                      coverUrl: cl.coverUrl, placeholderColor: '#059669',
                      action: 'openCalendar', payload: { id: cl.songId, name: cl.name, coverUrl: cl.coverUrl },
                    };
                  }),
                });
              }
              sections.push({ blocks: expBlocks });
            }
          }
        } else if (activeTab === 'search') {
          var kwChips = [], kwSeen = {};
          for (var hi = 0; hi < searchHistory.length; hi += 1) {
            var hk = searchHistory[hi];
            kwSeen[hk] = 1;
            kwChips.push({ id: 'sh-' + hi, label: hk, active: searchQuery === hk, action: 'search', payload: { value: hk } });
          }
          var kwSource = hotKeywords.length ? hotKeywords : HOT_KW;
          for (var ki = 0; ki < kwSource.length && kwChips.length < 12; ki += 1) {
            if (!kwSeen[kwSource[ki]]) {
              kwSeen[kwSource[ki]] = 1;
              kwChips.push({ id: 'kw-' + ki, label: kwSource[ki], active: searchQuery === kwSource[ki], action: 'search', payload: { value: kwSource[ki] } });
            }
          }
          if (searchHistory.length) kwChips.push({ id: 'sh-clr', label: '清空历史', active: false, action: 'clearSearchHist' });

          var searchPh = searchKind === 'playlist'
            ? '搜索波点歌单，点开一键导入弥音…'
            : (searchKind === 'album'
              ? '搜索波点专辑名或歌手…'
              : (searchKind === 'artist'
                ? '搜索波点歌手，直达热门单曲…'
                : '搜索波点歌曲、歌手或专辑…'));

          var sBlocks = [
            {
              type: 'search-bar', id: 'bdSearch',
              placeholder: searchPh,
              value: searchQuery, action: 'search', clearAction: 'clearSearch',
              submitLabel: searching ? '搜索中' : '搜索',
            },
            {
              type: 'segmented', id: 'bdSrchKind', value: searchKind, action: 'setSearchKind', size: 'sm',
              options: [
                { id: 'song', label: '单曲' },
                { id: 'playlist', label: '歌单' },
                { id: 'album', label: '专辑' },
                { id: 'artist', label: '歌手' },
              ],
            },
            { type: 'filter-chips', title: searchHistory.length ? '最近与官方热搜' : (hotKeywords.length ? '波点实时热搜' : '热门搜索'), items: kwChips },
          ];
          if (!searchQuery && !searching) {
            // 未输入搜索词时展示图形化热门推荐墙，告别空荡荡提示框
            var discoverTiles = home.featured.slice(0, 6).map(function (pl) {
              return {
                id: 'srch-' + pl.id, title: pl.name, subtitle: pl.trackCount ? (pl.trackCount + ' 首') : '热门歌单',
                badge: '热推', coverUrl: coverUrl(pl.coverUrl, true), placeholderColor: '#12b76a',
                action: 'openPlaylist', payload: { id: pl.rawId, source: pl.source, name: pl.name, coverUrl: pl.coverUrl },
              };
            });
            if (discoverTiles.length) {
              sBlocks.push({ type: 'compact-header', title: '大家都在听', subtitle: '点开即听或一键导入弥音' });
              sBlocks.push({ type: 'media-grid', columns: cols(), items: discoverTiles });
            }
          } else if (searchKind === 'playlist') {
            sBlocks.push({
              type: 'media-grid', columns: cols(),
              emptyText: searching ? '正在检索波点歌单…' : '未找到匹配歌单',
              items: searchPlaylists.map(function (pl) {
                return {
                  id: pl.id, title: pl.name, subtitle: pl.trackCount ? (pl.trackCount + ' 首') : '波点歌单',
                  badge: '歌单', coverUrl: coverUrl(pl.coverUrl, true), placeholderColor: '#12b76a',
                  action: 'openPlaylist', payload: { id: pl.rawId, source: pl.source, name: pl.name, coverUrl: pl.coverUrl },
                };
              }),
            });
            if (searchPlaylists.length > 0 && searchPlaylists.length < searchTotal && !searching) {
              sBlocks.push({ type: 'button-row', buttons: [{ id: 'bdSrchMore', label: '加载更多', action: 'searchMore', variant: 'secondary' }] });
            }
          } else if (searchKind === 'album') {
            sBlocks.push({
              type: 'media-grid', columns: cols(),
              emptyText: searching ? '正在检索波点专辑…' : '未找到匹配专辑',
              items: searchAlbums.map(function (al) {
                return {
                  id: al.id, title: al.name, subtitle: al.subtitle || '波点专辑',
                  badge: '专辑', coverUrl: coverUrl(al.coverUrl, true), placeholderColor: '#0d9488',
                  action: 'openAlbum', payload: { id: al.rawId, name: al.name, coverUrl: al.coverUrl },
                };
              }),
            });
            if (searchAlbums.length > 0 && searchAlbums.length < searchTotal && !searching) {
              sBlocks.push({ type: 'button-row', buttons: [{ id: 'bdSrchMore', label: '加载更多', action: 'searchMore', variant: 'secondary' }] });
            }
          } else if (searchKind === 'artist') {
            sBlocks.push({
              type: 'media-grid', columns: cols(),
              emptyText: searching ? '正在检索波点歌手…' : '未找到匹配歌手',
              items: searchArtists.map(function (ar) {
                return {
                  id: ar.id, title: ar.name, subtitle: ar.subtitle || '波点歌手',
                  badge: '歌手', coverUrl: coverUrl(ar.coverUrl, true), placeholderColor: '#059669',
                  action: 'openArtist', payload: { id: ar.rawId, name: ar.name, coverUrl: ar.coverUrl },
                };
              }),
            });
            if (searchArtists.length > 0 && searchArtists.length < searchTotal && !searching) {
              sBlocks.push({ type: 'button-row', buttons: [{ id: 'bdSrchMore', label: '加载更多', action: 'searchMore', variant: 'secondary' }] });
            }
          } else {
            sBlocks.push({
              type: 'track-list',
              title: searchResults.length ? ('搜索结果（' + searchResults.length + '）') : undefined,
              emptyText: searching ? '正在检索波点曲库…' : '未找到匹配曲目',
              items: trackItems(searchResults, 'playSearchAt', false, { label: '热评', icon: 'sparkles', action: 'commentsSearchAt' }),
            });
            if (searchResults.length > 0 && searchResults.length < searchTotal && !searching) {
              sBlocks.push({ type: 'button-row', buttons: [{ id: 'bdSrchMore', label: '加载更多', action: 'searchMore', variant: 'secondary' }] });
            }
          }
          sections.push({ blocks: sBlocks });
        } else if (activeTab === 'connect') {
          if (loggedIn) {
            var vSub = session.isVip ? (session.vipLabel + (session.vipExpireText ? (' · 至 ' + session.vipExpireText) : ' · 已激活')) : '普通账号 · 免费无损直连';
            sections.push({
              blocks: [
                {
                  type: 'hero-banner', tone: tone(), avatarUrl: session.avatar || undefined,
                  title: session.nickname || '波点用户', subtitle: 'UID ' + session.uid + ' · ' + vSub,
                  badge: session.isVip ? session.vipLabel : '已登录',
                  primaryAction: { label: '查看歌单', action: 'switchTab', payload: { value: 'browse' } },
                  secondaryAction: { label: '退出登录', action: 'logout' },
                },
                {
                  type: 'kv-grid',
                  columns: 3,
                  items: [
                    { label: '账号权益', value: session.isVip ? session.vipLabel : '普通账号', accent: Boolean(session.isVip) },
                    { label: '首选音质', value: Q_SHORT[prefs.quality] || 'FLAC', accent: true },
                    { label: '同步歌单', value: String(userPlaylists.length) + ' 个' },
                  ],
                },
                {
                  type: 'button-row',
                  buttons: [
                    { id: 'bdRefAcc', label: '刷新并续期', action: 'refreshAccount', variant: 'secondary' },
                    { id: 'bdCopyCred', label: '复制凭据', action: 'copyCred', variant: 'secondary' },
                  ],
                },
              ],
            });
          } else {
            sections.push({
              blocks: [{
                type: 'hero-banner', compact: true, tone: tone(),
                title: '连接波点账号与歌单', badge: '单机可用',
                subtitle: '单台手机直接用手机号验证码登录，立刻解锁 VIP 2000k FLAC 无损与个人歌单',
              }],
            });

            var smsSent = sms.sentAt > 0;
            var smsBlocks = [
              {
                type: 'steps',
                title: '推荐 · 手机号验证码一键登录（无需第二台手机）',
                items: [
                  {
                    label: '输入波点绑定的 11 位手机号并发送验证码',
                    detail: smsSent ? ('已发送至 ' + sms.mobile.slice(0, 3) + '****' + sms.mobile.slice(-4)) : '走波点官方短信登录接口，登录态自动续期',
                    status: smsSent ? 'done' : (sms.sending ? 'active' : 'pending'),
                  },
                  {
                    label: '输入短信收到的验证码完成登录',
                    detail: '登录后自动清理旧游客缓存，立即生效 VIP 无损音质',
                    status: sms.loggingIn ? 'active' : (smsSent ? 'active' : 'pending'),
                  },
                ],
              },
            ];
            if (sms.error) smsBlocks.push({ type: 'notice', tone: 'error', text: sms.error });
            else if (sms.status) smsBlocks.push({ type: 'notice', tone: smsSent ? 'success' : 'info', text: sms.status });
            smsBlocks.push(
              {
                type: 'text-input', id: 'bdSmsPhone',
                label: '① 手机号',
                placeholder: '输入 11 位手机号，点击右侧发送验证码',
                value: sms.mobile,
                action: 'sendSms',
                submitLabel: sms.sending ? '发送中' : '发验证码',
                clearable: true,
              },
              {
                type: 'text-input', id: 'bdSmsCode',
                label: '② 短信验证码（也可一次输入「手机号 验证码」）',
                placeholder: '输入 6 位短信验证码',
                value: sms.code,
                action: 'loginSms',
                submitLabel: sms.loggingIn ? '登录中' : '验证登录',
                clearable: true,
              }
            );
            sections.push({ blocks: smsBlocks });
          }

          var lBlocks = [{
            type: 'text-input', id: 'bdLinkIn', label: '粘贴波点/酷我歌单、专辑、歌手链接或 UID（免登录直读）',
            placeholder: '支持歌单/专辑/歌手分享链接、ID 或用户 UID', value: linkInput,
            action: 'openLink', submitLabel: parsingLink ? '解析中' : '立即读取', clearable: true,
          }];
          if (hasPublic) {
            lBlocks.push({
              type: 'button-row',
              buttons: [
                { id: 'bdGoPub', label: '查看公开歌单', action: 'viewPublic', variant: 'primary' },
                { id: 'bdClrPub', label: '解绑 UID', action: 'clearPublic', variant: 'secondary' },
              ],
            });
          }
          sections.push({ blocks: lBlocks });

          if (loggedIn) {
            // 听歌统计大数字卡 + 常听 TOP（移出 collapsible，完整恢复图形化统计卡片！）
            if (stats.loaded) {
              sections.push({
                blocks: [
                  {
                    type: 'hero-stat', label: '波点累计听歌', value: String(stats.playCnt), unit: '首',
                    sub: '累计听歌 ' + fmtHours(stats.playSec) + (stats.monthDesc ? (' · ' + stats.monthDesc) : ''),
                    badge: '官方统计',
                  },
                ],
              });
              if (stats.topTracks.length) {
                var shownTop = stats.showAllTop ? stats.topTracks.slice(0, 20) : stats.topTracks.slice(0, 5);
                var topBlocks = [
                  {
                    type: 'compact-header', title: '常听排行 TOP ' + Math.min(20, stats.topTracks.length),
                    subtitle: '你的波点高频单曲 · 支持导入弥音',
                    primaryAction: { label: '播放全部', action: 'playStatsTop' },
                    secondaryAction: { label: '导入弥音', action: 'importStatsTop' },
                  },
                  { type: 'track-list', items: trackItems(shownTop, 'playStatsTopAt', true, null) },
                ];
                if (stats.topTracks.length > 5) {
                  topBlocks.push({
                    type: 'button-row',
                    buttons: [{ id: 'bdTogTop', label: stats.showAllTop ? '收起排行' : ('展开全部 (' + Math.min(20, stats.topTracks.length) + ' 首)'), action: 'toggleStatsTop', variant: 'secondary' }],
                  });
                }
                sections.push({ blocks: topBlocks });
              }
            } else {
              sections.push({
                blocks: [{
                  type: 'button-row',
                  buttons: [{ id: 'bdLdStats', label: stats.loading ? '正在加载听歌统计…' : '查看听歌统计与常听 TOP', action: 'loadStats', variant: 'secondary', loading: stats.loading }],
                }],
              });
            }

            // collapsible 内仅放 text-input（宿主原生支持）
            sections.push({
              blocks: [{
                type: 'collapsible', id: 'bdNewPlFold', title: '新建波点歌单', badge: '歌单管理', defaultOpen: false,
                blocks: [{
                  type: 'text-input', id: 'bdNewPlIn', label: '新歌单名称', placeholder: '输入要创建的波点歌单名…',
                  value: newPlName, action: 'createBodianPl', submitLabel: '创建', clearable: true,
                }],
              }],
            });
          } else {
            if (qr.error) sections.push({ blocks: [{ type: 'notice', tone: 'error', text: qr.error }] });
            sections.push({
              blocks: [
                {
                  type: 'collapsible', id: 'bdQrFold', title: '波点 App 扫码登录（双设备 / 电脑端）', badge: '备选',
                  defaultOpen: Boolean(qr.active || qr.url),
                  blocks: qr.url
                    ? [
                        {
                          type: 'qr-card', id: 'bdQrCard', value: qr.url, title: '波点音乐 App 扫码',
                          statusText: qr.status || '请使用波点音乐 App 扫一扫',
                          subtitle: '提示：弥音插件沙箱无法直接写入相册或拉起外部 App；单台手机请优先使用上方「手机号验证码登录」，或截图本页后在波点 App 相册扫码。',
                          actionLabel: '刷新二维码', action: 'startQr',
                        },
                        {
                          type: 'button-row',
                          buttons: [
                            { id: 'bdCopyQr', label: '复制二维码链接', action: 'copyQrUrl', variant: 'secondary' },
                            { id: 'bdCancelQr', label: '取消扫码', action: 'cancelQr', variant: 'secondary' },
                          ],
                        },
                      ]
                    : [
                        { type: 'notice', tone: 'info', text: '仅有一台手机时，推荐直接使用上方「手机号验证码一键登录」；若身边有另一台手机或电脑，可点下方生成扫码登录。' },
                        { type: 'button-row', buttons: [{ id: 'bdGenQr', label: '生成登录二维码', action: 'startQr', variant: 'secondary' }] },
                      ],
                },
                {
                  type: 'collapsible', id: 'bdCredFold', title: '跨端凭据快速登录', badge: '多端同步',
                  blocks: [{
                    type: 'text-input', id: 'bdCredIn', label: '凭据 JSON 或 uid:token',
                    placeholder: '{"uid":"123456","token":"xxx"}', value: tokenInput,
                    action: 'loginCred', submitLabel: '验证登录', clearable: true,
                  }],
                },
              ],
            });
          }
        } else {
          // 设置页：顶部运行指标 kv-grid + 开关 + filter-chips
          sections.push({
            blocks: [
              {
                type: 'kv-grid',
                title: '波点音源运行状态',
                columns: 3,
                items: [
                  { label: '宿主引擎', value: IS_V3_NATIVE ? 'v3 原生' : 'v2 兼容', accent: IS_V3_NATIVE },
                  { label: '账号状态', value: loggedIn ? (session.isVip ? session.vipLabel : '已登录') : '未登录', accent: loggedIn },
                  { label: '直链缓存', value: audioUrlCacheKeys.length + ' 首' },
                ],
              },
              { type: 'toggle', id: 'tgHomeRad', label: '在首页显示场景电台与探索', sub: '开启后在首页直接展示电台海报墙与分类/话题/日历', value: Boolean(prefs.showHomeRadios), action: 'togglePref', payload: { key: 'showHomeRadios' } },
              { type: 'toggle', id: 'tgRes', label: '作为弥音解灰 / 换源通道', sub: '灰歌或换源面板可自动检索并锁定波点曲库', value: Boolean(prefs.enableAudioResolver), action: 'togglePref', payload: { key: 'enableAudioResolver' } },
              { type: 'toggle', id: 'tgSrch', label: '接入弥音全局搜索栏', sub: '在 App 主搜索界面直接检索波点曲库', value: Boolean(prefs.enableGlobalSearch), action: 'togglePref', payload: { key: 'enableGlobalSearch' } },
              { type: 'toggle', id: 'tgFlt', label: '自动隐藏受限 / 无版权歌曲', sub: '播单过滤受限曲目（导入弥音仍保留全量）', value: Boolean(prefs.filterUnavailable), action: 'togglePref', payload: { key: 'filterUnavailable' } },
              {
                type: 'filter-chips', title: '界面风格（自动适配弥音深浅模式）',
                items: TONE_OPTS.map(function (t) { return { id: 't-' + t.id, label: t.label, active: tone() === t.id, action: 'setTone', payload: { value: t.id } }; }),
              },
              {
                type: 'filter-chips', title: '首选波点播流音质',
                items: Q_OPTS.map(function (q) { return { id: 'q-' + q.id, label: q.label, active: prefs.quality === q.id, action: 'setQuality', payload: { value: q.id } }; }),
              },
              {
                type: 'filter-chips', title: '海报墙列数',
                items: [
                  { id: 'c3', label: '3 列海报墙', active: cols() === 3, action: 'setCols', payload: { value: 3 } },
                  { id: 'c2', label: '2 列大图', active: cols() === 2, action: 'setCols', payload: { value: 2 } },
                ],
              },
              {
                type: 'collapsible', id: 'bdAdvFold', title: '连接诊断、导入与缓存维护', summary: 'v' + VERSION, defaultOpen: false,
                blocks: (diagState.lastText ? [{ type: 'notice', tone: diagState.lastTone, text: diagState.lastText }] : []).concat([
                  { type: 'toggle', id: 'tgPriv', label: '导入弥音时创建为隐私歌单', sub: '开启后一键导入的新歌单仅自己可见', value: Boolean(prefs.importPrivate), action: 'togglePref', payload: { key: 'importPrivate' } },
                  {
                    type: 'button-row',
                    buttons: [
                      { id: 'bdRunDiag', label: diagState.testing ? '诊断中…' : '连接诊断', action: 'runDiag', variant: 'primary' },
                      { id: 'bdRefCov', label: '刷新封面', action: 'refreshCovers', variant: 'secondary' },
                    ],
                  },
                  {
                    type: 'button-row',
                    buttons: [
                      { id: 'bdResDev', label: '刷新指纹', action: 'resetDev', variant: 'secondary' },
                      { id: 'bdClrPin', label: '清空换源锁定', action: 'clearPins', variant: 'secondary' },
                    ],
                  },
                  {
                    type: 'button-row',
                    buttons: [
                      { id: 'bdClrCch', label: '清理全部缓存', action: 'clearCache', variant: 'danger' },
                    ],
                  },
                  { type: 'notice', tone: 'info', text: '小贴士：v3.1.0 新增单机「手机号 + 短信验证码」登录与会话自动续期、120Hz 逐字 KRC 歌词、本地全源歌单无损音质标注与重启 freeSign 恢复（告别 128K 降级）、专辑/歌手 4 维搜索、官方热词与歌曲热评。若在云端「我喜欢」听歌仍显示 128K，请使用本地全源歌单或在弥音音源优先级中置顶波点音乐。当前版本 v' + VERSION + '。' },
                ]),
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
            importPicker = null;
            commentsView.open = false;
            activeTab = str(p.value || p.tab);
            if (activeTab !== 'connect') stopQr(true);
            if (activeTab === 'browse' && !home.loaded) void loadHome(false);
            if (activeTab === 'search' && !hotKeywords.length) void fetchHotKeywords();
            if (activeTab === 'connect' && session && !stats.loaded) void loadUserStats(false);
            refresh(); return;
          }
          if (action === 'closeComments') { commentsView.open = false; refresh(); return; }
          if (action === 'switchCommentSort' && commentsView.open && commentsView.songId) {
            await openCommentsFor(commentsView.songId, commentsView.title, commentsView.artist, str(p.value || commentsView.sort));
            return;
          }
          if (action === 'copyComment' && p.text && ctx.ui && ctx.ui.copy) {
            await ctx.ui.copy(str(p.text)); haptic('success'); toast('已复制波点乐评'); return;
          }
          if (action === 'openComments' && p.songId) {
            await openCommentsFor(p.songId, p.title, p.artist, 'hot'); return;
          }
          if (action === 'commentsPlaylistTop' && selectedPl && selectedPl.tracks && selectedPl.tracks.length) {
            var ft = selectedPl.tracks[0];
            await openCommentsFor(ft._bdId || ft.id, ft.title, ft.artist, 'hot'); return;
          }
          if (action === 'commentsPlaylistAt' && selectedPl && selectedPl.tracks) {
            var ctRow = selectedPl.tracks[Number(p.index || 0)];
            if (ctRow) await openCommentsFor(ctRow._bdId || ctRow.id, ctRow.title, ctRow.artist, 'hot');
            return;
          }
          if (action === 'commentsSearchAt' && searchResults.length) {
            var csRow = searchResults[Number(p.index || 0)];
            if (csRow) await openCommentsFor(csRow._bdId || csRow.id, csRow.title, csRow.artist, 'hot');
            return;
          }
          if (action === 'likeTrack' && p.songId) {
            await likeBodianTrack(p.songId, p.title); return;
          }
          if (action === 'likeAt' && selectedPl && selectedPl.tracks) {
            var ltRow = selectedPl.tracks[Number(p.index || 0)];
            if (ltRow) await likeBodianTrack(ltRow._bdId || ltRow.id, ltRow.title);
            return;
          }
          if (action === 'quickGoAlbumSearch') {
            importPicker = null; commentsView.open = false;
            searchKind = 'album'; activeTab = 'search';
            if (!hotKeywords.length) void fetchHotKeywords();
            refresh(); return;
          }
          if (action === 'closeImportPicker') { importPicker = null; refresh(); return; }
          if (action === 'refreshImportTargets' && importPicker) {
            await openImportPicker(importPicker.sourceName, importPicker.tracks, true); return;
          }
          if (action === 'confirmImportLocalFav' && importPicker) {
            var ipFavTracks = importPicker.tracks;
            await quickImportLocalFav(ipFavTracks);
            return;
          }
          if (action === 'confirmImportLocalNew' && importPicker) {
            var ipLocNew = importPicker;
            var customLocNm = trim(p.value) || trim(ipLocNew.newLocalName) || ipLocNew.sourceName;
            await importToLocalMelune(ipLocNew.sourceName, ipLocNew.tracks, {
              mode: 'new', customName: customLocNm, allLocal: ipLocNew.localPls,
            });
            return;
          }
          if (action === 'confirmImportLocalExisting' && importPicker && p.listId) {
            var ipLocEx = importPicker;
            await importToLocalMelune(ipLocEx.sourceName, ipLocEx.tracks, {
              mode: 'existing',
              listId: str(p.listId),
              name: trim(p.name) || '本地全源歌单',
              allLocal: ipLocEx.localPls,
            });
            return;
          }
          if (action === 'confirmImportNew' && importPicker) {
            var ipNew = importPicker;
            var customNm = trim(p.value) || trim(ipNew.newName) || ipNew.sourceName;
            await importToMelune(ipNew.sourceName, ipNew.tracks, {
              mode: 'new', customName: customNm, allMelune: ipNew.allMelune,
            });
            return;
          }
          if (action === 'confirmImportExisting' && importPicker && p.listId) {
            var ipEx = importPicker;
            await importToMelune(ipEx.sourceName, ipEx.tracks, {
              mode: 'existing',
              listId: str(p.listId),
              globalCollectionId: str(p.globalCollectionId),
              name: trim(p.name) || '目标歌单',
              isFavorite: Boolean(p.isFavorite),
            });
            return;
          }
          if (action === 'refreshAll') {
            importPicker = null;
            commentsView.open = false;
            selectedPl = null;
            if ((session && session.uid) || publicProfile.uid) await loadUserPlaylists();
            await loadHome(true); return;
          }
          if (action === 'toggleUserPl') { home.showAllUserPl = !home.showAllUserPl; refresh(); return; }
          if (action === 'toggleCharts') { home.showAllCharts = !home.showAllCharts; refresh(); return; }
          if (action === 'toggleRadios') { home.showAllRadios = !home.showAllRadios; refresh(); return; }
          if (action === 'nextFeatured') { await loadNextFeatured(); return; }
          if (action === 'setExplore') { await setExploreMode(str(p.value || 'off')); return; }
          if (action === 'selectCat' && p.id) {
            home.exploreMode = 'cat'; home.activeCatId = str(p.id); home.activeCatName = str(p.name);
            home.exploreLoading = true; refresh();
            var cd = await apiGet('service/category/' + p.id + '/playlist', { pn: 1, rn: 12 }).catch(function () { return null; });
            home.catPlaylists = ((cd && cd.playLists) || []).map(function (w) { return toPlCard(w, SRC_OTHERS, home.activeCatName || '分类'); });
            home.exploreLoading = false; refresh(); return;
          }

          if (action === 'openPlaylist' && p.id) { await openDetail('playlist', p.id, { source: p.source, name: p.name, isLiked: p.isLiked, coverUrl: p.coverUrl }); return; }
          if (action === 'openAlbum' && p.id) { await openDetail('album', p.id, { name: p.name || '波点专辑', badge: '波点专辑', coverUrl: p.coverUrl }); return; }
          if (action === 'openArtist' && p.id) { await openDetail('artist', p.id, { name: p.name || '波点歌手', badge: '波点歌手', coverUrl: p.coverUrl }); return; }
          if (action === 'openChart' && p.id) { await openDetail('chart', p.id, { name: p.name, badge: '波点热榜', coverUrl: p.coverUrl }); return; }
          if (action === 'openRadio' && p.id) { await openDetail('radio', p.id, { name: radioTitle(p.name), badge: '场景电台', coverUrl: p.coverUrl }); return; }
          if (action === 'openTopic' && p.id) { await openDetail('topic', p.id, { name: p.name || '热门话题', badge: '话题', coverUrl: p.coverUrl }); return; }
          if (action === 'openCalendar' && p.id) { await openDetail('calendar', p.id, { name: p.name || '音乐日历', badge: '音乐日历', coverUrl: p.coverUrl }); return; }
          if (action === 'openDaily') { await openDetail('daily', 'daily', { name: '波点 · 每日推荐', badge: '每日推荐' }); return; }
          if (action === 'openGuess') { await openDetail('guess', 'guess', { name: '波点 · 猜你想听', badge: '私人推荐' }); return; }
          if (action === 'openRecent') { await openDetail('recent', 'recent', { name: '波点 · 最近播放', badge: '最近播放' }); return; }
          if (action === 'clearRecent') {
            recentTracks = []; await ctx.storage.remove(K_RECENT);
            if (selectedPl && selectedPl.kind === 'recent') { selectedPl.tracks = []; selectedPl.allTracks = []; selectedPl.reportedTotal = 0; }
            toast('已清空最近播放'); refresh(); return;
          }
          if (action === 'nextGuess') {
            home.guessPage += 1;
            home.guess = await loadGuessBatch(home.guessPage).catch(function () { return home.guess; });
            if (selectedPl && selectedPl.kind === 'guess') await openDetail('guess', 'guess', { name: '波点 · 猜你想听', badge: '私人推荐' });
            else refresh();
            return;
          }
          if (action === 'closePlaylist') { detailSeq += 1; importPicker = null; selectedPl = null; refresh(); return; }
          if (action === 'loadMoreTracks' && selectedPl) { selectedPl.displayLimit = (selectedPl.displayLimit || PAGE_STEP) + PAGE_STEP; refresh(); return; }
          if (action === 'playPlaylistAt' && selectedPl) { await playTracks(selectedPl.tracks, Number(p.index || 0)); return; }
          if (action === 'unlikeAt' && selectedPl && selectedPl.isLiked && session) {
            var idxU = Number(p.index), targetU = selectedPl.tracks[idxU], pidU = likedPlaylistId || selectedPl.id;
            if (targetU && targetU._bdId && pidU) {
              await apiPost('service/playlist/music/delete', { playListId: Number(pidU), musicIdList: [Number(targetU._bdId)] }, { signed: true });
              selectedPl.tracks.splice(idxU, 1);
              selectedPl.allTracks = selectedPl.allTracks.filter(function (x) { return x._bdId !== targetU._bdId; });
              if (selectedPl.reportedTotal > 0) selectedPl.reportedTotal = Math.max(selectedPl.allTracks.length, selectedPl.reportedTotal - 1);
              for (var li = 0; li < userPlaylists.length; li += 1) {
                if (userPlaylists[li].isLiked && userPlaylists[li].trackCount > 0) userPlaylists[li].trackCount -= 1;
              }
              toast('已从我喜欢的音乐移除'); refresh();
            }
            return;
          }
          if (action === 'importCurrent' && selectedPl) {
            await openImportPicker(selectedPl.name, (selectedPl.allTracks && selectedPl.allTracks.length) ? selectedPl.allTracks : selectedPl.tracks, false);
            return;
          }
          if (action === 'toggleCollect' && selectedPl && selectedPl.kind === 'playlist' && !selectedPl.isLiked) {
            if (!session) { toast('请先登录波点账号'); return; }
            var ns = !selectedPl.saved;
            await apiPost('service/collect', { source: Number(selectedPl.source || SRC_OTHERS), sourceId: [Number(selectedPl.id)], op: ns ? 1 : 2, uid: Number(session.uid), token: session.token }, { signed: true });
            selectedPl.saved = ns;
            if (ns) savedIdSet[selectedPl.id] = 1; else delete savedIdSet[selectedPl.id];
            toast(ns ? '已收藏到波点歌单' : '已取消收藏'); refresh(); void loadUserPlaylists(); return;
          }
          if (action === 'copyLink' && selectedPl && selectedPl.id && ctx.ui && ctx.ui.copy) {
            await ctx.ui.copy('https://www.kuwo.cn/playlist_detail/' + encodeURIComponent(selectedPl.id));
            haptic('success'); toast('已复制波点歌单链接'); return;
          }
          if (action === 'copyText' && selectedPl && ctx.ui && ctx.ui.copy) {
            var src = (selectedPl.allTracks && selectedPl.allTracks.length) ? selectedPl.allTracks : selectedPl.tracks;
            var lines = formatCopyLines(src);
            if (lines.length) { await ctx.ui.copy(lines.join('\n')); haptic('success'); toast('已去重复制 ' + lines.length + ' 首曲目'); }
            return;
          }

          if (action === 'openImported' && lastImport && lastImport.listId && ctx.ui && ctx.ui.openPlaylist) { ctx.ui.openPlaylist(lastImport.listId); return; }
          if (action === 'copyMissed' && lastImport && lastImport.missed.length && ctx.ui && ctx.ui.copy) {
            var ml = formatCopyLines(lastImport.missed);
            await ctx.ui.copy(ml.join('\n')); haptic('success'); toast('已复制 ' + ml.length + ' 首未匹配曲目'); return;
          }
          if (action === 'dismissImport') { lastImport = null; refresh(); return; }

          if (action === 'setSearchKind' && p.value) {
            var sk = str(p.value);
            searchKind = (sk === 'playlist' || sk === 'album' || sk === 'artist') ? sk : 'song';
            if (searchQuery) await runSearch(searchQuery, 1);
            else refresh();
            return;
          }
          if (action === 'search') { await runSearch(p.value, 1); return; }
          if (action === 'searchMore') { await runSearch(searchQuery, searchPage + 1); return; }
          if (action === 'clearSearch') { searchQuery = ''; searchResults = []; searchPlaylists = []; searchAlbums = []; searchArtists = []; searchTotal = 0; searchPage = 1; refresh(); return; }
          if (action === 'clearSearchHist') { searchHistory = []; await ctx.storage.remove(K_SHIST); toast('已清空搜索历史'); refresh(); return; }
          if (action === 'playSearchAt' && searchResults.length) { await playTracks(searchResults, Number(p.index || 0)); return; }

          if (action === 'sendSms') { await sendBodianSms(p.value); return; }
          if (action === 'loginSms') { await submitBodianSmsLogin(p.value); return; }
          if (action === 'copyQrUrl' && qr.url && ctx.ui && ctx.ui.copy) {
            await ctx.ui.copy(qr.url); haptic('success'); toast('已复制登录二维码链接'); return;
          }
          if (action === 'openLink') { linkInput = trim(p.value); await submitPublicLink(linkInput); return; }
          if (action === 'viewPublic') { selectedPl = null; activeTab = 'browse'; await loadUserPlaylists(publicProfile.uid); return; }
          if (action === 'clearPublic') {
            await savePublic(null);
            if (!session) { clearAccountData(); selectedPl = null; }
            toast('已解绑免登录 UID'); refresh(); return;
          }
          if (action === 'loadStats') { await loadUserStats(true); return; }
          if (action === 'toggleStatsTop') { stats.showAllTop = !stats.showAllTop; refresh(); return; }
          if (action === 'playStatsTop' && stats.topTracks.length) { await playTracks(stats.topTracks, 0); return; }
          if (action === 'playStatsTopAt' && stats.topTracks.length) { await playTracks(stats.topTracks, Number(p.index || 0)); return; }
          if (action === 'importStatsTop' && stats.topTracks.length) { await openImportPicker('波点 · 常听排行', stats.topTracks, false); return; }
          if (action === 'createBodianPl') {
            if (!session) { toast('请先登录波点账号'); return; }
            var plTitle = trim(p.value);
            if (!plTitle) { toast('歌单名不能为空'); return; }
            await apiPost('service/playlist', { name: plTitle, private: false }, { signed: true });
            newPlName = ''; haptic('success'); toast('已创建波点歌单「' + plTitle + '」');
            await loadUserPlaylists(); return;
          }
          if (action === 'startQr') { await startQrLogin(); return; }
          if (action === 'cancelQr') { stopQr(true); refresh(); return; }
          if (action === 'loginCred') { tokenInput = str(p.value); await loginByCredential(tokenInput); return; }
          if (action === 'refreshAccount' && session) {
            await renewSessionToken(true);
            var pr = await loadProfile(session.uid, true);
            if (!session) { toast('波点登录已失效，请重新登录'); refresh(); return; }
            await saveSession(Object.assign({}, session, {
              nickname: pr.nickname || session.nickname, avatar: pr.avatar || session.avatar,
              isVip: pr.isVip || session.isVip, vipLabel: pr.isVip ? pr.vipLabel : session.vipLabel,
              vipExpireText: pr.vipExpireText || session.vipExpireText,
            }));
            clearAudioAndLyricCaches();
            void loadUserStats(true);
            toast('账号状态与会话已刷新：' + session.vipLabel); refresh(); return;
          }
          if (action === 'copyCred' && session && ctx.ui && ctx.ui.copy) {
            await ctx.ui.copy(JSON.stringify({ uid: session.uid, token: session.token, devid: deviceId }));
            haptic('success'); toast('已复制多端凭据 JSON'); return;
          }
          if (action === 'logout') {
            stopQr(true); await saveSession(null); clearAccountData(); clearAudioAndLyricCaches(); selectedPl = null;
            if (publicProfile.uid) void loadUserPlaylists(publicProfile.uid);
            toast('已退出波点登录并重置音源缓存'); refresh(); return;
          }

          if (action === 'togglePref' && p.key) {
            prefs[p.key] = p.value !== undefined ? Boolean(p.value) : !prefs[p.key];
            if (p.key === 'filterUnavailable' && selectedPl && Array.isArray(selectedPl.allTracks)) {
              selectedPl.tracks = selectedPl.kind === 'recent' ? selectedPl.allTracks.slice() : filterPlayable(selectedPl.allTracks);
            }
            await savePrefs(); refresh(); return;
          }
          if (action === 'setTone' && p.value) {
            var tv = str(p.value);
            prefs.themeTone = (tv === 'emerald' || tv === 'accent') ? tv : 'teal';
            await savePrefs();
            toast('界面风格：' + (prefs.themeTone === 'emerald' ? '波点翠绿' : (prefs.themeTone === 'accent' ? '跟随弥音' : '液态琉璃')));
            refresh(); return;
          }
          if (action === 'setQuality' && p.value) {
            prefs.quality = str(p.value);
            clearAudioAndLyricCaches();
            await savePrefs();
            toast('首选音质已切为 ' + (Q_LABEL[prefs.quality] || prefs.quality) + '（已刷新音源缓存）');
            refresh(); return;
          }
          if (action === 'setCols') { prefs.gridColumns = Number(p.value) === 2 ? 2 : 3; await savePrefs(); refresh(); return; }
          if (action === 'refreshCovers') { coverNonce += 1; toast('已刷新封面缓存'); refresh(); return; }
          if (action === 'runDiag') { await runConnectionDiag(); return; }
          if (action === 'resetDev') {
            stopQr(true); deviceId = randHex(32); clearAudioAndLyricCaches();
            await ctx.storage.set(K_DEVID, deviceId); toast('已刷新设备指纹并重置音源缓存'); refresh(); return;
          }
          if (action === 'clearPins') { pinnedMap = {}; clearAudioAndLyricCaches(); await ctx.storage.set(K_PINNED, pinnedMap); toast('已清空换源锁定与音源缓存'); refresh(); return; }
          if (action === 'clearCache') {
            home.loaded = false; home.radiosLoaded = false; home.topicsLoaded = false; home.calendarLoaded = false;
            home.catPlaylists = []; coverNonce += 1; lastImport = null; clearAudioAndLyricCaches();
            diagState = { testing: false, lastText: '', lastTone: 'info' };
            toast('已清理全部本地、音源与歌词缓存'); refresh(); void loadHome(true);
          }
        } catch (err) {
          var em = (err && err.message) ? err.message : String(err);
          ctx.log('error', em); toast(em); refresh();
        }
      },
    });

    if (typeof ctx.registerSourceWorkspaceProvider === 'function') {
      ctx.registerSourceWorkspaceProvider({
        listWorkspaces: function () {
          return [{
            id: 'bodian',
            label: '波点音乐',
            shortLabel: '波点',
            badge: 'BD',
            accentColor: '#12b76a',
            icon: 'qqmusic',
          }];
        },
        getHomeFeed: async function (_wsId, opts) {
          var force = Boolean(opts && opts.force);
          await loadHome(force);
          var shelves = [];
          if (home.featured && home.featured.length) {
            shelves.push({
              id: 'bd-featured',
              title: '波点精选歌单',
              layout: 'grid',
              items: home.featured.slice(0, 9).map(function (pl) {
                return {
                  id: pl.id, title: pl.name, subtitle: pl.trackCount ? (pl.trackCount + ' 首') : '精选',
                  coverUrl: pl.coverUrl || '', badge: pl.badge || '精选',
                  placeholderColor: '#0d9488', action: 'openPlaylist',
                  payload: { rawId: pl.rawId, source: pl.source, name: pl.name, coverUrl: pl.coverUrl || '' },
                };
              }),
            });
          }
          if (home.charts && home.charts.length) {
            shelves.push({
              id: 'bd-charts',
              title: '波点榜单',
              layout: 'row',
              items: home.charts.slice(0, 8).map(function (pl) {
                return {
                  id: pl.id, title: pl.name, subtitle: pl.trackCount ? (pl.trackCount + ' 首') : '榜单',
                  coverUrl: pl.coverUrl || '', badge: '榜单',
                  placeholderColor: '#059669', action: 'openPlaylist',
                  payload: { rawId: pl.rawId, source: pl.source, name: pl.name, coverUrl: pl.coverUrl || '' },
                };
              }),
            });
          }
          if (home.radios && home.radios.length) {
            shelves.push({
              id: 'bd-radios',
              title: '场景电台',
              layout: 'row',
              items: home.radios.slice(0, 8).map(function (rd, idx) {
                return {
                  id: 'rd-' + rd.id, title: rd.name, subtitle: '场景电台',
                  coverUrl: rd.coverUrl || '', badge: '电台',
                  placeholderColor: RADIO_COLORS[idx % RADIO_COLORS.length], action: 'openRadio',
                  payload: { id: rd.id, name: rd.name },
                };
              }),
            });
          }
          var feedTracks = (home.daily && home.daily.length) ? home.daily.slice(0, 12) : (home.guess || []).slice(0, 12);
          return {
            title: '波点音乐',
            subtitle: session ? ('已登录 · ' + session.vipLabel) : '免登录直连官方接口',
            accentColor: '#12b76a',
            shelves: shelves,
            tracks: feedTracks,
            tracksTitle: (home.daily && home.daily.length) ? '每日推荐' : '猜你喜欢',
            emptyHint: '下拉刷新或前往波点插件面板查看更多内容',
            refreshAction: { label: '刷新', action: 'refresh' },
          };
        },
        getProfile: async function () {
          return {
            loggedIn: Boolean(session),
            nickname: session ? (session.nickname || '波点用户') : (publicProfile.uid ? (publicProfile.nickname || '已绑定 UID') : '波点游客'),
            avatar: (session && session.avatar) || '',
            subtitle: session ? (session.vipExpireText ? ('到期：' + session.vipExpireText) : '波点官方账号') : '单机短信登录可同步个人歌单与 VIP 无损音质',
            badge: session ? session.vipLabel : '游客',
            accentColor: '#12b76a',
            playlists: (userPlaylists || []).slice(0, 12).map(function (pl) {
              return {
                id: pl.id, title: pl.name, subtitle: pl.trackCount ? (pl.trackCount + ' 首') : '歌单',
                coverUrl: pl.coverUrl || '', badge: pl.badge || '歌单',
                placeholderColor: '#10b981', action: 'openPlaylist',
                payload: { rawId: pl.rawId, source: pl.source, name: pl.name, coverUrl: pl.coverUrl || '' },
              };
            }),
          };
        },
        onAction: async function (_wsId, action, payload) {
          var p = payload || {};
          if (action === 'refresh') { await loadHome(true); return; }
          if (action === 'openPlaylist' && (p.rawId || p.id)) {
            await openDetail('playlist', p.rawId || p.id, { source: p.source, name: p.name, coverUrl: p.coverUrl });
            openSelfPluginPanel();
            return;
          }
          if (action === 'openRadio' && p.id) {
            await openDetail('radio', p.id, { name: radioTitle(p.name), badge: '场景电台', coverUrl: p.coverUrl });
            openSelfPluginPanel();
            return;
          }
          openSelfPluginPanel();
        },
      });
    }

    activeCleanup = function () { disposed = true; lastPlayQueue = []; lastPlayIdx = -1; stopQr(false); clearAudioAndLyricCaches(); };

    await loadStorage();
    ctx.log('info', '波点音乐 v' + VERSION + ' 已就绪');
    void loadHome(false);
    void fetchHotKeywords();
    if (session && session.uid && session.token) void renewSessionToken(true);
    if ((session && session.uid) || publicProfile.uid) void loadUserPlaylists();
    if (session && session.uid) void loadUserStats(false);
  },

  teardown: function () {
    if (typeof activeCleanup === 'function') { activeCleanup(); activeCleanup = null; }
  },
});
