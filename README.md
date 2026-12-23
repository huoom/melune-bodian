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
- **离线安装包**：下载根目录 `melune-bodian-v1.2.1.melune` 或前往 [Releases](https://github.com/huoom/melune-bodian/releases)。

## 版本迭代

### v1.2.1
- **修复歌单与「我喜欢」歌曲严重截断（690 首只检出 78 首）**：新增全量翻页器 `fetchAllPlaylistTracks()`，绕过波点后端 PageHelper 假 `hasNextPage=false` / `pages=0` 及过滤后单页 `<100` 的陷阱，支持最高 5000 首并按 ID 去重。
- **修复收藏歌单检测不出来**：新增多源收藏扫描 `fetchAllCollectedPlaylists()`，同时拉取 `collect/4` 与 `collect/5` 并取消强制 `sourceType === 4` 过滤；在「收藏歌单」页新增检测诊断折叠面板。
- **完善歌单导入弥音 App 功能**：导入进度实时显示写入批次，完成后列举未匹配曲目（前 10 首），切换歌单详情时自动清理上次导入残留提示。
- **其他修复**：自建歌单支持多页读取；榜单/专辑支持自动翻页去重；歌单空曲目自动切换下一个 `source`（规避 `source=13` 空歌单陷阱）；取消收藏使用歌单真实 `rawSource`；「我喜欢」支持 80 首/批展开渲染。

### v1.2.0
- HTTPS 封面与刷新、Hi-Res 择优播流、4 并发导入弥音主页歌单、换源锁定、VIP 权益探测与字段诊断、GitHub Pages 主页与 `bodian-lx.js`。

### v1.1.0
- 修复资料库入口（`entrySurface: "library"`）、修复二维码 `status: 1` 误报已扫码、移除冗余插件内搜索页、精简设置并修正音质顺序。

### v1.0.0
- 首个完整 `melune-ext/v1` 版本。
