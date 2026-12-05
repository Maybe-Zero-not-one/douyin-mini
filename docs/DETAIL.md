# 抖音精简 · 实现细节

> 写**为什么**，不复述代码。下一个会话打开这个文件，应该能直接接着改。

## 要解决什么

网页版抖音把界面做得很满：左侧导航挂着下载卡与备案、顶栏挤着充值/客户端/通知/消息/投稿、页脚一屏协议、商品卡与推广标签贴在画面上、播放控制条长期不消失。刷视频时视线一直被切碎。

扩展只做减法，目标是把页面收成「一台播放器」，并且**任何时刻能一键回到原样**。

---

## 关键设计

| 决定 | 放弃的方案 | 为什么 |
| --- | --- | --- |
| 三档 + 开关覆盖 | 二十个独立开关 | 日常只有一个决策：今天想多清静。开关只用来处理个别不满 |
| 只加类 / 属性，不删节点 | 直接 `remove()` 节点 | 删节点会破坏抖音的滚动吸附与虚拟列表，表现就是「刷视频越来越卡」 |
| 视觉全在 `content.css`，运行时只切类 | JS 拼 `style.cssText` | 切换档位零重排；改版导致类名失效时，最坏是不生效 |
| 默认 `lite` | 默认 `theater` / `off` | 首装不赌播放器布局；lite 已经去掉了最吵的东西，升档是一次点击 |
| 只观察导航 / 顶栏 / 播放卡片 | 观察整个 `body` 的 subtree | 抖音的 DOM 每秒都在变，整页观察等于给主线程加税 |
| 导航按 `href` + 文案识别 | 按 `tab-*` 语义类名 | 2026-11-30 实测：导航项 class 已是 `RZuwF26I AbEFhGHq ALink-a`，`tab-*` 在当前版本不存在 |
| 顶栏只藏入口，header 保留 56px | 藏掉整个 header 再上移补位 | 上移会被播放卡片的 `overflow:hidden` 裁掉，画面上下缺失 |
| 互动栏 / 浮层用 `opacity` 隐退 | `display:none` | 不触发重排、不跳布局，鼠标一动能立刻回来 |
| 直播预览小窗用 `opacity` | `display:none` | 容器会被复用放大成全屏直播间，删布局就再也量不到尺寸 |
| 极简档不接管鼠标 | 接管单击暂停 / 双击点赞 | 与抖音原生手势冲突，收益低、维护成本高 |
| 评论面板打开时取消铺满 | 一直铺满 | 铺满时抖音按 100vw 定位面板，面板会整个落到视口外（表现为「打不开评论」） |

---

## 踩过的坑

### 1. 导航一个标记都没有（真机 0/27）

**现象**：`live.test.mjs` 报 `nav 里共 27 个链接，一个都没标记`。

**原因**：第一版把每个 `<a>` 向上归到「导航的直接子级」再判定。抖音的外层是一个包住全部入口的大容器，27 个链接合并成一行，那行的 `href` 恰好是 `/jingxuan` → 判定为主入口 → 整条保留。

**改法**：每个 `<a>` 单独判定，标记直接打在 `<a>` 上；再向上吃「只包含这一个链接」的祖先（背景块、行间距）。遇到同层别的入口立刻停。

```js
while (el && el !== nav && el.querySelectorAll('a[href]').length === 1) { mark(el); el = el.parentElement; }
```

### 2. BiDi 的返回值是 RemoteValue，不是 JSON

**现象**：真机断言「html 上有没有 dyj-on」全红，但页面截图看起来完全正常。

**原因**：`script.evaluate` 返回 `{type:'object', value:[['cls', {type:'string', value:'…'}], …]}`。直接 `.value` 拿到的是「键值对数组」，`.cls` 永远是 `undefined`。

**改法**：写一个 `unwrap()` 递归解包（`test/live.test.mjs` 里）。

### 3. 顶栏延迟挂载 → 顶栏永远不被观察

**现象**：第一轮真机，顶栏标记数 9；改完导航逻辑后变成 0，但单独查询又有值。

**原因**：`DOMContentLoaded` 时 `#douyin-navigation` 已经在，`header` 还没被 React 挂上。第一版只观察「存在的目标」，header 从此永远不在观察列表里，只能碰巧被导航的 mutation 带着刷一次。

**改法**：`installObserver(attempt)` —— 目标缺一个就 800ms 后重装，最多 6 次。

### 4. 固定 `sleep` 会偶发假红

**现象**：同样的代码，有时 9 个顶栏标记，有时 0。

**原因**：抖音是 React 渲染，类名、导航、顶栏、播放器分几拍挂上。

**改法**：测试里用 `waitFor()` 轮询条件（最多 20 秒），不要赌固定时长。

### 5. 备案文本长这样

`2026 © 抖音京ICP16397号-3`。只匹配 `京ICP备` 会漏掉前面带年份与 © 的那几行，所以 `COMPLIANCE` 里补了 `/^©|版权/`，并按「包含」而不是「开头」匹配。

### 6. 每换一次临时 profile，Firefox 就多一条「配置文件 N」

**现象**：跑了几轮真机测试后，`about:profiles` 里冒出「配置文件 3」「配置文件 4」…，头像随机，但目录早就不在了。

**原因**：新版 Firefox 的 profile groups 会把每个用 `-profile <路径>` 指过去的新目录登记成一个独立配置组。脚本每跑一次就换一个带时间戳的目录，于是每跑一次就多一条记录。

**改法**：测试统一用固定路径 `%LOCALAPPDATA%\douyin-mini\fx-run`，启动前 `rm -rf` 再建。同一路径会被复用成同一条记录，最多脏一条。

**profile 都放哪：**

| 用途 | 路径 | 会不会被清 |
| --- | --- | --- |
| 登录态（扫码一次，长期用） | `%LOCALAPPDATA%\douyin-mini\fx-profile` | 不动 |
| 真机测试 | `%LOCALAPPDATA%\douyin-mini\fx-run` | 每次启动前清空 |
| 截图 | `%LOCALAPPDATA%\douyin-mini\fx-shot` | 每次启动前清空 |
| 你日常的 Firefox | `%APPDATA%\Mozilla\Firefox\Profiles\…` | 从不碰 |

**清理**：目录被删之后，`about:profiles` 里的删除面板会**空白**（它要读 profile 内容才知道占多少空间），点不动。这时只能在库里删：

```powershell
node test/profile-gc.mjs            # 先看命中哪几条（只匹配 path 含 douyin-mini-* 的）
node test/profile-gc.mjs --apply    # 备份数据库后删除，并清掉残留 TEMP 目录
```

脚本只删 `path` 里带 `douyin-mini-probe` / `-run` / `-shot` / `-prof-` 的行，用户自己的 profile 一行都不碰；需要 Firefox 完全退出。

### 8. 现在日常验证交给 dsh-firefox-bidi 插件

插件 3.1 补了 `fxb_extension_install / list / uninstall`（BiDi 的 `webExtension.install`），这条路比自建实例短：

```text
fxb_start({ profile: "%LOCALAPPDATA%\douyin-mini\fx-profile" })   # 复用扫码得到的登录态
fxb_extension_install({ path: "…\douyin-mini\src" })              # 临时装，实例关了就没
fxb_open("https://www.douyin.com/jingxuan")
fxb_eval("document.documentElement.className")                    # dyj-on dyj-mode-lite
```

验证过的闭环：装 → 类出现（46 导航 + 8 顶栏标记）→ `Alt+Shift+Z` 切到 `dyj-mode-theater` → 卸 → 重新导航类消失。

`test/live.test.mjs` 的自建实例保留，给没有 DSH 的环境（别人 clone 下来也能跑 29 条）；`fx-run` / `fx-shot` 两个临时目录已删，日常只留 `fx-profile`。

### 7. 弹层播放器的测试点击会飘

坐标点击（`input.performActions` + pointerMove）在卡片位置随内容变化或登录墙遮罩时会落空。改成页面内 JS：`document.elementFromPoint(x,y)` 上溯到 `[data-e2e="feed-item"]` 再 `.click()`，失败就换三个坐标重试。

同理，`pointermove` 用 `window.dispatchEvent(new PointerEvent(...))` 派发比 CDP 鼠标更稳 —— 弹层遮罩下 CDP 的移动有时到不了 `window`。

headless 默认拦自动播放，进度线会停在 `scaleX(0)`。测试里先 `video.muted = true; video.play()`，放不起来就只断言「挂上了」，不断言「在走」。

---

## 已知限制

- **播放器藏在弹层里**：登录后首页仍是 `/jingxuan` 图文流，`/?recommend=1` 也会被落在精选；真正的播放器只在点开卡片后的 `?modal_id=…` 弹层里（实测结构：`.dySwiperSlide > .sliderVideo > .playerContainer > .slider-video > .basePlayerContainer > .xg-video-container > video`）。所以 live 测试是「点卡片 → 等 `.slider-video`」这条路径。
- 直播站只做界面净化，不碰播放器。
- 直播间内页的礼物栏、榜单只按类名片段（`GiftTrayPlugin` / `GiftEffectPlugin`）与 `data-e2e` 标记；未登录时礼物栏高度为 0，验证不充分。
- 左下角「游戏 XX」推广卡用「文本以『游戏』开头」识别，覆盖面未知。
- 文案类的 AI 按钮（`isAiButton`）已经写好并测过，但 `main.js` 目前没调用 —— 位置靠几何判断，等看到真实结构再接。
- 弹层播放器的宽度已经是 `视口 - 68`（给原生切换箭头留位），实测 1298 / 1366；如果哪天抖音把箭头去掉，这个留白会显得多余。
- `icons` 已生成（详见下一节）；`design/amo-icon-512.png` 是 AMO 的 Add-on icon，**上架时要单独上传** —— 那是另一套系统，不从 xpi 读。

## 图标是怎么来的

源文件 `design/icon.svg`（48 视图框）：深色圆角底 + 左侧三条刻度（最下一条短一截，表示被砍掉的入口）+ 白色圆角播放三角 + 右上一点抖音红。

生成链：

```powershell
node test/make-icons.mjs        # 起本机服务，打印端口
# 浏览器打开 http://127.0.0.1:<端口>/，页面 canvas 渲染 512 后自动 POST 回来
```

服务收到后写 `design/amo-icon-512.png`，再用 Pillow（`C:\Users\27313\.dsh\dsh-runtimes\...\python.exe`）LANCZOS 降到 16/32/48/64/96/128 写进 `src/icons/`。

两个细节：

- **先出 512 再降采样**：直接让浏览器渲染 16px 会走 SVG 的快速缩放，边缘发毛。
- **渲染页会回读左上角 alpha**：如果 SVG 不小心带了白底，输出会变成不透明方块而不自知，页面上会直接写出 `alpha=0`。

## 版本记录

### 0.1.3（2026-12-04）

按主人实测反馈修的六件事：

1. **影院档看不到抽屉** —— 只写了 `.dyj-nav-zone` 的 CSS，没人创建那个 12px 热区元素。补 `syncNavZone()`：切到 drawer 才建，退出就移除。
2. **侧栏顶部「抖音精选」logo 没去掉** —— 它是 `<a>` 直接子级、`textContent` 为空、`href` 指回 `/jingxuan`，会被 `matchNavItem` 当成「精选」主入口保留。单独判一次：nav 的直接子 `<a>` + 空文本 + jingxuan → 隐。
3. **顶栏「壁纸」没去掉** —— 它挂在 `<pace-island>` 运营位里，没有 `data-e2e`，文本是叶子。按文案 `isWallpaperText` 认，再上溯到 `pace-island` 整块收起（只隐文案节点会留一块空白）。
4. **侧栏入口可自选保留** —— 新增 `navKeep: []`；`planNavHide(rows, { keep })` 在 `keep` 非空时"只留这些"，空数组回落到默认策略。popup 里加一组勾选（从页面读当前入口，消息 `dyj:nav`）。
5. **双线打包** —— `test/build-both.mjs` 一条命令出两个包：公开线 `douyin-mini-<ver>.xpi`（id `douyin-mini@fxb.local`）与托管线 `douyin-mini-local-<ver>.xpi`（id `douyin-mini-local@fxb.local`），版本同源。
6. **轻简档顶栏布局** —— 待确认方向（搜索框居中 vs 靠左），本轮未动。

测试：静态 48 / 纯函数 68 / 真机 29。

### 0.1.1（2026-12-02）

AMO 提交 0.1.0 时报两条警告，同一个矛盾的两面：

```
"strict_min_version" requires Firefox 128, which was released before version 140
introduced support for "browser_specific_settings.gecko.data_collection_permissions".
```

`data_collection_permissions` 是 Firefox **140** 才认识的字段（Android 142），而最低版本声明的是 128 ——
旧版本会忽略这个字段，但校验器认为声明与使用不一致。

**改法**：按平台分开声明，桌面 `140.0`、Android `142.0`：

```json
"gecko": { "strict_min_version": "140.0", "data_collection_permissions": { "required": ["none"] } },
"gecko_android": { "strict_min_version": "142.0" }
```

功能零变化。128–139 的用户装不上，但代码里最"新"的 API 是 `:has()`（121+），提到 140 没有实际损失。

---

## 实测记录（2026-12-01，登录态，Firefox 161）

| 项目 | 实测 |
| --- | --- |
| 弹层播放器容器链 | `.dySwiperSlide > .sliderVideo > .playerContainer > .slider-video > .basePlayerContainer > .xg-video-container > video` |
| 控制条类名 | `.xgplayer-controls.controls_permanent`、`.douyin-player-controls` |
| 互动栏 e2e | `video-player-digg` / `feed-comment-icon` / `video-player-collect` / `video-player-share` / `video-play-more` |
| 切换箭头 e2e | `video-switch-prev-arrow` / `video-switch-next-arrow` |
| 影院档铺满 | 1298 / 1366（正好 视口 − 68） |
| 进度线挂载点 | `.basePlayerContainer`，`transform: matrix(0.0064, 0, 0, 1, 0, 0)` 逐帧变化 |
| 浮层 | 鼠标移动 → `dyj-ui-on`；静止 2 秒 → 移除（视频播放中） |
| 评论面板 | 弹层打开时 `[data-e2e="comment-list"]` 不存在，默认就是收起的 |

## 版本记录 · 0.1.4

| 改动 | 起因 | 做法 |
| --- | --- | --- |
| 壁纸按钮隐藏但不动头像 | 按 pace-island 整块隐 / 按几何宽度上溯，都会把头像（同一块运营位）一起干掉 | 只从「壁纸」文本叶子往上吃 2 层，且每层子节点 ≤2；每次重算前先摘旧标记（几何值会随"已隐藏"变化，脏标记会越滚越大） |
| 顶栏布局 B | 用户要搜索框 + 头像整体靠右 | 父容器是 block，auto margin 只会居中 ⇒ 用 `transform: translateX()`，位移由 JS 实测「头像左缘 - 12 - 搜索块右缘」写入；量之前先清变量，避免自己推自己 |
| 评论面板贴齐视口 | 原生 top:-3、右缘溢出，tab 行和关闭按钮各被裁一点 | 给面板打 `data-dyj-cmpanel`，CSS 里 top/right/height 拉齐 |
| 评论顶部 tab 整排收起 | 原来只收 4 个文本 tab，左上的「AI」是纯 SVG 无文本，收不到 ⇒ 看起来"有的收了有的没收" | 面板内 `[role=tab]` + 空文本 + 有 svg ⇒ 判为 `cmai` 一并隐藏，只留右上角 ✕ |
| 直播站净化补扫 | 礼物栏/特效/横幅由播放器插件延迟挂载且整块重渲染，MutationObserver 盯不到，标记被冲掉 | 直播站单独挂 1.5 秒低速补扫 |

测试脚本同时修了两处"假失败"：档位是持久化的（起手不一定是 lite），换成按当前档推下一档；`MODES` 是四档（off/lite/theater/zen），模数写 3 会推出错误期望。

## 版本记录 · 0.1.5

| 改动 | 起因 | 做法 |
| --- | --- | --- |
| 每个减法都有独立开关 | 用户要"所有修改都能手动调" | settings 扩到 16 个 flag；popup 按「界面 / 评论 / 直播 / 其他」四组渲染（S.SWITCHES 单一事实源） |
| 搜索框在切档时"时中时右" | 位移靠 JS 量：换档那一刻 layout 还没稳，量到旧位置；且页面上有 2 个 live-avatar（一个在视口外），挑错就把搜索框推出屏 | 彻底放弃测量：`dyj-search-right` 用纯 CSS 绝对定位（`right: 46px`，46 + header 的 padding-right 16 = 距右缘 62） |
| /video/ 页评论区标题行没收 | 上一版只处理弹层里的 tablist，页面版评论区没有 tablist | 新增 markCommentHead：按「全部评论 / 按热度 / 按时间」文本认，且只收到"那一行"（父级子节点 >2 就停，否则会把评论列表和输入框一起收） |
| 直播极简布局 | 用户要"中间只留画面，右侧上方评论、下方设置" | liveClean 开关：隐主播信息条 / 关注 / 更多 / 「N 万人看过」/ 页脚；**控制条一动不动**（隐了就调不了画质音量） |
| 直播逐项 | 之前礼物/横幅一刀切 | 拆成 liveGift / liveBanner / liveRank / liveRec 四个开关，live 是总闸 |

## 版本记录 · 0.1.6

| 改动 | 起因 | 做法 |
| --- | --- | --- |
| 顶栏按钮"闪现一下" | content script 等 `DOMContentLoaded` 才 boot，那时页面已经画出来了；`html.dyj-on` 还没挂上，CSS 规则不匹配 → 要隐的入口先亮相再消失 | ① `boot()` 立刻执行（不等 DOMContentLoaded），类在首帧前就挂上；② 顶栏在首次 markAll 完成前保持 `opacity:0`，加 `dyj-ready` 后 120ms 淡入，兜底 600ms 无条件放行；③ 有稳定锚点的 `notice-entry` / `im-entry` 直接在 CSS 里隐，连一帧都不给 |
| 直播底部礼物栏 | 用户要"下方礼物栏也去掉" | liveClean 里按语义收：`class`/`data-e2e` 含 gift 且尺寸 <380px 的元素、以及文案为「礼物 / 送礼物 / 打赏 / 送礼」的小按钮（向上最多 2 层，父级子节点 >3 就停，避免吃到输入框）。大面板（礼物特效层）仍归 liveGift 管 |

真机结构备注：`live.douyin.com` 的控制条是 `.douyin-player-controls`（刷新 / 播放 / 全屏 / 网页全屏），**不属于礼物栏**，没有动它。

## 版本记录 · 0.1.7

| 改动 | 起因 | 做法 |
| --- | --- | --- |
| 直播下方礼物栏仍在 | 上一版把礼物归属搞错了：`gifts-container`（实测 1240×96 的整条横栏）被 `width > 380` 的尺寸过滤挡掉；而且当时只挂在 `liveClean` 下，lite 档根本不跑 | 礼物一律归 `liveGift`；按 e2e 精确收 `gifts-container / gifts-switch / recharge-btn / task-center-entrance`，泛匹配只做兜底 |
| 右上小时榜 | — | `hour-rank-entrance` + 「开启成就挑战 / 小时榜 / 人气榜」文案，归 `liveRank` |
| 换房间复验 | 用户要求换直播间调试 | `465029849594`（秀场/礼物多）与 `671513807573` 两个房间实测：四个礼物入口全部 `display:none`，`quality` / `danmaku-setting-icon` 仍为 `block`（播放设置一律保留） |

**保留清单（有意不动）**：`.douyin-player-controls`（刷新/播放/全屏/网页全屏）、`quality` 画质、`danmaku-setting-icon` 弹幕设置、`triple_screen_icon` 三屏、输入框。
`live-room-audience`（在线观众数）留在评论栏头部 —— 它属于"有多少人在看"，不是推广。

## 版本记录 · 0.1.8

| 改动 | 起因 | 做法 |
| --- | --- | --- |
| 直播画面适配屏幕 | 抖音给播放器写死 821×569，外面套一层 1663 宽的壳，所以画面小小一块居中 | `liveClean` 下从 video 往上找"还没够宽"的容器（最多 5 层，超过视口 60% 就停）打 `data-dyj-live-wide`，CSS 用 `aspect-ratio: 16/9` 撑宽、video 用 `object-fit: contain`。实测 821×569 → **1348×846**，不变形（竖屏直播左右留黑是比例决定的，不是没铺满） |
| 左上角主播头像 | 上一版把 `rooom-info-bar-anchor` 整条隐了，头像跟着没了 | 不再隐整条，只收 `live-followbutton`（关注）；`rooom-info-bar-anchor` 明确 `display:flex` + `opacity:.92` 保留。实测头像 31×31 在 (63,16) |

### 关于"把改好的界面缓存下来，前端不再改"

浏览器缓存的是 HTTP 响应（HTML/CSS/JS），扩展没法缓存"渲染后的 DOM"；抖音是 SPA，DOM 每次由 React 重建，把旧快照塞回去会拿不到事件、状态错乱。所以"前端一次都不改"不成立。

能真正做到零闪现的三层（0.1.6 起已铺好）：

1. `run_at: document_start` + CSS 文件随文档解析就生效 —— 静态规则（`data-e2e` 锚点、类名片段）**第一帧就在**，不经过 JS；
2. `boot()` 不等 `DOMContentLoaded`，`html.dyj-on` 在首帧前挂上；
3. 只能靠 JS 认的（文案类：客户端 / 投稿 / 壁纸）由 `dyj-ready` 前的顶栏 `opacity:0` 兜住，标记完 120ms 淡入，600ms 无条件放行。

真要再进一步，只有一条路：**把 JS 算出来的选择器清单缓存进 storage，下次用 `tabs.insertCSS` 提前注入**。但抖音的类名是哈希（今天 `RZuwF26I`、明天就变），缓存下来的选择器一改版就失效 —— 会从"轻微淡入"退化成"偶尔漏藏"，不划算，所以没做。

## 版本记录 · 0.1.9

| 改动 | 原因 | 做法 |
| --- | --- | --- |
| 直播画面还是太小 | 竖屏 480×848 放进 1348×846 的容器，`contain` 按高度算只显示约 479 宽 —— 两侧各留 434 黑边，视觉上就是"一大片空白" | 新增开关 **直播 · 画面铺满**：video 保持 `contain`（比例不变形）+ `transform: scale(--dyj-live-zoom)`，外层 `overflow:hidden` 裁掉溢出。默认 2.4 倍 ≈ 1160 宽，几乎顶到 1348 |
| 为什么不用 `object-fit: cover` | 试过：cover 按容器比例放大 = 2.8 倍，整屏只剩一张脸，构图全没了 | scale 是"可控倍率"，想保守调小变量即可（1.8 ≈ 862 宽，2.4 ≈ 1160 宽） |
| 铺满与极简解耦 | 之前 `data-dyj-live-wide` 只在 liveClean 下打，lite 档放大不生效 | `liveFill` 独立分支打标记；CSS 前缀从 `html.dyj-live-clean` 改成 `html.dyj-live-fill` |

**物理限制**：竖屏直播在横屏窗口里，要么裁切（放大）要么留黑（完整）。这两个选项现在是开关，默认放大。

## 版本记录 · 0.1.10

| 改动 | 原因 | 做法 |
| --- | --- | --- |
| 礼物栏收掉后，画面下方空出一条 | `gifts-container` 是 96px 高的横栏，`display:none` 之后那块空间还在（播放器高度写死 846 = 视口 − 88） | 新增 `data-dyj-live-tall`：从 video 往上给"高度不足视口"的层打标记，CSS 设 `height: 100vh`。实测播放器 846 → **934**（正好视口高），画面向下延伸填满 |
| 倍率回调 2.4 → 1.8 | 高度撑满之后再 2.4 倍，人只剩一张脸 | zoom 1.8：画面约 950 宽（容器 1348），两侧各留 ~200 黑，人物明显变大又不失真 |

**踩坑**：两个"往上找祖先"的循环原本用 `getBoundingClientRect()`，但 video 已经被 `scale` 放大过，rect 拿到的是**视觉尺寸**（2.4 倍），判断"够宽/够高"永远成立，循环第一轮就退出 —— 容器一个都没标上。改用 `offsetWidth / offsetHeight`（不受 transform 影响）后才正常。

**清理**：`liveClean` 分支里还残留了一份 0.1.9 之前的"画面铺满"代码，和 `liveFill` 分支重复，已删。

## 版本记录 · 0.1.11

**「填满下方」和「放大」是两件事，之前被绑在一起了。**

| 现象 | 真正的成因 | 修法 |
| --- | --- | --- |
| 礼物栏收掉后画面下方空一条 88px | 播放器高度写死 846 = 视口 934 − 88（控制条预留） | 撑高度：`data-dyj-live-tall` → `height: 100vh`，画面吃到视口底 |
| 左右两侧黑边 | 竖屏 480×848 放进 1348 宽横框，`contain` 按高度算只显示 479 宽 | 放大：`transform: scale(--dyj-live-zoom)` |

0.1.10 把「撑高度」挂在了 `liveFill`（画面铺满）开关下 —— 于是 lite 档不开那个开关时，下方空白依旧。0.1.11 改挂到 `直播净化` 总开关：**任何档只要净化开着，画面就吃到视口底**，放大与否是独立选项。

实测（视口 1707×934）：
- lite 档：layout 1348×934、scale 1.8、画面约 952 宽、底部 gap 0
- 关掉「画面铺满」：layout 1348×934、scale 1.0、画面约 529 宽（完整、两侧黑更多）
