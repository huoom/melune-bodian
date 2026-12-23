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
- **离线安装包**：下载根目录 `melune-bodian-v1.2.2.melune` 或前往 [Releases](https://github.com/huoom/melune-bodian/releases)。

## 版本迭代

### v1.2.2
- **集成 `melune-playlist-import v2.1.0` 同款 3 步歌单迁入工作台**（`stepper`）：匹配曲库 → 核对勾选 → 写入弥音。
  - 智能版本惩罚评分（`DJ / remix / live / 伴奏 / 翻唱 / 铃声 / 慢摇` 降权避误配）。
  - 预览支持「全部 / 高置信 / 待核对 / 未匹配」筛选、前置复选框逐首勾选/取消、全选匹配 / 仅高置信、复制清单给官方歌单导入插件。
  - 支持「新建歌单」或「写入现有歌单」，30 首分批 + 3 次重试 + 超容量自动分卷（`(2)`、`(3)`...）+ 一键直达新歌单。
- **修正移动端文字显示不全**：精简 `hero-banner`、`compact-header`、`button-row` 过长标题/按钮，长提示改为独立换行 `notice` 完整展示。

### v1.2.1
- 修复大歌单与「我喜欢的音乐」歌曲截断（690 首只检出 78 首）、多源检测收藏歌单（`collect/4` & `collect/5` + 诊断面板）、完善全量导入与榜单/专辑翻页。

### v1.2.0
- HTTPS 封面与刷新、Hi-Res 择优播流、换源锁定、VIP 权益探测与字段诊断、GitHub Pages 主页与 `bodian-lx.js`。

### v1.1.0
- 修复资料库入口（`entrySurface: "library"`）、修复二维码 `status: 1` 误报已扫码、移除冗余插件内搜索页、精简设置并修正音质顺序。

### v1.0.0
- 首个完整 `melune-ext/v1` 版本。
