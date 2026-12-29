# 波点音乐 · MELUNE 扩展插件

<p align="center">
  <a href="https://huoom.github.io/melune-bodian/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/readme-hero-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="./docs/assets/readme-hero-light.svg" />
      <img src="./docs/assets/readme-hero-light.svg" width="100%" alt="波点音乐 for MELUNE v3.0.0" />
    </picture>
  </a>
</p>

<p align="center">
  <strong>直连波点官方接口的第三方纯净扩展。</strong>全面适配弥音 <strong>v3.0.0-beta.7 Flutter 原生 + Media3</strong> 新架构并兼容 v2.9，支持无损直存本地全源歌单、全源搜索、场景电台与 OTA 热更新。
</p>

<p align="center">
  🌐 <a href="https://huoom.github.io/melune-bodian/"><strong>官方网站</strong></a> ·
  📦 <a href="https://raw.githubusercontent.com/huoom/melune-bodian/main/melune-bodian-v3.0.0.melune"><strong>下载 v3.0.0 (.melune)</strong></a> ·
  🔄 <a href="melune-registry.json"><strong>OTA 订阅索引</strong></a> ·
  📋 <a href="https://github.com/huoom/melune-bodian/releases"><strong>版本发布</strong></a> ·
  🐛 <a href="https://github.com/huoom/melune-bodian/issues"><strong>问题反馈</strong></a> ·
  🧩 <a href="https://github.com/HaydenXue/puretone">弥音官方仓库</a>
</p>

<p align="center">
  <a href="https://github.com/huoom/melune-bodian/releases/tag/v3.0.0"><img src="https://img.shields.io/badge/Release-v3.0.0-10b981?style=flat" alt="Release v3.0.0" /></a>
  <a href="melune-registry.json"><img src="https://img.shields.io/badge/Protocol-melune--ext%2Fv1-0f766e?style=flat" alt="Protocol melune-ext/v1" /></a>
  <img src="https://img.shields.io/badge/Host-MELUNE%20v3.0%20%7C%20v2.9-3456be?style=flat" alt="MELUNE v3.0 | v2.9" />
  <img src="https://img.shields.io/badge/Platforms-Android%20%7C%20TV%20%7C%20Car-334155?style=flat" alt="Platforms" />
  <img src="https://img.shields.io/badge/Syntax-ES2019-64748b?style=flat" alt="ES2019" />
  <a href="https://github.com/huoom/melune-bodian/releases"><img src="https://img.shields.io/badge/License-MIT-green?style=flat" alt="License MIT" /></a>
</p>

> [!TIP]
> ### 🎉 `v3.0.0` 大版本升级 · 全面适配弥音 `v3.0.0-beta.7` 纯原生 Flutter + Media3 架构
>
> - **v3 / v2 双架构精准适配**：自动识别 `MELUNE v3.0.0-beta.7` 原生引擎与旧版 `v2.9` WebView，修复 v3 环境下 `ctx.ui.openPlugin` 移除导致工作区点击失效、`ctx.kugou.addTracksToPlaylist` 返回 `{ ok, added }` 被误判全成功、`localPlaylists.create` 描述字段 `intro` 缺失及起播直链缺少 `headers / streamHeaders / durationSec` 等 4 项兼容性问题。
> - **后台切歌问题已协同解决**：弥音 `v3.0.0-beta.7` 已正式修复 [#131](https://github.com/HaydenXue/puretone/issues/131)（`syncUpcomingTracks` 提前解析无 `hash` 插件曲目至 Media3 原生队列与预缓存），叠加本插件 `v2.2.0` 起内置的 4 首并行预热（并发 `3`），彻底告别退后台断播。
> - **快捷直链**：[下载 `melune-bodian-v3.0.0.melune`](https://raw.githubusercontent.com/huoom/melune-bodian/main/melune-bodian-v3.0.0.melune) · [查看 Release 说明](https://github.com/huoom/melune-bodian/releases/tag/v3.0.0) · `SHA-256: 07ec5b6a...2d08`

---

## ⚡ 快速接入

| 接入方式 | 适用客户端 | 地址 / 入口 | 特点 |
| :--- | :--- | :--- | :--- |
| **OTA 短名订阅（推荐）** | 弥音全端（Android / TV / 车机） | `huoom/melune-bodian` | 自动检查更新与 SHA-256 校验，一劳永逸 |
| **深链一键添加** | 已安装弥音的手机 / 电脑 | `melune://ext/registry?url=huoom/melune-bodian` | 点击或扫码直接拉起插件源订阅 |
| **离线包手动导入** | 无法直连 GitHub 的环境 | [melune-bodian-v3.0.0.melune](https://raw.githubusercontent.com/huoom/melune-bodian/main/melune-bodian-v3.0.0.melune) | 拖入 PC 窗口或手机「从本地文件导入」 |
| **洛雪 / AnhePlayer** | LX Music / AnhePlayer / Windows 备选 | `https://raw.githubusercontent.com/huoom/melune-bodian/main/bodian-lx.js` | 独立 JS 直连波点官方音源脚本（`v2.1.0`） |

<details>
  <summary>📋 展开完整订阅索引 JSON 与 SHA-256 校验值</summary>
  <br />

  - **完整订阅地址**：`https://raw.githubusercontent.com/huoom/melune-bodian/main/melune-registry.json`
  - **v3.0.0 SHA-256**：`07ec5b6a185adf3c9acc4e47fed79fc25c96e85fb4056821a64ac681b5a22d08`

</details>

---

## 🔄 歌单导入方式对比

| 对比维度 | 本地全源直存（`v1.3.8` 推荐） | 云端匹配导入（备选） |
| :--- | :--- | :--- |
| **登录酷狗主账号** | **不需要** | 需要 |
| **匹配与完整性** | **原样直存，不丢歌** | 并发搜索匹配，部分曲目可能未命中 |
| **同曲不同版本** | **全部保留**（原版 / Live / DJ 等按 `bd:<rid>` 分开） | 易被合并或替换错版本 |
| **导入速度** | **秒级完成** | 取决于曲目数量与匹配耗时 |
| **适用场景** | 本机常听、大歌单、小众/翻唱/多版本 | 需同步到酷狗云端歌单 |

**使用步骤**：弥音「资料库 → 波点音乐」 → 打开任意歌单 → 点击 **「一键导入」** → 选择 **「直存新建」** 或追加到已有本地全源歌单即可（自动跳过重复曲目）。

---

## ✨ 核心功能

| 模块 | 说明 |
| :--- | :--- |
| **本地全源歌单** | 基于 `ctx.localPlaylists` 原生 API，支持新建 / 追加 / 自动去重与版本分离 |
| **全源聚合搜索** | 接入 `registerSearchProvider`，在弥音 `v2.8.7-beta.7+` 自动汇入「聚合全源」搜索 |
| **场景电台与探索** | 首页直出场景电台与分类 / 话题 / 日历海报墙（设置内可开关），支持听歌统计 TOP 20 |
| **音质与换源** | 直连 `bd-api.kuwo.cn` 与 `mlyric.kuwo.cn`，支持 320k / 无损择优与「隐藏受限歌曲」实时重排 |
| **视觉与兼容性** | 内置「液态琉璃 / 波点翠绿 / 跟随弥音」三套深浅自适应风格，严格遵循 ES2019 语法 |

---

## 📦 版本记录

| 版本 | 核心更新 | 链接 |
| :--- | :--- | :---: |
| **`v3.0.0`** | 全面适配弥音 `v3.0.0-beta.7` 纯原生 Flutter + Media3 / headless V8 新架构（兼容 `v2.9`）：修复 `ctx.ui.openPlugin` 移除、工作区直达歌单/电台、`addTracksToPlaylist` 返回对象解析、`localPlaylists.create` 的 `intro` 参数及起播 `headers / durationSec`；协同 #131 彻底改善后台切歌 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v3.0.0) |
| **`v2.2.0`** | 后台连续播放优化：在 `playTracks` 与 `onTrackChange` 中以并发 `3` 并行预热后续 `4` 首 `bd:<rid>` 直链写入 LRU 缓存，配合复用 `inFlight` Promise 命中 `0ms` 缓存，减少 Android / HyperOS 退后台冻结 WebView 导致的切歌断播 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v2.2.0) |
| **`v2.1.0`** | 修复同一 VIP 账号仅返回 128k MP3 的 Bug：内置纯 JS MD5 + `kuwotest` 官方签名、补齐 `format` 与 `2000kflac`/`320kmp3` 参数、修复字符串码率解析及静默降级救援；`bodian-lx.js` 同步升至 `v2.1.0` | [Release](https://github.com/huoom/melune-bodian/releases/tag/v2.1.0) |
| **`v2.0.0`** | 深度适配弥音 `v2.9.0`：音源 LRU 缓存与并发去重、7.2s 超时预算、`20012`/`407` 秒级熔断、防误删登录态、修复 `audioHttpsUrl` 漏判、接入官方 HTTPS 歌词与原生源工作区、新增实时连接诊断；同步升级 `bodian-lx.js v2.0.0` | [Release](https://github.com/huoom/melune-bodian/releases/tag/v2.0.0) |
| **`v1.3.9`** | 修复歌单连续播放几首后偶发自动暂停/切歌失败：补充 `320k` 兜底档位、增加瞬时超时重试、登录态失效自动匿名兜底、`resolveFallback` 异常防护与 3 候选重试 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.9) |
| **`v1.3.8`** | 接入弥音 `v2.8.7-beta.6` `local.playlist` 原生本地全源歌单接口（Issue #90），免登录无损直存、不丢歌、保留不同版本 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.8) |
| **`v1.3.7`** | 修复刷新账号空指针异常、切换「隐藏受限歌曲」未实时重排、我喜欢误触发收藏；修复官网手机端竖排与底栏重影 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.7) |
| **`v1.3.6`** | 新增三套自适应主题风格，导入目标升级 3 步进度条 + 清爽 `action-list`，修复 320k 音质映射与红心计数同步 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.6) |

<details>
  <summary>📜 展开历史版本（v1.3.5 – v1.0.0）</summary>
  <br />

| 版本 | 简要说明 | 完整变更 |
| :--- | :--- | :---: |
| **v1.3.5** | 新增歌单导入二级目标选择界面（新建 / 默认收藏 / 已有自建歌单自动去重），完善错误与空态提示 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.5) |
| **v1.3.4** | 修复折叠区空白，场景电台与探索海报墙直出首页，恢复听歌统计 TOP 20 与搜索页热门海报墙 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.4) |
| **v1.3.3** | 修复同曲不同版本导入合并问题，修正手机端标签与横幅截断，融入最近播放与话题/日历 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.3) |
| **v1.3.2** | 焕新波点绿色图标与翠绿海报墙，日推/猜你喜欢卡片化并精简代码 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.2) |
| **v1.3.1** | 精简为 4 标签海报墙、修复手机窄屏截断、重构 4 并发歌单导入与链接/UID 免登录直读 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.1) |
| **v1.3.0** | 迁入工作台升级：单曲替换/补搜、队列试听、断点保存续传与导入历史 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.0) |
| **v1.2.31** | 修复俄语/拉丁扩展字符匹配 0 分 Bug、重复/多版本诊断与去重复制 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.2.31) |
| **v1.2.3** | 完整/已选/未配/300 首分段复制、3 级降级匹配与单页超时重试 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.2.3) |
| **v1.2.2** | 集成 3 步歌单迁入工作台、版本惩罚评分与超容量分卷写入 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.2.2) |
| **v1.2.1** | 修复大歌单与「我喜欢」假分页截断、多源收藏检测与诊断面板 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.2.1) |
| **v1.2.0** | HTTPS 封面修复、Hi-Res 择优、换源锁定、VIP 探测与网站上线 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.2.0) |
| **v1.1.0** | 资料库入口修复、二维码 `status: 1` 修复、精简设置与音质排序 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.1.0) |
| **v1.0.0** | 首个完整 `melune-ext/v1` 版本 | [Release](https://github.com/huoom/melune-bodian/releases/tag/v1.0.0) |

</details>

---

> [!IMPORTANT]
> **独立责任声明**
> 本仓库为 `@huoom` 独立维护的第三方社区扩展源（遵循 `melune-registry/v1` / `melune-ext/v1`），**与弥音（MELUNE）及官方作者无任何隶属、授权或背书关系**。所有请求仅直连波点官方域名 `bd-api.kuwo.cn` 与 `mlyric.kuwo.cn`，零第三方中转。
