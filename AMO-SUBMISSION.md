# AMO 上架材料（0.1.0）

> 填表时照这个抄。上传包在 `..\_dist\douyin-mini-dist\douyin-mini-0.1.0.xpi`，
> 商店图标在 `design\amo-icon-512.png` —— **图标要单独上传，不从 xpi 里读**。

---

## 一、上传什么

| 项 | 路径 |
| --- | --- |
| XPI | `..\_dist\douyin-mini-dist\douyin-mini-0.1.0.xpi`（47.4 KB） |
| Add-on icon | `design\amo-icon-512.png`（512×512，透明底） |
| 源码包 | **不需要**。纯 JS 无构建步骤，表里问「是否用构建工具」选「否」 |

---

## 二、表单

| 字段 | 填什么 |
| --- | --- |
| 名称 | 抖音精简 |
| 摘要（≤250 字） | 把网页版抖音收成一台干净播放器：三档精简、浮层自动隐退、直播站净化。只做减法，不删节点、不拦请求。 |
| 分类 | Appearance（外观） |
| 标签 | douyin, tiktok, clean, minimal, ui, distraction-free |
| 支持站点 | https://github.com/Maybe-Zero-not-one/douyin-mini |
| 支持邮箱 | 2731331762@qq.com |
| 许可证 | MIT |
| 隐私政策 | 不收集任何数据。扩展只在本机保存「档位 / 开关」两项设置（`storage.local`），无网络请求、无遥测、无第三方服务。 |

**描述（正文）：**

```
抖音精简把网页版抖音（www.douyin.com / live.douyin.com）收成一台干净播放器。

三档：
· 轻简（默认）—— 导航只留主入口，AI抖音、下载卡、整块备案页脚消失；顶栏只留搜索与登录；商品卡与推广标签隐身。
· 影院 —— 导航收成左缘 12px 热区抽屉；画面铺满（右侧留 68px 给原生切换箭头）；浮层 2 秒自动隐退。
· 极简 —— 导航、顶栏、互动栏一起退场，鼠标一动才浮出；只留画面与一条 2px 进度线。

快捷键：Alt+Shift+Z 换档 · Alt+Shift+D 开关 · Alt+Shift+S 手动显隐浮层。

只做减法：给页面加类名与属性，不删除节点、不拦截请求、不接管播放。认不出的元素保持原样 —— 抖音改版时最坏结果是失效，不会把页面弄坏。

不动的东西：登录弹窗、搜索框、评论功能、播放与切条、直播聊天区。
```

**审核说明（Notes to Reviewer）：**

```
这个扩展只做视觉精简，不修改抖音的功能逻辑。

它做什么：
1. 在 www.douyin.com 与 live.douyin.com 注入一份 content.css 和三个脚本（settings.js / rules.js / main.js）。
2. 读取 storage.local 里的一个 settings 对象（档位 + 开关），给 <html> 加类名（dyj-on / dyj-mode-lite …）。
3. 用静态 CSS 隐藏页面上的推广、备案页脚、多余顶栏入口、商品卡等；部分元素加 data-dyj-* 属性标记。
4. 影院/极简档下，用 pointermove + 定时器让播放器浮层在静止 2 秒后淡出；可选一条自绘 2px 进度线（rAF 读 currentTime）。

它不做什么：
· 不发任何网络请求（没有 fetch / XHR / WebSocket），无遥测，无远程配置，无 eval / new Function。
· 不读取、不修改用户数据；不碰 cookie；没有 content script 之外的注入。
· 不删除 DOM 节点，不拦截事件，不修改播放器逻辑。

权限：只有 storage（保存档位与开关）。content_scripts 只匹配两个抖音域名。

怎么验证：
1. 打开 https://www.douyin.com/jingxuan —— 左侧导航里的「AI抖音」「下载抖音」与整块备案页脚消失；顶栏只剩搜索与登录。
2. 按 Alt+Shift+Z 两次进入极简档 —— 导航与顶栏一起退场，鼠标移动后恢复显示。
3. 登录后点开任一卡片，进入 ?modal_id=… 弹层；影院档下画面宽度为 视口−68px，底部出现 2px 进度细线。

源码与测试（含真 Firefox 的自动化验证）在 GitHub 仓库。
```

---

## 三、提交后

```powershell
node test/amo-check.mjs douyin-mini            # 查一次（自动走本机 Clash，AMO 对大陆 IP 返 451）
node test/amo-check.mjs douyin-mini --watch    # 每 5 分钟查，直到 public
node test/amo-check.mjs douyin-mini --watch --apply   # 上架后把 README 的安装入口换成商店链接
```

`--apply` 只改 README 一处，改完自己 `git diff` 看一眼再提交。

审核时长参考（split-proxy 实测）：首次约 3 天，后续小改可能几分钟。

---

## 四、上架后还要做

1. 开发者中心 **Edit → Add-on icon** 传 `design\amo-icon-512.png`（首次必做，漏了商店页永远是灰方块）
2. `amo-check --apply` 后提交 README 改动
3. GitHub Release 的说明里补商店链接（可选）
4. 更新 `..\firefox-addons\README.md` 索引表的 AMO 列
