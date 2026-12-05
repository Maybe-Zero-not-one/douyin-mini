# 抖音精简 · douyin-mini

把网页版抖音（`www.douyin.com` / `live.douyin.com`）收成一台干净播放器：三档精简、浮层自动隐退、直播站净化。

**只做减法**：加类名、加属性，不删节点、不拦事件、不碰播放逻辑。抖音改版时最坏结果是失效，不会把页面弄坏。

---

## 装到本地

### 方式 A：临时加载（开发用，重启 Firefox 失效）

1. `about:debugging#/runtime/this-firefox`
2. 「临时附加组件」→「加载临时附加组件」
3. 选 `src\manifest.json`

改完代码在同一个页面点「重新载入」即可。

### 方式 B：装 xpi（长期用）

```powershell
node test/build.mjs
# → ..\_dist\douyin-mini-dist\douyin-mini-0.1.0.xpi
```

`about:config` → `xpinstall.signatures.required = false`
`about:addons` → 齿轮 →「从文件安装附加组件」→ 选上面那个 xpi。

---

## 三档

| 档 | 看到什么 |
| --- | --- |
| **原样** | 扩展在，但不生效 |
| **轻简**（默认） | 导航只剩主入口，AI抖音/下载卡/备案消失；顶栏只留搜索与登录；页脚、商品卡、推广标签不见 |
| **影院** | 导航收成左缘 12px 热区抽屉；画面铺满（右侧给原生切换箭头留 68px）；浮层 2 秒自动隐退 |
| **极简** | 导航、顶栏、互动栏一起退场，鼠标一动才浮出；只留画面与 2px 进度线 |

档位是预设。在弹窗里单独改某个开关，就记成「自定义」，不会丢。

## 快捷键

| 键 | 作用 |
| --- | --- |
| `Alt+Shift+Z` | 循环：原样 → 轻简 → 影院 → 极简 |
| `Alt+Shift+D` | 全局开 / 关（关掉回到上一个档） |
| `Alt+Shift+S` | 立刻显示 / 收起浮层（调试） |

---

## 它不动什么

- **登录弹窗**：留着，不然没法登录
- **搜索框**：永远可见
- **评论功能**：只收面板顶部那排 tab，评论与输入框照常
- **播放、切条、点赞**：一个都不接管
- **直播聊天区**：保留，只隐礼物栏、展示横幅、页脚

## 权限与隐私

只申请 `storage`：设置存在本机，不发网络请求，不读页面内容往外送。
`manifest` 里声明了 `data_collection_permissions: none`。

---

## 两条发布线

| 线 | 包 | gecko.id | AMO 通道 |
| --- | --- | --- | --- |
| 公开 | `douyin-mini-<ver>.xpi` | `douyin-mini@fxb.local` | listed（商店可搜） |
| 托管 | `douyin-mini-local-<ver>.xpi` | `douyin-mini-local@fxb.local` | unlisted（自己分发） |

改代码只动 `src\`，`node test/build-both.mjs` 一次出两个包，版本号同源（都读 `src\manifest.json`）。

## 开发

```powershell
node test/static.test.mjs    # 静态检查：清单、引用、语法、占位符（~1 秒）
node test/rules.test.mjs     # 纯函数：导航识别、推广判定、档位归一化（<0.5 秒）
node test/live.test.mjs      # 真 Firefox：一次性 profile 装扩展，开两个站点断言行为（~30 秒）
node test/shots.mjs          # 出预览图到 design/（不是测试）
node test/build.mjs          # 单包 → ..\_dist\douyin-mini-dist\
node test/build-both.mjs     # 双线：公开 + 托管（local）两个包，版本同源
node test/amo-download.mjs   # 用 AMO API key 拉已签名的托管包
```

`live.test.mjs` 默认用 `D:\Firefox\firefox.exe`，可用 `FX_BIN` 覆盖。

## 结构

```
src/
  manifest.json   MV2
  content.css     全部视觉规则（静态，进包即生效）
  settings.js     档位预设 + 归一化（纯函数）
  rules.js        语义匹配：导航 / 顶栏 / 评论 tab / 推广文案（纯函数）
  main.js         启动、观察、打标记、浮层计时、进度线、快捷键
  popup.*         工具栏弹窗
  icons/          16–128 的 PNG（由 design/icon.svg 生成）
test/
  static.test.mjs / rules.test.mjs   静态与纯函数
  live.test.mjs                      真 Firefox 行为验证
  login.mjs                          扫码登录，留一个专用 profile
  shots.mjs / make-icons.mjs          出预览图 / 出图标
  build.mjs                          打包
  probe.mjs                          临时探针（改版后重认结构用）
design/
  icon.svg          图标源文件
  amo-icon-512.png  AMO 的 Add-on icon（上架时单独上传）
  preview-*.png     三档与播放器预览图（真 Firefox 截的）
docs/
  DESIGN.md       界面规划与设计思路
  DETAIL.md       实现细节与踩过的坑
```

## 已知限制

- **播放器在弹层里**：登录后首页仍是 `/jingxuan` 图文流，播放器要点开卡片（`?modal_id=…`）才出现；影院档的铺满、浮层隐退、进度线都针对这个弹层验证过。
- 直播站只做界面净化，不做清晰度 / 过滤。
- 依赖抖音自己的 `data-e2e`、`href`、导航文案；这些是当前版本（2026-12-01 实测）里最稳的锚点。改版后如果认不出，扩展会保持原样，不会乱砍。
- `design/amo-icon-512.png` 是 AMO 用的 Add-on icon，**上架时要单独上传**（商店不从 xpi 里读图标）。

## 验证（2026-12-01）

| 层 | 条数 | 覆盖 |
| --- | --- | --- |
| 静态 | 36 | 清单必填、引用文件、语法、占位符 |
| 纯函数 | 65 | 导航识别、推广判定、档位归一化 |
| 真 Firefox | 29 | 三档切换、标记落到 `display:none`、快捷键、直播站、弹层播放器铺满 1298/1366、进度线递增、浮层 2 秒收起 |

登录态回归：

```powershell
node test/login.mjs      # 弹一个窗口扫码，profile 存在 %LOCALAPPDATA%\douyin-mini\fx-profile
$env:FX_PROFILE_SRC="$env:LOCALAPPDATA\douyin-mini\fx-profile"; node test/live.test.mjs
```

测试实例的 profile 固定在 `%LOCALAPPDATA%\douyin-mini\fx-run`，每次启动前清空；不会再往 `about:profiles` 里堆「配置文件 N」。

### 日常调试走 dsh-firefox-bidi 插件（更省事）

插件 3.1 起有 `fxb_extension_install / list / uninstall`，装扩展不用自己起实例：

```text
fxb_start({ profile: "C:\Users\<你>\AppData\Local\douyin-mini\fx-profile" })  # 带登录态
fxb_extension_install({ path: "…\firefox-addons\douyin-mini\src" })
fxb_open("https://www.douyin.com/jingxuan")
fxb_eval("document.documentElement.className")   # 应含 dyj-on / dyj-mode-lite
```

`test/live.test.mjs` 保留自建实例那条路 —— 给没有 DSH 的环境用（clone 下来直接 `node test/live.test.mjs`）。

## License

MIT

## 安装（两条线）

| 线 | 包 | 说明 |
| --- | --- | --- |
| **托管线（推荐日常用）** | `douyin-mini-local-0.1.11-signed.xpi` | AMO unlisted 已签名，正式版 Firefox 可直接装、重启保留。文件名带 `-signed`，位于 `firefox-addons\_dist\douyin-mini-dist\` |
| 公开线 | 目前停在 0.1.1（AMO 审核队列） | 通过后商店页：`https://addons.mozilla.org/firefox/addon/douyin-mini/` |

装签名包：

```
about:addons → 齿轮 ⚙ → 从文件安装附加组件 → 选 douyin-mini-local-0.1.11-signed.xpi
```

开发时临时加载：`about:debugging#/runtime/this-firefox` → 加载临时附加组件 → `src\manifest.json`（关掉 Firefox 即失效）。

拉取/更新签名包（需要 AMO JWT）：

```powershell
$env:AMO_API_KEY="user:xxxx:xxx"
$env:AMO_API_SECRET="<secret>"
node test/amo-download.mjs 176ff2df67d240c8bd56 --version=0.1.11 --download
```
