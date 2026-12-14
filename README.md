<div align="center">

<img src="icons/icon128.png" width="88" height="88" alt="FollowFree 𝕏 Logo">

# FollowFree 𝕏

**𝕏 涨粉与关系管理助手：一键回关 · 取关清理 · 关键词关注 · 通知清理**

[![Version](https://img.shields.io/badge/version-v1.2.2-d4a017?style=for-the-badge)](https://github.com/lucaisgrowing/followfree-x/releases/tag/v1.2.2)
[![Chrome MV3](https://img.shields.io/badge/Chrome-Manifest%20V3-0f1419?style=for-the-badge&logo=googlechrome&logoColor=white)](#快速安装)
[![Local Only](https://img.shields.io/badge/Privacy-100%25%20本地运行-17803d?style=for-the-badge)](#隐私与风控机制)
[![License: MIT](https://img.shields.io/badge/License-MIT-d4a017?style=for-the-badge)](LICENSE)

[核心功能](#核心功能) · [界面预览](#界面预览) · [快速安装](#快速安装) · [无损更新](#无损更新) · [使用指南](#使用指南) · [更新日志](CHANGELOG.md)

</div>

---

> [!NOTE]
> **纯本地 · 零后端 · 零授权**：所有任务均在你自己的浏览器和 𝕏 登录会话中完成，**没有后端服务器、没有账号绑定、没有数据统计上报**，配置、白名单与黑名单全部只保存在本机 `chrome.storage.local`。

## 核心功能

| 模块 | 能做什么 | 关键特性 |
| :--- | :--- | :--- |
| **回关粉丝** | 扫描「已认证粉丝」或「全部粉丝」，自动回关尚未关注的粉丝 | 蓝 V / 全量切换 · 关注后只读复核 · 自动关对方发帖铃铛 |
| **取关清理** | 扫描「正在关注」，按条件筛出未回关 / 无蓝 V 账号批量取关 | 跳过列表前 N 位 · 白名单保护 · **只扫不取关 + 导出 CSV** |
| **掉粉检测** `新` | 可视化列出「取关了我」与「未回关」账号，支持逐个或勾选批量处理 | 快照对比检出掉粉 · 仅蓝 V / 搜索过滤 · 一键取关/忽略 · 本地持久化免重扫 |
| **关键词关注** | 按话题 / 关键词采集「发帖作者」或「用户资料」并批量关注 | 最新 / 热门排序 · 时间范围 · 最低点赞数 · 仅蓝 V 筛选 |
| **通知清理** | 批量检查并关闭正在关注账号的发帖提醒铃铛，不取关任何人 | 独立限流窗口 · 已关闭自动跳过 · 保留转帖可见 |
| **永久拉黑** | 同一账号关注/取关各满 5 次自动拉黑，永不反复横跳 | 面板可视化管理 · 支持手动增删 · 保留未满次计数 |

## 界面预览

<table>
  <thead>
    <tr>
      <th align="center" width="20%">掉粉检测（新）</th>
      <th align="center" width="20%">回关粉丝</th>
      <th align="center" width="20%">取关清理</th>
      <th align="center" width="20%">关键词关注</th>
      <th align="center" width="20%">通知清理</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center" valign="top"><img src="screenshots/audit-panel-120.png" width="100%" alt="掉粉检测面板"></td>
      <td align="center" valign="top"><img src="screenshots/follow-panel-110.png" width="100%" alt="回关粉丝面板"></td>
      <td align="center" valign="top"><img src="screenshots/unfollow-panel-110.png" width="100%" alt="取关清理面板"></td>
      <td align="center" valign="top"><img src="screenshots/keyword-panel-110.png" width="100%" alt="关键词关注面板"></td>
      <td align="center" valign="top"><img src="screenshots/notify-panel-110.png" width="100%" alt="通知清理面板"></td>
    </tr>
  </tbody>
</table>

<sub>点击任意截图可放大查看完整高清界面</sub>

## 隐私与风控机制

| 保护项 | 实现方式 |
| :--- | :--- |
| **独立滑动窗口限流** | 关注、取关、通知清理各自独立限制 **15 次 / 15 分钟**，达上限自动等待窗口滑出 |
| **随机防探测间隔** | 间隔填 `0` 时每次动作随机等待 **5–8 秒**，也支持自定义固定秒数 |
| **限流熔断 + 网络重试** | 遇 HTTP 429 或限流码立即停止本轮；浏览器网络抖动自动重试 3 次，单条失败不中断整轮 |
| **30 天防反复横跳** | 取关记录本地保留 30 天（过期自动清理），回关和关键词关注自动跳过近期取关过的账号 |
| **自动关发帖通知** | 每次关注成功后自动关闭对方的发帖铃铛（保留转帖可见），避免时间线被提醒刷屏 |
| **秒级停止响应** | 任何阶段（扫描、关系核对、限流等待、长间隔休眠）点「停止任务」均立即生效 |
| **最小权限原则** | 仅声明 `storage` 与 `scripting` 权限；主机权限仅限 `x.com`、`twitter.com` 与 `api.github.com`（仅检查新版本） |

## 快速安装

1. **获取代码**：前往 [Releases](https://github.com/lucaisgrowing/followfree-x/releases/latest) 下载最新版 zip 并解压，或直接克隆仓库（推荐，后续更新最省事）：
   ```bash
   git clone https://github.com/lucaisgrowing/followfree-x.git
   ```
2. **打开扩展页**：Chrome 地址栏输入 `chrome://extensions`，打开右上角 **「开发者模式」**。
3. **加载扩展**：点击 **「加载已解压的扩展程序」**，选择包含 `manifest.json` 的文件夹。
4. **开始使用**：登录 [x.com](https://x.com)，点击浏览器右上角的 **FollowFree 𝕏** 图标即可打开操作面板。

## 无损更新

> [!CAUTION]
> **更新时请勿先删除扩展再重新加载！** 删除扩展会清空 `chrome.storage.local` 里保存的白名单、永久拉黑名单与历史计数。

由于 Chrome 安全机制限制，本地加载的已解压扩展无法静默自动升级。请按你的安装方式无损更新：

- **方式 A：`git clone` 安装的用户（推荐）**
  ```bash
  cd followfree-x && git pull
  ```
  然后打开 `chrome://extensions`，点击 FollowFree 𝕏 卡片右下角的 **🔄 刷新按钮**。
- **方式 B：下载 zip 安装的用户**
  下载新版 zip，将里面的文件**直接覆盖**到原来的扩展文件夹中，再打开 `chrome://extensions` 点击 **🔄 刷新按钮**。

## 使用指南

### 1. 回关粉丝
切到 **「回关粉丝」** → 选择范围（仅已认证蓝 V / 全部粉丝）→ 设置扫描上限与本轮最多回关数 → 点击 **「开始回关」**。扩展会自动跳转到你的粉丝列表并逐一执行。

### 2. 取关清理
切到 **「取关清理」** → 勾选筛选条件（未回关 / 无蓝 V）→ 设置「跳过列表前 N 位」（默认 `20`，保护最近关注或列表顶部账号）与白名单。

> [!TIP]
> 首次清理建议先勾选 **「只生成名单，不取关」** 跑一轮，点击 **「导出上次名单 CSV」**（支持 Excel 直接打开不乱码）核对无误后，再取消勾选正式执行。

### 3. 关键词关注
切到 **「关键词关注」** → 输入关键词或话题（如 `#互关`）→ 选择匹配方式：
- **发帖作者**：支持按「最新 / 热门」、时间范围（24 小时 / 7 天 / 30 天 / 自定义日期）与最低点赞数筛选。常用组合：`#互关` + 最新 + 7 天内 + 点赞 ≥ 10。
- **用户资料**：直接在 𝕏「用户」搜索页采集资料匹配的账号。

### 4. 通知清理
切到 **「通知清理」** → 设置扫描上限与本轮最多关闭数 → 点击 **「开始清理通知」**。仅关闭已开启的发帖通知铃铛，不会取关任何人。

## 开发者说明

无任何构建步骤与第三方依赖，纯原生 JS / CSS（Chrome Manifest V3）：

```text
followfree-x/
├── manifest.json   # MV3 扩展配置（storage / scripting 权限）
├── content.js      # 注入 𝕏 页面的任务引擎：虚拟列表扫描、API 调用、限流与防重
├── popup.html      # 四标签操作面板结构
├── popup.css       # 黑金主题样式
├── popup.js        # 面板交互、分模式配置持久化、CSV 导出与实时进度
└── icons/          # 扩展图标
```

修改代码后在 `chrome://extensions` 点击扩展的 **🔄 刷新按钮** 即可生效。欢迎提交 Issue 和 PR。

<details>
<summary><b>使用条款与免责声明（点击展开）</b></summary>

使用本插件即表示你同意以下条款，其中第一条为核心条款：

1. **风险自担**：自动化关注 / 取关可能触发 𝕏 限流、功能限制甚至封号；由此造成的任何账号损失与后果均由使用者自行承担，作者不承担任何责任。
2. **用途限制**：本插件仅供个人学习与效率提升使用，请遵守 𝕏 平台规则及所在地区法律法规。
3. **隐私声明**：所有操作均在你自己的浏览器与登录会话内完成，不经过任何第三方服务器；作者不收集、不存储任何账号、密码或个人数据。
4. **按现状提供**：本插件免费、开源，按现状（AS IS）提供，不作任何明示或暗示的保证；𝕏 页面改版可能导致部分功能失效。
5. **禁止滥用**：请勿将本插件用于批量骚扰、刷量、营销群发或其他违规用途。

</details>

---

<div align="center">

当前版本：**v1.2.2**（2026-12-14）· 完整变更记录见 [CHANGELOG.md](CHANGELOG.md)

如果这个项目对你有帮助，欢迎点一个 **Star ⭐** 支持一下！

**[MIT License](LICENSE)**

</div>
