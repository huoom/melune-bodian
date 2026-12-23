# 波点音乐 · MELUNE 扩展插件 (`melune-ext/v1`)

适用于 **[弥音 · MELUNE](https://github.com/HaydenXue/puretone)** (`v2.8.5+`) 的波点音乐直连扩展插件，支持 Android / iOS / Windows / macOS 多端使用。

## 安装方式

1. **离线包导入（推荐）**：下载本仓库的 `melune-bodian-v1.1.0.melune`（或 Releases 附件），PC 端直接拖入弥音窗口，手机端在「扩展中心 → 导入本地插件包」打开即可安装。
2. **自定义扩展源（支持 OTA 热更新）**：在弥音「扩展中心 → 开发者模式 → 添加扩展源」中填入：
   ```text
   https://raw.githubusercontent.com/huoom/melune-bodian/main/melune-registry.json
   ```

## 版本迭代日志

### v1.1.0
- 修复手机「资料库」中找不到波点入口的问题（`entrySurface` 由 `home` 调整为 `library`，与网易云/QQ/汽水音乐并排显示）。
- 修复二维码刚显示就误报「已扫码」的 Bug（波点刚生成二维码时 `qrCodeStatus` 返回 `status: 1`，改为等待扫码，仅在手机确认态切换提示）。
- 移除冗余的插件内「搜索」Tab，保留 `registerSearchProvider` 原生接入弥音统一搜索界面。
- 大幅精简「设置」页面：移除与 App 重复的界面主题设置，修正首选音质排序为 `标准 128k → 高清 320k → 无损 FLAC → 极品 24bit → 智能跟随`，次要布局项收纳进高级折叠抽屉。
- 账号卡片与顶部横幅新增 VIP 状态与到期时间展示，支持一键刷新 VIP 状态。
- 发现页升级为 3 列海报墙风格（可在高级选项切换 2/3 列）。

### v1.0.0
- 首个完整 `melune-ext/v1` 版本：支持免登录畅听免费无损、官方扫码登录、跨端凭据同步、首页推荐、私人推荐、排行榜、分类筛选、场景电台、话题、音乐日历、我的歌单/收藏夹与一键导入弥音。
