/**
 * 波点音乐 (Bodian Music) for MELUNE (melune-ext/v1)
 *
 * 严格遵循 ES2019 语法规范（零可选链 ?. / 零空值合并 ?? / 零 Unicode 属性正则），
 * 适配 Android 6-10 车机/TV WebView、iOS/iPadOS 与 Windows/macOS PC 桌面端。
 *
 * 网络透明声明：
 *   - 主业务 API：https://bd-api.kuwo.cn/api/
 *   - 歌词服务：https://mlyric.kuwo.cn/mobi.s
 *   - 二维码内容：https://bodian-oia.kuwo.cn/bodian/download.html
 *   - 仅在用户主动填写「自定义短信网关」时，才会向用户配置的 HTTPS 地址发请求。
 */
'use strict';

var activeCleanup = null;

module.exports = defineMelunePlugin({
  async setup(ctx) {
    // ---------------- 常量 ----------------
    var API_BASE = 'https://bd-api.kuwo.cn/api/';
    var LYRIC_URL = 'https://mlyric.kuwo.cn/mobi.s';
    var BODIAN_UA = 'Dart/3.3 (dart:io)';

    var STORE_SESSION = 'bd_session_v1';
    var STORE_DEVID = 'bd_devid_v1';
    var STORE_PREFS = 'bd_prefs_v1';
    var STORE_RECENT = 'bd_recent_v1';
    var STORE_HISTORY = 'bd_search_history_v1';

    var SOURCE_OTHERS = 4; // 公开歌单
    var SOURCE_OWN = 5;    // 自建歌单
    var SOURCE_ALBUM = 6;  // 收藏专辑
    var SOURCE_ARTIST = 7; // 关注歌手
    var SOURCE_LIKED = 13; // 我喜欢的音乐

    var SIGNED_OUT_CODES = [-101, 11012];
    var NO_STREAM_CODES = [20012, 20018, 20019];

    var BR_MAP = {
      standard: [128],
      high: [20000, 320, 128],
      lossless: [2000, 20000, 128],
      hires: [20000, 2000, 128],
    };

    var QUALITY_LABELS = {
      follow: '智能跟随',
      standard: '标准 128k',
      high: '高清/Hi-Res',
      lossless: '无损 FLAC',
      hires: '极品 24bit',
    };

    var THEME_TONES = [
      { id: 'teal', label: '青屿蓝' },
      { id: 'indigo', label: '星夜紫' },
      { id: 'emerald', label: '森语绿' },
      { id: 'rose', label: '暮霞粉' },
      { id: 'accent', label: '跟随主题' },
    ];

    // ---------------- 状态 ----------------
    var prefs = {
      quality: 'hires',
      themeTone: 'teal',
      gridColumns: 2,
      pageSize: 30,
      enableAudioResolver: true,
      enableGlobalSearch: true,
      filterUnavailable: true,
      convertCoverJpg: true,
      showGuessOnHome: true,
      showCalendarOnHome: true,
      searchDefaultFilter: 'all', // 'all' | 'playable'
      autoPlayAfterImport: false,
      smsSendUrl: '',
      smsLoginUrl: '',
    };

    var session = null;     // { uid, token, nickname, avatar }
    var deviceId = '';
    var recentTracks = [];  // Song[] (本地最近播放，最多 100 条)
    var searchHistory = []; // string[]

    // 页面导航
    var activeTab = 'discover';       // 'discover' | 'search' | 'library' | 'account' | 'settings'
    var discoverMode = 'home';        // 'home' | 'daily' | 'guess' | 'charts' | 'square' | 'categories' | 'radios' | 'topics' | 'calendar'
    var libraryMode = 'liked';        // 'liked' | 'mine' | 'saved' | 'recent' | 'import' | 'stats'
    var loginMethod = 'qr';           // 'qr' | 'phone' | 'token'

    // 详情页栈（支持打开歌单/榜单/专辑/歌手/场景电台/话题/日历）
    var detailView = null;
    // { kind, id, title, subtitle, coverUrl, badge, tracks, albums, owner, saved, mine, rawSource, rawId, artistTab }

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
      squareTotal: 0,
      categoryTree: [],
      activeCatId: '',
      activeCatName: '',
      catPlaylists: [],
      catPage: 1,
      catTotal: 0,
      radios: [],
      topics: [],
      topicPage: 1,
      topicTotal: 0,
      calendar: [],
      calendarPage: 1,
      calendarMore: false,
      guessPage: 1,
    };

    // 搜索页状态
    var searchState = {
      query: '',
      kind: 'tracks',     // 'tracks' | 'playlists' | 'albums' | 'artists'
      filter: 'all',      // 'all' | 'playable' | 'short' | 'long'
      page: 0,
      more: false,
      loading: false,
      error: '',
      hotWords: [],
      results: [],
    };

    // 我的曲库状态
    var libraryState = {
      loading: false,
      error: '',
      loaded: false,
      likedId: '',
      likedTracks: [],
      likedOffset: 0,
      likedMore: false,
      minePlaylists: [],
      savedPlaylists: [],
      newPlaylistName: '',
      statsData: null,
      statsTop: [],
      statsWeekTrack: null,
      statsSummaryLines: [],
    };

    // 导入/迁移状态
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
    };

    // 登录与凭据草稿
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

    var phoneDraft = {
      phone: '',
      code: '',
      statusText: '',
      busy: false,
    };

    var tokenDraft = {
      jsonText: '',
      uid: '',
      token: '',
      devid: '',
      error: '',
    };

    // 全局异步状态与缓存
    var globalBusy = false;
    var statusNotice = '';
    var statusTone = 'info';
    var ownPlaylistIdSet = {};
    var savedPlaylistIdSet = {};
    var songCache = {};
    var songCacheKeys = [];
    var disposed = false;

    // ---------------- 工具函数（严格 ES2019） ----------------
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

    function coverUrl(v) {
      var u = safeUrl(v);
      if (!u) return '';
      if (prefs.convertCoverJpg) {
        return u.replace(/\.webp(?=$|[?#])/i, '.jpg');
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

    function formatListenedSummary(count, seconds) {
      var total = Math.max(0, Math.round(Number(seconds) || 0));
      var hours = Math.floor(total / 3600);
      var minutes = Math.round((total % 3600) / 60);
      if (minutes === 60) {
        hours += 1;
        minutes = 0;
      }
      if (hours > 0) {
        return '累计 ' + count + ' 首 · ' + hours + ' 小时 ' + minutes + ' 分';
      }
      return '累计 ' + count + ' 首 · ' + minutes + ' 分钟';
    }

    function normalizeCmp(text) {
      return safeStr(text).toLowerCase().replace(/[\s()（）[\]【】·\-_,，.。]/g, '');
    }

    function hasPermission(name) {
      var perms = ctx.permissions || [];
      for (var i = 0; i < perms.length; i += 1) {
        if (perms[i] === name) return true;
      }
      return false;
    }

    function setToast(msg, tone) {
      statusNotice = msg || '';
      statusTone = tone || 'info';
      if (ctx.ui && typeof ctx.ui.toast === 'function') {
        ctx.ui.toast(msg);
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
        if (songCacheKeys.length > 500) {
          var oldest = songCacheKeys.shift();
          delete songCache[oldest];
        }
      }
      songCache[k] = song;
    }

    function currentThemeTone() {
      var valid = { teal: 1, indigo: 1, emerald: 1, rose: 1, accent: 1 };
      return valid[prefs.themeTone] ? prefs.themeTone : 'teal';
    }

    // ---------------- 存储 ----------------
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
          if (savedPrefs[k] !== undefined) {
            prefs[k] = savedPrefs[k];
          }
        }
      }
      searchState.filter = prefs.searchDefaultFilter || 'all';

      var savedSess = await ctx.storage.get(STORE_SESSION, null);
      if (savedSess && savedSess.uid && savedSess.token) {
        session = {
          uid: String(savedSess.uid),
          token: String(savedSess.token),
          nickname: safeStr(savedSess.nickname) || '波点用户',
          avatar: safeUrl(savedSess.avatar),
        };
      }

      var savedRecent = await ctx.storage.get(STORE_RECENT, []);
      if (Array.isArray(savedRecent)) {
        recentTracks = savedRecent.slice(0, 100);
      }

      var savedHist = await ctx.storage.get(STORE_HISTORY, []);
      if (Array.isArray(savedHist)) {
        searchHistory = savedHist.slice(0, 15);
      }
    }

    function savePrefs() {
      return ctx.storage.set(STORE_PREFS, prefs);
    }

    function saveSession(next) {
      session = next || null;
      if (session) {
        return ctx.storage.set(STORE_SESSION, session);
      }
      return ctx.storage.remove(STORE_SESSION);
    }

    function pushSearchHistory(kw) {
      var clean = safeTrim(kw);
      if (!clean) return;
      var next = [clean];
      for (var i = 0; i < searchHistory.length; i += 1) {
        if (searchHistory[i] !== clean && next.length < 15) {
          next.push(searchHistory[i]);
        }
      }
      searchHistory = next;
      ctx.storage.set(STORE_HISTORY, searchHistory);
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
        coverUrl: song.coverUrl || '',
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
      libraryState.likedTracks = [];
      libraryState.minePlaylists = [];
      libraryState.savedPlaylists = [];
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
        for (var i = 0; i < keys.length; i += 1) {
          h[keys[i]] = extra[keys[i]];
        }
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

    function toSong(wire) {
      var w = wire || {};
      var rawId = safeStr(w.id !== undefined ? w.id : w.rid);
      var pay = w.payInfo || {};
      var unavail = Number(w.online) === 0 || Number(pay.cannotOnlinePlay) === 1;
      var song = {
        id: 'bd:' + rawId,
        _bdId: rawId,
        title: safeTrim(w.name || w.songName) || '未知歌曲',
        artist: extractArtistNames(w),
        album: safeTrim(w.album || ''),
        albumId: safeStr(w.albumId || ''),
        duration: Math.max(0, Number(w.duration) || 0),
        coverUrl: coverUrl(w.albumPic || w.pic),
        sourcePluginId: 'melune-bodian',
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
        coverUrl: coverUrl(w.pic || w.cover),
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
        coverUrl: coverUrl(w.albumPic || w.pic),
        released: /^\d{4}-\d{2}-\d{2}$/.test(safeStr(w.showtime)) ? safeStr(w.showtime) : '',
      };
    }

    function toArtistCard(wire) {
      var w = wire || {};
      var raw = safeStr(w.id || w.artistId);
      return {
        id: 'ar-' + raw,
        rawId: raw,
        name: safeTrim(w.name) || '未知歌手',
        coverUrl: coverUrl(w.pic),
      };
    }

    function toChartCard(wire) {
      var w = wire || {};
      var raw = safeStr(w.id);
      return {
        id: 'bang-' + raw,
        rawId: raw,
        name: safeTrim(w.name) || '排行榜',
        coverUrl: coverUrl(w.pic),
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

    function applySearchFilter(tracks) {
      var list = Array.isArray(tracks) ? tracks.slice() : [];
      if (searchState.filter === 'playable') {
        list = list.filter(function (s) { return !s.unavailable; });
      } else if (searchState.filter === 'short') {
        list = list.sort(function (a, b) { return (a.duration || 9999) - (b.duration || 9999); });
      } else if (searchState.filter === 'long') {
        list = list.sort(function (a, b) { return (b.duration || 0) - (a.duration || 0); });
      }
      return list;
    }

    // ---------------- 音频直链解析 ----------------
    function brCandidatesFor(quality) {
      var q = prefs.quality === 'follow' ? safeStr(quality).toLowerCase() : prefs.quality;
      if (q === '128' || q === '128k' || q === 'standard') return BR_MAP.standard;
      if (q === 'flac24bit' || q === 'hires' || q === 'master' || q === 'atmos') return BR_MAP.hires;
      if (q === 'flac' || q === 'lossless' || q === 'sq') return BR_MAP.lossless;
      return BR_MAP.high;
    }

    async function fetchAudioById(rawId, preferredQuality) {
      var clean = digitsOnly(rawId);
      if (!clean) return null;
      var brs = brCandidatesFor(preferredQuality);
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
          var outQ = fmt === 'flac' ? 'flac' : (bitrateNum >= 320 ? '320' : '128');
          var tag = fmt === 'flac'
            ? (bitrateNum >= 3000 ? '波点 · Hi-Res' : '波点 · 无损')
            : ('波点 · ' + bitrateNum + 'k');
          return {
            url: streamUrl,
            quality: outQ,
            headers: { 'User-Agent': BODIAN_UA },
            sourceTag: tag,
            sourcePlatform: 'bodian',
            externalId: clean,
          };
        } catch (err) {
          lastErr = err;
          if (err && (err.code === 'region' || err.code === 'signIn')) {
            throw err;
          }
        }
      }
      if (lastErr) {
        ctx.log('warn', '波点取链失败 #' + clean + ': ' + lastErr.message);
      }
      return null;
    }

    // 注册波点音频解析器（直通 + 全局备用匹配）
    ctx.registerAudioResolver({
      id: 'melune-bodian',
      label: '波点音乐',
      async searchCandidates(song, quality) {
        var rawId = safeStr(song && song.id);
        if (rawId.indexOf('bd:') === 0) {
          var clean = rawId.slice(3);
          return [
            {
              id: 'external:bd:' + clean,
              channel: 'external',
              channelLabel: '波点音乐直通',
              provider: 'custom',
              sourcePlatform: 'bodian',
              externalId: clean,
              title: (song && song.title) || '',
              artist: (song && song.artist) || '',
              album: (song && song.album) || '',
              duration: (song && song.duration) || 0,
              quality: quality === '128' ? '128' : 'flac',
              score: 1,
            },
          ];
        }
        if (!prefs.enableAudioResolver || !song || !song.title) return [];
        var data = await apiGet('search/music/list', {
          keyword: song.title + (song.artist ? ' ' + song.artist : ''),
          pn: 0,
          rn: 8,
          correct: 1,
        }).catch(function () { return null; });
        var list = (data && data.resultList) || [];
        var targetT = normalizeCmp(song.title);
        var targetA = normalizeCmp(song.artist);
        var out = [];
        for (var i = 0; i < list.length; i += 1) {
          var item = toSong(list[i]);
          if (item.unavailable) continue;
          var ct = normalizeCmp(item.title);
          var ca = normalizeCmp(item.artist);
          var score = 0;
          if (ct === targetT) score += 0.6;
          else if (targetT && (ct.indexOf(targetT) !== -1 || targetT.indexOf(ct) !== -1)) score += 0.4;
          else continue;
          if (targetA && (ca.indexOf(targetA) !== -1 || targetA.indexOf(ca) !== -1)) score += 0.3;
          if (song.duration > 0 && item.duration > 0) {
            var diff = Math.abs(song.duration - item.duration);
            if (diff > 15) continue;
            score += diff <= 4 ? 0.1 : 0.04;
          }
          out.push({
            id: 'external:bd:' + item._bdId,
            channel: 'external',
            channelLabel: '波点音乐匹配',
            provider: 'custom',
            sourcePlatform: 'bodian',
            externalId: item._bdId,
            title: item.title,
            artist: item.artist,
            album: item.album,
            duration: item.duration,
            quality: 'flac',
            score: Math.min(1, Number(score.toFixed(3))),
          });
        }
        out.sort(function (a, b) { return b.score - a.score; });
        return out.slice(0, 4);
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
        if (!prefs.enableAudioResolver || !song || !song.title) return null;
        var data = await apiGet('search/music/list', {
          keyword: song.title + (song.artist ? ' ' + song.artist : ''),
          pn: 0,
          rn: 5,
          correct: 1,
        }).catch(function () { return null; });
        var list = (data && data.resultList) || [];
        var targetT = normalizeCmp(song.title);
        var targetA = normalizeCmp(song.artist);
        for (var i = 0; i < list.length; i += 1) {
          var item = toSong(list[i]);
          if (item.unavailable) continue;
          var ct = normalizeCmp(item.title);
          var ca = normalizeCmp(item.artist);
          if (ct !== targetT && ct.indexOf(targetT) === -1) continue;
          if (targetA && ca.indexOf(targetA) === -1 && targetA.indexOf(ca) === -1) continue;
          var resolved = await fetchAudioById(item._bdId, quality).catch(function () { return null; });
          if (resolved) return resolved;
        }
        return null;
      },
    });

    // 注册全局搜索提供者（在弥音主搜索栏可直接搜到波点曲库）
    if (typeof ctx.registerSearchProvider === 'function') {
      ctx.registerSearchProvider({
        id: 'melune-bodian',
        label: '波点音乐',
        badge: '波点',
        async search(query, page, pageSize) {
          if (!prefs.enableGlobalSearch) return { songs: [], total: 0 };
          var kw = safeTrim(query);
          if (!kw) return { songs: [], total: 0 };
          var pn = Math.max(0, (Number(page) || 1) - 1);
          var rn = Number(pageSize) || 25;
          var data = await apiGet('search/music/list', { keyword: kw, pn: pn, rn: rn, correct: 1 }).catch(function () { return null; });
          var list = (data && data.resultList) || [];
          var songs = filterTracksList(list.map(toSong));
          return { songs: songs, total: Number((data && data.total) || songs.length) };
        },
      });
    }

    // 监听播放事件，记录波点最近播放（免登录也可用）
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
    async function loadProfile(uid) {
      var data = await apiGet('ucenter/users/pub/' + uid, { fromUid: uid, platform: 'ios' });
      var user = (data && data.userInfo) || data || {};
      return {
        uid: String(user.id || uid),
        nickname: safeTrim(user.nickname || user.name) || '波点用户',
        avatar: coverUrl(user.headImg || user.avatar),
      };
    }

    async function loadHomeModule(moduleId) {
      var data = await apiGet('service/home/module', { moduleId: moduleId });
      return data || {};
    }

    async function loadDailySongs() {
      var data = await loadHomeModule(3);
      if (data.musicList && data.musicList.length) {
        return data.musicList.map(toSong);
      }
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
      discoverCache.loading = true;
      discoverCache.error = '';
      refreshUI();
      try {
        var tasks = [
          loadDailySongs().catch(function () { return []; }),
          prefs.showGuessOnHome ? loadGuessTracks(discoverCache.guessPage).catch(function () { return []; }) : Promise.resolve([]),
          loadHomeModule(2).catch(function () { return {}; }),
          loadChartsList().catch(function () { return []; }),
          loadHomeModule(4).catch(function () { return null; }),
        ];
        var res = await Promise.all(tasks);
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
        discoverCache.squareTotal = Number((data && data.total) || 0);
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
          discoverCache.catTotal = Number((data && data.total) || 0);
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
          out.push({ id: String(sc.id), name: safeStr(sc.name), coverUrl: coverUrl(sc.pic) });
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
            coverUrl: coverUrl(w.pic),
            description: safeTrim(w.description),
            trackCount: Number(w.musicCnt) || 0,
          };
        });
        discoverCache.topicTotal = Number((data && data.total) || 0);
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
            coverUrl: coverUrl(item.pic),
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

    async function loadHotWords() {
      if (searchState.hotWords.length) return;
      var data = await apiGet('search/hot/list').catch(function () { return null; });
      var list = (data && data.resultList) || [];
      var words = [];
      for (var i = 0; i < list.length && i < 16; i += 1) {
        var k = safeTrim(list[i] && list[i].key);
        if (k) words.push(k);
      }
      searchState.hotWords = words;
      refreshUI();
    }

    async function runSearch(page) {
      var kw = safeTrim(searchState.query);
      if (!kw) {
        searchState.results = [];
        searchState.more = false;
        searchState.error = '';
        refreshUI();
        return;
      }
      var pn = Math.max(0, Number(page) || 0);
      var rn = prefs.pageSize || 30;
      searchState.loading = true;
      searchState.error = '';
      searchState.page = pn;
      pushSearchHistory(kw);
      refreshUI();
      try {
        var path = 'search/music/list';
        var query = { keyword: kw, pn: pn, rn: rn };
        if (searchState.kind === 'tracks') {
          query.correct = 1;
        } else if (searchState.kind === 'playlists') {
          path = 'search/playlist/list';
        } else if (searchState.kind === 'albums') {
          path = 'search/album/list';
        } else if (searchState.kind === 'artists') {
          path = 'search/artist/list';
        }
        var data = await apiGet(path, query);
        var list = (data && data.resultList) || [];
        if (searchState.kind === 'tracks') searchState.results = list.map(toSong);
        else if (searchState.kind === 'playlists') searchState.results = list.map(function (w) { return toPlaylistCard(w); });
        else if (searchState.kind === 'albums') searchState.results = list.map(toAlbumCard);
        else if (searchState.kind === 'artists') searchState.results = list.map(toArtistCard);
        searchState.more = list.length >= rn;
      } catch (e) {
        searchState.error = e.message || '搜索失败';
      } finally {
        searchState.loading = false;
        refreshUI();
      }
    }

    async function loadPlaylistInfoAndTracks(rawId, hintSource) {
      var order = [];
      var candidates = [hintSource, SOURCE_OWN, SOURCE_OTHERS, SOURCE_LIKED];
      for (var i = 0; i < candidates.length; i += 1) {
        var st = Number(candidates[i] || 0);
        if (st && order.indexOf(st) === -1) order.push(st);
      }
      var foundInfo = null;
      var foundSource = 0;
      for (var j = 0; j < order.length; j += 1) {
        try {
          var info = await apiGet('service/playlist/info/' + rawId, { source: order[j] });
          if (info && info.id && info.name) {
            foundInfo = info;
            foundSource = order[j];
            break;
          }
        } catch (err) {
          if (err && err.code === 'api') continue;
          throw err;
        }
      }
      if (!foundInfo) {
        throw new Error('歌单不存在或当前账号无权查看');
      }
      var tracks = [];
      for (var pn = 1; pn <= 10; pn += 1) {
        var pageData = await apiGet('service/playlist/' + rawId + '/musicList', { pn: pn, rn: 100, source: foundSource });
        var list = (pageData && pageData.list) || [];
        if (!list.length) break;
        for (var k = 0; k < list.length; k += 1) {
          tracks.push(toSong(list[k]));
        }
        var total = Number((pageData && pageData.total) || 0);
        if ((total > 0 && tracks.length >= total) || list.length < 100 || tracks.length >= 1000) break;
      }
      var isMine = Boolean(ownPlaylistIdSet[String(rawId)]) || (session && Number(foundInfo.creatorId) > 0 && Number(foundInfo.creatorId) === Number(session.uid));
      var isSaved = Boolean(savedPlaylistIdSet[String(rawId)]) || (foundSource === SOURCE_OTHERS && Boolean(foundInfo.collect));
      return {
        info: foundInfo,
        source: foundSource,
        tracks: tracks,
        mine: isMine,
        saved: isSaved,
      };
    }

    async function openPlaylistDetail(rawId, sourceHint, fallbackTitle) {
      globalBusy = true;
      refreshUI();
      try {
        var res = await loadPlaylistInfoAndTracks(rawId, sourceHint);
        detailView = {
          kind: 'playlist',
          id: 'pl-' + res.source + '-' + rawId,
          rawId: String(rawId),
          rawSource: res.source,
          title: safeTrim(res.info.name) || fallbackTitle || '歌单',
          subtitle: [safeTrim(res.info.creatorName || res.info.nickname), res.tracks.length + ' 首'].filter(Boolean).join(' · '),
          coverUrl: coverUrl(res.info.pic || res.info.cover),
          badge: res.mine ? '我的歌单' : (res.saved ? '已收藏' : '歌单'),
          mine: res.mine,
          saved: res.saved,
          tracks: res.tracks,
          albums: [],
        };
      } catch (e) {
        setToast(e.message || '打开歌单失败', 'error');
      } finally {
        globalBusy = false;
        refreshUI();
      }
    }

    async function openChartDetail(rawId, fallbackTitle) {
      globalBusy = true;
      refreshUI();
      try {
        var data = await apiGet('service/bang/' + rawId + '/musics', { pn: 1, rn: 100 });
        var tracks = ((data && data.musics) || []).map(toSong);
        detailView = {
          kind: 'chart',
          id: 'bang-' + rawId,
          rawId: String(rawId),
          title: safeTrim(data && data.name) || fallbackTitle || '排行榜',
          subtitle: (data && data.pub ? '更新：' + data.pub + ' · ' : '') + tracks.length + ' 首',
          coverUrl: coverUrl(data && data.pic),
          badge: '排行榜',
          tracks: tracks,
          albums: [],
        };
      } catch (e) {
        setToast(e.message || '打开榜单失败', 'error');
      } finally {
        globalBusy = false;
        refreshUI();
      }
    }

    async function openAlbumDetail(rawId, fallbackTitle) {
      globalBusy = true;
      refreshUI();
      try {
        var infoRes = await apiGet('service/album/' + rawId);
        var info = (infoRes && infoRes.albumInfo) || {};
        var songRes = await apiGet('service/album/music/' + rawId, { pn: 1, rn: 200 });
        var tracks = ((songRes && songRes.resultList) || []).map(toSong);
        detailView = {
          kind: 'album',
          id: 'al-' + rawId,
          rawId: String(rawId),
          title: safeTrim(info.name || info.album) || fallbackTitle || '专辑',
          subtitle: [extractArtistNames(info), info.showtime || '', tracks.length + ' 首'].filter(Boolean).join(' · '),
          coverUrl: coverUrl(info.pic || info.albumPic),
          badge: '专辑',
          saved: false,
          tracks: tracks,
          albums: [],
        };
      } catch (e) {
        setToast(e.message || '打开专辑失败', 'error');
      } finally {
        globalBusy = false;
        refreshUI();
      }
    }

    async function openArtistDetail(rawId, fallbackTitle) {
      globalBusy = true;
      refreshUI();
      try {
        var results = await Promise.all([
          apiGet('service/artist/' + rawId),
          apiGet('service/artist/music/' + rawId, { pn: 1, rn: 60 }).catch(function () { return { resultList: [] }; }),
          apiGet('service/artist/album/' + rawId, { pn: 1, rn: 60 }).catch(function () { return { resultList: [] }; }),
        ]);
        var info = (results[0] && results[0].artistInfo) || {};
        var tracks = ((results[1] && results[1].resultList) || []).map(toSong);
        var albums = ((results[2] && results[2].resultList) || []).map(toAlbumCard);
        detailView = {
          kind: 'artist',
          id: 'ar-' + rawId,
          rawId: String(rawId),
          title: safeTrim(info.name) || fallbackTitle || '歌手',
          subtitle: tracks.length + ' 首热门单曲 · ' + albums.length + ' 张专辑',
          coverUrl: coverUrl(info.pic),
          badge: '歌手',
          artistTab: 'tracks',
          tracks: tracks,
          albums: albums,
        };
      } catch (e) {
        setToast(e.message || '打开歌手失败', 'error');
      } finally {
        globalBusy = false;
        refreshUI();
      }
    }

    async function openRadioDetail(sceneId, sceneName, pic) {
      globalBusy = true;
      refreshUI();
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
          coverUrl: coverUrl(pic),
          badge: '电台',
          tracks: tracks,
          albums: [],
        };
      } catch (e) {
        setToast(e.message || '加载场景电台失败', 'error');
      } finally {
        globalBusy = false;
        refreshUI();
      }
    }

    async function openTopicDetail(rawId, fallbackTitle) {
      globalBusy = true;
      refreshUI();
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
          coverUrl: coverUrl(topic.pic),
          badge: '话题',
          tracks: tracks,
          albums: [],
        };
      } catch (e) {
        setToast(e.message || '打开话题失败', 'error');
      } finally {
        globalBusy = false;
        refreshUI();
      }
    }

    async function openCalendarDetail(card) {
      globalBusy = true;
      refreshUI();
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
          albums: [],
        };
      } catch (e) {
        setToast(e.message || '打开音乐日历失败', 'error');
      } finally {
        globalBusy = false;
        refreshUI();
      }
    }

    async function loadLibrary(force) {
      if (!session) {
        libraryState.loaded = false;
        return;
      }
      if (libraryState.loading) return;
      if (libraryState.loaded && !force) return;
      libraryState.loading = true;
      libraryState.error = '';
      refreshUI();
      try {
        var tasks = [
          apiGet('service/playlist/fond', { userId: session.uid }).catch(function () { return {}; }),
          apiGet('service/playlist/userCreate', { userId: session.uid }).catch(function () { return {}; }),
          apiGet('service/collect/4/list', { userId: session.uid, pn: 1, rn: 100 }).catch(function () { return {}; }),
        ];
        var res = await Promise.all(tasks);
        libraryState.likedId = safeStr(res[0] && res[0].id);

        ownPlaylistIdSet = {};
        var mine = ((res[1] && res[1].playLists) || []).map(function (w) {
          var card = toPlaylistCard(w, SOURCE_OWN);
          ownPlaylistIdSet[card.rawId] = 1;
          return card;
        });
        libraryState.minePlaylists = mine;
        if (!importState.targetPlaylistId && mine.length) {
          importState.targetPlaylistId = mine[0].rawId;
        }

        savedPlaylistIdSet = {};
        var saved = [];
        var rawSaved = (res[2] && res[2].playLists) || [];
        for (var i = 0; i < rawSaved.length; i += 1) {
          if (Number(rawSaved[i].sourceType) === SOURCE_OTHERS) {
            var scard = toPlaylistCard(rawSaved[i], SOURCE_OTHERS);
            scard.saved = true;
            savedPlaylistIdSet[scard.rawId] = 1;
            saved.push(scard);
          }
        }
        libraryState.savedPlaylists = saved;

        if (libraryState.likedId) {
          var likedData = await apiGet('service/playlist/' + libraryState.likedId + '/musicList', {
            pn: 1,
            rn: 30,
            source: SOURCE_OWN,
          }).catch(function () { return { list: [] }; });
          var llist = (likedData && likedData.list) || [];
          libraryState.likedTracks = llist.map(toSong);
          libraryState.likedOffset = llist.length;
          libraryState.likedMore = llist.length >= 30;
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

    // ---------------- 扫码登录 / 凭据登录 / 自定义短信网关 ----------------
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
      qrState.statusText = '正在获取波点登录二维码…';
      refreshUI();
      try {
        var data = await apiGet('ucenter/login/qrCode', null, { sessionInQuery: false });
        var code = safeStr(data && data.qrCode);
        if (!code) throw new Error('波点未返回登录二维码，请重试');
        qrState.qrCode = code;
        qrState.qrUrl = 'https://bodian-oia.kuwo.cn/bodian/download.html?pageName=login_pc&pt=3&id=' + encodeURIComponent(code);
        qrState.statusText = '请使用「波点音乐 App」扫码并在手机确认';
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
            if (st === 2) {
              stopQrPolling();
              qrState.statusText = '二维码已过期，请点击刷新';
              refreshUI();
              return;
            }
            if (st === 1) {
              qrState.statusText = '已扫码，请在手机上点击「确认登录」';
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
              var sessObj = {
                uid: uid,
                token: token,
                nickname: safeTrim(loginData.userInfo && loginData.userInfo.nickname) || '波点用户',
                avatar: coverUrl(loginData.userInfo && loginData.userInfo.headImg),
              };
              await saveSession(sessObj);
              try {
                var prof = await loadProfile(uid);
                sessObj.nickname = prof.nickname || sessObj.nickname;
                sessObj.avatar = prof.avatar || sessObj.avatar;
                await saveSession(sessObj);
              } catch (ignored) {}
              clearAccountCaches();
              qrState.active = false;
              qrState.statusText = '登录成功！';
              setToast('欢迎回来，' + sessObj.nickname, 'success');
              refreshUI();
              loadLibrary(true);
            }
          } catch (pollErr) {
            // 单次轮询抖动忽略，下个周期重试
          }
        }, 2000);
      } catch (e) {
        stopQrPolling();
        qrState.error = e.message || '获取二维码失败';
        qrState.statusText = '';
        refreshUI();
      }
    }

    async function applyManualSession(uidVal, tokenVal, devidVal) {
      var uid = digitsOnly(uidVal);
      var token = safeTrim(tokenVal);
      var dev = safeTrim(devidVal);
      if (!uid || !token) {
        throw new Error('请填写有效的 uid（纯数字）与 token');
      }
      if (dev && dev.length >= 16) {
        deviceId = dev;
        await ctx.storage.set(STORE_DEVID, deviceId);
      }
      var oldSession = session;
      session = { uid: uid, token: token, nickname: '波点用户', avatar: '' };
      try {
        var prof = await loadProfile(uid);
        session.nickname = prof.nickname;
        session.avatar = prof.avatar;
        await saveSession(session);
        clearAccountCaches();
        setToast('凭据验证通过，欢迎 ' + session.nickname, 'success');
        tokenDraft.error = '';
        loadLibrary(true);
      } catch (err) {
        session = oldSession;
        throw err;
      }
    }

    // ---------------- 导入/迁移功能 ----------------
    function parseTrackLines(text) {
      var lines = safeStr(text).split(/\r?\n/);
      var out = [];
      for (var i = 0; i < lines.length; i += 1) {
        var line = safeTrim(lines[i]);
        if (!line) continue;
        // 支持纯数字 ID 或 kuwo.cn/play_detail/xxx 链接
        var linkMatch = /play_detail\/(\d+)/i.exec(line);
        if (linkMatch) {
          out.push({ kind: 'id', value: linkMatch[1], raw: line });
        } else if (/^\d+$/.test(line)) {
          out.push({ kind: 'id', value: line, raw: line });
        } else {
          out.push({ kind: 'query', value: line.replace(/^\d+[\.、\s]+/, ''), raw: line });
        }
      }
      return out;
    }

    async function importTracksToMelune(title, songs) {
      if (!songs || !songs.length) {
        setToast('没有可导入的曲目', 'warning');
        return;
      }
      if (!ctx.kugou || typeof ctx.kugou.createPlaylist !== 'function' || typeof ctx.kugou.addTracksToPlaylist !== 'function') {
        setToast('当前宿主未授予歌单写入权限 (kugou.playlist)', 'warning');
        return;
      }
      importState.busy = true;
      importState.progressCurrent = 0;
      importState.progressTotal = songs.length;
      importState.progressLabel = '正在创建弥音歌单…';
      importState.notice = '';
      refreshUI();
      try {
        var plName = safeTrim(title) || ('波点导入 ' + new Date().toISOString().slice(0, 10));
        var created = await ctx.kugou.createPlaylist(plName, false);
        if (!created || !created.id) {
          throw new Error('创建弥音歌单失败，请确认弥音主账号已登录');
        }
        var targetId = created.listId || created.id;
        importState.progressLabel = '正在写入曲目（共 ' + songs.length + ' 首）…';
        refreshUI();
        var added = await ctx.kugou.addTracksToPlaylist(String(targetId), songs);
        importState.progressCurrent = songs.length;
        importState.notice = '已成功导入「' + plName + '」（写入 ' + added + ' 首）';
        importState.noticeTone = 'success';
        setToast(importState.notice, 'success');
      } catch (e) {
        importState.notice = '导入失败：' + (e.message || '请确认已授予 kugou.playlist 权限并登录弥音账号');
        importState.noticeTone = 'error';
        setToast(importState.notice, 'error');
      } finally {
        importState.busy = false;
        refreshUI();
      }
    }

    async function runBatchImportToBodian() {
      var s = requireSession();
      var targetPid = safeTrim(importState.targetPlaylistId);
      if (!targetPid) {
        throw new Error('请先在「我的 → 自建歌单」创建或选择一个目标波点歌单');
      }
      var items = parseTrackLines(importState.batchText);
      if (!items.length) {
        throw new Error('请先粘贴歌曲 ID、酷我歌曲链接或「歌名 - 歌手」清单');
      }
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
        if (!musicIds.length) {
          throw new Error('未匹配到任何有效波点曲目');
        }
        importState.progressLabel = '正在写入波点歌单（' + musicIds.length + ' 首）…';
        refreshUI();
        await apiPost('service/playlist/music', {
          playListId: Number(targetPid),
          musicIdList: musicIds,
        });
        importState.notice = '成功导入 ' + musicIds.length + ' 首曲目到波点歌单 (ID: ' + targetPid + ')！';
        importState.noticeTone = 'success';
        setToast(importState.notice, 'success');
        loadLibrary(true);
      } catch (e) {
        importState.notice = '批量导入失败：' + (e.message || '未知错误');
        importState.noticeTone = 'error';
        setToast(importState.notice, 'error');
      } finally {
        importState.busy = false;
        refreshUI();
      }
      return s;
    }

    // ---------------- UI 渲染辅助 ----------------
    function toTrackItems(tracks, actionName, secondaryAction) {
      var list = Array.isArray(tracks) ? tracks : [];
      var out = [];
      for (var i = 0; i < list.length; i += 1) {
        var s = list[i];
        var item = {
          id: s.id || String(i),
          title: s.title || '未知歌曲',
          artist: (s.artist || '未知歌手') + (s.album ? ' · ' + s.album : ''),
          coverUrl: s.coverUrl || '',
          rank: i + 1,
          badge: s.unavailable ? '受限' : (prefs.quality === 'hires' ? 'Hi-Res' : (prefs.quality === 'lossless' ? 'FLAC' : '')),
          badgeTone: s.unavailable ? 'muted' : 'accent',
          durationText: formatDuration(s.duration),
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

    function toPlaylistGridItems(cards, actionName) {
      var cols = Array.isArray(cards) ? cards : [];
      var out = [];
      for (var i = 0; i < cols.length; i += 1) {
        var c = cols[i];
        out.push({
          id: c.id || String(i),
          title: c.name || '未命名',
          subtitle: c.subtitle || (c.owner ? c.owner : (c.trackCount ? c.trackCount + ' 首' : '')),
          badge: c.saved ? '已收藏' : (c.trackCount ? c.trackCount + '首' : ''),
          coverUrl: c.coverUrl || '',
          placeholderColor: '#253858',
          action: actionName,
          payload: {
            rawId: c.rawId || '',
            source: c.source || 0,
            title: c.name || '',
            songId: c.songId || '',
            coverUrl: c.coverUrl || '',
            subtitle: c.subtitle || '',
          },
        });
      }
      return out;
    }

    function renderDetailView() {
      var d = detailView;
      var secs = [];
      var secAction = null;
      if (d.kind === 'playlist') {
        secAction = d.mine
          ? { label: '导入弥音', action: 'detailImportMelune' }
          : { label: d.saved ? '取消收藏' : '收藏歌单', action: 'detailToggleSave' };
      } else if (d.kind === 'chart' || d.kind === 'topic' || d.kind === 'calendar' || d.kind === 'radio') {
        secAction = { label: '导入弥音', action: 'detailImportMelune' };
      } else if (d.kind === 'album') {
        secAction = { label: '导入弥音', action: 'detailImportMelune' };
      }

      secs.push({
        blocks: [
          {
            type: 'compact-header',
            title: d.title,
            subtitle: d.subtitle,
            coverUrl: d.coverUrl || '',
            badge: d.badge || '',
            tone: currentThemeTone(),
            backAction: { label: '返回', action: 'detailBack' },
            primaryAction: d.tracks && d.tracks.length
              ? { label: '播放全部', action: 'detailPlayAll' }
              : undefined,
            secondaryAction: secAction || undefined,
          },
        ],
      });

      if (importState.busy) {
        secs.push({
          blocks: [
            {
              type: 'progress',
              label: importState.progressLabel || '处理中…',
              current: importState.progressCurrent,
              total: importState.progressTotal || 1,
              tone: 'accent',
            },
          ],
        });
      }

      if (d.kind === 'artist') {
        secs.push({
          blocks: [
            {
              type: 'segmented',
              id: 'artistTab',
              value: d.artistTab || 'tracks',
              action: 'detailArtistTab',
              size: 'sm',
              options: [
                { id: 'tracks', label: '热门单曲', badge: String(d.tracks.length) },
                { id: 'albums', label: '专辑', badge: String(d.albums.length) },
              ],
            },
          ],
        });
        if (d.artistTab === 'albums') {
          secs.push({
            blocks: [
              {
                type: 'media-grid',
                columns: prefs.gridColumns === 3 ? 3 : 2,
                emptyText: '暂无专辑信息',
                items: toPlaylistGridItems(d.albums.map(function (a) {
                  return { id: a.id, rawId: a.rawId, name: a.name, subtitle: a.released || a.artist, coverUrl: a.coverUrl };
                }), 'openAlbum'),
              },
            ],
          });
        } else {
          secs.push({
            blocks: [
              {
                type: 'track-list',
                emptyText: '暂无单曲',
                items: toTrackItems(d.tracks, 'detailPlayTrack', session ? { label: '喜欢', icon: 'check', action: 'detailLikeTrack' } : null),
              },
            ],
          });
        }
      } else {
        var extraBtns = [];
        if (d.tracks && d.tracks.length) {
          extraBtns.push({ id: 'btnExportTxt', label: '复制清单文本', action: 'detailCopyText', variant: 'secondary' });
          if (d.kind === 'playlist' && !d.mine) {
            extraBtns.push({ id: 'btnImportMelune2', label: '导入到弥音歌单', action: 'detailImportMelune', variant: 'primary' });
          }
        }
        if (extraBtns.length) {
          secs.push({ blocks: [{ type: 'button-row', buttons: extraBtns }] });
        }
        secs.push({
          title: '歌曲列表（共 ' + (d.tracks ? d.tracks.length : 0) + ' 首）',
          blocks: [
            {
              type: 'track-list',
              emptyText: '该列表暂无可播放曲目',
              items: toTrackItems(d.tracks, 'detailPlayTrack', session ? { label: '喜欢', icon: 'check', action: 'detailLikeTrack' } : null),
            },
          ],
        });
      }

      return {
        displayMode: 'page',
        subtitle: d.title,
        sections: secs,
      };
    }

    function renderDiscoverTab() {
      var secs = [];
      var tone = currentThemeTone();

      // 顶部液态玻璃横幅
      secs.push({
        blocks: [
          {
            type: 'hero-banner',
            title: session ? ('你好，' + session.nickname) : '波点音乐 · 畅听全曲库',
            subtitle: session
              ? ('已连接波点账号 · 当前音质策略：' + (QUALITY_LABELS[prefs.quality] || '极品 24bit'))
              : '免登录可直接浏览推荐、榜单、搜索并播放免费 FLAC / Hi-Res 无损曲目',
            badge: session ? '已登录' : '游客模式',
            avatarUrl: session ? session.avatar : undefined,
            tone: tone,
            stats: [
              { label: '音质', value: QUALITY_LABELS[prefs.quality] || 'Hi-Res' },
              { label: '推荐', value: discoverCache.daily.length ? discoverCache.daily.length + '首' : '—' },
              { label: '最近播放', value: recentTracks.length + '首' },
            ],
            primaryAction: session
              ? { label: '猜你想听', action: 'playGuessAll', loading: discoverCache.loading }
              : { label: '扫码登录', action: 'gotoQrLogin' },
            secondaryAction: { label: '刷新推荐', action: 'refreshDiscover', loading: discoverCache.loading },
          },
        ],
      });

      // 子板块切换胶囊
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
        secs.push({ blocks: [{ type: 'notice', tone: 'info', text: '正在加载波点首页推荐、排行榜与歌单…' }] });
      }

      if (discoverMode === 'home') {
        if (discoverCache.daily.length) {
          secs.push({
            title: '每日推荐',
            blocks: [
              {
                type: 'track-list',
                items: toTrackItems(discoverCache.daily.slice(0, 8), 'playDailyTrack', session ? { label: '喜欢', icon: 'check', action: 'likeDailyTrack' } : null),
              },
              {
                type: 'button-row',
                buttons: [
                  { id: 'playDailyAll', label: '播放全部每日推荐', action: 'playDailyAll', variant: 'primary' },
                  { id: 'moreDaily', label: '查看完整列表', action: 'setDiscoverMode', payload: { mode: 'daily' }, variant: 'secondary' },
                ],
              },
            ],
          });
        }

        if (prefs.showGuessOnHome && discoverCache.guess.length) {
          secs.push({
            title: '猜你想听 · 私人推荐',
            blocks: [
              {
                type: 'track-list',
                items: toTrackItems(discoverCache.guess.slice(0, 6), 'playGuessTrack'),
              },
              {
                type: 'button-row',
                buttons: [
                  { id: 'playGuessBtn', label: '一键播私人推荐', action: 'playGuessAll', variant: 'primary' },
                  { id: 'nextGuessBtn', label: '换一批', action: 'nextGuessBatch', variant: 'secondary' },
                ],
              },
            ],
          });
        }

        if (prefs.showCalendarOnHome && discoverCache.labTrack) {
          secs.push({
            title: '波点实验室 · 今日推荐',
            blocks: [
              {
                type: 'track-list',
                items: toTrackItems([discoverCache.labTrack], 'playLabTrack'),
              },
            ],
          });
        }

        if (discoverCache.featured.length) {
          secs.push({
            title: '精选推荐歌单',
            blocks: [
              {
                type: 'media-grid',
                columns: prefs.gridColumns === 3 ? 3 : 2,
                items: toPlaylistGridItems(discoverCache.featured.slice(0, 6), 'openPlaylist'),
              },
            ],
          });
        }

        if (discoverCache.charts.length) {
          secs.push({
            title: '热门排行榜',
            blocks: [
              {
                type: 'media-grid',
                columns: prefs.gridColumns === 3 ? 3 : 2,
                items: toPlaylistGridItems(discoverCache.charts.slice(0, 6), 'openChart'),
              },
            ],
          });
        }
      } else if (discoverMode === 'daily') {
        secs.push({
          title: '每日推荐（共 ' + discoverCache.daily.length + ' 首）',
          blocks: [
            {
              type: 'button-row',
              buttons: [{ id: 'pDailyAll', label: '播放全部', action: 'playDailyAll', variant: 'primary' }],
            },
            {
              type: 'track-list',
              emptyText: discoverCache.loading ? '正在加载每日推荐…' : '暂无推荐曲目',
              items: toTrackItems(discoverCache.daily, 'playDailyTrack', session ? { label: '喜欢', icon: 'check', action: 'likeDailyTrack' } : null),
            },
          ],
        });
      } else if (discoverMode === 'guess') {
        secs.push({
          title: '猜你想听 · 第 ' + discoverCache.guessPage + ' 批',
          blocks: [
            {
              type: 'button-row',
              buttons: [
                { id: 'pGuessAll', label: '播放全部', action: 'playGuessAll', variant: 'primary' },
                { id: 'nGuess', label: '换一批私人推荐', action: 'nextGuessBatch', variant: 'secondary' },
              ],
            },
            {
              type: 'track-list',
              emptyText: discoverCache.loading ? '正在生成私人推荐…' : '暂无推荐曲目',
              items: toTrackItems(discoverCache.guess, 'playGuessTrack'),
            },
          ],
        });
      } else if (discoverMode === 'charts') {
        secs.push({
          title: '官方排行榜',
          blocks: [
            {
              type: 'media-grid',
              columns: prefs.gridColumns === 3 ? 3 : 2,
              emptyText: discoverCache.loading ? '正在加载榜单…' : '暂无榜单',
              items: toPlaylistGridItems(discoverCache.charts, 'openChart'),
            },
          ],
        });
      } else if (discoverMode === 'square') {
        secs.push({
          title: '歌单广场 · 第 ' + discoverCache.squarePage + ' 页',
          blocks: [
            {
              type: 'media-grid',
              columns: prefs.gridColumns === 3 ? 3 : 2,
              emptyText: discoverCache.loading ? '正在加载歌单…' : '暂无歌单',
              items: toPlaylistGridItems(discoverCache.square, 'openPlaylist'),
            },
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
            catItems.push({
              id: String(sub.id),
              label: safeStr(sub.name),
              active: String(sub.id) === discoverCache.activeCatId,
              action: 'selectCategory',
              payload: { id: String(sub.id), name: safeStr(sub.name) },
            });
          }
        }
        secs.push({
          title: '按标签筛选歌单',
          blocks: [
            {
              type: 'filter-chips',
              items: catItems.slice(0, 32),
            },
          ],
        });
        secs.push({
          title: (discoverCache.activeCatName || '分类') + ' · 第 ' + discoverCache.catPage + ' 页',
          blocks: [
            {
              type: 'media-grid',
              columns: prefs.gridColumns === 3 ? 3 : 2,
              emptyText: discoverCache.loading ? '正在筛选歌单…' : '该分类暂无歌单',
              items: toPlaylistGridItems(discoverCache.catPlaylists, 'openPlaylist'),
            },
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
          title: '场景电台',
          blocks: [
            {
              type: 'media-grid',
              columns: prefs.gridColumns === 3 ? 3 : 2,
              emptyText: discoverCache.loading ? '正在加载场景电台…' : '暂无电台',
              items: discoverCache.radios.map(function (r) {
                return {
                  id: 'radio-' + r.id,
                  title: r.name,
                  subtitle: '波点场景电台',
                  coverUrl: r.coverUrl,
                  placeholderColor: '#1f4e5f',
                  action: 'openRadio',
                  payload: { id: r.id, name: r.name, pic: r.coverUrl },
                };
              }),
            },
          ],
        });
      } else if (discoverMode === 'topics') {
        secs.push({
          title: '热门话题 · 第 ' + discoverCache.topicPage + ' 页',
          blocks: [
            {
              type: 'media-grid',
              columns: prefs.gridColumns === 3 ? 3 : 2,
              emptyText: discoverCache.loading ? '正在加载话题…' : '暂无话题',
              items: toPlaylistGridItems(discoverCache.topics, 'openTopic'),
            },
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
          title: '音乐日历 · 每天一首歌与故事',
          blocks: [
            {
              type: 'media-grid',
              columns: prefs.gridColumns === 3 ? 3 : 2,
              emptyText: discoverCache.loading ? '正在加载音乐日历…' : '暂无日历内容',
              items: toPlaylistGridItems(discoverCache.calendar, 'openCalendar'),
            },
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

    function renderSearchTab() {
      var secs = [];
      secs.push({
        blocks: [
          {
            type: 'search-bar',
            id: 'bdSearchInput',
            placeholder: '搜索波点歌曲、歌手、专辑、歌单…',
            value: searchState.query,
            action: 'doSearch',
            submitLabel: '搜索',
            clearAction: 'clearSearch',
          },
          {
            type: 'filter-chips',
            title: '搜索类型',
            items: [
              { id: 'tracks', label: '单曲', active: searchState.kind === 'tracks', action: 'setSearchKind', payload: { kind: 'tracks' } },
              { id: 'playlists', label: '歌单', active: searchState.kind === 'playlists', action: 'setSearchKind', payload: { kind: 'playlists' } },
              { id: 'albums', label: '专辑', active: searchState.kind === 'albums', action: 'setSearchKind', payload: { kind: 'albums' } },
              { id: 'artists', label: '歌手', active: searchState.kind === 'artists', action: 'setSearchKind', payload: { kind: 'artists' } },
            ],
          },
        ],
      });

      if (searchState.kind === 'tracks') {
        secs.push({
          blocks: [
            {
              type: 'filter-chips',
              title: '结果筛选 / 排序',
              items: [
                { id: 'all', label: '全部', active: searchState.filter === 'all', action: 'setSearchFilter', payload: { filter: 'all' } },
                { id: 'playable', label: '仅可播放', active: searchState.filter === 'playable', action: 'setSearchFilter', payload: { filter: 'playable' } },
                { id: 'short', label: '时长从短到长', active: searchState.filter === 'short', action: 'setSearchFilter', payload: { filter: 'short' } },
                { id: 'long', label: '时长从长到短', active: searchState.filter === 'long', action: 'setSearchFilter', payload: { filter: 'long' } },
              ],
            },
          ],
        });
      }

      if (searchState.error) {
        secs.push({ blocks: [{ type: 'notice', tone: 'error', text: searchState.error }] });
      }

      if (!safeTrim(searchState.query)) {
        if (searchHistory.length) {
          secs.push({
            title: '最近搜索',
            blocks: [
              {
                type: 'badge-list',
                items: searchHistory.map(function (w) {
                  return { label: w, action: 'pickSearchWord', payload: { word: w } };
                }),
              },
              {
                type: 'button-row',
                buttons: [{ id: 'clrHist', label: '清空搜索历史', action: 'clearSearchHistory', variant: 'secondary' }],
              },
            ],
          });
        }
        if (searchState.hotWords.length) {
          secs.push({
            title: '波点热搜',
            blocks: [
              {
                type: 'badge-list',
                items: searchState.hotWords.map(function (w) {
                  return { label: w, action: 'pickSearchWord', payload: { word: w } };
                }),
              },
            ],
          });
        }
        return secs;
      }

      if (searchState.kind === 'tracks') {
        var filtered = applySearchFilter(searchState.results);
        secs.push({
          title: '单曲结果（第 ' + (searchState.page + 1) + ' 页 · ' + filtered.length + ' 首）',
          blocks: [
            {
              type: 'track-list',
              emptyText: searchState.loading ? '正在搜索…' : '未找到匹配的歌曲',
              items: toTrackItems(filtered, 'playSearchTrack', session ? { label: '喜欢', icon: 'check', action: 'likeSearchTrack' } : null),
            },
            {
              type: 'button-row',
              buttons: [
                { id: 'spPrev', label: '上一页', action: 'searchPrev', variant: 'secondary', disabled: searchState.page <= 0 },
                { id: 'spNext', label: '下一页', action: 'searchNext', variant: 'primary', disabled: !searchState.more },
              ],
            },
          ],
        });
      } else if (searchState.kind === 'playlists') {
        secs.push({
          title: '歌单结果',
          blocks: [
            {
              type: 'media-grid',
              columns: prefs.gridColumns === 3 ? 3 : 2,
              emptyText: searchState.loading ? '正在搜索歌单…' : '未找到相关歌单',
              items: toPlaylistGridItems(searchState.results, 'openPlaylist'),
            },
            {
              type: 'button-row',
              buttons: [
                { id: 'spPrev2', label: '上一页', action: 'searchPrev', variant: 'secondary', disabled: searchState.page <= 0 },
                { id: 'spNext2', label: '下一页', action: 'searchNext', variant: 'primary', disabled: !searchState.more },
              ],
            },
          ],
        });
      } else if (searchState.kind === 'albums') {
        secs.push({
          title: '专辑结果',
          blocks: [
            {
              type: 'media-grid',
              columns: prefs.gridColumns === 3 ? 3 : 2,
              emptyText: searchState.loading ? '正在搜索专辑…' : '未找到相关专辑',
              items: toPlaylistGridItems(searchState.results.map(function (a) {
                return { id: a.id, rawId: a.rawId, name: a.name, subtitle: a.artist + (a.released ? ' · ' + a.released : ''), coverUrl: a.coverUrl };
              }), 'openAlbum'),
            },
            {
              type: 'button-row',
              buttons: [
                { id: 'spPrev3', label: '上一页', action: 'searchPrev', variant: 'secondary', disabled: searchState.page <= 0 },
                { id: 'spNext3', label: '下一页', action: 'searchNext', variant: 'primary', disabled: !searchState.more },
              ],
            },
          ],
        });
      } else if (searchState.kind === 'artists') {
        secs.push({
          title: '歌手结果',
          blocks: [
            {
              type: 'media-grid',
              columns: 3,
              circle: true,
              emptyText: searchState.loading ? '正在搜索歌手…' : '未找到相关歌手',
              items: searchState.results.map(function (ar) {
                return {
                  id: ar.id,
                  title: ar.name,
                  coverUrl: ar.coverUrl,
                  placeholderColor: '#374151',
                  action: 'openArtist',
                  payload: { rawId: ar.rawId, title: ar.name },
                };
              }),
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
          title: '最近播放（本地沙盒 · ' + recentTracks.length + ' 首）',
          blocks: [
            {
              type: 'button-row',
              buttons: [
                { id: 'playRecAll', label: '播放全部', action: 'playRecentAll', variant: 'primary', disabled: !recentTracks.length },
                { id: 'clrRec', label: '清空记录', action: 'clearRecent', variant: 'secondary', disabled: !recentTracks.length },
              ],
            },
            {
              type: 'track-list',
              emptyText: '尚未播放波点歌曲，去「发现」或「搜索」听一首吧',
              items: toTrackItems(recentTracks, 'playRecentTrack'),
            },
          ],
        });
        return secs;
      }

      if (libraryMode === 'import') {
        secs.push({
          title: '1. 通过歌单 ID / 链接快速打开并导入',
          blocks: [
            {
              type: 'text-input',
              id: 'importSourceInput',
              label: '波点 / 酷我歌单 ID 或链接',
              placeholder: '输入纯数字歌单 ID，例如：12345678',
              value: importState.sourceInput,
              submitLabel: '打开预览',
              action: 'openImportPlaylist',
              hint: '打开预览后可一键「播放全部」「收藏歌单」或「导入到弥音云端歌单」。',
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
                        return {
                          id: pl.rawId,
                          label: pl.name,
                          active: importState.targetPlaylistId === pl.rawId,
                          action: 'selectImportTarget',
                          payload: { id: pl.rawId },
                        };
                      })
                    : [{ id: 'none', label: '请先新建歌单', active: false, action: 'setLibraryMode', payload: { mode: 'mine' } }],
                }
              : { type: 'notice', tone: 'info', text: '批量写入波点私人歌单需要登录账号；免登录仍可使用上方「打开预览」和「导入到弥音」。' },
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

        if (importState.busy) {
          secs.push({
            blocks: [
              {
                type: 'progress',
                label: importState.progressLabel || '导入中…',
                current: importState.progressCurrent,
                total: importState.progressTotal || 1,
                tone: 'accent',
              },
            ],
          });
        }
        if (importState.notice) {
          secs.push({ blocks: [{ type: 'notice', tone: importState.noticeTone, text: importState.notice }] });
        }
        return secs;
      }

      if (!session) {
        secs.push({
          blocks: [
            {
              type: 'hero-banner',
              title: '登录后同步你的波点私人曲库',
              subtitle: '查看「我喜欢的音乐」、自建歌单、收藏歌单和听歌统计；免登录仍可使用最近播放与歌单导入预览。',
              badge: '未登录',
              tone: currentThemeTone(),
              primaryAction: { label: '立即扫码登录', action: 'gotoQrLogin' },
              secondaryAction: { label: '跨端凭据登录', action: 'gotoTokenLogin' },
            },
          ],
        });
        return secs;
      }

      if (libraryState.error) {
        secs.push({ blocks: [{ type: 'notice', tone: 'error', text: libraryState.error }] });
      }

      if (libraryMode === 'liked') {
        secs.push({
          title: '我喜欢的音乐',
          blocks: [
            {
              type: 'button-row',
              buttons: [
                { id: 'playLikedAll', label: '播放全部', action: 'playLikedAll', variant: 'primary', disabled: !libraryState.likedTracks.length },
                { id: 'impLiked', label: '导入到弥音', action: 'importLikedToMelune', variant: 'secondary', disabled: !libraryState.likedTracks.length },
              ],
            },
            {
              type: 'track-list',
              emptyText: libraryState.loading ? '正在读取我喜欢的音乐…' : '还没有喜欢的歌曲',
              items: toTrackItems(libraryState.likedTracks, 'playLikedTrack', { label: '移除', icon: 'check', action: 'unlikeTrack' }),
            },
          ],
        });
      } else if (libraryMode === 'mine') {
        secs.push({
          title: '新建波点歌单',
          blocks: [
            {
              type: 'text-input',
              id: 'newPlName',
              label: '歌单名称',
              placeholder: '输入新歌单名字…',
              value: libraryState.newPlaylistName,
              submitLabel: '创建',
              action: 'createPlaylist',
              clearable: true,
            },
          ],
        });
        secs.push({
          title: '我创建的歌单（' + libraryState.minePlaylists.length + '）',
          blocks: [
            {
              type: 'media-grid',
              columns: prefs.gridColumns === 3 ? 3 : 2,
              emptyText: libraryState.loading ? '加载中…' : '还没有自建歌单',
              items: toPlaylistGridItems(libraryState.minePlaylists, 'openPlaylist'),
            },
          ],
        });
      } else if (libraryMode === 'saved') {
        secs.push({
          title: '收藏的歌单（' + libraryState.savedPlaylists.length + '）',
          blocks: [
            {
              type: 'media-grid',
              columns: prefs.gridColumns === 3 ? 3 : 2,
              emptyText: libraryState.loading ? '加载中…' : '还没有收藏歌单',
              items: toPlaylistGridItems(libraryState.savedPlaylists, 'openPlaylist'),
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
            {
              type: 'hero-stat',
              label: '累计听歌',
              value: String(totalCnt),
              unit: '首',
              sub: formatListenedSummary(totalCnt, totalSec),
              badge: '官方统计',
            },
          ],
        });
        if (libraryState.statsSummaryLines.length) {
          secs.push({
            blocks: [{ type: 'notice', tone: 'info', text: libraryState.statsSummaryLines.join('\n') }],
          });
        }
        if (libraryState.statsWeekTrack) {
          secs.push({
            title: '本周单曲循环',
            blocks: [{ type: 'track-list', items: toTrackItems([libraryState.statsWeekTrack], 'playWeekTrack') }],
          });
        }
        if (libraryState.statsTop.length) {
          secs.push({
            title: '常听排行 TOP',
            blocks: [{ type: 'track-list', items: toTrackItems(libraryState.statsTop.slice(0, 20), 'playTopTrack') }],
          });
        }
      }

      return secs;
    }

    function renderAccountTab() {
      var secs = [];
      if (session) {
        secs.push({
          blocks: [
            {
              type: 'hero-banner',
              title: session.nickname || '波点用户',
              subtitle: 'UID：' + session.uid + ' · 设备绑定 ID：' + deviceId.slice(0, 8) + '…',
              badge: '已登录',
              avatarUrl: session.avatar || undefined,
              tone: currentThemeTone(),
              primaryAction: { label: '同步曲库', action: 'refreshLibrary' },
              secondaryAction: { label: '退出登录', action: 'logout' },
            },
          ],
        });
        secs.push({
          title: '多端无缝使用（导出会话凭据）',
          blocks: [
            {
              type: 'notice',
              tone: 'info',
              title: '手机 / 平板 / PC 共用同一个波点会话',
              text: '波点的登录 token 与当前设备 ID (devid) 强绑定。复制下方的「多端凭据 JSON」，在另一台设备的「账号 → 跨端凭据」粘贴即可直接同步登录，无需重复扫码。',
            },
            {
              type: 'button-row',
              buttons: [
                { id: 'copySess', label: '复制多端凭据 JSON', action: 'copySessionBundle', variant: 'primary' },
                { id: 'copyDev', label: '仅复制设备 ID', action: 'copyDeviceId', variant: 'secondary' },
              ],
            },
          ],
        });
        return secs;
      }

      // 未登录：3 种方式切换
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
              { id: 'phone', label: '手机登录' },
              { id: 'token', label: '跨端凭据' },
            ],
          },
        ],
      });

      if (loginMethod === 'qr') {
        if (qrState.error) {
          secs.push({ blocks: [{ type: 'notice', tone: 'error', text: qrState.error }] });
        }
        if (qrState.active && qrState.qrUrl) {
          secs.push({
            blocks: [
              {
                type: 'qr-card',
                id: 'bdQrCard',
                value: qrState.qrUrl,
                title: '波点音乐 App 扫码登录',
                statusText: qrState.statusText || '等待扫码…',
                subtitle: '打开手机「波点音乐」→ 扫一扫 → 确认登录；登录后多端均可导出凭据复用。',
                actionLabel: '刷新二维码',
                action: 'startQrLogin',
              },
              {
                type: 'button-row',
                buttons: [{ id: 'cancelQr', label: '取消等待', action: 'cancelQrLogin', variant: 'secondary' }],
              },
            ],
          });
        } else {
          secs.push({
            blocks: [
              {
                type: 'hero-banner',
                title: '扫码一键安全登录',
                subtitle: '直接对接波点官方扫码协议（ucenter/login/qrCode），零密码泄露风险；也可以直接返回「发现」免登录畅听免费曲库。',
                badge: '官方协议',
                tone: currentThemeTone(),
                primaryAction: { label: '生成登录二维码', action: 'startQrLogin' },
                secondaryAction: { label: '免登录先逛逛', action: 'switchTab', payload: { tab: 'discover' } },
              },
            ],
          });
        }
      } else if (loginMethod === 'phone') {
        secs.push({
          blocks: [
            {
              type: 'notice',
              tone: 'warning',
              title: '关于手机号验证码登录的说明',
              text: '波点官方客户端短信发码接口包含私有风控签名与滑块校验，且未对外公开无签名直发接口。推荐直接使用「扫码登录」（最稳、免风控）；若你自建了短信验证网关，可在下方折叠项配置接口地址后使用。',
            },
            {
              type: 'text-input',
              id: 'phoneNumberInput',
              label: '手机号',
              placeholder: '请输入 11 位手机号',
              value: phoneDraft.phone,
              submitLabel: '发送验证码',
              action: 'sendPhoneCode',
              clearable: true,
            },
            {
              type: 'text-input',
              id: 'phoneCodeInput',
              label: '短信验证码',
              placeholder: '请输入收到的验证码',
              value: phoneDraft.code,
              submitLabel: '验证码登录',
              action: 'submitPhoneLogin',
              clearable: true,
            },
            {
              type: 'button-row',
              buttons: [
                { id: 'swToQr', label: '改用扫码登录（推荐）', action: 'setLoginMethod', payload: { method: 'qr' }, variant: 'primary' },
              ],
            },
          ],
        });
        secs.push({
          blocks: [
            {
              type: 'collapsible',
              id: 'smsGatewayCfg',
              title: '高级：自定义短信网关（可选）',
              summary: prefs.smsSendUrl ? '已配置自定义发码地址' : '未配置',
              defaultOpen: false,
              blocks: [
                {
                  type: 'text-input',
                  id: 'smsSendUrlInput',
                  label: '发码接口 (POST JSON: { phone, devid })',
                  placeholder: 'https://your-gateway.example.com/sms/send',
                  value: prefs.smsSendUrl,
                  submitLabel: '保存',
                  action: 'saveSmsSendUrl',
                },
                {
                  type: 'text-input',
                  id: 'smsLoginUrlInput',
                  label: '登录接口 (POST JSON: { phone, code, devid })',
                  placeholder: 'https://your-gateway.example.com/sms/login',
                  value: prefs.smsLoginUrl,
                  submitLabel: '保存',
                  action: 'saveSmsLoginUrl',
                },
              ],
            },
          ],
        });
      } else {
        if (tokenDraft.error) {
          secs.push({ blocks: [{ type: 'notice', tone: 'error', text: tokenDraft.error }] });
        }
        secs.push({
          title: '跨端一键导入会话 JSON',
          blocks: [
            {
              type: 'text-input',
              id: 'tokenJsonInput',
              label: '粘贴另一端导出的凭据 JSON',
              placeholder: '{"uid":"123456","token":"xxx","devid":"xxx"}',
              value: tokenDraft.jsonText,
              multiline: true,
              rows: 3,
              submitLabel: '解析并登录',
              action: 'loginWithJson',
            },
          ],
        });
        secs.push({
          title: '或手动填入三要素',
          blocks: [
            {
              type: 'text-input',
              id: 'manualUidInput',
              label: 'UID（纯数字）',
              placeholder: '例如：123456789',
              value: tokenDraft.uid,
              submitLabel: '暂存',
              action: 'saveManualUid',
            },
            {
              type: 'text-input',
              id: 'manualTokenInput',
              label: 'Token',
              placeholder: '粘贴波点会话 token',
              value: tokenDraft.token,
              submitLabel: '暂存',
              action: 'saveManualToken',
            },
            {
              type: 'text-input',
              id: 'manualDevInput',
              label: 'Device ID（可选，留空保持当前）',
              placeholder: '32 位十六进制 devid',
              value: tokenDraft.devid,
              submitLabel: '暂存',
              action: 'saveManualDev',
            },
            {
              type: 'button-row',
              buttons: [
                { id: 'btnManualLogin', label: '验证并登录', action: 'loginManual', variant: 'primary' },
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
            type: 'hero-banner',
            title: '波点音乐 · 个性化设置',
            subtitle: '音质策略、外观主题、全局集成与隐私透明度都在这里掌控',
            badge: 'v1.0.0',
            tone: currentThemeTone(),
            compact: true,
          },
        ],
      });

      // 音质策略
      secs.push({
        title: '默认音质偏好',
        blocks: [
          {
            type: 'filter-chips',
            items: [
              { id: 'follow', label: '智能跟随', active: prefs.quality === 'follow', action: 'setQuality', payload: { value: 'follow' } },
              { id: 'standard', label: '标准 128k', active: prefs.quality === 'standard', action: 'setQuality', payload: { value: 'standard' } },
              { id: 'high', label: '高清/Hi-Res', active: prefs.quality === 'high', action: 'setQuality', payload: { value: 'high' } },
              { id: 'lossless', label: '无损 FLAC', active: prefs.quality === 'lossless', action: 'setQuality', payload: { value: 'lossless' } },
              { id: 'hires', label: '极品 24bit', active: prefs.quality === 'hires', action: 'setQuality', payload: { value: 'hires' } },
            ],
          },
          {
            type: 'notice',
            tone: 'info',
            text: '实测规律：波点接口 br=20000 优先返回 Hi-Res FLAC (RS01)，br=2000 返回标准无损 FLAC (F000)，br=320 常回退 128k MP3。',
          },
        ],
      });

      // 视觉主题
      secs.push({
        title: '面板视觉主题色',
        blocks: [
          {
            type: 'filter-chips',
            items: THEME_TONES.map(function (t) {
              return {
                id: t.id,
                label: t.label,
                active: prefs.themeTone === t.id,
                action: 'setThemeTone',
                payload: { value: t.id },
              };
            }),
          },
          {
            type: 'filter-chips',
            title: '封面网格布局',
            items: [
              { id: 'cols2', label: '2 列精致大图', active: prefs.gridColumns !== 3, action: 'setGridCols', payload: { value: 2 } },
              { id: 'cols3', label: '3 列紧凑书架', active: prefs.gridColumns === 3, action: 'setGridCols', payload: { value: 3 } },
            ],
          },
          {
            type: 'filter-chips',
            title: '每页加载数量',
            items: [
              { id: 'pg20', label: '20 条/页', active: prefs.pageSize === 20, action: 'setPageSize', payload: { value: 20 } },
              { id: 'pg30', label: '30 条/页', active: prefs.pageSize === 30, action: 'setPageSize', payload: { value: 30 } },
              { id: 'pg60', label: '60 条/页', active: prefs.pageSize === 60, action: 'setPageSize', payload: { value: 60 } },
            ],
          },
        ],
      });

      // 全局集成开关
      secs.push({
        title: '全局集成与内容偏好',
        blocks: [
          {
            type: 'toggle',
            id: 'tgResolver',
            label: '启用全局音源解析',
            sub: '其他来源无法播放时，自动匹配波点曲库作为备用无损音源',
            value: Boolean(prefs.enableAudioResolver),
            action: 'togglePref',
            payload: { key: 'enableAudioResolver' },
          },
          {
            type: 'toggle',
            id: 'tgGlobalSearch',
            label: '接入弥音主搜索栏',
            sub: '在弥音全局搜索中直接展示波点音乐检索结果',
            value: Boolean(prefs.enableGlobalSearch),
            action: 'togglePref',
            payload: { key: 'enableGlobalSearch' },
          },
          {
            type: 'toggle',
            id: 'tgFilterUnavail',
            label: '自动隐藏受限/下架歌曲',
            sub: '提升播放流畅度，避免连续跳过无版权曲目',
            value: Boolean(prefs.filterUnavailable),
            action: 'togglePref',
            payload: { key: 'filterUnavailable' },
          },
          {
            type: 'toggle',
            id: 'tgCoverJpg',
            label: '封面自动转换为 JPG',
            sub: '将 WebP 封面转为 JPG，兼容系统媒体控件/锁屏与车机封面显示',
            value: Boolean(prefs.convertCoverJpg),
            action: 'togglePref',
            payload: { key: 'convertCoverJpg' },
          },
          {
            type: 'toggle',
            id: 'tgGuessHome',
            label: '首页展示「猜你想听」',
            sub: '在发现页直接显示波点个性化私人推荐歌单',
            value: Boolean(prefs.showGuessOnHome),
            action: 'togglePref',
            payload: { key: 'showGuessOnHome' },
          },
          {
            type: 'toggle',
            id: 'tgLabHome',
            label: '首页展示「波点实验室」',
            sub: '每日精选一首特别推荐歌曲',
            value: Boolean(prefs.showCalendarOnHome),
            action: 'togglePref',
            payload: { key: 'showCalendarOnHome' },
          },
        ],
      });

      // 高级与隐私折叠抽屉
      secs.push({
        blocks: [
          {
            type: 'collapsible',
            id: 'advPanel',
            title: '高级、缓存与网络透明说明',
            summary: '设备 ID / 清理缓存 / 域名清单',
            defaultOpen: false,
            blocks: [
              {
                type: 'kv-grid',
                columns: 2,
                items: [
                  { label: '协议版本', value: 'melune-ext/v1', accent: true },
                  { label: '当前设备 ID', value: deviceId.slice(0, 12) + '…' },
                  { label: '缓存曲目数', value: songCacheKeys.length + ' 首' },
                  { label: '运行平台', value: (ctx.env && ctx.env.platform) ? ctx.env.platform : '通用' },
                ],
              },
              {
                type: 'notice',
                tone: 'info',
                title: '网络目的地透明声明',
                text: '本插件仅直连波点官方域名 bd-api.kuwo.cn（业务与取链）及 mlyric.kuwo.cn（歌词），不经过任何第三方中转服务器，不上传任何隐私数据。',
              },
              {
                type: 'button-row',
                buttons: [
                  { id: 'btnCopyDev', label: '复制设备 ID', action: 'copyDeviceId', variant: 'secondary' },
                  { id: 'btnClearCache', label: '清理缓存与历史', action: 'clearAllCaches', variant: 'danger' },
                ],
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
        if (session) return { text: '已登录', tone: 'success' };
        return { text: '游客畅听', tone: 'accent' };
      },
      render: function () {
        if (detailView) {
          return renderDetailView();
        }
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
                  { id: 'search', label: '搜索' },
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
        else if (activeTab === 'search') body = renderSearchTab();
        else if (activeTab === 'library') body = renderLibraryTab();
        else if (activeTab === 'account') body = renderAccountTab();
        else body = renderSettingsTab();

        for (var i = 0; i < body.length; i += 1) {
          sections.push(body[i]);
        }

        return {
          displayMode: 'page',
          subtitle: session
            ? ('波点音乐 · ' + session.nickname + ' · ' + (QUALITY_LABELS[prefs.quality] || 'Hi-Res'))
            : '波点音乐 · 免登录畅听 / 扫码与凭据多端同步',
          sections: sections,
        };
      },
      onAction: async function (action, payload) {
        var p = payload || {};
        try {
          // 主导航切换
          if (action === 'switchTab') {
            var nextTab = p.tab || p.value || 'discover';
            activeTab = nextTab;
            detailView = null;
            if (nextTab === 'discover' && !discoverCache.loaded) {
              await loadDiscoverHome(false);
            } else if (nextTab === 'search') {
              loadHotWords();
            } else if (nextTab === 'library' && session && !libraryState.loaded) {
              await loadLibrary(false);
            }
            refreshUI();
            return;
          }

          if (action === 'gotoQrLogin') {
            detailView = null;
            activeTab = 'account';
            loginMethod = 'qr';
            await startQrLogin();
            return;
          }
          if (action === 'gotoTokenLogin') {
            detailView = null;
            activeTab = 'account';
            loginMethod = 'token';
            refreshUI();
            return;
          }

          // 详情页动作
          if (action === 'detailBack') {
            detailView = null;
            refreshUI();
            return;
          }
          if (action === 'detailArtistTab' && detailView) {
            detailView.artistTab = p.value || 'tracks';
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
            if (targetSong && targetSong._bdId) {
              await toggleLikeSong(targetSong._bdId, true);
            }
            return;
          }
          if (action === 'detailToggleSave' && detailView && detailView.kind === 'playlist') {
            requireSession();
            var nextSaved = !detailView.saved;
            await apiPost('service/collect', {
              source: SOURCE_OTHERS,
              sourceId: [Number(detailView.rawId)],
              op: nextSaved ? 1 : 2,
              uid: Number(session.uid),
              token: session.token,
            });
            detailView.saved = nextSaved;
            if (nextSaved) savedPlaylistIdSet[detailView.rawId] = 1;
            else delete savedPlaylistIdSet[detailView.rawId];
            setToast(nextSaved ? '已收藏歌单' : '已取消收藏', 'success');
            loadLibrary(true);
            refreshUI();
            return;
          }
          if (action === 'detailImportMelune' && detailView) {
            await importTracksToMelune(detailView.title, detailView.tracks);
            return;
          }
          if (action === 'detailCopyText' && detailView && detailView.tracks.length) {
            var lines = [];
            for (var li = 0; li < detailView.tracks.length; li += 1) {
              lines.push(detailView.tracks[li].title + ' - ' + detailView.tracks[li].artist);
            }
            await ctx.ui.copy(lines.join('\n'));
            setToast('已复制 ' + lines.length + ' 首歌曲清单', 'success');
            return;
          }

          // 发现页
          if (action === 'refreshDiscover') {
            await loadDiscoverHome(true);
            return;
          }
          if (action === 'setDiscoverMode') {
            var m = p.mode || 'home';
            discoverMode = m;
            refreshUI();
            if (m === 'home' || m === 'daily') await loadDiscoverHome(false);
            else if (m === 'guess' && !discoverCache.guess.length) {
              discoverCache.guess = await loadGuessTracks(discoverCache.guessPage).catch(function () { return []; });
              refreshUI();
            } else if (m === 'charts' && !discoverCache.charts.length) await loadDiscoverHome(false);
            else if (m === 'square') await loadSquare(discoverCache.squarePage);
            else if (m === 'categories') await loadCategoryTreeAndMaybeFirst();
            else if (m === 'radios') await loadRadios();
            else if (m === 'topics') await loadTopics(discoverCache.topicPage);
            else if (m === 'calendar') await loadCalendar(discoverCache.calendarPage);
            return;
          }
          if (action === 'playDailyAll' && discoverCache.daily.length) {
            await ctx.player.playTracks(filterTracksList(discoverCache.daily), 0);
            return;
          }
          if (action === 'playDailyTrack') {
            await ctx.player.playTracks(discoverCache.daily, Number(p.index || 0));
            return;
          }
          if (action === 'likeDailyTrack') {
            var ds = discoverCache.daily[Number(p.index || 0)];
            if (ds && ds._bdId) await toggleLikeSong(ds._bdId, true);
            return;
          }
          if (action === 'playGuessAll' && discoverCache.guess.length) {
            await ctx.player.playTracks(filterTracksList(discoverCache.guess), 0);
            return;
          }
          if (action === 'playGuessTrack') {
            await ctx.player.playTracks(discoverCache.guess, Number(p.index || 0));
            return;
          }
          if (action === 'nextGuessBatch') {
            discoverCache.guessPage += 1;
            discoverCache.loading = true;
            refreshUI();
            try {
              discoverCache.guess = await loadGuessTracks(discoverCache.guessPage);
            } finally {
              discoverCache.loading = false;
              refreshUI();
            }
            return;
          }
          if (action === 'playLabTrack' && discoverCache.labTrack) {
            await ctx.player.playTracks([discoverCache.labTrack], 0);
            return;
          }
          if (action === 'squarePrev') { await loadSquare(discoverCache.squarePage - 1); return; }
          if (action === 'squareNext') { await loadSquare(discoverCache.squarePage + 1); return; }
          if (action === 'selectCategory') {
            discoverCache.activeCatId = safeStr(p.id);
            discoverCache.activeCatName = safeStr(p.name);
            discoverCache.catPage = 1;
            await loadCategoryTreeAndMaybeFirst();
            return;
          }
          if (action === 'catPrev') {
            discoverCache.catPage = Math.max(1, discoverCache.catPage - 1);
            await loadCategoryTreeAndMaybeFirst();
            return;
          }
          if (action === 'catNext') {
            discoverCache.catPage += 1;
            await loadCategoryTreeAndMaybeFirst();
            return;
          }
          if (action === 'topicPrev') { await loadTopics(discoverCache.topicPage - 1); return; }
          if (action === 'topicNext') { await loadTopics(discoverCache.topicPage + 1); return; }
          if (action === 'calPrev') { await loadCalendar(discoverCache.calendarPage - 1); return; }
          if (action === 'calNext') { await loadCalendar(discoverCache.calendarPage + 1); return; }

          // 打开各类详情页
          if (action === 'openPlaylist') { await openPlaylistDetail(p.rawId, p.source, p.title); return; }
          if (action === 'openChart') { await openChartDetail(p.rawId, p.title); return; }
          if (action === 'openAlbum') { await openAlbumDetail(p.rawId, p.title); return; }
          if (action === 'openArtist') { await openArtistDetail(p.rawId, p.title); return; }
          if (action === 'openRadio') { await openRadioDetail(p.id, p.name, p.pic); return; }
          if (action === 'openTopic') { await openTopicDetail(p.rawId, p.title); return; }
          if (action === 'openCalendar') {
            await openCalendarDetail({
              id: 'cal-' + p.rawId,
              songId: safeStr(p.songId),
              name: safeStr(p.title),
              coverUrl: safeStr(p.coverUrl),
              subtitle: safeStr(p.subtitle),
            });
            return;
          }

          // 搜索页
          if (action === 'doSearch') {
            searchState.query = safeTrim(p.value !== undefined ? p.value : searchState.query);
            await runSearch(0);
            return;
          }
          if (action === 'clearSearch') {
            searchState.query = '';
            searchState.results = [];
            searchState.error = '';
            refreshUI();
            return;
          }
          if (action === 'setSearchKind') {
            searchState.kind = p.kind || 'tracks';
            searchState.page = 0;
            if (safeTrim(searchState.query)) await runSearch(0);
            else refreshUI();
            return;
          }
          if (action === 'setSearchFilter') {
            searchState.filter = p.filter || 'all';
            prefs.searchDefaultFilter = searchState.filter;
            savePrefs();
            refreshUI();
            return;
          }
          if (action === 'pickSearchWord') {
            searchState.query = safeTrim(p.word);
            await runSearch(0);
            return;
          }
          if (action === 'clearSearchHistory') {
            searchHistory = [];
            await ctx.storage.remove(STORE_HISTORY);
            setToast('已清空搜索历史', 'success');
            refreshUI();
            return;
          }
          if (action === 'searchPrev') { await runSearch(searchState.page - 1); return; }
          if (action === 'searchNext') { await runSearch(searchState.page + 1); return; }
          if (action === 'playSearchTrack') {
            var filteredS = applySearchFilter(searchState.results);
            await ctx.player.playTracks(filteredS, Number(p.index || 0));
            return;
          }
          if (action === 'likeSearchTrack') {
            var filteredL = applySearchFilter(searchState.results);
            var st = filteredL[Number(p.index || 0)];
            if (st && st._bdId) await toggleLikeSong(st._bdId, true);
            return;
          }

          // 我的曲库
          if (action === 'setLibraryMode') {
            libraryMode = p.mode || 'liked';
            refreshUI();
            if (session && (libraryMode === 'liked' || libraryMode === 'mine' || libraryMode === 'saved')) {
              await loadLibrary(false);
            } else if (session && libraryMode === 'stats') {
              await loadStats();
            }
            return;
          }
          if (action === 'refreshLibrary') {
            await loadLibrary(true);
            setToast('已同步波点曲库', 'success');
            return;
          }
          if (action === 'playRecentAll' && recentTracks.length) {
            await ctx.player.playTracks(recentTracks, 0);
            return;
          }
          if (action === 'playRecentTrack') {
            await ctx.player.playTracks(recentTracks, Number(p.index || 0));
            return;
          }
          if (action === 'clearRecent') {
            recentTracks = [];
            await ctx.storage.remove(STORE_RECENT);
            setToast('已清空最近播放记录', 'success');
            refreshUI();
            return;
          }
          if (action === 'playLikedAll' && libraryState.likedTracks.length) {
            await ctx.player.playTracks(libraryState.likedTracks, 0);
            return;
          }
          if (action === 'playLikedTrack') {
            await ctx.player.playTracks(libraryState.likedTracks, Number(p.index || 0));
            return;
          }
          if (action === 'unlikeTrack') {
            var u = libraryState.likedTracks[Number(p.index || 0)];
            if (u && u._bdId) await toggleLikeSong(u._bdId, false);
            return;
          }
          if (action === 'importLikedToMelune') {
            await importTracksToMelune('波点 · 我喜欢的音乐', libraryState.likedTracks);
            return;
          }
          if (action === 'createPlaylist') {
            requireSession();
            var plTitle = safeTrim(p.value);
            if (!plTitle) {
              setToast('歌单名不能为空', 'warning');
              return;
            }
            await apiPost('service/playlist', { name: plTitle, private: false });
            libraryState.newPlaylistName = '';
            setToast('已创建歌单「' + plTitle + '」', 'success');
            await loadLibrary(true);
            return;
          }
          if (action === 'playWeekTrack' && libraryState.statsWeekTrack) {
            await ctx.player.playTracks([libraryState.statsWeekTrack], 0);
            return;
          }
          if (action === 'playTopTrack') {
            await ctx.player.playTracks(libraryState.statsTop, Number(p.index || 0));
            return;
          }

          // 导入/迁移
          if (action === 'openImportPlaylist') {
            var raw = safeTrim(p.value);
            importState.sourceInput = raw;
            var m = /(\d{4,})/.exec(raw);
            if (!m) {
              setToast('未识别到有效歌单 ID', 'warning');
              return;
            }
            await openPlaylistDetail(m[1], SOURCE_OTHERS, '波点歌单');
            return;
          }
          if (action === 'selectImportTarget') {
            importState.targetPlaylistId = safeStr(p.id);
            refreshUI();
            return;
          }
          if (action === 'runBatchImport') {
            importState.batchText = safeStr(p.value);
            await runBatchImportToBodian();
            return;
          }

          // 账号与登录
          if (action === 'setLoginMethod') {
            loginMethod = p.method || p.value || 'qr';
            if (loginMethod !== 'qr') stopQrPolling();
            refreshUI();
            return;
          }
          if (action === 'startQrLogin') { await startQrLogin(); return; }
          if (action === 'cancelQrLogin') {
            stopQrPolling();
            qrState.active = false;
            qrState.statusText = '';
            refreshUI();
            return;
          }
          if (action === 'sendPhoneCode') {
            phoneDraft.phone = safeTrim(p.value);
            if (!/^1\d{10}$/.test(phoneDraft.phone)) {
              setToast('请输入正确的 11 位手机号', 'warning');
              return;
            }
            if (!prefs.smsSendUrl) {
              setToast('请先配置自定义短信网关，或直接改用「扫码登录」', 'warning');
              return;
            }
            var sRes = await ctx.http.postJson(prefs.smsSendUrl, { phone: phoneDraft.phone, devid: deviceId }, {}, 10000);
            if (sRes && sRes.status >= 200 && sRes.status < 300) {
              setToast('已向自定义网关发起发码请求', 'success');
            } else {
              throw new Error('发码失败 (HTTP ' + (sRes ? sRes.status : '?') + ')');
            }
            return;
          }
          if (action === 'submitPhoneLogin') {
            phoneDraft.code = safeTrim(p.value);
            if (!prefs.smsLoginUrl) {
              setToast('未配置短信登录网关，请改用「扫码登录」或「跨端凭据」', 'warning');
              return;
            }
            var lRes = await ctx.http.postJson(prefs.smsLoginUrl, {
              phone: phoneDraft.phone,
              code: phoneDraft.code,
              devid: deviceId,
            }, {}, 10000);
            var payloadJson = (lRes && lRes.json && (lRes.json.data || lRes.json)) || {};
            await applyManualSession(payloadJson.uid || payloadJson.id, payloadJson.token, payloadJson.devid || deviceId);
            return;
          }
          if (action === 'saveSmsSendUrl') {
            prefs.smsSendUrl = safeUrl(p.value);
            await savePrefs();
            setToast('已保存发码网关', 'success');
            refreshUI();
            return;
          }
          if (action === 'saveSmsLoginUrl') {
            prefs.smsLoginUrl = safeUrl(p.value);
            await savePrefs();
            setToast('已保存登录网关', 'success');
            refreshUI();
            return;
          }
          if (action === 'loginWithJson') {
            tokenDraft.jsonText = safeStr(p.value);
            var parsed = null;
            try {
              parsed = JSON.parse(tokenDraft.jsonText);
            } catch (eJson) {
              tokenDraft.error = 'JSON 格式不正确，请确认包含 uid、token 字段';
              refreshUI();
              return;
            }
            await applyManualSession(parsed.uid, parsed.token, parsed.devid);
            return;
          }
          if (action === 'saveManualUid') { tokenDraft.uid = safeTrim(p.value); setToast('已暂存 UID'); return; }
          if (action === 'saveManualToken') { tokenDraft.token = safeTrim(p.value); setToast('已暂存 Token'); return; }
          if (action === 'saveManualDev') { tokenDraft.devid = safeTrim(p.value); setToast('已暂存 Device ID'); return; }
          if (action === 'loginManual') {
            await applyManualSession(tokenDraft.uid, tokenDraft.token, tokenDraft.devid);
            return;
          }
          if (action === 'copySessionBundle' && session) {
            await ctx.ui.copy(JSON.stringify({ uid: session.uid, token: session.token, devid: deviceId }));
            setToast('已复制多端凭据 JSON，可在其他设备粘贴登录', 'success');
            return;
          }
          if (action === 'copyDeviceId') {
            await ctx.ui.copy(deviceId);
            setToast('已复制设备 ID', 'success');
            return;
          }
          if (action === 'logout') {
            stopQrPolling();
            await saveSession(null);
            clearAccountCaches();
            setToast('已退出波点账号，已切换为游客模式', 'success');
            refreshUI();
            return;
          }

          // 设置项
          if (action === 'setQuality') {
            prefs.quality = p.value || 'hires';
            await savePrefs();
            setToast('已切换默认音质为：' + (QUALITY_LABELS[prefs.quality] || prefs.quality), 'success');
            refreshUI();
            return;
          }
          if (action === 'setThemeTone') {
            prefs.themeTone = p.value || 'teal';
            await savePrefs();
            refreshUI();
            return;
          }
          if (action === 'setGridCols') {
            prefs.gridColumns = Number(p.value) === 3 ? 3 : 2;
            await savePrefs();
            refreshUI();
            return;
          }
          if (action === 'setPageSize') {
            prefs.pageSize = Number(p.value) || 30;
            await savePrefs();
            setToast('每页加载数量已更新为 ' + prefs.pageSize, 'success');
            refreshUI();
            return;
          }
          if (action === 'togglePref' && p.key) {
            prefs[p.key] = p.value !== undefined ? Boolean(p.value) : !prefs[p.key];
            await savePrefs();
            refreshUI();
            return;
          }
          if (action === 'clearAllCaches') {
            songCache = {};
            songCacheKeys = [];
            searchHistory = [];
            recentTracks = [];
            await ctx.storage.remove(STORE_HISTORY);
            await ctx.storage.remove(STORE_RECENT);
            discoverCache.loaded = false;
            setToast('已清理本地缓存、搜索历史与最近播放', 'success');
            refreshUI();
            return;
          }
        } catch (err) {
          var emsg = err && err.message ? err.message : String(err);
          ctx.log('error', emsg);
          setToast(emsg, 'error');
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
      if (!libraryState.likedId) {
        throw new Error('该账号尚未创建「我喜欢的音乐」歌单');
      }
      await apiPost(on ? 'service/playlist/music' : 'service/playlist/music/delete', {
        playListId: Number(libraryState.likedId),
        musicIdList: [Number(rawMusicId)],
      });
      setToast(on ? '已加入「我喜欢的音乐」' : '已从「我喜欢的音乐」移除', 'success');
      await loadLibrary(true);
    }

    // 注册清理函数供 teardown 立即释放定时器
    activeCleanup = function () {
      disposed = true;
      stopQrPolling();
    };

    // ---------------- 初始化 ----------------
    await loadPersistentState();
    ctx.log('info', '波点音乐插件已就绪（' + (session ? '已登录 ' + session.nickname : '游客模式') + '）');

    // 后台静默预热首页推荐（失败不阻塞安装/启动）
    loadDiscoverHome(false).catch(function () {});
  },

  teardown: function () {
    if (typeof activeCleanup === 'function') {
      activeCleanup();
      activeCleanup = null;
    }
  },
});
