# 波点音乐 · MELUNE 扩展插件与多端音源库

🌐 **在线下载与扩展源主页**：https://huoom.github.io/melune-bodian/

## 快速接入

- **MELUNE 扩展源（支持 App 内「检查此插件更新」OTA 热更新）**：
  ```text
  https://raw.githubusercontent.com/huoom/melune-bodian/main/melune-registry.json
  ```
- **洛雪 / AnhePlayer 直连音源（JS 直链）**：
  ```text
  https://raw.githubusercontent.com/huoom/melune-bodian/main/bodian-lx.js
  ```
- **离线安装包**：下载根目录 `melune-bodian-v1.2.0.melune` 或前往 [Releases](https://github.com/huoom/melune-bodian/releases)。

## 版本迭代

### v1.2.0
- **修复歌单封面显示不全**：强制将 `http://` 封面升级为 `https://`，无封面歌单回退首曲封面，新增「刷新封面」防缓存重载。
- **修复音质无法升级**：严格对齐 MELUNE 四档枚举（`128` / `320` / `flac` / `high`），改用择优策略避免 `br=320` 回退 128k 短路，实测成功获取 `high`（Hi-Res 4000k FLAC）。
- **歌单真正导入到弥音 App 主页**：补齐 `kugou.api` + `kugou.playlist`，移植 4 并发酷狗曲库匹配、防重名命名与 30 首分批写入，自动刷新 App 歌单并提供一键直达。
- **升级标准解灰 / 换源通道**：优化候选评分算法，补齐 `pin` / `getPinned` / `unpin` 单曲换源锁定。
- **VIP 状态增强**：扩展深度解析 VIP 到期字段，新增轻量付费权益探针与脱敏字段诊断抽屉。
- **细节优化**：全局搜索补齐 `Song` 标准字段；大歌单分批展开（80 首/批）；支持完整分享文案提取歌单 ID。
- **上线下载网站与多端音源**：新增 GitHub Pages 主页 (`docs/index.html`) 与 `bodian-lx.js`。

### v1.1.0
- 修复资料库入口（`entrySurface: "library"`）、修复二维码 `status: 1` 误报已扫码、移除冗余插件内搜索页、精简设置并修正音质顺序。

### v1.0.0
- 首个完整 `melune-ext/v1` 版本。
