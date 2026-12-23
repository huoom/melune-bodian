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
- **离线安装包**：下载根目录 `melune-bodian-v1.2.3.melune` 或前往 [Releases](https://github.com/huoom/melune-bodian/releases)。

## 版本迭代

### v1.2.3
- **完善歌单复制功能**：
  - 新增统一 `formatTracksForCopy()` + `safeLine()`，自动清洗标题/歌手内的换行符，确保 1 首占 1 行。
  - 迁入工作台明确区分 `复制全部 (N)`、`复制已选 (M)`、`复制未配 (K)`，完成页同步提供 `复制全部` 与 `返回核对页`。
  - 「我喜欢的音乐」页新增直接 `复制全部` 按钮；超过 300 首的大歌单自动提供分段复制按钮（`1-300`、`301-600`…）防剪贴板截断。
- **大幅提升匹配率与稳定性**：
  - 匹配引擎升级为 3 级关键词降级（`歌名+主歌手` → `去括号歌名+主歌手` → `仅纯净歌名`）+ 2 次退避重试 + 3 并发稳妥调度。
  - 新增 `重试未匹配` 按钮，一键补搜漏配曲目。
  - `fetchAllPlaylistTracks()` 增加单页失败最多 3 次退避重试，避免偶发超时截断后半截歌单。

### v1.2.2
- 集成 `melune-playlist-import v2.1.0` 3 步歌单迁入工作台、修正窄屏文字显示不全。

### v1.2.1
- 修复大歌单与「我喜欢的音乐」歌曲截断、多源检测收藏歌单 + 诊断面板。

### v1.2.0
- HTTPS 封面与刷新、Hi-Res 择优播流、换源锁定、VIP 权益探测与字段诊断、GitHub Pages 主页与 `bodian-lx.js`。

### v1.1.0 / v1.0.0
- 资料库入口修复、二维码 `status: 1` 误报修复、精简设置、首版全功能上线。
