# 波点音乐 · MELUNE 扩展插件与多端音源库

![波点音乐 MELUNE 横幅](./docs/assets/hero-banner.jpg)

🌐 **项目主页与下载中心**：https://huoom.github.io/melune-bodian/  
📦 **完整更新日志与代码变更指示**：前往 [GitHub Releases](https://github.com/huoom/melune-bodian/releases)

## 快速接入

- **MELUNE 第三方扩展源（推荐短名订阅 / 支持 OTA 检查更新）**：
  ```text
  huoom/melune-bodian
  ```
  深链：`melune://ext/registry?url=huoom/melune-bodian`（兼容完整地址 `https://raw.githubusercontent.com/huoom/melune-bodian/main/melune-registry.json`）
- **洛雪 / AnhePlayer 直连音源（JS 直链）**：
  ```text
  https://raw.githubusercontent.com/huoom/melune-bodian/main/bodian-lx.js
  ```
- **离线包下载**：[melune-bodian-v1.3.8.melune](https://raw.githubusercontent.com/huoom/melune-bodian/main/melune-bodian-v1.3.8.melune)

## 功能图览

| 首页直达场景电台与液态琉璃海报墙 | Hi-Res 无损择优与标准解灰换源 |
| :---: | :---: |
| ![迁入工作台](./docs/assets/feature-studio.jpg) | ![Hi-Res 无损音源](./docs/assets/audio-showcase.jpg) |

## 版本更新（简约索引）

| 版本 | 简要说明 | 完整变更 |
| :--- | :--- | :--- |
| **v1.3.8** | 正式接入弥音 `v2.8.7-beta.6` 开放的 `local.playlist`（`ctx.localPlaylists`）原生本地全源歌单接口（Issue #90）：一键导入支持免登录无损直存至本地全源歌单、不丢歌、不合并不同版本、自动标注 `sourcePluginId` 与 `bd:<rid>`；保留云端歌单匹配导入作为备选 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.8) |
| **v1.3.7** | 修复刷新账号期间登录态失效空指针异常、切换「隐藏受限歌曲」当前歌单未实时重排与我喜欢歌单误触发收藏接口等错误；同步修复官网手机端版本说明竖排与液态玻璃底栏文字重影 Bug | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.7) |
| **v1.3.6** | 引入「液态琉璃 / 波点翠绿 / 跟随弥音」三套自动适配深浅主题的界面风格，导入目标选择升级为 3 步进度条 + 清爽 `action-list` 歌单列表，修复 320k 音质映射、自定义名称被忽略、电台重名后缀与红心移除计数未同步等错误 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.6) |
| **v1.3.5** | 新增歌单导入二级目标选择界面：一键导入时可自由选择自定义新建歌单、导入到个人默认收藏（我喜欢）或追加到已有自建歌单（自动跳过已有曲目），并完善写入错误提示与受限歌单空态提示 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.5) |
| **v1.3.4** | 彻底修复折叠区空白与组件丢失 Bug：场景电台与分类/话题/日历海报墙直出首页（配开关控制）、恢复听歌统计大数字卡与 TOP 20、新增搜索页热门海报墙与修复 2/3 列切换 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.4) |
| **v1.3.3** | 修复同曲不同版本导入合并问题（原版/Sped Up/Slowed/Live/DJ/伴奏精准分离）、修正手机端顶部标签与横幅截断，融入搜歌单/历史、最近播放、听歌统计 TOP 20、我喜欢移除与去重复制、隐私导入开关及话题/日历 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.3) |
| **v1.3.2** | 焕新波点绿色图标与翠绿无边框海报墙，日推/猜你喜欢卡片化并折叠保留电台/分类/新建歌单/2列切换，代码精简近半并修复编码链接与失效刷新等错误 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.2) |
| **v1.3.1** | 参照网易云源 v1.6.3 全面精简为 4 标签海报墙、修复手机窄屏显示截断、重构一键 4 并发波点歌单导入弥音与链接/UID 免登录直读，修复俄语解灰与链接正则等错误 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.1) |
| **v1.3.0** | 迁入工作台全面升级：单曲替换/补搜、预览搜索、队列试听、断点保存续传、改名/私密/去重偏好与导入历史 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.3.0) |
| **v1.2.31** | 修复俄语/拉丁扩展字符匹配 0 分 Bug、重复/多版本诊断与「去重复制」、分段复制扩容 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.2.31) |
| **v1.2.3** | 完整/已选/未配/300 首分段复制、3 级降级匹配与单页超时重试 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.2.3) |
| **v1.2.2** | 集成 3 步歌单迁入工作台、版本惩罚评分、超容量分卷写入与窄屏文字修正 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.2.2) |
| **v1.2.1** | 修复大歌单与「我喜欢」假分页截断、多源收藏检测与诊断面板 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.2.1) |
| **v1.2.0** | HTTPS 封面修复、Hi-Res 择优、换源锁定、VIP 探测与网站上线 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.2.0) |
| **v1.1.0** | 资料库入口修复、二维码 `status: 1` 修复、精简设置与音质排序 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.1.0) |
| **v1.0.0** | 首个完整 `melune-ext/v1` 版本 | [查看 Release](https://github.com/huoom/melune-bodian/releases/tag/v1.0.0) |

---

> **独立责任声明**：本仓库为 `@huoom` 独立维护的第三方社区扩展源（遵循 `melune-registry/v1` / `melune-ext/v1`），**与弥音（MELUNE）及官方作者无关**。仅直连波点官方域名 `bd-api.kuwo.cn` 与 `mlyric.kuwo.cn`，零第三方中转。
