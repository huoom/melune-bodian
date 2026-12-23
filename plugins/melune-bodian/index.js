/**
 * 波点音乐 (Bodian Music) for MELUNE (melune-ext/v1) - v1.3.0
 *
 * 严格遵循 ES2019 语法规范（零可选链 ?. / 零空值合并 ?? / 零 Unicode 属性正则），
 * 适配 Android 6-10 车机/TV WebView、iOS/iPadOS 与 Windows/macOS PC 桌面端。
 *
 * 网络透明声明：
 *   - 主业务 API：https://bd-api.kuwo.cn/api/
 *   - 歌词服务：https://mlyric.kuwo.cn/mobi.s
 *   - 扫码登录：https://bodian-oia.kuwo.cn/bodian/download.html
 *   - 仅在用户主动填写「自定义短信网关」时，才会向用户配置的 HTTPS 地址发请求。
 */
'use strict';

var activeCleanup = null;

module.exports = defineMelunePlugin({
  async setup(ctx) {
    // ---------------- 常量 ----------------
    var API_BASE = 'https://bd-api.kuwo.cn/api/';
    var BODIAN_UA = 'Dart/3.3 (dart:io)';

    var STORE_SESSION = 'bd_session_v1';
    var STORE_DEVID = 'bd_devid_v1';
    var STORE_PREFS = 'bd_prefs_v1';
    var STORE_RECENT = 'bd_recent_v1';
    var STORE_PINNED = 'bd_pinned_v1';
    var STORE_IMPORT_CKPT = 'bd_import_ckpt_v1';
    var STORE_IMPORT_HIST = 'bd_import_hist_v1';

    var SOURCE_OTHERS = 4; // 公开歌单
    var SOURCE_OWN = 5;    // 自建歌单
    var SOURCE_LIKED = 13; // 我喜欢的音乐

    var SIGNED_OUT_CODES = [-101, 11012];
    var NO_STREAM_CODES = [20012, 20018, 20019];

    // 付费权益探针代表曲目（仅用于检测接口返回 200 还是 20018，不下载音频）
    var VIP_PROBE_MUSIC_ID = '228908';

    // 音质档位从低到高严格排序，并对齐 MELUNE AudioQuality: '128' | '320' | 'flac' | 'high'
    var QUALITY_OPTIONS = [
      { id: 'standard', label: '标准 128k' },
      { id: 'high', label: '高清 320k' },
      { id: 'lossless', label: '无损 FLAC' },
      { id: 'hires', label: '极品 24bit' },
      { id: 'follow', label: '智能跟随' },
    ];

    var QUALITY_LABELS = {
      standard: '标准 128k',
      high: '高清 320k',
      lossless: '无损 FLAC',
      hires: '极品 24bit',
      follow: '智能跟随',
    };

    // 波点接口 br 档位实测：
    //   20000 = Hi-Res FLAC (RS01, 3000-4000k)
    //   2000  = 标准无损 FLAC (F000, ~2000k)
    //   320   = 320k（免费歌常回退 128k MP3，因此择优逻辑必须继续探查更高档）
    //   128   = 128k MP3
    var BR_MAP = {
      standard: [128],
      high: [20000, 320, 128],
      lossless: [2000, 20000, 128],
      hires: [20000, 2000, 128],
    };

    var QUALITY_RANK = {
      '128': 1,
      '320': 2,
      flac: 3,
      high: 4,
    };

    // ---------------- 状态 ----------------
    var prefs = {
      quality: 'lossless',
      gridColumns: 3,
      pageSize: 30,
      enableAudioResolver: true,
      enableGlobalSearch: true,
      filterUnavailable: true,
      smsSendUrl: '',
      smsLoginUrl: '',
    };

    // session: { uid, token, nickname, avatar, isVip, vipLabel, vipExpireText, vipVerifiedByProbe, vipDiagSummary }
    var session = null;
    var deviceId = '';
    var recentTracks = [];  // Song[] (最多 100 条)
    var pinnedMap = {};     // { [trackKey]: PinnedSource }
    var coverReloadNonce = 0;

    // 顶部 4 页导航（搜索已原生接入 App 全局搜索界面）
    var activeTab = 'discover';       // 'discover' | 'library' | 'account' | 'settings'
    var discoverMode = 'home';        // 'home' | 'daily' | 'guess' | 'charts' | 'square' | 'categories' | 'radios' | 'topics' | 'calendar'
    var libraryMode = 'liked';        // 'liked' | 'mine' | 'saved' | 'recent' | 'import' | 'stats'
    var loginMethod = 'qr';           // 'qr' | 'token' | 'phone'

    // 二级详情视图
    var detailView = null;
    var DETAIL_PAGE_STEP = 80;

    // 发现页缓存
    var discoverCache = {
      loaded: false,
      loading: false,
      error: '',
      daily: [],
      guess: [],
      labTrack: null,
      featured: [],
      charts: [],
      square: [],
      squarePage: 1,
      categoryTree: [],
      activeCatId: '',
      activeCatName: '',
      catPlaylists: [],
      catPage: 1,
      radios: [],
      topics: [],
      topicPage: 1,
      calendar: [],
      calendarPage: 1,
      calendarMore: false,
      guessPage: 1,
    };

    // 我的曲库状态
    var libraryState = {
      loading: false,
      error: '',
      loaded: false,
      likedId: '',
      likedTotal: 0,
      likedTracks: [],
      likedDisplayLimit: DETAIL_PAGE_STEP,
      minePlaylists: [],
      savedPlaylists: [],
      newPlaylistName: '',
      collectDiag: '',
      statsData: null,
      statsTop: [],
      statsWeekTrack: null,
      statsSummaryLines: [],
    };

    // 源自 melune-playlist-import v2.1.0 的版本惩罚与歌单容量检测正则
    var VERSION_PENALTY_RE = /\b(dj|remix|live|karaoke|instrumental|cover|mashup)\b|伴奏|纯音乐|翻唱|铃声|串烧|慢摇|电音|现场版|吉他版|钢琴版/i;
    var PLAYLIST_CAPACITY_ERROR_RE = /上限|已满|最多|超过|limit|max\s*(?:track|song|size|count)|exceed|full|overflow/i;
    var WRITE_BATCH_SIZE = 30;
    var IMPORT_PREVIEW_STEP = 40;

    // 歌单导入/迁移状态
    var importState = {
      sourceInput: '',
      targetPlaylistId: '',
      batchText: '',
      busy: false,
      progressCurrent: 0,
      progressTotal: 0,
      progressLabel: '',
      notice: '',
      noticeTone: 'info',
      lastImportedListId: '',
      lastImportedName: '',
    };

    var CHECKPOINT_INTERVAL = 25;

    // 3 步歌单迁入工作台（完整融合 melune-playlist-import v2.1.0 替换/补搜/断点/筛选/试听能力）
    var importStudio = {
      active: false,
      phase: 'idle', // 'matching' | 'ready' | 'importing' | 'done'
      title: '',
      safeName: '',
      targetMode: 'new', // 'new' | 'existing'
      selectedExistingId: '',
      userPlaylists: [],
      items: [], // [{ index, source, checked, status, score, matchSong }]
      filter: 'all', // 'all' | 'selected' | 'high' | 'low' | 'miss'
      keyword: '',
      displayLimit: IMPORT_PREVIEW_STEP,
      summaryText: '',
      volumeNames: [],
      returnToDetail: false,
      swapTargetIdx: -1,
      swapQuery: '',
      swapCandidates: [],
      swapSearching: false,
      stopRequested: false,
      matchedChecked: 0,
      lastImportedSongs: [],
      dedupeByHash: true,
      createPrivate: false,
    };
    var savedImportCheckpoint = null;
    var importHistory = [];

    // 扫码 / 手机 / 凭据草稿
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

    var phoneDraft = { phone: '', code: '' };
    var tokenDraft = { jsonText: '', uid: '', token: '', devid: '', error: '' };

    var ownPlaylistIdSet = {};
    var savedPlaylistIdSet = {};
    var songCache = {};
    var songCacheKeys = [];
    var disposed = false;

    // ---------------- 基础工具（严格 ES2019） ----------------
    function safeStr(v) {
      return v === undefined || v === null ? '' : String(v);
    }

    function safeTrim(v) {
      return safeStr(v).trim();
    }

    function safeUrl(v) {
      var s = safeTrim(v);
      return /^https?:\/\//i.test(s) ? s : '';
    }

    /**
     * 封面 URL 规范化：
     * 1. 强制将 http:// 升级为 https://（修复 qpic.y.qq.com 与 img1.kuwo.cn 在安全 WebView 下混合内容裂图）
     * 2. .webp 自动替换为 .jpg（兼容系统媒体控件与锁屏封面）
     * 3. 当用户手动刷新时附带防缓存参数 _cb=<nonce>
     */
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
      return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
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

    function normalizeCmp(s) {
      return safeStr(s)
        .toLowerCase()
        .replace(/[（(【\[].*?[）)\]】]/g, '')
        .replace(/[^0-9a-zA-Z\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, '')
        .trim();
    }

    function trackKeyOf(song) {
      if (!song) return '';
      if (song.id) return String(song.id);
      return normalizeCmp(song.title) + '|' + normalizeCmp(song.artist);
    }

    function extractPrimaryArtist(artistStr) {
      return safeStr(artistStr).split(/[/、&,，]+/)[0] || '';
    }

    // 从波点用户/登录对象中深度提取 VIP 状态、到期日与脱敏诊断摘要
    function extractVipInfo(userObj, rootObj) {
      var u = userObj || {};
      var r = rootObj || {};
      var vipContainers = [];
      var candidateContainerKeys = ['vipInfo', 'memberInfo', 'userVip', 'vip', 'svipInfo', 'payInfo'];
      for (var i = 0; i < candidateContainerKeys.length; i += 1) {
        var ck = candidateContainerKeys[i];
        if (u[ck] && typeof u[ck] === 'object') vipContainers.push(u[ck]);
        if (r[ck] && typeof r[ck] === 'object') vipContainers.push(r[ck]);
      }

      var isVip = false;
      var isSvip = false;
      var expireText = '';
      var diagKeys = [];

      function scanObj(obj, prefix) {
        if (!obj || typeof obj !== 'object') return;
        var keys = Object.keys(obj);
        for (var j = 0; j < keys.length; j += 1) {
          var k = keys[j];
          var val = obj[k];
          var lk = k.toLowerCase();
          if (lk === 'token' || lk === 'cookie' || lk === 'phone' || lk === 'mobile' || lk === 'password') continue;
          if (lk.indexOf('vip') !== -1 || lk.indexOf('expire') !== -1 || lk.indexOf('endtime') !== -1 || lk.indexOf('surplus') !== -1 || lk.indexOf('remain') !== -1 || lk.indexOf('member') !== -1) {
            if (typeof val !== 'object' && val !== '' && val !== null && val !== undefined && diagKeys.length < 14) {
              diagKeys.push((prefix ? prefix + '.' : '') + k + '=' + String(val));
            }
          }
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

      scanObj(u, 'user');
      scanObj(r, 'root');
      for (var ci = 0; ci < vipContainers.length; ci += 1) {
        var vc = vipContainers[ci];
        scanObj(vc, 'vip');
        if (Number(vc.status) > 0 || vc.valid === true) isVip = true;
        if (!expireText) {
          var surplus = Number(vc.surplusDays || vc.remainDays || 0);
          if (surplus > 0 && surplus < 36500) {
            var dFuture = new Date(Date.now() + surplus * 86400000);
            expireText = formatDateValue(dFuture.getTime());
            isVip = true;
          }
        }
      }

      if (expireText) {
        var expMs = new Date(expireText + 'T23:59:59').getTime();
        if (!isNaN(expMs) && expMs > Date.now()) {
          isVip = true;
        }
      }

      return {
        isVip: isVip,
        vipLabel: isVip ? (isSvip ? '波点 SVIP' : '波点 VIP') : '普通用户',
        vipExpireText: expireText,
        vipDiagSummary: diagKeys.length ? diagKeys.join(' | ') : '公开资料接口未下发 VIP 字段',
      };
    }

    function formatListenedSummary(count, seconds) {
      var total = Math.max(0, Math.round(Number(seconds) || 0));
      var hours = Math.floor(total / 3600);
      var minutes = Math.round((total % 3600) / 60);
      if (minutes === 60) {
        hours += 1;
        minutes = 0;
      }
      if (hours > 0) return '累计 ' + count + ' 首 · ' + hours + ' 小时 ' + minutes + ' 分';
      return '累计 ' + count + ' 首 · ' + minutes + ' 分钟';
    }

    function toast(msg, durationMs) {
      if (ctx.ui && typeof ctx.ui.toast === 'function') {
        ctx.ui.toast(msg, durationMs);
      }
    }

    function refreshUI() {
      if (!disposed && ctx.ui && typeof ctx.ui.refreshPanel === 'function') {
        ctx.ui.refreshPanel();
      }
    }

    function rememberSong(song) {
      if (!song || !song._bdId) return;
      var k = String(song._bdId);
      if (!songCache[k]) {
        songCacheKeys.push(k);
        if (songCacheKeys.length > 600) {
          var oldest = songCacheKeys.shift();
          delete songCache[oldest];
        }
      }
      songCache[k] = song;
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
          vipLabel: safeStr(savedSess.vipLabel) || (savedSess.isVip ? '波点 VIP' : '普通用户'),
          vipExpireText: safeStr(savedSess.vipExpireText),
          vipVerifiedByProbe: Boolean(savedSess.vipVerifiedByProbe),
          vipDiagSummary: safeStr(savedSess.vipDiagSummary),
        };
      }

      var savedRecent = await ctx.storage.get(STORE_RECENT, []);
      if (Array.isArray(savedRecent)) {
        recentTracks = savedRecent.slice(0, 100);
      }

      var savedPins = await ctx.storage.get(STORE_PINNED, {});
      if (savedPins && typeof savedPins === 'object' && !Array.isArray(savedPins)) {
        pinnedMap = savedPins;
      }

      var ckpt = await ctx.storage.get(STORE_IMPORT_CKPT, null);
      if (ckpt && Array.isArray(ckpt.items) && ckpt.items.length) {
        savedImportCheckpoint = ckpt;
      }
      var hist = await ctx.storage.get(STORE_IMPORT_HIST, []);
      if (Array.isArray(hist)) {
        importHistory = hist.slice(0, 8);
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

    function savePinnedMap() {
      return ctx.storage.set(STORE_PINNED, pinnedMap);
    }

    function pushRecentTrack(song) {
      if (!song || !song.id) return;
      var entry = {
        id: song.id,
        _bdId: song._bdId || String(song.id).replace(/^bd:/, ''),
        title: song.title || '未知歌曲',
        artist: song.artist || '未知歌手',
        album: song.album || '',
        duration: Number(song.duration || 0),
        coverUrl: coverUrl(song.coverUrl, false),
        sourcePluginId: 'melune-bodian',
        unavailable: Boolean(song.unavailable),
      };
      var next = [entry];
      for (var i = 0; i < recentTracks.length; i += 1) {
        if (recentTracks[i].id !== entry.id && next.length < 100) {
          next.push(recentTracks[i]);
        }
      }
      recentTracks = next;
      ctx.storage.set(STORE_RECENT, recentTracks);
    }

    function clearAccountCaches() {
      ownPlaylistIdSet = {};
      savedPlaylistIdSet = {};
      libraryState.loaded = false;
      libraryState.likedId = '';
      libraryState.likedTotal = 0;
      libraryState.likedTracks = [];
      libraryState.likedDisplayLimit = DETAIL_PAGE_STEP;
      libraryState.minePlaylists = [];
      libraryState.savedPlaylists = [];
      libraryState.collectDiag = '';
      libraryState.statsData = null;
      libraryState.statsTop = [];
      libraryState.statsWeekTrack = null;
      libraryState.statsSummaryLines = [];
    }

    // ---------------- 波点 HTTP 客户端 ----------------
    function bodianHeaders(extra, devOverride) {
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
      if (session && session.uid && session.token) {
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
      var useSessInQuery = opts.sessionInQuery !== false && !opts.freshDevice;
      var usedSess = useSessInQuery && session ? { uid: session.uid, token: session.token } : null;
      if (usedSess) {
        qObj.uid = String(usedSess.uid);
        qObj.token = String(usedSess.token);
      }
      var qs = buildQuery(qObj);
      var url = API_BASE + path + (qs ? '?' + qs : '');
      var reqHeaders = bodianHeaders(opts.headers, opts.freshDevice ? randomHex(32) : deviceId);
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
        throw new Error('波点接口返回非 JSON 数据 (HTTP ' + (res && res.status ? res.status : '?') + ')');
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

    function requireSession() {
      if (!session || !session.uid || !session.token) {
        var err = new Error('请先在「账号」页登录波点音乐');
        err.code = 'signIn';
        throw err;
      }
      return session;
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

    function safeLine(v) {
      return safeStr(v).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function formatTracksForCopy(tracks, startIdx, endIdx) {
      var list = Array.isArray(tracks) ? tracks : [];
      var s = Math.max(0, Number(startIdx) || 0);
      var e = endIdx !== undefined ? Math.min(list.length, Number(endIdx)) : list.length;
      var lines = [];
      for (var i = s; i < e; i += 1) {
        var t = list[i];
        if (!t) continue;
        var title = safeLine(t.title);
        if (!title) continue;
        var artist = safeLine(t.artist);
        if (artist && artist !== '未知歌手') {
          lines.push(title + ' - ' + artist);
        } else {
          lines.push(title);
        }
      }
      return lines;
    }

    function dedupeTracksForCopy(tracks) {
      var list = Array.isArray(tracks) ? tracks : [];
      var out = [];
      var seen = {};
      for (var i = 0; i < list.length; i += 1) {
        var t = list[i];
        if (!t) continue;
        var title = safeLine(t.title);
        if (!title) continue;
        var artist = safeLine(t.artist);
        var key = title.toLowerCase() + '::' + (artist && artist !== '未知歌手' ? artist.toLowerCase() : '');
        if (seen[key]) continue;
        seen[key] = 1;
        out.push(t);
      }
      return out;
    }

    function summarizeCopyDuplicates(tracks) {
      var list = Array.isArray(tracks) ? tracks : [];
      var exactSeen = {};
      var normSeen = {};
      var total = 0;
      var unique = 0;
      var exactDups = 0;
      var versionDups = 0;
      var cyrillicCount = 0;
      for (var i = 0; i < list.length; i += 1) {
        var t = list[i];
        if (!t) continue;
        var title = safeLine(t.title);
        if (!title) continue;
        var artist = safeLine(t.artist);
        var cleanArtist = artist && artist !== '未知歌手' ? artist : '';
        total += 1;
        if (/[\u0400-\u04ff]/.test(title + ' ' + cleanArtist)) {
          cyrillicCount += 1;
        }
        var exactKey = title.toLowerCase() + '::' + cleanArtist.toLowerCase();
        if (exactSeen[exactKey]) {
          exactDups += 1;
          continue;
        }
        exactSeen[exactKey] = 1;
        unique += 1;
        var normKey = normalizeMatchText(title) + '::' + normalizeMatchText(cleanArtist);
        if (normKey !== '::' && normSeen[normKey]) {
          versionDups += 1;
        } else {
          normSeen[normKey] = 1;
        }
      }
      return {
        total: total,
        unique: unique,
        exactDups: exactDups,
        versionDups: versionDups,
        cyrillicCount: cyrillicCount,
      };
    }

    function buildCopyChunkButtons(tracks, actionName, prefix) {
      var len = Array.isArray(tracks) ? tracks.length : 0;
      if (len <= 300) return [];
      var chunkSize = 300;
      var totalParts = Math.ceil(len / chunkSize);
      var btns = [];
      for (var p = 0; p < totalParts && p < 17; p += 1) {
        var from = p * chunkSize;
        var to = Math.min(len, from + chunkSize);
        btns.push({
          id: (prefix || 'cp') + '-part-' + p,
          label: '复制 ' + (from + 1) + '-' + to,
          action: actionName,
          payload: { start: from, end: to },
          variant: 'secondary',
        });
      }
      return btns;
    }

    function toSong(wire) {
      var w = wire || {};
      var rawId = safeStr(w.id !== undefined ? w.id : w.rid);
      var pay = w.payInfo || {};
      var unavail = Number(w.online) === 0 || Number(pay.cannotOnlinePlay) === 1;
      var song = {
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
        sourceTag: '波点音乐',
        unavailable: unavail,
      };
      rememberSong(song);
      return song;
    }

    function toPlaylistCard(wire, forcedSource) {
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
        description: safeTrim(w.description || ''),
        owner: safeTrim(w.creatorName || w.creator_name || w.nickname || ''),
        trackCount: cnt,
        saved: src === SOURCE_OTHERS && Boolean(w.collect),
      };
    }

    function toAlbumCard(wire) {
      var w = wire || {};
      var raw = safeStr(w.albumId || w.id);
      return {
        id: 'al-' + raw,
        rawId: raw,
        name: safeTrim(w.album || w.name) || '未知专辑',
        artist: extractArtistNames(w),
        coverUrl: coverUrl(w.albumPic || w.pic, true),
        released: /^\d{4}-\d{2}-\d{2}$/.test(safeStr(w.showtime)) ? safeStr(w.showtime) : '',
      };
    }

    function toChartCard(wire) {
      var w = wire || {};
      var raw = safeStr(w.id);
      return {
        id: 'bang-' + raw,
        rawId: raw,
        name: safeTrim(w.name) || '排行榜',
        coverUrl: coverUrl(w.pic, true),
        subtitle: w.pub ? '更新：' + w.pub : (w.total ? w.total + ' 首' : '官方榜单'),
        trackCount: Number(w.total) || (Array.isArray(w.musics) ? w.musics.length : 0),
      };
    }

    function filterTracksList(tracks) {
      var list = Array.isArray(tracks) ? tracks.slice() : [];
      if (prefs.filterUnavailable) {
        list = list.filter(function (s) { return s && !s.unavailable; });
      }
      return list;
    }

    // ---------------- 音频直链解析（择优获取最高音质，严格对齐 MELUNE 枚举） ----------------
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
      // MELUNE 的 'high' 即最高档 Hi-Res / 24bit
      return { brs: BR_MAP.hires, wantedRank: 4 };
    }

    function classifyAudioResult(fmt, bitrateNum) {
      if (fmt === 'flac') {
        if (bitrateNum >= 2500) {
          return { quality: 'high', rank: 4, label: '波点 · Hi-Res' };
        }
        return { quality: 'flac', rank: 3, label: '波点 · 无损' };
      }
      if (bitrateNum >= 300) {
        return { quality: '320', rank: 2, label: '波点 · 320k' };
      }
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
              _bitrate: bitrateNum,
            };
          }
          // 只有真实拿到达到或超过目标音质的结果才提前结束，绝不因 br=320 回退 128k 而短路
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

    // 标准解灰 / 换源搜索（评分对齐官方 melune-netease-cloud 规范）
    async function searchBodianCandidates(song) {
      if (!song || !song.title) return [];
      var primaryArtist = extractPrimaryArtist(song.artist);
      var kw = safeTrim(song.title + (primaryArtist ? ' ' + primaryArtist : ''));
      if (!kw) return [];
      var data = await apiGet('search/music/list', { keyword: kw, pn: 0, rn: 8, correct: 1 }).catch(function () { return null; });
      var list = (data && data.resultList) || [];
      var targetT = normalizeCmp(song.title);
      var targetA = normalizeCmp(primaryArtist);
      var expectedQuality = (prefs.quality === 'hires' || prefs.quality === 'follow')
        ? 'high'
        : (prefs.quality === 'lossless' ? 'flac' : (prefs.quality === 'high' ? '320' : '128'));
      var out = [];

      for (var i = 0; i < list.length; i += 1) {
        var item = toSong(list[i]);
        if (item.unavailable) continue;
        var ct = normalizeCmp(item.title);
        var ca = normalizeCmp(item.artist);
        var score = 0;
        if (ct === targetT) score += 0.55;
        else if (targetT && (ct.indexOf(targetT) !== -1 || targetT.indexOf(ct) !== -1)) score += 0.38;
        else continue;

        if (targetA && (ca.indexOf(targetA) !== -1 || targetA.indexOf(ca) !== -1)) score += 0.35;
        else if (targetA) continue;

        if (song.duration > 0 && item.duration > 0) {
          var diff = Math.abs(song.duration - item.duration);
          if (diff > 18) continue;
          score += diff <= 4 ? 0.1 : 0.05;
        }
        out.push({
          id: 'external:bodian:' + item._bdId,
          channel: 'external',
          channelLabel: session ? (session.isVip ? '波点 VIP 源' : '波点登录源') : '波点直连无损',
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

    // 注册官方标准 MeluneAudioResolverProvider（含单曲换源锁定 pin / getPinned / unpin）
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
                channelLabel: session && session.isVip ? '波点 VIP 直通' : '波点音乐直通',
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
        // 优先命中单曲锁定记录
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
        ctx.log('info', '已锁定换源：' + (song && song.title ? song.title : tkey));
      },
      async unpin(song) {
        var tkey = trackKeyOf(song);
        if (tkey && pinnedMap[tkey]) {
          delete pinnedMap[tkey];
          await savePinnedMap();
        }
      },
    });

    // 原生接入弥音全局搜索栏（字段完全对齐 Song 契约）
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
          var rn = Math.max(1, Math.min(50, Number(pageSize) || 25));
          var data = await apiGet('search/music/list', { keyword: kw, pn: pn, rn: rn, correct: 1 }).catch(function () { return null; });
          var list = (data && data.resultList) || [];
          var songs = filterTracksList(list.map(toSong));
          return { songs: songs, total: Number((data && data.total) || songs.length) };
        },
      });
    }

    // 监听播放记录最近播放
    if (ctx.player && typeof ctx.player.onTrackChange === 'function') {
      ctx.player.onTrackChange(function (track) {
        if (!track || !track.id) return;
        var raw = safeStr(track.id);
        if (raw.indexOf('bd:') === 0) {
          var cached = songCache[raw.slice(3)];
          pushRecentTrack(cached || {
            id: raw,
            _bdId: raw.slice(3),
            title: track.title || '未知歌曲',
            artist: track.artist || '未知歌手',
            album: track.album || '',
            duration: Number(track.duration || 0),
          });
        }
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

    async function loadProfile(uid) {
      var data = await apiGet('ucenter/users/pub/' + uid, { fromUid: uid, platform: 'ios' });
      var user = (data && data.userInfo) || data || {};
      var vip = extractVipInfo(user, data);
      var verifiedByProbe = false;
      if (!vip.isVip) {
        var canPlayVip = await probeVipPlayback();
        if (canPlayVip) {
          vip.isVip = true;
          vip.vipLabel = '波点 VIP';
          verifiedByProbe = true;
        }
      }
      return {
        uid: String(user.id || uid),
        nickname: safeTrim(user.nickname || user.name) || '波点用户',
        avatar: coverUrl(user.headImg || user.avatar, false),
        isVip: vip.isVip,
        vipLabel: vip.vipLabel,
        vipExpireText: vip.vipExpireText,
        vipVerifiedByProbe: verifiedByProbe,
        vipDiagSummary: vip.vipDiagSummary,
      };
    }

    async function loadHomeModule(moduleId) {
      var data = await apiGet('service/home/module', { moduleId: moduleId });
      return data || {};
    }

    async function loadDailySongs() {
      var data = await loadHomeModule(3);
      if (data.musicList && data.musicList.length) return data.musicList.map(toSong);
      var bang = await apiGet('service/bang/16/musics', { pn: 1, rn: 25 });
      return ((bang && bang.musics) || []).map(toSong);
    }

    async function loadGuessTracks(pnStart) {
      var start = Number(pnStart) || 1;
      var data = await apiGet('service/music/recommendList', { pn: start, rn: 30, select_card: 1 });
      var list = (data && data.musicList) || [];
      var out = [];
      var seen = {};
      for (var i = 0; i < list.length; i += 1) {
        var s = toSong(list[i]);
        if (!s._bdId || seen[s._bdId]) continue;
        seen[s._bdId] = 1;
        out.push(s);
      }
      return out;
    }

    async function loadChartsList() {
      var groups = await apiGet('service/home/bangNew');
      var out = [];
      var arr = Array.isArray(groups) ? groups : [];
      for (var i = 0; i < arr.length; i += 1) {
        var bangs = (arr[i] && arr[i].bangList) || [];
        for (var j = 0; j < bangs.length; j += 1) {
          if (!bangs[j] || !bangs[j].id) continue;
          out.push(toChartCard(bangs[j]));
        }
      }
      return out;
    }

    async function loadDiscoverHome(force) {
      if (discoverCache.loading) return;
      if (discoverCache.loaded && !force) return;
      if (force) coverReloadNonce += 1;
      discoverCache.loading = true;
      discoverCache.error = '';
      refreshUI();
      try {
        var res = await Promise.all([
          loadDailySongs().catch(function () { return []; }),
          loadGuessTracks(discoverCache.guessPage).catch(function () { return []; }),
          loadHomeModule(2).catch(function () { return {}; }),
          loadChartsList().catch(function () { return []; }),
          loadHomeModule(4).catch(function () { return null; }),
        ]);
        discoverCache.daily = res[0];
        discoverCache.guess = res[1];
        discoverCache.featured = ((res[2] && res[2].songList) || []).map(function (w) { return toPlaylistCard(w); });
        discoverCache.charts = res[3];
        var labMusic = res[4] && res[4].lab && res[4].lab.music;
        discoverCache.labTrack = labMusic && labMusic.id ? toSong(labMusic) : null;
        if (!discoverCache.daily.length && !discoverCache.featured.length && !discoverCache.charts.length) {
          discoverCache.error = '暂时未能获取波点推荐数据，请稍后重试';
        }
        discoverCache.loaded = true;
      } catch (e) {
        discoverCache.error = e && e.message ? e.message : '加载首页失败';
      } finally {
        discoverCache.loading = false;
        refreshUI();
      }
    }

    async function loadSquare(page) {
      var pn = Math.max(1, Number(page) || 1);
      discoverCache.loading = true;
      discoverCache.error = '';
      refreshUI();
      try {
        var data = await apiGet('service/category/playlist', { pn: pn, rn: prefs.pageSize || 30 });
        discoverCache.square = ((data && data.playLists) || []).map(function (w) { return toPlaylistCard(w, SOURCE_OTHERS); });
        discoverCache.squarePage = pn;
      } catch (e) {
        discoverCache.error = e.message || '加载歌单广场失败';
      } finally {
        discoverCache.loading = false;
        refreshUI();
      }
    }

    async function loadCategoryTreeAndMaybeFirst() {
      discoverCache.loading = true;
      discoverCache.error = '';
      refreshUI();
      try {
        if (!discoverCache.categoryTree.length) {
          var tree = await apiGet('service/category/list');
          discoverCache.categoryTree = (tree && tree.categories) || [];
        }
        if (!discoverCache.activeCatId && discoverCache.categoryTree.length) {
          var firstGroup = discoverCache.categoryTree[0];
          var firstSub = firstGroup && firstGroup.subCategories && firstGroup.subCategories[0];
          if (firstSub && firstSub.id) {
            discoverCache.activeCatId = String(firstSub.id);
            discoverCache.activeCatName = safeStr(firstSub.name);
          }
        }
        if (discoverCache.activeCatId) {
          var data = await apiGet('service/category/' + discoverCache.activeCatId + '/playlist', {
            pn: discoverCache.catPage || 1,
            rn: prefs.pageSize || 30,
          });
          discoverCache.catPlaylists = ((data && data.playLists) || []).map(function (w) { return toPlaylistCard(w, SOURCE_OTHERS); });
        }
      } catch (e) {
        discoverCache.error = e.message || '加载分类失败';
      } finally {
        discoverCache.loading = false;
        refreshUI();
      }
    }

    async function loadRadios() {
      discoverCache.loading = true;
      discoverCache.error = '';
      refreshUI();
      try {
        var out = [];
        var seen = {};
        var data = await apiGet('service/radio/scene_radio').catch(function () { return null; });
        var list = (data && data.result) || [];
        for (var i = 0; i < list.length; i += 1) {
          var sc = list[i];
          if (!sc || !sc.id || seen[String(sc.id)]) continue;
          seen[String(sc.id)] = 1;
          out.push({ id: String(sc.id), name: safeStr(sc.name), coverUrl: coverUrl(sc.pic, true) });
        }
        if (!out.length) {
          out = [
            { id: '110', name: '开车', coverUrl: '' },
            { id: '111', name: '运动', coverUrl: '' },
            { id: '112', name: '学习', coverUrl: '' },
            { id: '114', name: '睡前', coverUrl: '' },
          ];
        }
        discoverCache.radios = out;
      } catch (e) {
        discoverCache.error = e.message || '加载场景电台失败';
      } finally {
        discoverCache.loading = false;
        refreshUI();
      }
    }

    async function loadTopics(page) {
      var pn = Math.max(1, Number(page) || 1);
      discoverCache.loading = true;
      discoverCache.error = '';
      refreshUI();
      try {
        var data = await apiGet('service/music_topics/list', { pn: pn, rn: 30 });
        discoverCache.topics = ((data && data.lists) || []).map(function (w) {
          return {
            id: 'tp-' + safeStr(w.id),
            rawId: safeStr(w.id),
            name: safeTrim(w.name) || '话题',
            coverUrl: coverUrl(w.pic, true),
            description: safeTrim(w.description),
            trackCount: Number(w.musicCnt) || 0,
          };
        });
        discoverCache.topicPage = pn;
      } catch (e) {
        discoverCache.error = e.message || '加载话题失败';
      } finally {
        discoverCache.loading = false;
        refreshUI();
      }
    }

    async function loadCalendar(page) {
      var pn = Math.max(1, Number(page) || 1);
      discoverCache.loading = true;
      discoverCache.error = '';
      refreshUI();
      try {
        var data = await apiGet('service/musicCalendar/list/history', { pn: pn, rn: 24 });
        var rawList = (data && data.list) || [];
        var cards = [];
        for (var i = 0; i < rawList.length; i += 1) {
          var item = rawList[i];
          if (!item || !item.id || !item.source || Number(item.sourceType) !== 2) continue;
          cards.push({
            id: 'cal-' + item.id + '-' + item.source,
            songId: String(item.source),
            name: safeTrim(item.title) || '音乐日历',
            coverUrl: coverUrl(item.pic, true),
            subtitle: [item.tag, item.showDate].filter(Boolean).join(' · '),
          });
        }
        discoverCache.calendar = cards;
        discoverCache.calendarPage = pn;
        discoverCache.calendarMore = rawList.length >= 24;
      } catch (e) {
        discoverCache.error = e.message || '加载音乐日历失败';
      } finally {
        discoverCache.loading = false;
        refreshUI();
      }
    }

    /**
     * 全量分页拉取歌单曲目（关键修复 v1.2.1）：
     * 波点后端是「先按 rn=100 切片，再过滤无版权/受限/地区曲目」，
     * 因此单页 list.length 常为 50~90（永远 < 100），且 hasNextPage/pages 固定返回 false/0。
     * 必须持续翻页直至连续空页（并结合 total 估算页数），按 ID 去重后才能拿到完整全量曲目。
     */
    async function fetchAllPlaylistTracks(rawId, source, expectedCount) {
      var rn = 100;
      var maxPages = 50; // 最高支持 5000 首超大歌单
      var tracks = [];
      var seen = {};
      var reportedTotal = Number(expectedCount || 0);
      var emptyStreak = 0;
      var dupStreak = 0;

      for (var pn = 1; pn <= maxPages; pn += 1) {
        var pageData = null;
        var pageErr = null;
        // 单页失败最多重试 3 次（退避），避免第 6 页偶发超时导致后半截歌曲丢失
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
          // 如果估算总页数还没走完，允许跳过个别被全量过滤的空页；否则连续空页即结束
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
        // 防止服务端忽略 pn 参数导致死循环返回同一页，同时允许偶发单页全是重复 ID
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

    async function loadPlaylistInfoAndTracks(rawId, hintSource) {
      var order = [];
      var candidates = [hintSource, SOURCE_OWN, SOURCE_OTHERS, SOURCE_LIKED];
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
        if (!info || !info.id || !info.name) continue;

        var expectedCnt = Number(info.musicCount !== undefined ? info.musicCount : (info.musicnum !== undefined ? info.musicnum : info.total)) || 0;
        var resTracks = await fetchAllPlaylistTracks(rawId, candidateSrc, expectedCnt).catch(function () {
          return { tracks: [], total: expectedCnt };
        });

        // 如果当前 source 有曲目，或者歌单本身就是 0 首歌，直接采用
        if (resTracks.tracks.length > 0 || expectedCnt === 0) {
          foundInfo = info;
          foundSource = candidateSrc;
          foundResult = resTracks;
          break;
        }
        // 记录下来作为兜底，继续尝试下一个 source（避免 source=13 有歌单名但无曲目的陷阱）
        if (!fallbackFound) {
          fallbackFound = { info: info, source: candidateSrc, result: resTracks };
        }
      }

      if (!foundInfo && fallbackFound) {
        foundInfo = fallbackFound.info;
        foundSource = fallbackFound.source;
        foundResult = fallbackFound.result;
      }
      if (!foundInfo) throw new Error('歌单不存在或当前账号无权查看');

      var isMine = Boolean(ownPlaylistIdSet[String(rawId)]) || (session && Number(foundInfo.creatorId) > 0 && Number(foundInfo.creatorId) === Number(session.uid));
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

    async function openPlaylistDetail(rawId, sourceHint, fallbackTitle) {
      if (!importState.busy) {
        importState.notice = '';
        importState.lastImportedListId = '';
      }
      refreshUI();
      try {
        var res = await loadPlaylistInfoAndTracks(rawId, sourceHint);
        var plCover = coverUrl(res.info.pic || res.info.cover || res.info.imgUrl, true);
        if (!plCover && res.tracks.length) {
          plCover = res.tracks[0].coverUrl || '';
        }
        var countDesc = res.tracks.length + ' 首';
        if (res.total > res.tracks.length) {
          countDesc = '已加载 ' + res.tracks.length + ' / ' + res.total + ' 首（' + (res.total - res.tracks.length) + ' 首受地区或版权过滤）';
        }
        detailView = {
          kind: 'playlist',
          id: 'pl-' + res.source + '-' + rawId,
          rawId: String(rawId),
          rawSource: res.source,
          creator: safeTrim(res.info.creatorName || res.info.nickname),
          title: safeTrim(res.info.name) || fallbackTitle || '歌单',
          subtitle: [safeTrim(res.info.creatorName || res.info.nickname), countDesc].filter(Boolean).join(' · '),
          coverUrl: plCover,
          badge: res.mine ? '我的歌单' : (res.saved ? '已收藏' : '波点歌单'),
          mine: res.mine,
          saved: res.saved,
          tracks: res.tracks,
          reportedTotal: res.total,
          displayLimit: DETAIL_PAGE_STEP,
        };
      } catch (e) {
        toast(e.message || '打开歌单失败');
      } finally {
        refreshUI();
      }
    }

    async function openChartDetail(rawId, fallbackTitle) {
      if (!importState.busy) {
        importState.notice = '';
        importState.lastImportedListId = '';
      }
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
        detailView = {
          kind: 'chart',
          id: 'bang-' + rawId,
          rawId: String(rawId),
          title: safeTrim(firstData && firstData.name) || fallbackTitle || '排行榜',
          subtitle: (firstData && firstData.pub ? '更新：' + firstData.pub + ' · ' : '') + allTracks.length + ' 首',
          coverUrl: coverUrl(firstData && firstData.pic, true) || (allTracks[0] ? allTracks[0].coverUrl : ''),
          badge: '波点热榜',
          tracks: allTracks,
          reportedTotal: Number((firstData && firstData.total) || allTracks.length),
          displayLimit: DETAIL_PAGE_STEP,
        };
      } catch (e) {
        toast(e.message || '打开榜单失败');
      } finally {
        refreshUI();
      }
    }

    async function openAlbumDetail(rawId, fallbackTitle) {
      if (!importState.busy) {
        importState.notice = '';
        importState.lastImportedListId = '';
      }
      try {
        var infoRes = await apiGet('service/album/' + rawId);
        var info = (infoRes && infoRes.albumInfo) || {};
        var tracks = [];
        var seen = {};
        for (var pn = 1; pn <= 5; pn += 1) {
          var songRes = await apiGet('service/album/music/' + rawId, { pn: pn, rn: 100 });
          var list = (songRes && songRes.resultList) || [];
          if (!list.length) break;
          var added = 0;
          for (var i = 0; i < list.length; i += 1) {
            var s = toSong(list[i]);
            if (s._bdId && !seen[s._bdId]) {
              seen[s._bdId] = 1;
              tracks.push(s);
              added += 1;
            }
          }
          if (added === 0 || list.length < 100) break;
        }
        detailView = {
          kind: 'album',
          id: 'al-' + rawId,
          rawId: String(rawId),
          title: safeTrim(info.name || info.album) || fallbackTitle || '专辑',
          subtitle: [extractArtistNames(info), info.showtime || '', tracks.length + ' 首'].filter(Boolean).join(' · '),
          coverUrl: coverUrl(info.pic || info.albumPic, true) || (tracks[0] ? tracks[0].coverUrl : ''),
          badge: '专辑',
          tracks: tracks,
          reportedTotal: tracks.length,
          displayLimit: DETAIL_PAGE_STEP,
        };
      } catch (e) {
        toast(e.message || '打开专辑失败');
      } finally {
        refreshUI();
      }
    }

    async function openRadioDetail(sceneId, sceneName, pic) {
      try {
        var data = await apiGet('service/category/' + sceneId + '/musics', { pn: 1, rn: 30 });
        var rawList = (data && data.musicList) || [];
        if (!rawList.length && session) {
          var fresh = await apiGet('service/category/' + sceneId + '/musics', { pn: 1, rn: 30 }, {
            freshDevice: true,
            sessionInQuery: false,
          });
          rawList = (fresh && fresh.musicList) || [];
        }
        var tracks = rawList.map(toSong);
        detailView = {
          kind: 'radio',
          id: 'scene-' + sceneId,
          rawId: String(sceneId),
          title: sceneName + ' 电台',
          subtitle: '波点场景电台 · ' + tracks.length + ' 首',
          coverUrl: coverUrl(pic, true) || (tracks[0] ? tracks[0].coverUrl : ''),
          badge: '电台',
          tracks: tracks,
          displayLimit: DETAIL_PAGE_STEP,
        };
      } catch (e) {
        toast(e.message || '加载场景电台失败');
      } finally {
        refreshUI();
      }
    }

    async function openTopicDetail(rawId, fallbackTitle) {
      try {
        var topic = await apiGet('service/music_topics/details', { topicId: rawId });
        if (!topic || !topic.id) throw new Error('话题不存在或已下线');
        var tracks = [];
        if (topic.playlistId) {
          try {
            var pl = await loadPlaylistInfoAndTracks(String(topic.playlistId), SOURCE_OWN);
            tracks = pl.tracks;
          } catch (ignored) {}
        }
        if (!tracks.length) {
          var listData = await apiGet('service/music_topics/music_list', { topicId: rawId, pn: 1, rn: 25 });
          var ids = [];
          var seen = {};
          var rows = (listData && listData.lists) || [];
          for (var i = 0; i < rows.length; i += 1) {
            var mid = safeStr(rows[i] && rows[i].musicId);
            if (mid && !seen[mid]) {
              seen[mid] = 1;
              ids.push(mid);
            }
          }
          var fetched = await Promise.all(ids.slice(0, 20).map(function (id) {
            return apiGet('service/music/info', { musicId: id }).catch(function () { return null; });
          }));
          for (var j = 0; j < fetched.length; j += 1) {
            if (fetched[j] && fetched[j].id) tracks.push(toSong(fetched[j]));
          }
        }
        detailView = {
          kind: 'topic',
          id: 'tp-' + rawId,
          rawId: String(rawId),
          title: safeTrim(topic.name) || fallbackTitle || '话题',
          subtitle: safeTrim(topic.description) || (tracks.length + ' 首推荐'),
          coverUrl: coverUrl(topic.pic, true) || (tracks[0] ? tracks[0].coverUrl : ''),
          badge: '话题',
          tracks: tracks,
          displayLimit: DETAIL_PAGE_STEP,
        };
      } catch (e) {
        toast(e.message || '打开话题失败');
      } finally {
        refreshUI();
      }
    }

    async function openCalendarDetail(card) {
      try {
        var info = await apiGet('service/music/info', { musicId: card.songId });
        var mainSong = info && info.id ? toSong(info) : null;
        var sim = await apiGet('rec/music/similar/list', { musicId: card.songId, pn: 1, rn: 20, type: 0 }).catch(function () { return { musicList: [] }; });
        var tracks = [];
        var seen = {};
        if (mainSong) {
          tracks.push(mainSong);
          seen[mainSong._bdId] = 1;
        }
        var simList = (sim && sim.musicList) || [];
        for (var i = 0; i < simList.length; i += 1) {
          var s = toSong(simList[i]);
          if (s._bdId && !seen[s._bdId]) {
            seen[s._bdId] = 1;
            tracks.push(s);
          }
        }
        detailView = {
          kind: 'calendar',
          id: card.id,
          rawId: card.songId,
          title: card.name,
          subtitle: card.subtitle || '音乐日历推荐',
          coverUrl: card.coverUrl || (mainSong ? mainSong.coverUrl : ''),
          badge: '日历',
          tracks: tracks,
          displayLimit: DETAIL_PAGE_STEP,
        };
      } catch (e) {
        toast(e.message || '打开音乐日历失败');
      } finally {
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

    /**
     * 多源全量检测收藏歌单（关键修复 v1.2.1）：
     * 同时扫描 service/collect/4/list（公开歌单）与 service/collect/5/list（用户自建歌单），
     * 多页拉取直到空页，并取消强制 sourceType === 4 过滤，避免漏掉收藏歌单。
     */
    async function fetchAllCollectedPlaylists(uid, ownSet) {
      var sourcesToTry = [SOURCE_OTHERS, SOURCE_OWN];
      var saved = [];
      var seen = {};
      var diagParts = [];

      for (var si = 0; si < sourcesToTry.length; si += 1) {
        var st = sourcesToTry[si];
        var foundForSrc = 0;
        var sampleKeys = '';
        for (var pn = 1; pn <= 10; pn += 1) {
          var resp = null;
          try {
            resp = await apiGet('service/collect/' + st + '/list', { userId: uid, pn: pn, rn: 100 });
          } catch (e) {
            break;
          }
          if (pn === 1 && resp && typeof resp === 'object') {
            sampleKeys = Object.keys(resp).slice(0, 6).join(',');
          }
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
            var card = toPlaylistCard(raw, itemSrc);
            card.saved = true;
            seen[pid] = 1;
            saved.push(card);
            foundForSrc += 1;
            addedPage += 1;
          }
          if (addedPage === 0) break;
        }
        diagParts.push('collect/' + st + ': ' + foundForSrc + ' 个' + (sampleKeys ? ' [' + sampleKeys + ']' : ''));
      }

      return { saved: saved, seenSet: seen, diag: diagParts.join(' | ') };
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
          var card = toPlaylistCard(w, SOURCE_OWN);
          if (!card.rawId || seen[card.rawId]) continue;
          seen[card.rawId] = 1;
          mine.push(card);
          added += 1;
        }
        if (added === 0) break;
      }
      return { mine: mine, ownSet: seen };
    }

    async function loadLibrary(force) {
      if (!session) {
        libraryState.loaded = false;
        return;
      }
      if (libraryState.loading) return;
      if (libraryState.loaded && !force) return;
      if (force) coverReloadNonce += 1;
      libraryState.loading = true;
      libraryState.error = '';
      refreshUI();
      try {
        var fondRes = await apiGet('service/playlist/fond', { userId: session.uid }).catch(function () { return {}; });
        libraryState.likedId = safeStr(fondRes && fondRes.id);
        var likedExpected = Number((fondRes && (fondRes.musicCount !== undefined ? fondRes.musicCount : fondRes.total)) || 0);

        var ownRes = await fetchAllOwnPlaylists(session.uid);
        ownPlaylistIdSet = ownRes.ownSet;
        libraryState.minePlaylists = ownRes.mine;
        if (!importState.targetPlaylistId && ownRes.mine.length) {
          importState.targetPlaylistId = ownRes.mine[0].rawId;
        }

        var savedRes = await fetchAllCollectedPlaylists(session.uid, ownPlaylistIdSet);
        savedPlaylistIdSet = savedRes.seenSet;
        libraryState.savedPlaylists = savedRes.saved;
        libraryState.collectDiag = '自建 ' + ownRes.mine.length + ' 个 | ' + savedRes.diag;

        if (libraryState.likedId) {
          var likedAll = await fetchAllPlaylistTracks(libraryState.likedId, SOURCE_OWN, likedExpected).catch(function () {
            return { tracks: [], total: likedExpected };
          });
          // 如果 source=5 没拿到而预期有歌，回退试一次 source=13
          if (!likedAll.tracks.length) {
            likedAll = await fetchAllPlaylistTracks(libraryState.likedId, SOURCE_LIKED, likedExpected).catch(function () {
              return { tracks: [], total: likedExpected };
            });
          }
          libraryState.likedTracks = likedAll.tracks;
          libraryState.likedTotal = likedAll.total || likedAll.tracks.length;
        }
        libraryState.loaded = true;
      } catch (e) {
        libraryState.error = e.message || '读取我的曲库失败';
      } finally {
        libraryState.loading = false;
        refreshUI();
      }
    }

    async function loadStats() {
      var s = requireSession();
      libraryState.loading = true;
      libraryState.error = '';
      refreshUI();
      try {
        var res = await Promise.all([
          apiGet('ucenter/playdata/user_data', { userId: s.uid }),
          apiGet('ucenter/playdata/play_ranking', { userId: s.uid }),
          apiGet('play/month/report/summary').catch(function () { return null; }),
        ]);
        libraryState.statsData = res[0] || {};
        libraryState.statsTop = ((res[1] && res[1].musicList) || []).map(toSong);
        var lines = [];
        var report = res[2];
        if (report && report.monthReport) {
          var m = report.monthReport;
          var mLine = [m.monthDesc || '', m.listenTotal ? m.listenTotal + ' 首' : '', m.listenChain || ''].filter(Boolean).join(' · ');
          if (mLine) lines.push(mLine);
        }
        if (report && report.weekReport && report.weekReport.name) {
          lines.push('本周最爱：《' + report.weekReport.name + '》 - ' + (report.weekReport.artist || ''));
        }
        libraryState.statsSummaryLines = lines;
        if (report && report.weekReport && report.weekReport.id) {
          var wk = await apiGet('service/music/info', { musicId: report.weekReport.id }).catch(function () { return null; });
          libraryState.statsWeekTrack = wk && wk.id ? toSong(wk) : null;
        }
      } catch (e) {
        libraryState.error = e.message || '加载听歌统计失败';
      } finally {
        libraryState.loading = false;
        refreshUI();
      }
    }

    // ---------------- 扫码登录（修复 status=1） / 凭据 / VIP 探测 ----------------
    function stopQrPolling() {
      if (qrPollTimer) {
        clearInterval(qrPollTimer);
        qrPollTimer = null;
      }
      qrState.polling = false;
    }

    async function startQrLogin() {
      stopQrPolling();
      qrState.active = true;
      qrState.error = '';
      qrState.qrCode = '';
      qrState.qrUrl = '';
      qrState.statusText = '正在生成登录二维码…';
      refreshUI();
      try {
        var data = await apiGet('ucenter/login/qrCode', null, { sessionInQuery: false });
        var code = safeStr(data && data.qrCode);
        if (!code) throw new Error('波点未返回登录二维码，请重试');
        qrState.qrCode = code;
        qrState.qrUrl = 'https://bodian-oia.kuwo.cn/bodian/download.html?pageName=login_pc&pt=3&id=' + encodeURIComponent(code);
        qrState.statusText = '等待扫码 · 请使用波点音乐 App 扫一扫';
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
            qrState.statusText = '二维码已超时，请点击刷新重试';
            refreshUI();
            return;
          }
          try {
            var stRes = await apiGet('ucenter/login/qrCodeStatus', { qrCode: qrState.qrCode }, { sessionInQuery: false });
            var st = Number(stRes && stRes.status);
            if (st === 1 || st === 0) return;
            if (st === 2) {
              stopQrPolling();
              qrState.statusText = '二维码已过期，请点击刷新';
              refreshUI();
              return;
            }
            if (st === 3) {
              stopQrPolling();
              qrState.statusText = '手机已确认，正在获取账号会话…';
              refreshUI();
              var loginData = await apiPost('ucenter/users/login', { authType: 10, qrCode: qrState.qrCode }, { sessionInQuery: false });
              var uid = safeStr(loginData && (loginData.id || (loginData.userInfo && loginData.userInfo.id)));
              var token = safeStr(loginData && loginData.token);
              if (!uid || !token) throw new Error('波点未返回有效会话');
              var initVip = extractVipInfo(loginData.userInfo, loginData);
              var sessObj = {
                uid: uid,
                token: token,
                nickname: safeTrim(loginData.userInfo && loginData.userInfo.nickname) || '波点用户',
                avatar: coverUrl(loginData.userInfo && loginData.userInfo.headImg, false),
                isVip: initVip.isVip,
                vipLabel: initVip.vipLabel,
                vipExpireText: initVip.vipExpireText,
                vipVerifiedByProbe: false,
                vipDiagSummary: initVip.vipDiagSummary,
              };
              await saveSession(sessObj);
              try {
                var prof = await loadProfile(uid);
                sessObj.nickname = prof.nickname || sessObj.nickname;
                sessObj.avatar = prof.avatar || sessObj.avatar;
                if (prof.vipExpireText) sessObj.vipExpireText = prof.vipExpireText;
                if (prof.isVip) {
                  sessObj.isVip = true;
                  sessObj.vipLabel = prof.vipLabel || sessObj.vipLabel;
                  sessObj.vipVerifiedByProbe = Boolean(prof.vipVerifiedByProbe && !sessObj.vipExpireText);
                }
                if (prof.vipDiagSummary && prof.vipDiagSummary.indexOf('未下发') === -1) {
                  sessObj.vipDiagSummary = prof.vipDiagSummary;
                }
                await saveSession(sessObj);
              } catch (ignored) {}
              clearAccountCaches();
              qrState.active = false;
              qrState.statusText = '';
              if (ctx.ui && typeof ctx.ui.haptic === 'function') ctx.ui.haptic('success');
              toast('登录成功，欢迎 ' + sessObj.nickname);
              refreshUI();
              loadLibrary(true);
              return;
            }
            qrState.statusText = '已扫码，请在手机上点击「确认登录」';
            refreshUI();
          } catch (pollErr) {
            // 忽略单次抖动
          }
        }, 2000);
      } catch (e) {
        stopQrPolling();
        qrState.error = e.message || '获取二维码失败';
        qrState.statusText = '';
        refreshUI();
      }
    }

    async function refreshAccountStatus() {
      var s = requireSession();
      var prof = await loadProfile(s.uid);
      var updated = {
        uid: s.uid,
        token: s.token,
        nickname: prof.nickname || s.nickname,
        avatar: prof.avatar || s.avatar,
        isVip: prof.isVip || s.isVip,
        vipLabel: prof.isVip ? prof.vipLabel : (s.vipLabel || '普通用户'),
        vipExpireText: prof.vipExpireText || s.vipExpireText || '',
        vipVerifiedByProbe: prof.vipVerifiedByProbe,
        vipDiagSummary: prof.vipDiagSummary || s.vipDiagSummary || '',
      };
      await saveSession(updated);
      toast(updated.isVip
        ? ('已刷新：' + updated.vipLabel + (updated.vipExpireText ? ' 至 ' + updated.vipExpireText : '（权益探测有效）'))
        : '已刷新：当前为普通账号');
      refreshUI();
    }

    async function applyManualSession(uidVal, tokenVal, devidVal) {
      var uid = digitsOnly(uidVal);
      var token = safeTrim(tokenVal);
      var dev = safeTrim(devidVal);
      if (!uid || !token) throw new Error('请填写有效的 uid（纯数字）与 token');
      if (dev && dev.length >= 16) {
        deviceId = dev;
        await ctx.storage.set(STORE_DEVID, deviceId);
      }
      var oldSession = session;
      session = { uid: uid, token: token, nickname: '波点用户', avatar: '', isVip: false, vipLabel: '普通用户', vipExpireText: '', vipVerifiedByProbe: false, vipDiagSummary: '' };
      try {
        var prof = await loadProfile(uid);
        session.nickname = prof.nickname;
        session.avatar = prof.avatar;
        session.isVip = prof.isVip;
        session.vipLabel = prof.vipLabel;
        session.vipExpireText = prof.vipExpireText;
        session.vipVerifiedByProbe = prof.vipVerifiedByProbe;
        session.vipDiagSummary = prof.vipDiagSummary;
        await saveSession(session);
        clearAccountCaches();
        tokenDraft.error = '';
        toast('凭据验证通过，欢迎 ' + session.nickname);
        loadLibrary(true);
      } catch (err) {
        session = oldSession;
        throw err;
      }
    }

    // ---------------- 源自 melune-playlist-import v2.1.0 的智能匹配与分卷写入引擎 ----------------
    function sleep(ms) {
      return new Promise(function (resolve) { setTimeout(resolve, Math.max(0, ms || 0)); });
    }

    function normalizeMatchText(input) {
      return safeStr(input)
        .toLowerCase()
        .replace(/[\uFF01-\uFF5E]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xfee0); })
        .replace(/[（(\[【][^）)\]】]{0,40}[）)\]】]/g, ' ')
        .replace(/[^0-9a-zA-Z\u00c0-\u024f\u0400-\u04ff\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    function splitArtistTokens(artist) {
      var raw = safeStr(artist).split(/\s*(?:\/|、|&|,|，|\||;|\bfeat\.?\b|\bft\.?\b|\bx\b)\s*/i);
      var out = [];
      for (var i = 0; i < raw.length; i += 1) {
        var norm = normalizeMatchText(raw[i]);
        if (norm.length >= 1) out.push(norm);
      }
      return out;
    }

    function scoreCandidateV2(source, candidate) {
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
        for (var si = 0; si < srcArtists.length; si += 1) {
          var sa = srcArtists[si];
          for (var ci = 0; ci < candArtists.length; ci += 1) {
            var ca = candArtists[ci];
            if (ca === sa || ca.indexOf(sa) !== -1 || sa.indexOf(ca) !== -1) {
              artistMatched = true;
              break;
            }
          }
          if (artistMatched) break;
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

    function pickBestCandidateV2(source, candidates) {
      if (!Array.isArray(candidates) || !candidates.length) return null;
      var best = null;
      var bestScore = -999;
      for (var i = 0; i < candidates.length; i += 1) {
        var s = scoreCandidateV2(source, candidates[i]);
        if (s > bestScore) {
          bestScore = s;
          best = candidates[i];
        }
      }
      return bestScore >= 38 ? { song: best, score: bestScore } : null;
    }

    function isPlaylistCapacityError(err) {
      var msg = safeStr((err && (err.message || err.errmsg)) || err);
      return PLAYLIST_CAPACITY_ERROR_RE.test(msg);
    }

    function buildSplitPlaylistName(baseName, volumeIndex) {
      var clean = safeTrim(baseName || '波点导入') || '波点导入';
      if (volumeIndex <= 1) return clean.slice(0, 40);
      var suffix = ' (' + volumeIndex + ')';
      return clean.slice(0, Math.max(1, 40 - suffix.length)) + suffix;
    }

    async function searchKugouWithRetry(keyword) {
      var kw = safeTrim(keyword);
      if (!kw || !ctx.kugou || typeof ctx.kugou.searchSongs !== 'function') return [];
      for (var att = 0; att < 2; att += 1) {
        try {
          var res = await ctx.kugou.searchSongs(kw, 1, 8);
          var list = (res && res.songs) || [];
          return list;
        } catch (err) {
          if (att === 0) await sleep(350);
        }
      }
      return [];
    }

    /**
     * 多级关键词降级匹配（v1.2.3 提升大歌单匹配率）：
     * 1. 原始歌名 + 主歌手
     * 2. 去括号纯净歌名 + 主歌手
     * 3. 仅纯净歌名（处理合唱/英文名/译名差异）
     */
    async function matchToKugouScored(track) {
      if (!ctx.kugou || typeof ctx.kugou.searchSongs !== 'function') return null;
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
        var hit = pickBestCandidateV2(track, songs);
        if (hit && (!bestHit || hit.score > bestHit.score)) {
          bestHit = hit;
        }
        // 已拿到高置信匹配则立即停止降级搜索，节省请求
        if (bestHit && bestHit.score >= 70) break;
      }
      return bestHit;
    }

    async function resolveSafeImportName(rawName) {
      var clean = safeTrim(rawName) || '波点歌单';
      var reservedRe = /^(?:我喜欢|我喜欢的音乐|我喜欢的歌曲|我收藏的|我收藏的音乐|我的喜欢|我的收藏|默认收藏|默认列表|本地音乐|红心歌单|喜欢|likes?|favorites?)$/i;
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
      var nameSet = {};
      for (var i = 0; i < existing.length; i += 1) {
        var nm = safeTrim(existing[i] && existing[i].name).toLowerCase();
        if (nm) nameSet[nm] = 1;
      }
      var candidate = clean;
      if (nameSet[candidate.toLowerCase()]) {
        candidate = clean + '（波点）';
      }
      var seq = 2;
      while (nameSet[candidate.toLowerCase()] && seq <= 20) {
        candidate = clean + '（' + seq + '）';
        seq += 1;
      }
      return candidate;
    }

    function computeStudioStats() {
      var total = importStudio.items.length;
      var high = 0;
      var low = 0;
      var miss = 0;
      var selected = 0;
      for (var i = 0; i < total; i += 1) {
        var it = importStudio.items[i];
        if (it.status === 'high') high += 1;
        else if (it.status === 'low') low += 1;
        else miss += 1;
        if (it.checked && it.matchSong) selected += 1;
      }
      return { total: total, high: high, low: low, miss: miss, selected: selected };
    }

    function compactSongForCheckpoint(song) {
      if (!song || !song.hash) return null;
      return {
        id: safeStr(song.id || song.hash),
        hash: safeStr(song.hash),
        hash320: song.hash320 || undefined,
        hashFlac: song.hashFlac || undefined,
        hashHigh: song.hashHigh || undefined,
        mixSongId: song.mixSongId || undefined,
        albumId: song.albumId || undefined,
        title: safeStr(song.title),
        artist: safeStr(song.artist),
        album: safeStr(song.album),
        duration: Number(song.duration || 0),
        coverUrl: safeStr(song.coverUrl),
      };
    }

    async function saveImportCheckpoint(checkedCount) {
      if (!importStudio.items.length) return;
      var snap = {
        version: 1,
        title: importStudio.title,
        safeName: importStudio.safeName,
        cursor: Math.min(checkedCount, importStudio.items.length),
        updatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
        items: importStudio.items.map(function (it) {
          return {
            source: {
              title: safeStr(it.source && it.source.title),
              artist: safeStr(it.source && it.source.artist),
              duration: Number((it.source && it.source.duration) || 0),
              coverUrl: safeStr(it.source && it.source.coverUrl),
            },
            matchSong: compactSongForCheckpoint(it.matchSong),
            score: Number(it.score || 0),
            status: it.status || 'miss',
            checked: Boolean(it.checked),
          };
        }),
      };
      savedImportCheckpoint = snap;
      await ctx.storage.set(STORE_IMPORT_CKPT, snap).catch(function () {});
    }

    async function clearImportCheckpoint() {
      savedImportCheckpoint = null;
      await ctx.storage.remove(STORE_IMPORT_CKPT).catch(function () {});
    }

    function getStudioFilteredItems() {
      var f = importStudio.filter;
      var kw = normalizeMatchText(importStudio.keyword);
      var out = [];
      for (var i = 0; i < importStudio.items.length; i += 1) {
        var it = importStudio.items[i];
        var hasMatch = Boolean(it.matchSong && it.matchSong.hash);
        if (f === 'selected' && (!hasMatch || !it.checked)) continue;
        else if (f === 'high' && it.status !== 'high') continue;
        else if (f === 'low' && it.status !== 'low') continue;
        else if (f === 'miss' && it.status !== 'miss') continue;
        if (kw) {
          var hay = normalizeMatchText(
            safeStr(it.source && it.source.title) + ' ' +
            safeStr(it.source && it.source.artist) + ' ' +
            safeStr(it.matchSong && it.matchSong.title) + ' ' +
            safeStr(it.matchSong && it.matchSong.artist)
          );
          if (hay.indexOf(kw) === -1) continue;
        }
        out.push(it);
      }
      return out;
    }

    function collectStudioSelectedSongs() {
      var out = [];
      var seenHash = {};
      for (var i = 0; i < importStudio.items.length; i += 1) {
        var it = importStudio.items[i];
        if (!it.checked || !it.matchSong) continue;
        var h = safeStr(it.matchSong.hash).toLowerCase();
        if (importStudio.dedupeByHash && h) {
          if (seenHash[h]) continue;
          seenHash[h] = 1;
        }
        out.push(it.matchSong);
      }
      return out;
    }

    async function searchStudioSwapCandidates(query) {
      var q = safeTrim(query);
      importStudio.swapQuery = q;
      if (!q || !ctx.kugou || typeof ctx.kugou.searchSongs !== 'function') {
        importStudio.swapCandidates = [];
        refreshUI();
        return;
      }
      importStudio.swapSearching = true;
      refreshUI();
      try {
        var res = await ctx.kugou.searchSongs(q, 1, 8);
        var list = (res && res.songs) || [];
        importStudio.swapCandidates = list.slice(0, 8);
      } catch (e) {
        importStudio.swapCandidates = [];
        toast('搜索替换候选失败');
      } finally {
        importStudio.swapSearching = false;
        refreshUI();
      }
    }

    async function writeTracksInBatches(initialListId, baseName, tracksToAdd, allowAutoSplit) {
      var activeListId = initialListId;
      var volumeIndex = 1;
      var volumeNames = [baseName];
      var totalAdded = 0;
      var failedBatches = 0;
      importState.progressCurrent = 0;
      importState.progressTotal = tracksToAdd.length;
      importState.progressLabel = '正在写入「' + baseName + '」…';
      refreshUI();

      for (var offset = 0; offset < tracksToAdd.length; offset += WRITE_BATCH_SIZE) {
        var batch = tracksToAdd.slice(offset, offset + WRITE_BATCH_SIZE);
        var batchOk = false;
        for (var attempt = 0; attempt < 3; attempt += 1) {
          try {
            var added = await ctx.kugou.addTracksToPlaylist(String(activeListId), batch);
            totalAdded += Number(added || batch.length);
            batchOk = true;
            break;
          } catch (err) {
            if (allowAutoSplit && isPlaylistCapacityError(err) && volumeIndex < 8) {
              volumeIndex += 1;
              var nextVolName = buildSplitPlaylistName(baseName, volumeIndex);
              var nextCreated = await ctx.kugou.createPlaylist(nextVolName, Boolean(importStudio.createPrivate));
              var nextId = nextCreated && (nextCreated.listId || nextCreated.id);
              if (!nextId) throw err;
              activeListId = String(nextId);
              volumeNames.push(nextVolName);
              importState.progressLabel = '容量已满，自动分卷写入「' + nextVolName + '」…';
              refreshUI();
              attempt = -1;
              continue;
            }
            if (attempt < 2) await sleep(attempt === 0 ? 600 : 1400);
          }
        }
        if (!batchOk) failedBatches += 1;
        importState.progressCurrent = Math.min(tracksToAdd.length, offset + batch.length);
        importState.progressLabel = '已写入 ' + importState.progressCurrent + '/' + tracksToAdd.length + ' 首…';
        refreshUI();
      }
      return { totalAdded: totalAdded, failedBatches: failedBatches, volumeNames: volumeNames, finalListId: activeListId };
    }

    async function runStudioMatchLoop(startCursor) {
      importStudio.active = true;
      importStudio.phase = 'matching';
      importStudio.stopRequested = false;
      importStudio.swapTargetIdx = -1;
      importStudio.matchedChecked = startCursor;

      importState.busy = true;
      importState.progressCurrent = startCursor;
      importState.progressTotal = importStudio.items.length;
      importState.progressLabel = '正在 3 路并发智能匹配酷狗曲库…';
      importState.notice = '';
      importState.lastImportedListId = '';
      refreshUI();

      try {
        var total = importStudio.items.length;
        var cursor = startCursor;
        var finished = startCursor;
        var matchedCount = 0;
        var seenHashes = {};
        for (var si = 0; si < startCursor; si += 1) {
          var prevH = importStudio.items[si] && importStudio.items[si].matchSong && importStudio.items[si].matchSong.hash;
          if (prevH) {
            seenHashes[safeStr(prevH).toLowerCase()] = 1;
            matchedCount += 1;
          }
        }
        var lastCheckpointAt = startCursor;
        var savingCkpt = false;

        async function runWorker() {
          while (!importStudio.stopRequested) {
            var idx = cursor;
            cursor += 1;
            if (idx >= total) break;
            var item = importStudio.items[idx];
            var hit = await matchToKugouScored(item.source).catch(function () { return null; });
            if (hit && hit.song) {
              var hh = safeStr(hit.song.hash).toLowerCase();
              var isDup = importStudio.dedupeByHash && hh && Boolean(seenHashes[hh]);
              if (hh) seenHashes[hh] = 1;
              item.matchSong = hit.song;
              item.score = hit.score;
              item.status = hit.score >= 70 ? 'high' : 'low';
              item.checked = !isDup;
              matchedCount += 1;
            } else {
              item.status = 'miss';
              item.checked = false;
            }
            finished += 1;
            importStudio.matchedChecked = finished;
            importState.progressCurrent = finished;
            if (!savingCkpt && (finished - lastCheckpointAt >= CHECKPOINT_INTERVAL || finished === total)) {
              savingCkpt = true;
              lastCheckpointAt = finished;
              await saveImportCheckpoint(finished).finally(function () { savingCkpt = false; });
            }
            if (finished % 4 === 0 || finished === total) {
              importState.progressLabel = '匹配中 ' + finished + '/' + total + '（命中 ' + matchedCount + ' 首）';
              refreshUI();
            }
          }
        }

        var workers = [];
        var wCount = Math.min(3, Math.max(1, total - startCursor));
        for (var w = 0; w < wCount; w += 1) workers.push(runWorker());
        await Promise.all(workers);

        await saveImportCheckpoint(finished);
        importStudio.phase = 'ready';
        if (ctx.ui && typeof ctx.ui.haptic === 'function') ctx.ui.haptic('success');
        if (importStudio.stopRequested) {
          toast('已暂停并保存断点：' + finished + '/' + total + ' 首，随时可继续');
        } else {
          toast('匹配完成：命中 ' + matchedCount + '/' + total + ' 首，可筛选/替换后写入');
        }
      } catch (e) {
        importStudio.phase = 'ready';
        toast('匹配出错：' + (e.message || '未知错误'));
      } finally {
        importStudio.stopRequested = false;
        importState.busy = false;
        refreshUI();
      }
    }

    async function resumeSavedImportCheckpoint(jumpToPreview) {
      if (!savedImportCheckpoint || !Array.isArray(savedImportCheckpoint.items) || !savedImportCheckpoint.items.length) {
        toast('没有可恢复的断点快照');
        return;
      }
      var existingPls = [];
      try {
        if (ctx.kugou && typeof ctx.kugou.listUserPlaylists === 'function') {
          existingPls = (await ctx.kugou.listUserPlaylists()) || [];
        }
      } catch (e) {
        existingPls = [];
      }
      importStudio.active = true;
      importStudio.title = safeStr(savedImportCheckpoint.title) || '断点恢复歌单';
      importStudio.safeName = safeStr(savedImportCheckpoint.safeName) || importStudio.title;
      importStudio.targetMode = 'new';
      importStudio.userPlaylists = existingPls.filter(function (pl) { return pl && (pl.listId || pl.id) && pl.isOwner !== false; });
      importStudio.selectedExistingId = importStudio.userPlaylists.length ? String(importStudio.userPlaylists[0].listId || importStudio.userPlaylists[0].id) : '';
      importStudio.items = savedImportCheckpoint.items.map(function (raw, idx) {
        return {
          index: idx,
          source: raw.source || { title: '未知歌曲', artist: '' },
          checked: Boolean(raw.checked),
          status: raw.status || 'miss',
          score: Number(raw.score || 0),
          matchSong: raw.matchSong || null,
        };
      });
      importStudio.filter = 'all';
      importStudio.keyword = '';
      importStudio.displayLimit = IMPORT_PREVIEW_STEP;
      importStudio.swapTargetIdx = -1;
      importStudio.summaryText = '';
      importStudio.volumeNames = [];
      importStudio.returnToDetail = false;
      var cur = Math.min(Number(savedImportCheckpoint.cursor || 0), importStudio.items.length);
      if (jumpToPreview || cur >= importStudio.items.length) {
        importStudio.matchedChecked = cur;
        importStudio.phase = 'ready';
        refreshUI();
      } else {
        await runStudioMatchLoop(cur);
      }
    }

    async function startImportStudio(title, songs, fromDetail) {
      if (importState.busy) {
        toast('已有导入任务正在运行');
        return;
      }
      if (!songs || !songs.length) {
        toast('没有可导入的曲目');
        return;
      }
      if (!ctx.kugou || typeof ctx.kugou.createPlaylist !== 'function' || typeof ctx.kugou.addTracksToPlaylist !== 'function') {
        toast('当前宿主未授予歌单写入权限');
        return;
      }
      var safeName = await resolveSafeImportName(title);
      var existingPls = [];
      try {
        if (typeof ctx.kugou.listUserPlaylists === 'function') {
          existingPls = (await ctx.kugou.listUserPlaylists()) || [];
        }
      } catch (e) {
        existingPls = [];
      }
      importStudio.active = true;
      importStudio.title = safeTrim(title) || '波点歌单';
      importStudio.safeName = safeName;
      importStudio.targetMode = 'new';
      importStudio.userPlaylists = existingPls.filter(function (pl) { return pl && (pl.listId || pl.id) && pl.isOwner !== false; });
      importStudio.selectedExistingId = importStudio.userPlaylists.length ? String(importStudio.userPlaylists[0].listId || importStudio.userPlaylists[0].id) : '';
      importStudio.items = songs.map(function (s, idx) {
        return { index: idx, source: s, checked: false, status: 'miss', score: 0, matchSong: null };
      });
      importStudio.filter = 'all';
      importStudio.keyword = '';
      importStudio.displayLimit = IMPORT_PREVIEW_STEP;
      importStudio.swapTargetIdx = -1;
      importStudio.summaryText = '';
      importStudio.volumeNames = [];
      importStudio.returnToDetail = Boolean(fromDetail);
      await runStudioMatchLoop(0);
    }

    async function retryStudioMissed() {
      if (importState.busy) return;
      var missed = [];
      for (var i = 0; i < importStudio.items.length; i += 1) {
        if (!importStudio.items[i].matchSong) missed.push(importStudio.items[i]);
      }
      if (!missed.length) {
        toast('没有未匹配曲目');
        return;
      }
      importState.busy = true;
      importState.progressCurrent = 0;
      importState.progressTotal = missed.length;
      importState.progressLabel = '正在重试未匹配曲目 (0/' + missed.length + ')…';
      refreshUI();
      try {
        var recovered = 0;
        for (var j = 0; j < missed.length; j += 1) {
          var item = missed[j];
          var hit = await matchToKugouScored(item.source).catch(function () { return null; });
          if (hit && hit.song) {
            item.matchSong = hit.song;
            item.score = hit.score;
            item.status = hit.score >= 70 ? 'high' : 'low';
            item.checked = true;
            recovered += 1;
          }
          importState.progressCurrent = j + 1;
          if ((j + 1) % 3 === 0 || j === missed.length - 1) {
            importState.progressLabel = '重试 ' + (j + 1) + '/' + missed.length + '（新命中 ' + recovered + ' 首）';
            refreshUI();
          }
          if ((j + 1) % 8 === 0) await sleep(80);
        }
        toast('重试完成：新命中 ' + recovered + '/' + missed.length + ' 首');
      } finally {
        importState.busy = false;
        refreshUI();
      }
    }

    async function confirmStudioImport() {
      if (importState.busy) return;
      var selectedSongs = collectStudioSelectedSongs();
      if (!selectedSongs.length) {
        toast('请至少勾选 1 首已匹配曲目');
        return;
      }
      importStudio.phase = 'importing';
      importState.busy = true;
      importState.notice = '';
      importState.lastImportedListId = '';
      refreshUI();
      try {
        var targetId = '';
        var targetName = importStudio.safeName;
        var allowSplit = importStudio.targetMode === 'new';

        if (importStudio.targetMode === 'existing' && importStudio.selectedExistingId) {
          targetId = importStudio.selectedExistingId;
          for (var i = 0; i < importStudio.userPlaylists.length; i += 1) {
            var pl = importStudio.userPlaylists[i];
            if (String(pl.listId || pl.id) === targetId) {
              targetName = pl.name || '现有歌单';
              break;
            }
          }
        } else {
          importState.progressLabel = '正在创建「' + targetName + '」…';
          refreshUI();
          var created = await ctx.kugou.createPlaylist(targetName, Boolean(importStudio.createPrivate));
          targetId = safeStr(created && (created.listId || created.id));
          if (!targetId) throw new Error('创建云端歌单失败，请确认弥音酷狗账号已登录');
        }

        importStudio.lastImportedSongs = selectedSongs;
        var res = await writeTracksInBatches(targetId, targetName, selectedSongs, allowSplit);
        if (typeof ctx.kugou.refreshPlaylists === 'function') {
          await ctx.kugou.refreshPlaylists().catch(function () {});
        }
        importState.lastImportedListId = targetId;
        importState.lastImportedName = targetName;
        importStudio.volumeNames = res.volumeNames;
        importStudio.phase = 'done';
        var volInfo = res.volumeNames.length > 1
          ? ('（超容量自动分卷：' + res.volumeNames.join('、') + '）')
          : ('至「' + targetName + '」');
        importStudio.summaryText = '已写入 ' + res.totalAdded + ' 首' + volInfo + (res.failedBatches ? ' · ' + res.failedBatches + ' 批失败跳过' : '');
        importState.notice = importStudio.summaryText;
        importState.noticeTone = 'success';
        await clearImportCheckpoint();
        importHistory = [
          {
            name: targetName,
            matched: res.totalAdded,
            total: importStudio.items.length,
            at: new Date().toISOString().slice(0, 16).replace('T', ' '),
          },
        ].concat(importHistory).slice(0, 8);
        await ctx.storage.set(STORE_IMPORT_HIST, importHistory).catch(function () {});
        if (ctx.ui && typeof ctx.ui.haptic === 'function') ctx.ui.haptic('success');
        toast('导入完成：' + res.totalAdded + ' 首', 3500);
      } catch (e) {
        importStudio.phase = 'ready';
        importState.notice = '导入失败：' + (e.message || '未知错误');
        importState.noticeTone = 'error';
        toast(importState.notice, 3500);
      } finally {
        importState.busy = false;
        refreshUI();
      }
    }

    async function importTracksToMelune(title, songs) {
      return startImportStudio(title, songs, Boolean(detailView));
    }

    function parsePlaylistIdFromInput(text) {
      var raw = safeTrim(text);
      if (!raw) return '';
      var m1 = /(?:playlistId|playListId|playlist\/info|id)[=\/:](\d{4,})/i.exec(raw);
      if (m1) return m1[1];
      var m2 = /(\d{5,})/.exec(raw);
      if (m2) return m2[1];
      return '';
    }

    function parseTrackLines(text) {
      var lines = safeStr(text).split(/\r?\n/);
      var out = [];
      for (var i = 0; i < lines.length; i += 1) {
        var line = safeTrim(lines[i]);
        if (!line) continue;
        var linkMatch = /play_detail\/(\d+)/i.exec(line);
        if (linkMatch) out.push({ kind: 'id', value: linkMatch[1] });
        else if (/^\d+$/.test(line)) out.push({ kind: 'id', value: line });
        else out.push({ kind: 'query', value: line.replace(/^\d+[\.、\s]+/, '') });
      }
      return out;
    }

    async function runBatchImportToBodian() {
      requireSession();
      var targetPid = safeTrim(importState.targetPlaylistId);
      if (!targetPid) throw new Error('请先在「我的 → 自建歌单」创建或选择一个目标波点歌单');
      var items = parseTrackLines(importState.batchText);
      if (!items.length) throw new Error('请先粘贴歌曲 ID、酷我歌曲链接或「歌名 - 歌手」清单');
      importState.busy = true;
      importState.progressCurrent = 0;
      importState.progressTotal = items.length;
      importState.progressLabel = '正在解析并匹配曲目…';
      importState.notice = '';
      refreshUI();
      try {
        var musicIds = [];
        var seen = {};
        for (var i = 0; i < items.length; i += 1) {
          importState.progressCurrent = i + 1;
          var it = items[i];
          if (it.kind === 'id') {
            if (!seen[it.value]) {
              seen[it.value] = 1;
              musicIds.push(Number(it.value));
            }
          } else {
            var qRes = await apiGet('search/music/list', { keyword: it.value, pn: 0, rn: 1, correct: 1 }).catch(function () { return null; });
            var first = qRes && qRes.resultList && qRes.resultList[0];
            if (first && first.id && !seen[String(first.id)]) {
              seen[String(first.id)] = 1;
              musicIds.push(Number(first.id));
            }
          }
          if (i % 3 === 0) refreshUI();
        }
        if (!musicIds.length) throw new Error('未匹配到任何有效波点曲目');
        importState.progressLabel = '正在写入波点歌单（' + musicIds.length + ' 首）…';
        refreshUI();
        await apiPost('service/playlist/music', { playListId: Number(targetPid), musicIdList: musicIds });
        importState.notice = '成功导入 ' + musicIds.length + ' 首曲目到波点歌单！';
        importState.noticeTone = 'success';
        toast(importState.notice);
        loadLibrary(true);
      } catch (e) {
        importState.notice = '批量导入失败：' + (e.message || '未知错误');
        importState.noticeTone = 'error';
        toast(importState.notice);
      } finally {
        importState.busy = false;
        refreshUI();
      }
    }

    // ---------------- UI 渲染 ----------------
    function toTrackItems(tracks, actionName, secondaryAction, showRank) {
      var list = Array.isArray(tracks) ? tracks : [];
      var out = [];
      for (var i = 0; i < list.length; i += 1) {
        var s = list[i];
        var item = {
          id: s.id || String(i),
          title: s.title || '未知歌曲',
          artist: (s.artist || '未知歌手') + (s.album ? ' · ' + s.album : ''),
          coverUrl: coverUrl(s.coverUrl, false),
          rank: showRank ? i + 1 : undefined,
          badge: s.unavailable ? '受限' : formatDuration(s.duration),
          badgeTone: s.unavailable ? 'warning' : 'muted',
          action: actionName,
          payload: { index: i, bdId: s._bdId || '' },
        };
        if (secondaryAction) {
          item.secondaryAction = {
            label: secondaryAction.label,
            icon: secondaryAction.icon || 'check',
            action: secondaryAction.action,
            payload: { index: i, bdId: s._bdId || '' },
          };
        }
        out.push(item);
      }
      return out;
    }

    function toGridItems(cards, actionName) {
      var cols = Array.isArray(cards) ? cards : [];
      var out = [];
      for (var i = 0; i < cols.length; i += 1) {
        var c = cols[i];
        out.push({
          id: c.id || String(i),
          title: c.name || '未命名',
          subtitle: c.subtitle || (c.owner ? c.owner : (c.trackCount ? c.trackCount + ' 首' : '')),
          badge: c.saved ? '已收藏' : (c.trackCount ? c.trackCount + '首' : ''),
          coverUrl: coverUrl(c.coverUrl, true),
          placeholderColor: '#0f766e',
          action: actionName,
          payload: {
            rawId: c.rawId || '',
            source: c.source || 0,
            title: c.name || '',
            songId: c.songId || '',
            coverUrl: coverUrl(c.coverUrl, false),
            subtitle: c.subtitle || '',
          },
        });
      }
      return out;
    }

    function gridCols() {
      return prefs.gridColumns === 2 ? 2 : 3;
    }

    function vipSubtitle() {
      if (!session) return '免登录可直接畅听免费无损，弥音全局搜索栏与解灰换源已就绪';
      var vipPart = session.isVip
        ? (session.vipLabel + (session.vipExpireText ? '（至 ' + session.vipExpireText + '）' : (session.vipVerifiedByProbe ? '（权益探测有效）' : ' 已激活')))
        : '普通账号（免费无损直通）';
      return vipPart + ' · 音质：' + (QUALITY_LABELS[prefs.quality] || '无损 FLAC');
    }

    function renderImportProgressBlock() {
      var blocks = [];
      if (importState.busy) {
        blocks.push({
          type: 'progress',
          label: importState.progressLabel || '处理中…',
          current: importState.progressCurrent,
          total: Math.max(1, importState.progressTotal),
          tone: 'accent',
        });
      } else if (importState.notice) {
        blocks.push({ type: 'notice', tone: importState.noticeTone, text: importState.notice });
        if (importState.lastImportedListId && ctx.ui && typeof ctx.ui.openPlaylist === 'function') {
          blocks.push({
            type: 'button-row',
            buttons: [
              { id: 'openImportedPl', label: '打开新歌单', action: 'openImportedMelunePlaylist', variant: 'primary' },
            ],
          });
        }
      }
      return blocks;
    }

    function renderImportStudioView() {
      var stats = computeStudioStats();
      var stepIdx = importStudio.phase === 'matching' ? 0 : (importStudio.phase === 'ready' ? 1 : 2);
      var secs = [
        {
          blocks: [
            {
              type: 'stepper',
              activeIndex: stepIdx,
              steps: [
                { label: '匹配曲库', status: stepIdx === 0 ? 'active' : 'done' },
                { label: '核对勾选', status: stepIdx === 1 ? 'active' : (stepIdx > 1 ? 'done' : 'idle') },
                { label: '写入弥音', status: importStudio.phase === 'done' ? 'done' : (importStudio.phase === 'importing' ? 'active' : 'idle') },
              ],
            },
            {
              type: 'compact-header',
              title: importStudio.safeName || importStudio.title,
              subtitle: '共 ' + stats.total + ' 首 · 已选 ' + stats.selected + ' 首',
              badge: '迁入工作台',
              tone: 'teal',
              backAction: { label: '返回', action: 'studioBack' },
              primaryAction: importStudio.phase === 'ready'
                ? { label: '确认导入', action: 'studioConfirmImport', disabled: !stats.selected }
                : (importStudio.phase === 'done' && importState.lastImportedListId ? { label: '打开歌单', action: 'openImportedMelunePlaylist' } : undefined),
            },
          ],
        },
      ];

      if (importState.busy) {
        var matchProgBlocks = [
          {
            type: 'progress',
            label: importState.progressLabel || '处理中…',
            current: importState.progressCurrent,
            total: Math.max(1, importState.progressTotal),
            tone: 'accent',
          },
        ];
        if (importStudio.phase === 'matching') {
          matchProgBlocks.push({
            type: 'button-row',
            buttons: [
              { id: 'stPause', label: '暂停并保存断点', action: 'studioPauseMatch', variant: 'secondary', allowWhileBusy: true },
            ],
          });
        }
        secs.push({ blocks: matchProgBlocks });
      }

      // 单曲替换 / 补搜工作台（对标 melune-playlist-import v2.1.0 核心能力）
      if (importStudio.phase === 'ready' && importStudio.swapTargetIdx >= 0 && importStudio.items[importStudio.swapTargetIdx]) {
        var swItem = importStudio.items[importStudio.swapTargetIdx];
        secs.push({
          title: '单曲替换纠错 / 手动补搜',
          blocks: [
            {
              type: 'compact-header',
              title: swItem.source.title,
              subtitle: '原歌手：' + (swItem.source.artist || '未知') + (swItem.source.duration ? ' · ' + formatDuration(swItem.source.duration) : ''),
              badge: swItem.matchSong ? '可替换' : '手动补全',
              tone: 'teal',
              backAction: { label: '返回预览', action: 'studioCloseSwap' },
            },
            {
              type: 'search-bar',
              id: 'studioSwapQuery',
              placeholder: '删减括号副标题或换关键词搜酷狗候选…',
              value: importStudio.swapQuery,
              submitLabel: importStudio.swapSearching ? '搜索中' : '搜索候选',
              action: 'studioRunSwapSearch',
              clearAction: 'studioRunSwapSearch',
            },
            {
              type: 'track-list',
              emptyText: importStudio.swapSearching ? '正在拉取酷狗候选…' : '暂无候选，可尝试仅输入歌名再搜',
              items: importStudio.swapCandidates.map(function (cand, ci) {
                var cScore = scoreCandidateV2(swItem.source, cand);
                return {
                  id: 'sw-' + (cand.hash || ci),
                  title: cand.title || '未知歌曲',
                  artist: (cand.artist || '未知歌手') + (cand.album ? ' · ' + cand.album : ''),
                  coverUrl: cand.coverUrl || '',
                  durationText: formatDuration(cand.duration),
                  badge: '选用 · ' + cScore + '分',
                  badgeTone: cScore >= 70 ? 'success' : 'accent',
                  action: 'studioApplySwap',
                  payload: { index: ci },
                };
              }),
            },
          ],
        });
        return { displayMode: 'page', subtitle: '替换曲目：' + swItem.source.title, sections: secs };
      }

      if (importStudio.phase === 'done') {
        secs.push({
          blocks: [
            { type: 'notice', tone: 'success', title: '迁入完成', text: importStudio.summaryText },
            {
              type: 'button-row',
              buttons: [
                { id: 'stOpenDone', label: '打开新歌单', action: 'openImportedMelunePlaylist', variant: 'primary' },
                { id: 'stPlayDone', label: '播放已导入', action: 'studioPlayImported', variant: 'secondary', disabled: !importStudio.lastImportedSongs.length },
              ],
            },
            {
              type: 'button-row',
              buttons: [
                { id: 'stCopyAllDone', label: '复制全部 (' + stats.total + ')', action: 'studioCopySource', variant: 'secondary' },
                { id: 'stCopyMissDone', label: '复制未匹配 (' + stats.miss + ')', action: 'studioCopyMissed', variant: 'secondary', disabled: !stats.miss },
              ],
            },
            {
              type: 'button-row',
              buttons: [
                { id: 'stBackReady', label: '返回核对/补搜', action: 'studioBackToReady', variant: 'secondary' },
              ],
            },
          ],
        });
        if (importHistory.length > 0) {
          secs.push({
            blocks: [
              {
                type: 'collapsible',
                id: 'bdImpHistDone',
                title: '最近导入记录',
                summary: importHistory.length + ' 条',
                blocks: [
                  {
                    type: 'steps',
                    items: importHistory.slice(0, 6).map(function (h) {
                      return {
                        label: h.name || '波点导入',
                        status: 'success',
                        detail: h.matched + '/' + h.total + ' · ' + h.at,
                      };
                    }),
                  },
                ],
              },
            ],
          });
        }
        return { displayMode: 'page', subtitle: '歌单迁入完成', sections: secs };
      }

      // 目标歌单与汇总
      secs.push({
        blocks: [
          {
            type: 'kv-grid',
            columns: 3,
            items: [
              { label: '高置信', value: stats.high + ' 首', accent: true },
              { label: '低置信待确认', value: stats.low + ' 首' },
              { label: '未找到', value: stats.miss + ' 首', muted: stats.miss === 0 },
            ],
          },
          {
            type: 'button-row',
            buttons: [
              { id: 'stPreviewPlay', label: '队列试听 (' + stats.selected + ')', action: 'studioPlayPreview', variant: 'secondary', disabled: !stats.selected },
              { id: 'stConfirmTop', label: '确认导入 ' + stats.selected + ' 首', action: 'studioConfirmImport', variant: 'primary', disabled: !stats.selected || importState.busy },
            ],
          },
          {
            type: 'segmented',
            id: 'stTargetMode',
            value: importStudio.targetMode,
            action: 'studioSetTargetMode',
            size: 'sm',
            options: [
              { id: 'new', label: '新建歌单' },
              { id: 'existing', label: '写入现有歌单' },
            ],
          },
        ],
      });

      if (importStudio.targetMode === 'new') {
        secs.push({
          blocks: [
            {
              type: 'text-input',
              id: 'stRenameInput',
              label: '新歌单名称',
              placeholder: '输入要创建的云端歌单名',
              value: importStudio.safeName,
              submitLabel: '改名',
              action: 'studioRenamePlaylist',
            },
            {
              type: 'collapsible',
              id: 'stPrefsCol',
              title: '导入偏好',
              summary: (importStudio.createPrivate ? '私密' : '公开') + (importStudio.dedupeByHash ? ' · 自动去重' : ' · 保留重复'),
              blocks: [
                {
                  type: 'toggle',
                  id: 'stDedupeHash',
                  label: '按酷狗 hash 自动去重',
                  value: importStudio.dedupeByHash,
                  action: 'studioToggleDedupeHash',
                },
                {
                  type: 'toggle',
                  id: 'stCreatePriv',
                  label: '创建为隐私歌单',
                  value: importStudio.createPrivate,
                  action: 'studioTogglePrivate',
                },
              ],
            },
          ],
        });
      } else {
        secs.push({
          title: '选择目标弥音歌单',
          blocks: [
            importStudio.userPlaylists.length
              ? {
                  type: 'filter-chips',
                  items: importStudio.userPlaylists.slice(0, 24).map(function (pl) {
                    var pid = String(pl.listId || pl.id);
                    return {
                      id: pid,
                      label: pl.name || '未命名',
                      active: importStudio.selectedExistingId === pid,
                      action: 'studioSelectExisting',
                      payload: { id: pid },
                    };
                  }),
                }
              : { type: 'notice', tone: 'warning', text: '未检测到可写入的自建弥音歌单，请切换为「新建歌单」。' },
          ],
        });
      }

      // 筛选与快捷勾选
      var filtered = getStudioFilteredItems();
      var shown = filtered.slice(0, importStudio.displayLimit || IMPORT_PREVIEW_STEP);
      var previewBlocks = [
        {
          type: 'filter-chips',
          items: [
            { id: 'all', label: '全部', count: stats.total, active: importStudio.filter === 'all', action: 'studioSetFilter', payload: { value: 'all' } },
            { id: 'selected', label: '将导入', count: stats.selected, active: importStudio.filter === 'selected', action: 'studioSetFilter', payload: { value: 'selected' } },
            { id: 'high', label: '高置信', count: stats.high, active: importStudio.filter === 'high', action: 'studioSetFilter', payload: { value: 'high' } },
            { id: 'low', label: '低置信待确认', count: stats.low, active: importStudio.filter === 'low', action: 'studioSetFilter', payload: { value: 'low' } },
            { id: 'miss', label: '未找到', count: stats.miss, active: importStudio.filter === 'miss', action: 'studioSetFilter', payload: { value: 'miss' } },
          ],
        },
        {
          type: 'search-bar',
          id: 'stFilterKw',
          placeholder: '搜索歌名或歌手实时筛选…',
          value: importStudio.keyword,
          submitLabel: '筛选',
          action: 'studioSetKeyword',
          clearAction: 'studioSetKeyword',
        },
        {
          type: 'button-row',
          buttons: [
            { id: 'stSelAll', label: '全选匹配', action: 'studioSelectAll', variant: 'secondary' },
            { id: 'stSelHigh', label: '仅高置信', action: 'studioSelectHigh', variant: 'secondary' },
            { id: 'stRetryMiss', label: '重试未找到', action: 'studioRetryMissed', variant: 'secondary', disabled: !stats.miss },
          ],
        },
        {
          type: 'button-row',
          buttons: [
            { id: 'stCopySrc', label: '复制全部 (' + stats.total + ')', action: 'studioCopySource', variant: 'secondary' },
            { id: 'stCopySel', label: '复制已选 (' + stats.selected + ')', action: 'studioCopySelected', variant: 'secondary', disabled: !stats.selected },
            { id: 'stCopyMiss', label: '复制未配 (' + stats.miss + ')', action: 'studioCopyMissed', variant: 'secondary', disabled: !stats.miss },
          ],
        },
        {
          type: 'track-list',
          emptyText: importStudio.phase === 'matching' ? '正在智能匹配，请稍候…' : '当前筛选下无曲目',
          items: shown.map(function (it) {
            var hasMatch = Boolean(it.matchSong && it.matchSong.hash);
            var badgeText = it.status === 'high' ? (it.score + '分') : (it.status === 'low' ? ('待核 ' + it.score) : '未找到');
            var tone = it.status === 'high' ? 'success' : (it.status === 'low' ? 'warning' : 'muted');
            return {
              id: 'st-' + it.index,
              title: hasMatch ? it.matchSong.title : it.source.title,
              artist: hasMatch
                ? (it.matchSong.artist + '  ←  ' + it.source.title)
                : (it.source.artist + ' · 未找到可点右侧补搜'),
              coverUrl: (it.matchSong && it.matchSong.coverUrl) || it.source.coverUrl || '',
              durationText: formatDuration((it.matchSong && it.matchSong.duration) || it.source.duration),
              badge: badgeText,
              badgeTone: tone,
              checked: hasMatch ? Boolean(it.checked) : false,
              action: hasMatch ? 'studioToggleItem' : 'studioOpenSwap',
              payload: { index: it.index },
              secondaryAction: {
                label: hasMatch ? '替换' : '补搜',
                icon: 'search',
                action: 'studioOpenSwap',
                payload: { index: it.index },
              },
            };
          }),
        },
      ];
      if (filtered.length > shown.length) {
        previewBlocks.push({
          type: 'button-row',
          buttons: [
            { id: 'stMore', label: '加载更多 (' + shown.length + '/' + filtered.length + ')', action: 'studioLoadMore', variant: 'secondary' },
          ],
        });
      }

      secs.push({ title: '核对预览（点击可勾选/取消）', blocks: previewBlocks });
      return { displayMode: 'page', subtitle: '导入：' + (importStudio.safeName || importStudio.title), sections: secs };
    }

    function renderDetailView() {
      var d = detailView;
      var secs = [];
      var secAction = null;
      if (d.kind === 'playlist') {
        secAction = d.mine
          ? { label: '导入', action: 'detailImportMelune' }
          : { label: d.saved ? '已收藏' : '收藏', action: 'detailToggleSave' };
      } else {
        secAction = { label: '导入', action: 'detailImportMelune' };
      }

      var shortCount = d.tracks ? (d.tracks.length + ' 首') : '0 首';
      var shortCreator = safeTrim(d.creator || '');
      var compactSub = [shortCreator, shortCount].filter(Boolean).join(' · ');

      secs.push({
        blocks: [
          {
            type: 'compact-header',
            title: d.title,
            subtitle: compactSub || d.subtitle,
            coverUrl: coverUrl(d.coverUrl, true),
            badge: d.badge || '',
            tone: 'teal',
            backAction: { label: '返回', action: 'detailBack' },
            primaryAction: d.tracks && d.tracks.length ? { label: '播放全部', action: 'detailPlayAll' } : undefined,
            secondaryAction: secAction || undefined,
          },
        ],
      });

      if (d.reportedTotal && d.tracks && d.reportedTotal > d.tracks.length) {
        secs.push({
          blocks: [
            {
              type: 'notice',
              tone: 'info',
              text: '已全量拉取 ' + d.tracks.length + ' / ' + d.reportedTotal + ' 首，其余 ' + (d.reportedTotal - d.tracks.length) + ' 首因地区或版权被服务端过滤。',
            },
          ],
        });
      }

      var impBlocks = renderImportProgressBlock();
      if (impBlocks.length) secs.push({ blocks: impBlocks });

      var extraBtns = [];
      var dtDup = d.tracks && d.tracks.length ? summarizeCopyDuplicates(d.tracks) : null;
      if (d.tracks && d.tracks.length) {
        extraBtns.push({ id: 'btnExportTxt', label: '复制清单', action: 'detailCopyText', variant: 'secondary' });
        if (dtDup && dtDup.exactDups > 0) {
          extraBtns.push({ id: 'btnExportDedup', label: '去重复制 (' + dtDup.unique + ')', action: 'detailCopyText', payload: { dedupe: true }, variant: 'secondary' });
        }
        extraBtns.push({ id: 'btnReloadCov', label: '刷新封面', action: 'detailReloadCover', variant: 'secondary' });
        if (d.kind === 'playlist' && !d.mine) {
          extraBtns.push({ id: 'btnImportMelune2', label: '导入弥音', action: 'detailImportMelune', variant: 'primary' });
        }
      }
      if (extraBtns.length) {
        secs.push({ blocks: [{ type: 'button-row', buttons: extraBtns }] });
      }
      if (dtDup && (dtDup.exactDups > 0 || dtDup.versionDups > 0 || dtDup.cyrillicCount > 0)) {
        var dtParts = [];
        if (dtDup.exactDups > 0) dtParts.push('含 ' + dtDup.exactDups + ' 首完全重复');
        if (dtDup.versionDups > 0) dtParts.push(dtDup.versionDups + ' 首同曲不同版本');
        if (dtDup.cyrillicCount > 0) dtParts.push(dtDup.cyrillicCount + ' 首俄语/西里尔曲目');
        secs.push({
          blocks: [
            {
              type: 'notice',
              tone: 'info',
              text: '清单检测：' + dtParts.join('、') + '。外部「歌单导入 v2.1.0」会误删俄语歌名及括号版本，建议直接用本插件「导入弥音」。',
            },
          ],
        });
      }
      var detailChunks = buildCopyChunkButtons(d.tracks, 'detailCopyText', 'dtcp');
      if (detailChunks.length) {
        secs.push({
          title: '大歌单分段复制（防剪贴板截断，每段 300 首）',
          blocks: [{ type: 'button-row', buttons: detailChunks }],
        });
      }

      var totalTracks = d.tracks ? d.tracks.length : 0;
      var limit = d.displayLimit || DETAIL_PAGE_STEP;
      var shownTracks = d.tracks ? d.tracks.slice(0, limit) : [];

      var trackBlocks = [
        {
          type: 'track-list',
          emptyText: '该列表暂无可播放曲目',
          items: toTrackItems(
            shownTracks,
            'detailPlayTrack',
            session ? { label: '喜欢', icon: 'check', action: 'detailLikeTrack' } : null,
            d.kind === 'chart'
          ),
        },
      ];
      if (totalTracks > limit) {
        trackBlocks.push({
          type: 'button-row',
          buttons: [
            { id: 'btnLoadMoreTracks', label: '加载更多 (' + shownTracks.length + '/' + totalTracks + ')', action: 'detailLoadMore', variant: 'secondary' },
          ],
        });
      }

      secs.push({
        title: '歌曲列表（' + totalTracks + ' 首）',
        blocks: trackBlocks,
      });

      return { displayMode: 'page', subtitle: d.title, sections: secs };
    }

    function renderDiscoverTab() {
      var secs = [];
      secs.push({
        blocks: [
          {
            type: 'hero-banner',
            compact: true,
            tone: 'teal',
            avatarUrl: session && session.avatar ? session.avatar : undefined,
            title: session ? session.nickname : '波点音乐',
            badge: session ? (session.isVip ? session.vipLabel : '已登录') : '免登录',
            subtitle: session ? (QUALITY_LABELS[prefs.quality] || '无损 FLAC') : '免费无损直通',
            primaryAction: session
              ? { label: '猜你喜欢', action: 'playGuessAll', loading: discoverCache.loading }
              : { label: '扫码登录', action: 'gotoQrLogin' },
            secondaryAction: { label: '刷新', action: 'refreshDiscover', loading: discoverCache.loading },
          },
        ],
      });

      secs.push({
        blocks: [
          {
            type: 'filter-chips',
            items: [
              { id: 'home', label: '首页推荐', active: discoverMode === 'home', action: 'setDiscoverMode', payload: { mode: 'home' } },
              { id: 'daily', label: '每日推荐', active: discoverMode === 'daily', action: 'setDiscoverMode', payload: { mode: 'daily' } },
              { id: 'guess', label: '私人推荐', active: discoverMode === 'guess', action: 'setDiscoverMode', payload: { mode: 'guess' } },
              { id: 'charts', label: '排行榜', active: discoverMode === 'charts', action: 'setDiscoverMode', payload: { mode: 'charts' } },
              { id: 'square', label: '歌单广场', active: discoverMode === 'square', action: 'setDiscoverMode', payload: { mode: 'square' } },
              { id: 'categories', label: '分类筛选', active: discoverMode === 'categories', action: 'setDiscoverMode', payload: { mode: 'categories' } },
              { id: 'radios', label: '场景电台', active: discoverMode === 'radios', action: 'setDiscoverMode', payload: { mode: 'radios' } },
              { id: 'topics', label: '话题', active: discoverMode === 'topics', action: 'setDiscoverMode', payload: { mode: 'topics' } },
              { id: 'calendar', label: '音乐日历', active: discoverMode === 'calendar', action: 'setDiscoverMode', payload: { mode: 'calendar' } },
            ],
          },
        ],
      });

      if (discoverCache.error) {
        secs.push({ blocks: [{ type: 'notice', tone: 'warning', text: discoverCache.error }] });
      } else if (discoverCache.loading && !discoverCache.loaded && discoverMode === 'home') {
        secs.push({ blocks: [{ type: 'notice', tone: 'info', text: '正在加载波点首页推荐、榜单与精选歌单…' }] });
      }

      if (discoverMode === 'home') {
        if (discoverCache.daily.length) {
          secs.push({
            blocks: [
              {
                type: 'compact-header',
                title: '每日推荐',
                subtitle: discoverCache.daily.length + ' 首精选',
                primaryAction: { label: '播放', action: 'playDailyAll' },
                secondaryAction: { label: '更多', action: 'setDiscoverMode', payload: { mode: 'daily' } },
              },
              {
                type: 'track-list',
                items: toTrackItems(discoverCache.daily.slice(0, 6), 'playDailyTrack', session ? { label: '喜欢', icon: 'check', action: 'likeDailyTrack' } : null, false),
              },
            ],
          });
        }
        if (discoverCache.guess.length) {
          secs.push({
            blocks: [
              {
                type: 'compact-header',
                title: '猜你想听',
                subtitle: '私人推荐',
                primaryAction: { label: '播放', action: 'playGuessAll' },
                secondaryAction: { label: '换批', action: 'nextGuessBatch' },
              },
              {
                type: 'track-list',
                items: toTrackItems(discoverCache.guess.slice(0, 5), 'playGuessTrack', null, false),
              },
            ],
          });
        }
        if (discoverCache.featured.length) {
          secs.push({
            blocks: [
              {
                type: 'compact-header',
                title: '精选歌单',
                subtitle: '点开即听或迁入弥音',
                secondaryAction: { label: '广场', action: 'setDiscoverMode', payload: { mode: 'square' } },
              },
              {
                type: 'media-grid',
                columns: gridCols(),
                items: toGridItems(discoverCache.featured.slice(0, 9), 'openPlaylist'),
              },
            ],
          });
        }
        if (discoverCache.charts.length) {
          secs.push({
            blocks: [
              {
                type: 'compact-header',
                title: '官方热榜',
                subtitle: '实时更新',
                secondaryAction: { label: '全部', action: 'setDiscoverMode', payload: { mode: 'charts' } },
              },
              {
                type: 'media-grid',
                columns: gridCols(),
                items: toGridItems(discoverCache.charts.slice(0, 9), 'openChart'),
              },
            ],
          });
        }
      } else if (discoverMode === 'daily') {
        secs.push({
          blocks: [
            { type: 'compact-header', title: '每日推荐', subtitle: '共 ' + discoverCache.daily.length + ' 首', primaryAction: { label: '播放全部', action: 'playDailyAll' } },
            { type: 'track-list', emptyText: discoverCache.loading ? '正在加载每日推荐…' : '暂无推荐曲目', items: toTrackItems(discoverCache.daily, 'playDailyTrack', session ? { label: '喜欢', icon: 'check', action: 'likeDailyTrack' } : null, false) },
          ],
        });
      } else if (discoverMode === 'guess') {
        secs.push({
          blocks: [
            { type: 'compact-header', title: '猜你想听 · 第 ' + discoverCache.guessPage + ' 批', subtitle: '个性化私人推荐', primaryAction: { label: '播放全部', action: 'playGuessAll' }, secondaryAction: { label: '换一批', action: 'nextGuessBatch' } },
            { type: 'track-list', emptyText: discoverCache.loading ? '正在生成私人推荐…' : '暂无推荐曲目', items: toTrackItems(discoverCache.guess, 'playGuessTrack', null, false) },
          ],
        });
      } else if (discoverMode === 'charts') {
        secs.push({
          blocks: [
            { type: 'compact-header', title: '官方排行榜', subtitle: '点击榜单查看完整排行' },
            { type: 'media-grid', columns: gridCols(), emptyText: discoverCache.loading ? '正在加载榜单…' : '暂无榜单', items: toGridItems(discoverCache.charts, 'openChart') },
          ],
        });
      } else if (discoverMode === 'square') {
        secs.push({
          blocks: [
            { type: 'compact-header', title: '歌单广场 · 第 ' + discoverCache.squarePage + ' 页', secondaryAction: { label: '刷新封面', action: 'refreshCovers' } },
            { type: 'media-grid', columns: gridCols(), emptyText: discoverCache.loading ? '正在加载歌单…' : '暂无歌单', items: toGridItems(discoverCache.square, 'openPlaylist') },
            {
              type: 'button-row',
              buttons: [
                { id: 'sqPrev', label: '上一页', action: 'squarePrev', variant: 'secondary', disabled: discoverCache.squarePage <= 1 },
                { id: 'sqNext', label: '下一页', action: 'squareNext', variant: 'primary', disabled: discoverCache.square.length < (prefs.pageSize || 30) },
              ],
            },
          ],
        });
      } else if (discoverMode === 'categories') {
        var catItems = [];
        for (var gi = 0; gi < discoverCache.categoryTree.length; gi += 1) {
          var grp = discoverCache.categoryTree[gi];
          var subs = (grp && grp.subCategories) || [];
          for (var si = 0; si < subs.length; si += 1) {
            var sub = subs[si];
            if (!sub || !sub.id) continue;
            catItems.push({ id: String(sub.id), label: safeStr(sub.name), active: String(sub.id) === discoverCache.activeCatId, action: 'selectCategory', payload: { id: String(sub.id), name: safeStr(sub.name) } });
          }
        }
        secs.push({ title: '按分类标签筛选', blocks: [{ type: 'filter-chips', items: catItems.slice(0, 32) }] });
        secs.push({
          blocks: [
            { type: 'compact-header', title: (discoverCache.activeCatName || '分类') + ' · 第 ' + discoverCache.catPage + ' 页' },
            { type: 'media-grid', columns: gridCols(), emptyText: discoverCache.loading ? '正在筛选歌单…' : '该分类暂无歌单', items: toGridItems(discoverCache.catPlaylists, 'openPlaylist') },
            {
              type: 'button-row',
              buttons: [
                { id: 'catPrev', label: '上一页', action: 'catPrev', variant: 'secondary', disabled: discoverCache.catPage <= 1 },
                { id: 'catNext', label: '下一页', action: 'catNext', variant: 'primary', disabled: discoverCache.catPlaylists.length < (prefs.pageSize || 30) },
              ],
            },
          ],
        });
      } else if (discoverMode === 'radios') {
        secs.push({
          blocks: [
            { type: 'compact-header', title: '场景电台', subtitle: '按当前场景随心听' },
            {
              type: 'media-grid',
              columns: gridCols(),
              emptyText: discoverCache.loading ? '正在加载场景电台…' : '暂无电台',
              items: discoverCache.radios.map(function (r) {
                return { id: 'radio-' + r.id, title: r.name, subtitle: '场景电台', coverUrl: coverUrl(r.coverUrl, true), placeholderColor: '#0f766e', action: 'openRadio', payload: { id: r.id, name: r.name, pic: r.coverUrl } };
              }),
            },
          ],
        });
      } else if (discoverMode === 'topics') {
        secs.push({
          blocks: [
            { type: 'compact-header', title: '热门话题 · 第 ' + discoverCache.topicPage + ' 页' },
            { type: 'media-grid', columns: gridCols(), emptyText: discoverCache.loading ? '正在加载话题…' : '暂无话题', items: toGridItems(discoverCache.topics, 'openTopic') },
            {
              type: 'button-row',
              buttons: [
                { id: 'tpPrev', label: '上一页', action: 'topicPrev', variant: 'secondary', disabled: discoverCache.topicPage <= 1 },
                { id: 'tpNext', label: '下一页', action: 'topicNext', variant: 'primary', disabled: discoverCache.topics.length < 30 },
              ],
            },
          ],
        });
      } else if (discoverMode === 'calendar') {
        secs.push({
          blocks: [
            { type: 'compact-header', title: '音乐日历', subtitle: '每天一首歌，一个故事' },
            { type: 'media-grid', columns: gridCols(), emptyText: discoverCache.loading ? '正在加载音乐日历…' : '暂无日历内容', items: toGridItems(discoverCache.calendar, 'openCalendar') },
            {
              type: 'button-row',
              buttons: [
                { id: 'calPrev', label: '上一页', action: 'calPrev', variant: 'secondary', disabled: discoverCache.calendarPage <= 1 },
                { id: 'calNext', label: '下一页', action: 'calNext', variant: 'primary', disabled: !discoverCache.calendarMore },
              ],
            },
          ],
        });
      }

      return secs;
    }

    function renderLibraryTab() {
      var secs = [];
      secs.push({
        blocks: [
          {
            type: 'filter-chips',
            items: [
              { id: 'liked', label: '我喜欢', active: libraryMode === 'liked', action: 'setLibraryMode', payload: { mode: 'liked' } },
              { id: 'mine', label: '自建歌单', count: libraryState.minePlaylists.length || undefined, active: libraryMode === 'mine', action: 'setLibraryMode', payload: { mode: 'mine' } },
              { id: 'saved', label: '收藏歌单', count: libraryState.savedPlaylists.length || undefined, active: libraryMode === 'saved', action: 'setLibraryMode', payload: { mode: 'saved' } },
              { id: 'recent', label: '最近播放', count: recentTracks.length || undefined, active: libraryMode === 'recent', action: 'setLibraryMode', payload: { mode: 'recent' } },
              { id: 'import', label: '导入/迁移', active: libraryMode === 'import', action: 'setLibraryMode', payload: { mode: 'import' } },
              { id: 'stats', label: '听歌统计', active: libraryMode === 'stats', action: 'setLibraryMode', payload: { mode: 'stats' } },
            ],
          },
        ],
      });

      if (libraryMode === 'recent') {
        secs.push({
          blocks: [
            { type: 'compact-header', title: '最近播放', subtitle: '本地记录共 ' + recentTracks.length + ' 首', primaryAction: recentTracks.length ? { label: '播放全部', action: 'playRecentAll' } : undefined, secondaryAction: recentTracks.length ? { label: '清空', action: 'clearRecent' } : undefined },
            { type: 'track-list', emptyText: '尚未播放波点歌曲，去「发现」或弥音搜索栏听一首吧', items: toTrackItems(recentTracks, 'playRecentTrack', null, false) },
          ],
        });
        return secs;
      }

      if (libraryMode === 'import') {
        if (savedImportCheckpoint) {
          secs.push({
            title: '未完成的迁入断点',
            blocks: [
              {
                type: 'hero-banner',
                compact: true,
                title: savedImportCheckpoint.safeName || savedImportCheckpoint.title || '恢复断点歌单',
                subtitle: '进度 ' + savedImportCheckpoint.cursor + ' / ' + savedImportCheckpoint.items.length + ' 首（' + savedImportCheckpoint.updatedAt + '）',
                badge: '断点快照',
                tone: 'teal',
                primaryAction: { label: '继续匹配', action: 'studioResumeCheckpoint' },
                secondaryAction: { label: '直接进预览', action: 'studioOpenCheckpointPreview' },
              },
              {
                type: 'button-row',
                buttons: [
                  { id: 'btnClrCkpt', label: '清除断点', action: 'studioClearCheckpoint', variant: 'secondary' },
                ],
              },
            ],
          });
        }
        secs.push({
          title: '1. 粘贴分享链接 / 歌单 ID 预览并导入弥音主页',
          blocks: [
            {
              type: 'text-input',
              id: 'importSourceInput',
              label: '波点 / 酷我歌单链接或分享文案',
              placeholder: '支持直接粘贴整段分享文案、链接或纯数字歌单 ID',
              value: importState.sourceInput,
              submitLabel: '打开预览',
              action: 'openImportPlaylist',
              hint: '打开后点「导入弥音」，会用 4 并发自动匹配酷狗曲库并创建到你的 App 主页歌单！',
              clearable: true,
            },
          ],
        });

        secs.push({
          title: '2. 批量文本 / 链接导入到波点私人歌单',
          blocks: [
            session
              ? {
                  type: 'filter-chips',
                  title: '选择目标波点歌单',
                  items: libraryState.minePlaylists.length
                    ? libraryState.minePlaylists.map(function (pl) {
                        return { id: pl.rawId, label: pl.name, active: importState.targetPlaylistId === pl.rawId, action: 'selectImportTarget', payload: { id: pl.rawId } };
                      })
                    : [{ id: 'none', label: '请先新建歌单', active: false, action: 'setLibraryMode', payload: { mode: 'mine' } }],
                }
              : { type: 'notice', tone: 'info', text: '写入波点私人歌单需要先登录账号。' },
            {
              type: 'text-input',
              id: 'batchImportText',
              label: '曲目清单（每行一条：歌名 - 歌手 / 歌曲 ID / 酷我链接）',
              placeholder: '晴天 - 周杰伦\n起风了 - 买辣椒也用券\n82239887',
              value: importState.batchText,
              multiline: true,
              rows: 5,
              submitLabel: '开始导入',
              action: 'runBatchImport',
            },
          ],
        });

        var impBlk = renderImportProgressBlock();
        if (impBlk.length) secs.push({ blocks: impBlk });
        if (importHistory.length > 0) {
          secs.push({
            blocks: [
              {
                type: 'collapsible',
                id: 'bdImpHistTab',
                title: '最近导入记录',
                summary: importHistory.length + ' 条',
                blocks: [
                  {
                    type: 'steps',
                    items: importHistory.slice(0, 6).map(function (h) {
                      return {
                        label: h.name || '波点导入',
                        status: 'success',
                        detail: h.matched + '/' + h.total + ' · ' + h.at,
                      };
                    }),
                  },
                ],
              },
            ],
          });
        }
        return secs;
      }

      if (!session) {
        secs.push({
          blocks: [
            {
              type: 'hero-banner',
              compact: true,
              title: '登录同步你的波点私人歌单',
              subtitle: '查看「我喜欢」、自建歌单、收藏歌单与听歌统计；免登录仍可使用最近播放与歌单导入。',
              badge: '未登录',
              tone: 'teal',
              primaryAction: { label: '扫码登录', action: 'gotoQrLogin' },
              secondaryAction: { label: '跨端凭据', action: 'gotoTokenLogin' },
            },
          ],
        });
        return secs;
      }

      if (libraryState.error) {
        secs.push({ blocks: [{ type: 'notice', tone: 'error', text: libraryState.error }] });
      }

      if (libraryMode === 'liked') {
        var lkImp = renderImportProgressBlock();
        if (lkImp.length) secs.push({ blocks: lkImp });
        var lkLen = libraryState.likedTracks.length;
        var lkLimit = libraryState.likedDisplayLimit || DETAIL_PAGE_STEP;
        var lkShown = libraryState.likedTracks.slice(0, lkLimit);
        var lkBlocks = [
          {
            type: 'compact-header',
            title: '我喜欢的音乐',
            subtitle: libraryState.likedTotal > lkLen ? (lkLen + '/' + libraryState.likedTotal + ' 首') : (lkLen + ' 首'),
            primaryAction: lkLen ? { label: '播放', action: 'playLikedAll' } : undefined,
            secondaryAction: lkLen ? { label: '导入', action: 'importLikedToMelune' } : undefined,
          },
        ];
        if (libraryState.likedTotal > lkLen) {
          lkBlocks.push({
            type: 'notice',
            tone: 'info',
            text: '已全量翻页加载 ' + lkLen + ' / ' + libraryState.likedTotal + ' 首，其余 ' + (libraryState.likedTotal - lkLen) + ' 首因地区或版权被服务端过滤。',
          });
        }
        if (lkLen) {
          var lkDup = summarizeCopyDuplicates(libraryState.likedTracks);
          var lkBtns = [
            { id: 'btnCopyLikedAll', label: '复制全部 (' + lkLen + ')', action: 'copyLikedText', variant: 'secondary' },
          ];
          if (lkDup.exactDups > 0) {
            lkBtns.push({ id: 'btnCopyLikedDedup', label: '去重复制 (' + lkDup.unique + ')', action: 'copyLikedText', payload: { dedupe: true }, variant: 'secondary' });
          }
          lkBtns.push({ id: 'btnImpLiked2', label: '迁入工作台', action: 'importLikedToMelune', variant: 'primary' });
          lkBlocks.push({
            type: 'button-row',
            buttons: lkBtns,
          });
          if (lkDup.exactDups > 0 || lkDup.versionDups > 0 || lkDup.cyrillicCount > 0) {
            var lkParts = [];
            if (lkDup.exactDups > 0) lkParts.push('含 ' + lkDup.exactDups + ' 首完全重复');
            if (lkDup.versionDups > 0) lkParts.push(lkDup.versionDups + ' 首同曲不同版本');
            if (lkDup.cyrillicCount > 0) lkParts.push(lkDup.cyrillicCount + ' 首俄语/西里尔曲目');
            lkBlocks.push({
              type: 'notice',
              tone: 'info',
              text: '清单检测：' + lkParts.join('、') + '。外部「歌单导入 v2.1.0」会误删俄语歌名及括号版本，建议直接用本插件「迁入工作台」。',
            });
          }
          var likedChunks = buildCopyChunkButtons(libraryState.likedTracks, 'copyLikedText', 'lkcp');
          if (likedChunks.length) {
            lkBlocks.push({
              type: 'button-row',
              buttons: likedChunks,
            });
          }
        }
        lkBlocks.push({
          type: 'track-list',
          emptyText: libraryState.loading ? '正在全量读取我喜欢的音乐…' : '还没有喜欢的歌曲',
          items: toTrackItems(lkShown, 'playLikedTrack', { label: '移除', icon: 'check', action: 'unlikeTrack' }, false),
        });
        if (lkLen > lkLimit) {
          lkBlocks.push({
            type: 'button-row',
            buttons: [
              { id: 'btnLikedMore', label: '加载更多 (' + lkShown.length + '/' + lkLen + ')', action: 'likedLoadMore', variant: 'secondary' },
            ],
          });
        }
        secs.push({ blocks: lkBlocks });
      } else if (libraryMode === 'mine') {
        secs.push({
          blocks: [
            { type: 'text-input', id: 'newPlName', label: '新建波点歌单', placeholder: '输入新歌单名字…', value: libraryState.newPlaylistName, submitLabel: '创建', action: 'createPlaylist', clearable: true },
          ],
        });
        secs.push({
          blocks: [
            { type: 'compact-header', title: '自建歌单', subtitle: libraryState.minePlaylists.length + ' 个', secondaryAction: { label: '刷新', action: 'refreshLibrary' } },
            { type: 'media-grid', columns: gridCols(), emptyText: libraryState.loading ? '加载中…' : '还没有自建歌单', items: toGridItems(libraryState.minePlaylists, 'openPlaylist') },
          ],
        });
      } else if (libraryMode === 'saved') {
        secs.push({
          blocks: [
            { type: 'compact-header', title: '收藏歌单', subtitle: libraryState.savedPlaylists.length + ' 个', secondaryAction: { label: '检测', action: 'refreshLibrary' } },
            { type: 'media-grid', columns: gridCols(), emptyText: libraryState.loading ? '正在检测收藏歌单…' : '暂未检测到收藏歌单', items: toGridItems(libraryState.savedPlaylists, 'openPlaylist') },
          ],
        });
        secs.push({
          blocks: [
            {
              type: 'collapsible',
              id: 'collectDiagFold',
              title: '歌单检测诊断信息',
              summary: libraryState.collectDiag || '点击展开查看',
              defaultOpen: false,
              blocks: [
                {
                  type: 'notice',
                  tone: 'info',
                  text: (libraryState.collectDiag || '尚未执行检测') + '\n我喜欢 ID：' + (libraryState.likedId || '未获取') + '（已加载 ' + libraryState.likedTracks.length + ' / 接口上报 ' + libraryState.likedTotal + ' 首）',
                },
              ],
            },
          ],
        });
      } else if (libraryMode === 'stats') {
        var sd = libraryState.statsData || {};
        var totalCnt = Number(sd.playcnt || 0);
        var totalSec = Number(sd.playTime || 0);
        secs.push({
          title: '听歌概览',
          blocks: [
            { type: 'hero-stat', label: '累计听歌', value: String(totalCnt), unit: '首', sub: formatListenedSummary(totalCnt, totalSec), badge: '官方统计' },
          ],
        });
        if (libraryState.statsSummaryLines.length) {
          secs.push({ blocks: [{ type: 'notice', tone: 'info', text: libraryState.statsSummaryLines.join('\n') }] });
        }
        if (libraryState.statsWeekTrack) {
          secs.push({ title: '本周单曲循环', blocks: [{ type: 'track-list', items: toTrackItems([libraryState.statsWeekTrack], 'playWeekTrack', null, false) }] });
        }
        if (libraryState.statsTop.length) {
          secs.push({ title: '常听排行 TOP', blocks: [{ type: 'track-list', items: toTrackItems(libraryState.statsTop.slice(0, 20), 'playTopTrack', null, true) }] });
        }
      }

      return secs;
    }

    function renderAccountTab() {
      var secs = [];
      if (session) {
        var expLabel = session.vipExpireText
          ? session.vipExpireText
          : (session.isVip && session.vipVerifiedByProbe ? '权益有效（未下发日期）' : '未下发');
        secs.push({
          blocks: [
            {
              type: 'hero-banner',
              avatarUrl: session.avatar || undefined,
              title: session.nickname || '波点用户',
              subtitle: 'UID ' + session.uid + ' · ' + vipSubtitle(),
              badge: session.isVip ? session.vipLabel : '已登录',
              tone: 'teal',
              stats: [
                { label: '会员状态', value: session.isVip ? session.vipLabel : '普通用户' },
                { label: '到期时间', value: expLabel },
                { label: '已锁定换源', value: Object.keys(pinnedMap).length + ' 首' },
              ],
              primaryAction: { label: '刷新 VIP 状态', action: 'refreshAccount' },
              secondaryAction: { label: '退出登录', action: 'logout' },
            },
          ],
        });

        secs.push({
          title: '多端无缝复用会话',
          blocks: [
            { type: 'notice', tone: 'info', text: '复制下方「多端凭据 JSON」，在手机、平板或电脑的「跨端凭据」里粘贴即可直接同步登录。' },
            {
              type: 'button-row',
              buttons: [
                { id: 'copySess', label: '复制凭据', action: 'copySessionBundle', variant: 'primary' },
                { id: 'syncLibBtn', label: '同步歌单', action: 'refreshLibrary', variant: 'secondary' },
              ],
            },
          ],
        });

        secs.push({
          blocks: [
            {
              type: 'collapsible',
              id: 'vipDiagFold',
              title: 'VIP 字段诊断摘要（脱敏）',
              summary: session.vipVerifiedByProbe ? '通过付费播放探针确认' : (session.vipExpireText || '点击展开'),
              defaultOpen: false,
              blocks: [
                {
                  type: 'notice',
                  tone: 'info',
                  text: (session.vipDiagSummary || '无可用摘要') + '\n说明：波点公开主页接口 (ucenter/users/pub) 通常不返回私密到期日期；若接口未下发，插件会自动通过播放权益探针核验真实 VIP 状态。',
                },
              ],
            },
          ],
        });
        return secs;
      }

      secs.push({
        blocks: [
          {
            type: 'segmented',
            id: 'loginMethodSeg',
            value: loginMethod,
            action: 'setLoginMethod',
            size: 'sm',
            options: [
              { id: 'qr', label: '扫码登录', badge: '推荐' },
              { id: 'token', label: '跨端凭据' },
              { id: 'phone', label: '手机登录' },
            ],
          },
        ],
      });

      if (loginMethod === 'qr') {
        if (qrState.error) secs.push({ blocks: [{ type: 'notice', tone: 'error', text: qrState.error }] });
        if (qrState.active && qrState.qrUrl) {
          secs.push({
            blocks: [
              {
                type: 'qr-card',
                id: 'bdQrCard',
                value: qrState.qrUrl,
                title: '波点音乐 App 扫码登录',
                statusText: qrState.statusText || '等待扫码 · 请使用波点音乐 App 扫一扫',
                subtitle: '打开手机「波点音乐」扫一扫并在手机上确认登录；登录成功后可复制凭据在多端复用。',
                actionLabel: '刷新二维码',
                action: 'startQrLogin',
              },
              { type: 'button-row', buttons: [{ id: 'cancelQr', label: '取消等待', action: 'cancelQrLogin', variant: 'secondary' }] },
            ],
          });
        } else {
          secs.push({
            blocks: [
              {
                type: 'hero-banner',
                compact: true,
                title: '波点官方扫码登录',
                subtitle: '解锁个人歌单、收藏夹与 VIP 权益；也可以免登录直接在「发现」页畅听免费无损曲库。',
                badge: '官方协议',
                tone: 'teal',
                primaryAction: { label: '生成登录二维码', action: 'startQrLogin' },
              },
            ],
          });
        }
      } else if (loginMethod === 'token') {
        if (tokenDraft.error) secs.push({ blocks: [{ type: 'notice', tone: 'error', text: tokenDraft.error }] });
        secs.push({
          title: '粘贴多端凭据 JSON 一键登录',
          blocks: [
            { type: 'text-input', id: 'tokenJsonInput', label: '另一台设备导出的凭据 JSON', placeholder: '{"uid":"123456","token":"xxx","devid":"xxx"}', value: tokenDraft.jsonText, multiline: true, rows: 3, submitLabel: '验证并登录', action: 'loginWithJson' },
          ],
        });
        secs.push({
          blocks: [
            {
              type: 'collapsible',
              id: 'manualTriFold',
              title: '或分别填写 UID / Token / Device ID',
              defaultOpen: false,
              blocks: [
                { type: 'text-input', id: 'manualUidInput', label: 'UID（纯数字）', placeholder: '例如：123456789', value: tokenDraft.uid, submitLabel: '暂存', action: 'saveManualUid' },
                { type: 'text-input', id: 'manualTokenInput', label: 'Token', placeholder: '粘贴会话 token', value: tokenDraft.token, submitLabel: '暂存', action: 'saveManualToken' },
                { type: 'text-input', id: 'manualDevInput', label: 'Device ID（可选）', placeholder: '32 位十六进制 devid', value: tokenDraft.devid, submitLabel: '暂存', action: 'saveManualDev' },
                { type: 'button-row', buttons: [{ id: 'btnManualLogin', label: '验证并登录', action: 'loginManual', variant: 'primary' }] },
              ],
            },
          ],
        });
      } else {
        secs.push({
          blocks: [
            { type: 'notice', tone: 'warning', title: '手机号登录说明', text: '波点官方短信发码接口包含客户端风控签名与滑块验证，未对外公开无校验直发接口。建议直接使用「扫码登录」；如自建了短信网关，可在下方配置后使用。' },
            { type: 'text-input', id: 'phoneNumberInput', label: '手机号', placeholder: '请输入 11 位手机号', value: phoneDraft.phone, submitLabel: '发送验证码', action: 'sendPhoneCode', clearable: true },
            { type: 'text-input', id: 'phoneCodeInput', label: '短信验证码', placeholder: '请输入验证码', value: phoneDraft.code, submitLabel: '验证码登录', action: 'submitPhoneLogin', clearable: true },
            {
              type: 'collapsible',
              id: 'smsGatewayCfg',
              title: '配置自定义短信网关（可选）',
              summary: prefs.smsSendUrl ? '已配置' : '未配置',
              defaultOpen: false,
              blocks: [
                { type: 'text-input', id: 'smsSendUrlInput', label: '发码地址 (POST)', placeholder: 'https://your-gateway/sms/send', value: prefs.smsSendUrl, submitLabel: '保存', action: 'saveSmsSendUrl' },
                { type: 'text-input', id: 'smsLoginUrlInput', label: '登录地址 (POST)', placeholder: 'https://your-gateway/sms/login', value: prefs.smsLoginUrl, submitLabel: '保存', action: 'saveSmsLoginUrl' },
              ],
            },
          ],
        });
      }

      return secs;
    }

    function renderSettingsTab() {
      var secs = [];
      secs.push({
        blocks: [
          {
            type: 'filter-chips',
            title: '首选波点播流音质（择优取最高可用档）',
            items: QUALITY_OPTIONS.map(function (q) {
              return { id: 'bd-q-' + q.id, label: q.label, active: prefs.quality === q.id, action: 'setQuality', payload: { value: q.id } };
            }),
          },
          {
            type: 'toggle',
            id: 'tgResolver',
            label: '作为弥音解灰 / 换源音源通道',
            sub: '开启后，酷狗灰歌或换源面板可自动检索并锁定波点曲库',
            value: Boolean(prefs.enableAudioResolver),
            action: 'togglePref',
            payload: { key: 'enableAudioResolver' },
          },
          {
            type: 'toggle',
            id: 'tgGlobalSearch',
            label: '接入弥音全局搜索栏',
            sub: '在 App 主搜索界面直接检索波点音乐曲库',
            value: Boolean(prefs.enableGlobalSearch),
            action: 'togglePref',
            payload: { key: 'enableGlobalSearch' },
          },
          {
            type: 'toggle',
            id: 'tgFilterUnavail',
            label: '自动隐藏受限 / 无版权歌曲',
            sub: '列表自动过滤无法在线播放的曲目',
            value: Boolean(prefs.filterUnavailable),
            action: 'togglePref',
            payload: { key: 'filterUnavailable' },
          },
        ],
      });

      secs.push({
        blocks: [
          {
            type: 'collapsible',
            id: 'advPanel',
            title: '显示布局与高级选项',
            summary: gridCols() + ' 列封面 · 每页 ' + (prefs.pageSize || 30) + ' 条 · 锁定 ' + Object.keys(pinnedMap).length + ' 首',
            defaultOpen: false,
            blocks: [
              {
                type: 'filter-chips',
                title: '封面网格列数',
                items: [
                  { id: 'cols3', label: '3 列海报墙', active: gridCols() === 3, action: 'setGridCols', payload: { value: 3 } },
                  { id: 'cols2', label: '2 列大图', active: gridCols() === 2, action: 'setGridCols', payload: { value: 2 } },
                ],
              },
              {
                type: 'filter-chips',
                title: '每页加载条数',
                items: [
                  { id: 'pg20', label: '20 条', active: prefs.pageSize === 20, action: 'setPageSize', payload: { value: 20 } },
                  { id: 'pg30', label: '30 条', active: prefs.pageSize === 30, action: 'setPageSize', payload: { value: 30 } },
                  { id: 'pg60', label: '60 条', active: prefs.pageSize === 60, action: 'setPageSize', payload: { value: 60 } },
                ],
              },
              {
                type: 'button-row',
                buttons: [
                  { id: 'btnRefreshCovers', label: '强制刷新封面', action: 'refreshCovers', variant: 'secondary' },
                  { id: 'btnResetDev', label: '刷新设备指纹', action: 'resetDeviceId', variant: 'secondary' },
                ],
              },
              {
                type: 'button-row',
                buttons: [
                  { id: 'btnClearPins', label: '清空换源锁定', action: 'clearPins', variant: 'secondary' },
                  { id: 'btnClearCache', label: '清理本地缓存', action: 'clearAllCaches', variant: 'danger' },
                ],
              },
              {
                type: 'notice',
                tone: 'info',
                text: '仅直连官方域名 bd-api.kuwo.cn 与 mlyric.kuwo.cn，零第三方中转。v1.3.0',
              },
            ],
          },
        ],
      });

      return secs;
    }

    // ---------------- 注册主面板 ----------------
    ctx.registerPanel({
      getBadge: function () {
        if (importState.busy) {
          return { text: '导入 ' + importState.progressCurrent + '/' + importState.progressTotal, tone: 'accent' };
        }
        if (session) {
          return { text: session.isVip ? session.vipLabel : '已登录', tone: 'success' };
        }
        return { text: '免登录可用', tone: 'accent' };
      },
      render: function () {
        if (importStudio.active) return renderImportStudioView();
        if (detailView) return renderDetailView();
        var sections = [
          {
            blocks: [
              {
                type: 'segmented',
                id: 'bdMainTab',
                value: activeTab,
                action: 'switchTab',
                options: [
                  { id: 'discover', label: '发现' },
                  { id: 'library', label: '我的' },
                  { id: 'account', label: session ? '账号' : '登录' },
                  { id: 'settings', label: '设置' },
                ],
              },
            ],
          },
        ];

        var body = [];
        if (activeTab === 'discover') body = renderDiscoverTab();
        else if (activeTab === 'library') body = renderLibraryTab();
        else if (activeTab === 'account') body = renderAccountTab();
        else body = renderSettingsTab();

        for (var i = 0; i < body.length; i += 1) sections.push(body[i]);

        return {
          displayMode: 'page',
          subtitle: session
            ? (session.nickname + (session.isVip ? ' · ' + session.vipLabel : '') + ' · ' + (QUALITY_LABELS[prefs.quality] || '无损 FLAC'))
            : '波点音乐 · 解灰换源与全局搜索已就绪',
          sections: sections,
        };
      },
      onAction: async function (action, payload) {
        var p = payload || {};
        try {
          if (action === 'switchTab') {
            var nextTab = p.tab || p.value || 'discover';
            if (nextTab !== 'account') stopQrPolling();
            if (!importState.busy) importStudio.active = false;
            activeTab = nextTab;
            detailView = null;
            if (nextTab === 'discover' && !discoverCache.loaded) await loadDiscoverHome(false);
            else if (nextTab === 'library' && session && !libraryState.loaded) await loadLibrary(false);
            refreshUI();
            return;
          }
          // 3 步歌单迁入工作台动作
          if (action === 'studioBack') {
            if (importState.busy) { toast('正在处理中，请稍候'); return; }
            importStudio.active = false;
            if (!importStudio.returnToDetail) detailView = null;
            refreshUI();
            return;
          }
          if (action === 'studioSetTargetMode') {
            importStudio.targetMode = p.value === 'existing' ? 'existing' : 'new';
            refreshUI();
            return;
          }
          if (action === 'studioSelectExisting') {
            importStudio.selectedExistingId = safeStr(p.id);
            refreshUI();
            return;
          }
          if (action === 'studioSetFilter') {
            importStudio.filter = p.value || 'all';
            importStudio.displayLimit = IMPORT_PREVIEW_STEP;
            refreshUI();
            return;
          }
          if (action === 'studioToggleItem') {
            var ti = Number(p.index);
            var targetIt = importStudio.items[ti];
            if (targetIt && targetIt.matchSong) {
              targetIt.checked = !targetIt.checked;
              refreshUI();
            } else {
              toast('该曲目未匹配到酷狗曲库');
            }
            return;
          }
          if (action === 'studioSelectAll') {
            for (var sai = 0; sai < importStudio.items.length; sai += 1) {
              if (importStudio.items[sai].matchSong) importStudio.items[sai].checked = true;
            }
            refreshUI();
            return;
          }
          if (action === 'studioSelectHigh') {
            for (var shi = 0; shi < importStudio.items.length; shi += 1) {
              importStudio.items[shi].checked = importStudio.items[shi].status === 'high' && Boolean(importStudio.items[shi].matchSong);
            }
            refreshUI();
            return;
          }
          if (action === 'studioLoadMore') {
            importStudio.displayLimit = (importStudio.displayLimit || IMPORT_PREVIEW_STEP) + IMPORT_PREVIEW_STEP;
            refreshUI();
            return;
          }
          if (action === 'studioCopySource') {
            var srcTracks = importStudio.items.map(function (it) { return it.source; });
            var srcLines = formatTracksForCopy(srcTracks);
            await ctx.ui.copy(srcLines.join('\n'));
            toast('已复制全部 ' + srcLines.length + ' 首原始清单（含未匹配）');
            return;
          }
          if (action === 'studioCopySelected') {
            var selTracks = [];
            for (var sci = 0; sci < importStudio.items.length; sci += 1) {
              var scIt = importStudio.items[sci];
              if (scIt.checked && scIt.matchSong) selTracks.push(scIt.source);
            }
            var selLines = formatTracksForCopy(selTracks);
            await ctx.ui.copy(selLines.join('\n'));
            toast('已复制 ' + selLines.length + ' 首已勾选清单');
            return;
          }
          if (action === 'studioCopyMissed') {
            var missTracks = [];
            for (var mli = 0; mli < importStudio.items.length; mli += 1) {
              var mit = importStudio.items[mli];
              if (!mit.matchSong) missTracks.push(mit.source);
            }
            var missLines = formatTracksForCopy(missTracks);
            await ctx.ui.copy(missLines.join('\n'));
            toast('已复制 ' + missLines.length + ' 首未匹配曲目');
            return;
          }
          if (action === 'studioRetryMissed') {
            await retryStudioMissed();
            return;
          }
          if (action === 'studioBackToReady') {
            importStudio.phase = 'ready';
            importStudio.filter = 'miss';
            refreshUI();
            return;
          }
          if (action === 'studioConfirmImport') {
            await confirmStudioImport();
            return;
          }
          if (action === 'studioPauseMatch') {
            importStudio.stopRequested = true;
            toast('正在暂停并保存断点…');
            refreshUI();
            return;
          }
          if (action === 'studioResumeCheckpoint') {
            await resumeSavedImportCheckpoint(false);
            return;
          }
          if (action === 'studioOpenCheckpointPreview') {
            await resumeSavedImportCheckpoint(true);
            return;
          }
          if (action === 'studioClearCheckpoint') {
            await clearImportCheckpoint();
            toast('已清除导入断点');
            refreshUI();
            return;
          }
          if (action === 'studioRenamePlaylist') {
            var nextNm = safeTrim(p.value);
            if (nextNm) {
              importStudio.safeName = nextNm.slice(0, 40);
              toast('已重命名为「' + importStudio.safeName + '」');
            }
            refreshUI();
            return;
          }
          if (action === 'studioToggleDedupeHash') {
            importStudio.dedupeByHash = !importStudio.dedupeByHash;
            refreshUI();
            return;
          }
          if (action === 'studioTogglePrivate') {
            importStudio.createPrivate = !importStudio.createPrivate;
            refreshUI();
            return;
          }
          if (action === 'studioSetKeyword') {
            importStudio.keyword = safeTrim(p.value);
            importStudio.displayLimit = IMPORT_PREVIEW_STEP;
            refreshUI();
            return;
          }
          if (action === 'studioOpenSwap') {
            var swIdx = Number(p.index);
            if (importStudio.items[swIdx]) {
              importStudio.swapTargetIdx = swIdx;
              var swSrc = importStudio.items[swIdx].source;
              var initQ = safeLine(swSrc.title + (swSrc.artist ? ' ' + extractPrimaryArtist(swSrc.artist) : ''));
              importStudio.swapQuery = initQ;
              importStudio.swapCandidates = [];
              refreshUI();
              searchStudioSwapCandidates(initQ);
            }
            return;
          }
          if (action === 'studioCloseSwap') {
            importStudio.swapTargetIdx = -1;
            importStudio.swapCandidates = [];
            refreshUI();
            return;
          }
          if (action === 'studioRunSwapSearch') {
            await searchStudioSwapCandidates(p.value || '');
            return;
          }
          if (action === 'studioApplySwap') {
            var ci = Number(p.index);
            var pickedCand = importStudio.swapCandidates[ci];
            if (importStudio.swapTargetIdx >= 0 && importStudio.items[importStudio.swapTargetIdx] && pickedCand && pickedCand.hash) {
              var sIt = importStudio.items[importStudio.swapTargetIdx];
              sIt.matchSong = pickedCand;
              sIt.score = 100;
              sIt.status = 'high';
              sIt.checked = true;
              if (ctx.ui && typeof ctx.ui.haptic === 'function') ctx.ui.haptic('success');
              toast('已替换为「' + pickedCand.title + '」');
              importStudio.swapTargetIdx = -1;
              importStudio.swapCandidates = [];
              refreshUI();
            }
            return;
          }
          if (action === 'studioPlayPreview') {
            var pvList = collectStudioSelectedSongs();
            if (pvList.length) await ctx.player.playTracks(pvList, 0);
            return;
          }
          if (action === 'studioPlayImported') {
            if (importStudio.lastImportedSongs.length) await ctx.player.playTracks(importStudio.lastImportedSongs, 0);
            return;
          }
          if (action === 'gotoQrLogin') { detailView = null; activeTab = 'account'; loginMethod = 'qr'; await startQrLogin(); return; }
          if (action === 'gotoTokenLogin') { detailView = null; activeTab = 'account'; loginMethod = 'token'; refreshUI(); return; }

          if (action === 'refreshCovers') {
            coverReloadNonce += 1;
            toast('已强制刷新所有封面地址');
            refreshUI();
            return;
          }
          if (action === 'openImportedMelunePlaylist' && importState.lastImportedListId && ctx.ui && typeof ctx.ui.openPlaylist === 'function') {
            ctx.ui.openPlaylist(importState.lastImportedListId);
            return;
          }

          // 详情页动作
          if (action === 'detailBack') { detailView = null; refreshUI(); return; }
          if (action === 'detailReloadCover' && detailView) {
            coverReloadNonce += 1;
            toast('正在重新加载封面');
            refreshUI();
            return;
          }
          if (action === 'detailLoadMore' && detailView) {
            detailView.displayLimit = (detailView.displayLimit || DETAIL_PAGE_STEP) + DETAIL_PAGE_STEP;
            refreshUI();
            return;
          }
          if (action === 'detailPlayAll' && detailView && detailView.tracks.length) {
            await ctx.player.playTracks(filterTracksList(detailView.tracks), 0);
            return;
          }
          if (action === 'detailPlayTrack' && detailView && detailView.tracks.length) {
            await ctx.player.playTracks(detailView.tracks, Number(p.index || 0));
            return;
          }
          if (action === 'detailLikeTrack' && detailView) {
            var targetSong = detailView.tracks[Number(p.index || 0)];
            if (targetSong && targetSong._bdId) await toggleLikeSong(targetSong._bdId, true);
            return;
          }
          if (action === 'detailToggleSave' && detailView && detailView.kind === 'playlist') {
            requireSession();
            var nextSaved = !detailView.saved;
            var saveSrc = Number(detailView.rawSource || SOURCE_OTHERS);
            await apiPost('service/collect', { source: saveSrc, sourceId: [Number(detailView.rawId)], op: nextSaved ? 1 : 2, uid: Number(session.uid), token: session.token });
            detailView.saved = nextSaved;
            if (nextSaved) savedPlaylistIdSet[detailView.rawId] = 1;
            else delete savedPlaylistIdSet[detailView.rawId];
            toast(nextSaved ? '已收藏歌单' : '已取消收藏');
            loadLibrary(true);
            refreshUI();
            return;
          }
          if (action === 'detailImportMelune' && detailView) {
            await importTracksToMelune(detailView.title, detailView.tracks);
            return;
          }
          if (action === 'detailCopyText' && detailView && detailView.tracks.length) {
            var dtList = p.dedupe ? dedupeTracksForCopy(detailView.tracks) : detailView.tracks;
            var lines = formatTracksForCopy(dtList, p.start, p.end);
            await ctx.ui.copy(lines.join('\n'));
            var rangeText = p.dedupe
              ? ('（已去重，保留俄语与不同版本）')
              : ((p.start !== undefined && p.end !== undefined)
                  ? ('（第 ' + (Number(p.start) + 1) + '-' + Number(p.end) + ' 首）')
                  : '（全部）');
            toast('已复制 ' + lines.length + ' 首清单' + rangeText);
            return;
          }
          if (action === 'copyLikedText' && libraryState.likedTracks.length) {
            var lkSrcList = p.dedupe ? dedupeTracksForCopy(libraryState.likedTracks) : libraryState.likedTracks;
            var lkLines = formatTracksForCopy(lkSrcList, p.start, p.end);
            await ctx.ui.copy(lkLines.join('\n'));
            var lkRange = p.dedupe
              ? ('（已去重，保留俄语与不同版本）')
              : ((p.start !== undefined && p.end !== undefined)
                  ? ('（第 ' + (Number(p.start) + 1) + '-' + Number(p.end) + ' 首）')
                  : '（全部）');
            toast('已复制我喜欢的音乐 ' + lkLines.length + ' 首' + lkRange);
            return;
          }

          // 发现页
          if (action === 'refreshDiscover') { await loadDiscoverHome(true); return; }
          if (action === 'setDiscoverMode') {
            var m = p.mode || 'home';
            discoverMode = m;
            refreshUI();
            if (m === 'home' || m === 'daily' || m === 'charts') await loadDiscoverHome(false);
            else if (m === 'guess' && !discoverCache.guess.length) {
              discoverCache.guess = await loadGuessTracks(discoverCache.guessPage).catch(function () { return []; });
              refreshUI();
            } else if (m === 'square') await loadSquare(discoverCache.squarePage);
            else if (m === 'categories') await loadCategoryTreeAndMaybeFirst();
            else if (m === 'radios') await loadRadios();
            else if (m === 'topics') await loadTopics(discoverCache.topicPage);
            else if (m === 'calendar') await loadCalendar(discoverCache.calendarPage);
            return;
          }
          if (action === 'playDailyAll' && discoverCache.daily.length) { await ctx.player.playTracks(filterTracksList(discoverCache.daily), 0); return; }
          if (action === 'playDailyTrack') { await ctx.player.playTracks(discoverCache.daily, Number(p.index || 0)); return; }
          if (action === 'likeDailyTrack') { var ds = discoverCache.daily[Number(p.index || 0)]; if (ds && ds._bdId) await toggleLikeSong(ds._bdId, true); return; }
          if (action === 'playGuessAll' && discoverCache.guess.length) { await ctx.player.playTracks(filterTracksList(discoverCache.guess), 0); return; }
          if (action === 'playGuessTrack') { await ctx.player.playTracks(discoverCache.guess, Number(p.index || 0)); return; }
          if (action === 'nextGuessBatch') {
            discoverCache.guessPage += 1;
            discoverCache.loading = true;
            refreshUI();
            try { discoverCache.guess = await loadGuessTracks(discoverCache.guessPage); }
            finally { discoverCache.loading = false; refreshUI(); }
            return;
          }
          if (action === 'squarePrev') { await loadSquare(discoverCache.squarePage - 1); return; }
          if (action === 'squareNext') { await loadSquare(discoverCache.squarePage + 1); return; }
          if (action === 'selectCategory') { discoverCache.activeCatId = safeStr(p.id); discoverCache.activeCatName = safeStr(p.name); discoverCache.catPage = 1; await loadCategoryTreeAndMaybeFirst(); return; }
          if (action === 'catPrev') { discoverCache.catPage = Math.max(1, discoverCache.catPage - 1); await loadCategoryTreeAndMaybeFirst(); return; }
          if (action === 'catNext') { discoverCache.catPage += 1; await loadCategoryTreeAndMaybeFirst(); return; }
          if (action === 'topicPrev') { await loadTopics(discoverCache.topicPage - 1); return; }
          if (action === 'topicNext') { await loadTopics(discoverCache.topicPage + 1); return; }
          if (action === 'calPrev') { await loadCalendar(discoverCache.calendarPage - 1); return; }
          if (action === 'calNext') { await loadCalendar(discoverCache.calendarPage + 1); return; }

          if (action === 'openPlaylist') { await openPlaylistDetail(p.rawId, p.source, p.title); return; }
          if (action === 'openChart') { await openChartDetail(p.rawId, p.title); return; }
          if (action === 'openAlbum') { await openAlbumDetail(p.rawId, p.title); return; }
          if (action === 'openRadio') { await openRadioDetail(p.id, p.name, p.pic); return; }
          if (action === 'openTopic') { await openTopicDetail(p.rawId, p.title); return; }
          if (action === 'openCalendar') { await openCalendarDetail({ id: 'cal-' + p.rawId, songId: safeStr(p.songId), name: safeStr(p.title), coverUrl: safeStr(p.coverUrl), subtitle: safeStr(p.subtitle) }); return; }

          // 我的曲库
          if (action === 'setLibraryMode') {
            libraryMode = p.mode || 'liked';
            refreshUI();
            if (session && (libraryMode === 'liked' || libraryMode === 'mine' || libraryMode === 'saved')) await loadLibrary(false);
            else if (session && libraryMode === 'stats') await loadStats();
            return;
          }
          if (action === 'refreshLibrary') { await loadLibrary(true); toast('已同步波点歌单与封面'); return; }
          if (action === 'playRecentAll' && recentTracks.length) { await ctx.player.playTracks(recentTracks, 0); return; }
          if (action === 'playRecentTrack') { await ctx.player.playTracks(recentTracks, Number(p.index || 0)); return; }
          if (action === 'clearRecent') { recentTracks = []; await ctx.storage.remove(STORE_RECENT); toast('已清空最近播放'); refreshUI(); return; }
          if (action === 'likedLoadMore') {
            libraryState.likedDisplayLimit = (libraryState.likedDisplayLimit || DETAIL_PAGE_STEP) + DETAIL_PAGE_STEP;
            refreshUI();
            return;
          }
          if (action === 'playLikedAll' && libraryState.likedTracks.length) { await ctx.player.playTracks(libraryState.likedTracks, 0); return; }
          if (action === 'playLikedTrack') { await ctx.player.playTracks(libraryState.likedTracks, Number(p.index || 0)); return; }
          if (action === 'unlikeTrack') { var u = libraryState.likedTracks[Number(p.index || 0)]; if (u && u._bdId) await toggleLikeSong(u._bdId, false); return; }
          if (action === 'importLikedToMelune') { await importTracksToMelune('波点 · 我喜欢的音乐', libraryState.likedTracks); return; }
          if (action === 'createPlaylist') {
            requireSession();
            var plTitle = safeTrim(p.value);
            if (!plTitle) { toast('歌单名不能为空'); return; }
            await apiPost('service/playlist', { name: plTitle, private: false });
            libraryState.newPlaylistName = '';
            toast('已创建歌单「' + plTitle + '」');
            await loadLibrary(true);
            return;
          }
          if (action === 'playWeekTrack' && libraryState.statsWeekTrack) { await ctx.player.playTracks([libraryState.statsWeekTrack], 0); return; }
          if (action === 'playTopTrack') { await ctx.player.playTracks(libraryState.statsTop, Number(p.index || 0)); return; }

          // 导入/迁移（支持完整分享文案解析）
          if (action === 'openImportPlaylist') {
            importState.sourceInput = safeTrim(p.value);
            var pid = parsePlaylistIdFromInput(importState.sourceInput);
            if (!pid) { toast('未识别到有效歌单 ID，请粘贴分享链接或纯数字 ID'); return; }
            await openPlaylistDetail(pid, SOURCE_OTHERS, '波点歌单');
            return;
          }
          if (action === 'selectImportTarget') { importState.targetPlaylistId = safeStr(p.id); refreshUI(); return; }
          if (action === 'runBatchImport') { importState.batchText = safeStr(p.value); await runBatchImportToBodian(); return; }

          // 账号与登录
          if (action === 'setLoginMethod') { loginMethod = p.method || p.value || 'qr'; if (loginMethod !== 'qr') stopQrPolling(); refreshUI(); return; }
          if (action === 'startQrLogin') { await startQrLogin(); return; }
          if (action === 'cancelQrLogin') { stopQrPolling(); qrState.active = false; qrState.statusText = ''; refreshUI(); return; }
          if (action === 'refreshAccount') { await refreshAccountStatus(); return; }
          if (action === 'sendPhoneCode') {
            phoneDraft.phone = safeTrim(p.value);
            if (!/^1\d{10}$/.test(phoneDraft.phone)) { toast('请输入正确的 11 位手机号'); return; }
            if (!prefs.smsSendUrl) { toast('请先配置自定义短信网关，或直接改用「扫码登录」'); return; }
            var sRes = await ctx.http.postJson(prefs.smsSendUrl, { phone: phoneDraft.phone, devid: deviceId }, {}, 10000);
            if (sRes && sRes.status >= 200 && sRes.status < 300) toast('已向自定义网关发起发码请求');
            else throw new Error('发码失败 (HTTP ' + (sRes ? sRes.status : '?') + ')');
            return;
          }
          if (action === 'submitPhoneLogin') {
            phoneDraft.code = safeTrim(p.value);
            if (!prefs.smsLoginUrl) { toast('未配置短信登录网关，请改用「扫码登录」'); return; }
            var lRes = await ctx.http.postJson(prefs.smsLoginUrl, { phone: phoneDraft.phone, code: phoneDraft.code, devid: deviceId }, {}, 10000);
            var payloadJson = (lRes && lRes.json && (lRes.json.data || lRes.json)) || {};
            await applyManualSession(payloadJson.uid || payloadJson.id, payloadJson.token, payloadJson.devid || deviceId);
            return;
          }
          if (action === 'saveSmsSendUrl') { prefs.smsSendUrl = safeUrl(p.value); await savePrefs(); toast('已保存发码网关'); refreshUI(); return; }
          if (action === 'saveSmsLoginUrl') { prefs.smsLoginUrl = safeUrl(p.value); await savePrefs(); toast('已保存登录网关'); refreshUI(); return; }
          if (action === 'loginWithJson') {
            tokenDraft.jsonText = safeStr(p.value);
            var parsed = null;
            try { parsed = JSON.parse(tokenDraft.jsonText); } catch (eJson) {
              tokenDraft.error = 'JSON 格式不正确，请确认包含 uid 与 token';
              refreshUI();
              return;
            }
            await applyManualSession(parsed.uid, parsed.token, parsed.devid);
            return;
          }
          if (action === 'saveManualUid') { tokenDraft.uid = safeTrim(p.value); toast('已暂存 UID'); return; }
          if (action === 'saveManualToken') { tokenDraft.token = safeTrim(p.value); toast('已暂存 Token'); return; }
          if (action === 'saveManualDev') { tokenDraft.devid = safeTrim(p.value); toast('已暂存 Device ID'); return; }
          if (action === 'loginManual') { await applyManualSession(tokenDraft.uid, tokenDraft.token, tokenDraft.devid); return; }
          if (action === 'copySessionBundle' && session) { await ctx.ui.copy(JSON.stringify({ uid: session.uid, token: session.token, devid: deviceId })); toast('已复制多端凭据 JSON'); return; }
          if (action === 'logout') { stopQrPolling(); await saveSession(null); clearAccountCaches(); toast('已退出波点登录'); refreshUI(); return; }

          // 设置项
          if (action === 'setQuality') { prefs.quality = p.value || 'lossless'; await savePrefs(); toast('首选音质：' + (QUALITY_LABELS[prefs.quality] || prefs.quality)); refreshUI(); return; }
          if (action === 'setGridCols') { prefs.gridColumns = Number(p.value) === 2 ? 2 : 3; await savePrefs(); refreshUI(); return; }
          if (action === 'setPageSize') { prefs.pageSize = Number(p.value) || 30; await savePrefs(); toast('每页加载 ' + prefs.pageSize + ' 条'); refreshUI(); return; }
          if (action === 'togglePref' && p.key) { prefs[p.key] = p.value !== undefined ? Boolean(p.value) : !prefs[p.key]; await savePrefs(); refreshUI(); return; }
          if (action === 'resetDeviceId') { stopQrPolling(); deviceId = randomHex(32); await ctx.storage.set(STORE_DEVID, deviceId); toast('已刷新全新随机设备指纹'); refreshUI(); return; }
          if (action === 'clearPins') { pinnedMap = {}; await savePinnedMap(); toast('已清空单曲换源锁定记录'); refreshUI(); return; }
          if (action === 'clearAllCaches') {
            songCache = {};
            songCacheKeys = [];
            recentTracks = [];
            await ctx.storage.remove(STORE_RECENT);
            discoverCache.loaded = false;
            coverReloadNonce += 1;
            toast('已清理本地缓存与最近播放');
            refreshUI();
            return;
          }
        } catch (err) {
          var emsg = err && err.message ? err.message : String(err);
          ctx.log('error', emsg);
          toast(emsg);
          refreshUI();
        }
      },
    });

    async function toggleLikeSong(rawMusicId, on) {
      var s = requireSession();
      if (!libraryState.likedId) {
        var f = await apiGet('service/playlist/fond', { userId: s.uid });
        libraryState.likedId = safeStr(f && f.id);
      }
      if (!libraryState.likedId) throw new Error('该账号尚未创建「我喜欢的音乐」歌单');
      await apiPost(on ? 'service/playlist/music' : 'service/playlist/music/delete', {
        playListId: Number(libraryState.likedId),
        musicIdList: [Number(rawMusicId)],
      });
      toast(on ? '已加入「我喜欢的音乐」' : '已移除');
      await loadLibrary(true);
    }

    activeCleanup = function () {
      disposed = true;
      stopQrPolling();
    };

    // ---------------- 初始化 ----------------
    await loadPersistentState();
    ctx.log('info', '波点音乐 v1.3.0 已就绪（' + (session ? session.nickname : '游客模式') + '）');
    loadDiscoverHome(false).catch(function () {});
  },

  teardown: function () {
    if (typeof activeCleanup === 'function') {
      activeCleanup();
      activeCleanup = null;
    }
  },
});
