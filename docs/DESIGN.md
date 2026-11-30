# 抖音精简 · 设计稿

> 定于 2026-11-30。扩展 `douyin-mini`，gecko.id `douyin-mini@fxb.local`。
> 这份写**界面怎么规划、为什么这么划**；实现细节与踩过的坑写进 `DETAIL.md`。

---

## 〇、一句话

**把网页版抖音当成一台播放器来用**：三档递增的精简 + 浮层自动隐退 + 直播站净化。
只加 class / 属性，**不删节点、不拦事件、不碰播放逻辑**。

---

## 一、目标与非目标

**做：**

- 打开就能看，噪声默认消失（导航推广、顶栏图标、页脚、下载引导、商品卡、游戏推广）
- 任何时刻一键回到原样（popup，或 `Alt+Shift+D`）
- 抖音改版后，**认不出就什么都不做** —— 宁可无效，不可把页面弄坏

**明确不做（v1 的边界）：**

| 不做 | 原因 |
| --- | --- |
| 带货 / 广告 / 直播自动跳过 | 判定要靠商品卡、店铺信号、覆盖面积反复调，和「界面」是两件事；社区已有成熟方案 |
| 自动最高清晰度、去水印、下载 | 同上，且每个都要持续跟抖音的接口缠斗 |
| 接管播放器（自绘进度条、自绘按钮） | 抖音播放器是 xgplayer + 自有皮肤，重画等于每次改版都要重写 |
| 拦截请求 / 改 cookie / 动登录 | 权限越界，AMO 审核也不会放过；而且会破坏用户自己的登录态 |

**唯一的例外**：一条 2px 的进度细线。因为「隐藏原生控制条」之后画面会彻底失去进度感知，这条线是隐藏的代价，不是装饰。

---

## 二、界面规划

### 2.1 三档，而不是二十个开关

日常只有一个决策：**我今天想多清静**。所以做成档位，模块开关只用来做个别覆盖。

| 档 | 名字 | 一句话 | 看到什么 |
| --- | --- | --- | --- |
| `off` | 原样 | 扩展在但不生效 | 抖音原界面 |
| `lite` | 轻简 **（默认）** | **噪声清零，结构不动** | 侧栏只留主入口；顶栏只留搜索与头像；页脚/下载/商品卡/推广卡消失 |
| `theater` | 影院 | **让画面说话** | 侧栏收成 12px 热区抽屉；顶栏一条；播放器铺满；浮层 2 秒自动隐退 |
| `zen` | 极简 | **只剩画面** | 导航、顶栏、互动栏、控制条全部退场；只留 2px 进度线；鼠标移动才浮出 |

档位是**预设状态**，存进 `storage.local` 的 `mode`；每个模块另有 `overrides`，popup 改了覆盖项就记成 `mode: custom`。

```
off ──lite──theater──zen        Alt+Shift+Z 循环；Alt+Shift+D 全局开关
```

### 2.2 页面分区与处理规则

> 锚点一栏是**实测**（2026-11-30，Firefox + 未登录态）与社区实测的交集；哈希类名一律不写进规则。

| 区 | 锚点 | lite | theater | zen | 手段 |
| --- | --- | --- | --- | --- | --- |
| **A 左侧导航** 160px | `#douyin-navigation`；导航项按 **href + 文案** 识别 | 隐下载卡、备案页脚、推广行；主入口全留 | 收成抽屉：`fixed` + `translateX(-100%)`，左缘 12px 热区 hover 滑出 | 整条隐藏，无热区（`Alt+Shift+Z` 唤出） | CSS + 一个 JS 热区元素 |
| **B 顶栏** 56px | 页面唯一 `header`；内部 `[data-e2e=searchbar-input / searchbar-button / notice-entry / im-entry / something-button / user-info-living]` | 只留搜索 + 头像，隐「下载」「创作」「消息角标」 | 同 lite，间距收紧 | 整条隐退，顶部 8px 热区唤出 | 只藏内部元素，**header 保留 56px 高度** |
| **C 播放器** | `.slider-video`、`[class*=basePlayerContainer]`、`xgplayer` | 原样 | 铺满 `100vw - 68px`（给原生上下箭头留位），`left: -navWidth` 补偿 | 同 theater | CSS 变量在运行时写入 |
| **D 右侧互动栏** | `[data-e2e=video-player-digg / feed-comment-icon / video-player-collect / video-player-share / video-play-more]`；「听抖音」挂 `data-dyj-wrap="music"` | 全留 | 留点赞/评论/收藏/分享；隐「更多」「听抖音」「共 N 人推荐」 | 整条 opacity 隐退，hover 浮出 | JS 逐项打属性，**不上溯父级** |
| **E 左下信息** | `.video-info-detail`、`[data-e2e=video-desc]`、`[data-e2e*=product / shop / goods]`、`[class*=recommend-tag]`、`.account` | 隐商品卡/购物卡/AI 按钮/游戏推广卡/推广标签 | 默认隐，hover 浮出；标题截 2 行 | 全隐 | 静态 CSS + `data-dyj-ai` 几何标记 |
| **F 底部控制条** | `.xgplayer-controls`、`.douyin-player-controls`、`[class*=xgplayer-progress]` | 原样 | 2 秒无操作隐退（原生 5–8 秒） | 隐，只留自绘 2px 线 | CSS + `html.dyj-ui-on` |
| **G 评论区** | `[data-e2e=comment-list]`、`[class*=comment-panel]`、`[role=tablist]` 顶部条 | 顶部 AI / 相关推荐 / 热点 / 大家都在搜 收起，评论与输入框不动 | 默认不自动展开 | 同左，且面板打开时**取消铺满** | JS 打 tab 标记 |
| **H 页脚 / 浮层 / 登录** | 页脚备案块；「手机随时看更方便 / 下载 APP」浮卡；左下「游戏 XX」卡；`[data-e2e=feed-live]` 小尺寸容器 | 页脚、下载卡、游戏卡隐藏 | 同 lite，另隐直播预览小窗 | 同 theater | CSS；小窗用 `opacity` 而非 `display`（容器会被复用放大） |
| **I 直播站** `live.douyin.com` | `living-container`、`rooom-info-bar-anchor`（官方 typo）、`GiftTrayPlugin` / `GiftEffectPlugin`、`exhibition-banner`、`page-footer` | 首页隐页脚与下载引导；直播间隐礼物栏、榜单、展示横幅 | 同 lite + 控制条 2 秒隐退 | 同 theater，但**直播控制条不自动隐退** | CSS + 少量 JS |

### 2.3 一屏示意（theater 档）

```
┌──┬──────────────────────────────────────────────┬──────────┐
│  │ [搜索……………………………………]        ◔头像        │          │
│▌ ├──────────────────────────────────────────────┤  评论面板 │
│▌ │                                              │  （手动开）│
│▌ │                                              │          │
│▌ │                 画面 100vw-68px               │          │
│▌ │                                              │          │
│▌ │                                    ﹀ 切换箭头 │          │
│▌ │ ▁▁▁▂▂▂▃▃▃▄▄▄▅▅▅▆▆▆▇▇▇  2px 进度线            │          │
│  └──────────────────────────────────────────────┘          │
└──┴──────────────────────────────────────────────────────────┘
 ↑12px 热区：悬停滑出导航
```

### 2.4 视觉规则

- **不新增任何装饰**。自绘元素只有进度线；抽屉的背景、圆角、阴影是必要成本，不扩散。
- 结构性隐藏用 `display: none`（让布局真正塌陷）；浮层隐退用 `opacity + pointer-events`（不重排、不闪）。
- 过渡只作用 `opacity`，160–180ms；不要给 `display` 加 transition。
- 抽屉 `z-index: 100`。**不能上到 2147483647** —— 会盖住抖音自己的设置面板与弹窗，表现为「点了没反应」。
- 深色不变：抖音本身是深色，我们只做减法，不引入浅色主题。

### 2.5 交互与键位

| 键 | 作用 |
| --- | --- |
| `Alt+Shift+D` | 全局开 / 关 |
| `Alt+Shift+Z` | 循环 off → lite → theater → zen |
| `Alt+Shift+S` | 立刻显示 / 收起浮层（调试用） |

**不接管鼠标与键盘**：zen 档只是视觉，空白处单击仍按抖音原生行为（播放/暂停、双击点赞）。接管手势是冲突之源，收益也低。

### 2.6 popup

```
┌────────────────────────────┐
│ 抖音精简            www ✓  │
│ [ 原样 | 轻简 | 影院 | 极简 ]│  ← 分段控件，点即生效
├────────────────────────────┤
│ 布局  侧栏 [抽屉▾]  顶栏 [✓]│
│ 播放  浮层隐退 [✓] 进度线 [✓]│
│ 元素  互动栏 [✓] 评论顶部 [✓]│
│ 直播  礼物栏 [✓] 页脚 [✓]   │
├────────────────────────────┤
│ 重置            快捷键说明 │
└────────────────────────────┘
```

popup 里不放重逻辑：只读写 `storage` 与发消息。

---

## 三、技术架构

### 3.1 清单与权限

```json
"permissions": ["storage"],
"content_scripts": [{
  "matches": ["*://www.douyin.com/*", "*://live.douyin.com/*"],
  "css": ["content.css"],
  "js": ["settings.js", "rules.js", "main.js"],
  "run_at": "document_start"
}]
```

MV2，不要 `<all_urls>`，不碰 `webRequest` / `proxy` / `cookies` —— 这是让 AMO 审得最快的写法，也符合规范里「能给窄的就别给宽」。

### 3.2 文件分工

```
src/
  manifest.json
  content.css     全部视觉规则，静态、进包即生效
  settings.js     默认值 + 归一化（纯函数）★
  rules.js        语义匹配：导航项、互动栏项、推广文案（纯函数 + 少量 DOM 读取）★
  main.js         启动、路由切换、观察器、浮层计时、进度线
  popup.html/js/css
test/
  static.test.mjs / rules.test.mjs（纯函数）/ live.test.mjs（真 Firefox）
```

★ 是「不碰 `browser.*`、输入输出都是值」的那两个文件 —— 逻辑 bug 的主要防线，Node 里毫秒级跑。

### 3.3 数据流

```
storage.local ──normalize──▶ state ──apply──▶ <html> 上的类与属性 ──静态 CSS──▶ 界面
popup ──runtime.sendMessage──┘                        ▲
                          storage.onChanged ──────────┘
```

**运行时唯一写样式的方式是切 `html` 上的类**（`dyj-mode-theater`、`dyj-h-topbar` …），以及给个别元素打 `data-dyj-*` 标记。不在 JS 里拼 `style.cssText`。

### 3.4 纯函数边界

| 函数 | 作用 | 测什么 |
| --- | --- | --- |
| `normalizeSettings(input)` | 合并默认值、校验 mode、剪掉未知键 | 脏数据不崩、未知 mode 落回 off |
| `nextMode(mode)` | 档位循环 | 四档闭环 |
| `matchNavItem({text, href})` | 识别导航项属于哪个入口 | 精选/推荐/关注/朋友/我的/直播/放映厅/短剧/小游戏/AI抖音/下载卡/备案 |
| `planNavHide(items, keep)` | 算出该隐的 item | 空数组 → 不动；全认不出 → 不动 |
| `isPromoText(text)` | 推广文案判定 | 游戏、下载 APP、手机随时看 |
| `shortcutLabel()` | 平台化显示键位 | macOS / Windows |

### 3.5 启动自检

启动时探测五个锚点：`#douyin-navigation`、`header`、播放器、评论区、直播容器。
**缺一个就停用对应模块**，console 打一行 `[douyin-mini] skip: nav anchor missing`。
这条是「认不出就不动」的落地：改版后最坏结果是扩展无效，不是页面崩坏。

---

## 四、选择器策略（最核心的工程约束）

**优先级**：`id` > `data-e2e` > 语义文案 / `href` > 结构位置 > 稳定类名片段 > ~~哈希类名~~（禁止）。

规则写成候选数组，首个命中即用：

```js
const NAV_ITEMS = {
  jingxuan: { text: ['精选'], href: /\/jingxuan/ },
  recommend:{ text: ['推荐'], href: /recommend=1/ },
  follow:   { text: ['关注'], href: /\/follow/ },
  friend:   { text: ['朋友'], href: /\/friend/ },
  mine:     { text: ['我的'], href: /\/user\/self/ },
  live:     { text: ['直播'], href: /live\.douyin\.com/ },
  ai:       { text: ['AI抖音'], href: /\/aisearch/ }
};
```

**实测依据（2026-11-30）**：导航项 `class="RZuwF26I AbEFhGHq ALink-a"` —— 已哈希，社区脚本依赖的 `tab-*` 语义类名**在当前版本不存在**。所以本扩展只用 `href` + 文案，不跟类名走。

其余锚点同理：顶栏靠 `data-e2e`，互动栏靠 `data-e2e`，直播靠 `living-container` / `rooom-info-bar-anchor`，商品卡靠 `data-e2e*=product|shop|goods` 的模糊匹配。

---

## 五、性能约束（硬性）

1. **视觉改动 100% 在 `content.css`**，运行时只切类。
2. 观察器 ≤ 3 个，且 scope 限定（`#douyin-navigation`、`header`、播放卡片），**不观察整页 subtree**。
3. 浮层显隐：`pointermove` 节流 100ms + 一个 2 秒定时器；不用 `rAF` 常驻。
4. 进度线：`rAF` 逐帧读 `currentTime`，`document.hidden` 时停；直播 / 无 `duration` 直接隐藏。
5. **不删节点、不改列表结构** —— 抖音的滚动吸附和虚拟列表一旦被破坏，表现就是「刷视频卡」。
6. 换片用媒体事件（`loadedmetadata` / `playing` / `emptied`）+ 2 秒一次只比对 `<video>` 引用的看门狗，**不轮询列表选择器**。

---

## 六、风险与降级

| 风险 | 表现 | 对策 |
| --- | --- | --- |
| 抖音改版 | 规则失效 | 候选数组 + 启动自检 + 认不出就不动 |
| `aside` 整类隐藏 | 私信抽屉一起消失，点消息没反应 | 只动 `#douyin-navigation`，绝不写 `aside` |
| 隐藏 header 后上移 | 播放卡片 `overflow:hidden` 把画面裁掉 | header 只藏内部元素，保留 56px 高度 |
| 铺满 + 评论面板 | 面板被算到视口外，表现为「打不开评论」 | 面板打开时取消铺满 |
| 竖屏视频 `object-fit: cover` | 画面被裁成横屏、主体切掉 | 禁止使用；容器撑满，画面按比例居中 |
| 互动栏 `:has()` 上溯 | 收藏/更多/听抖音同级，上溯会整条栏消失 | 只给目标项自己打标记 |
| 直播小窗容器被复用放大 | 隐藏后直播间画面也没了 | 小窗用 `opacity`，几何检测变大即恢复 |
| 与油猴脚本共存 | 两边抢 DOM | 只加 `dyj-` 前缀的类/属性，不删节点 |
| 过度 z-index | 盖住抖音设置面板，点不到 | 抽屉 100，进度线 1000 级别以内 |

---

## 七、测试与验收

| 层 | 内容 | 判据 |
| --- | --- | --- |
| 静态 | 清单必填、引用文件、语法、占位符 | `node test/static.test.mjs` 全绿 |
| 纯函数 | 导航识别 20 例、推广文案 15 例、档位循环、设置归一化、脏数据 | `node test/rules.test.mjs` 全绿，< 0.5s |
| 真浏览器 | 一次性 profile 装 `src/`，打开两个站点，断言 `html` 上的类、nav 的 `display`、header 子项数 | `node test/live.test.mjs` 全绿 |
| 手测（登录态） | 推荐流 / 视频详情 / 关注 / 主页 / 搜索 / 直播首页 / 直播间 | 清单逐项打勾，记进 `DETAIL.md` |

**live 测试的两条铁律**（规范里踩过）：不要断言「应该失败」；超时给够（45s 起）。

---

## 八、里程碑

| 版本 | 内容 | 可验证范围 |
| --- | --- | --- |
| v0.1 | 骨架 + 三档 CSS + popup | 精选页、直播站（不登录也能验） |
| v0.5 | 浮层隐退 + 进度线 + 自检 + 纯函数测试 | 未登录全部页面 |
| v1.0 | 登录态复核推荐页/详情页 + live 测试 + 打包 | 全站 |

---

## 九、已定（2026-11-30 拍板）

| 问题 | 结论 |
| --- | --- |
| slug | 定死 `douyin-mini`，不再改 |
| zen 档藏鼠标指针 | 不藏。只做视觉，手势全部留给抖音原生 |
| 详情页评论面板 | 默认收起（`cmFold`），只在 `/video/` 页、只在找到明确关闭按钮时点一次 |
| 关键词屏蔽 | 不做。与「界面」正交，且会让每次改版都更难过 |

**落地状态**：v0.1.0 已实现三档、导航/顶栏/互动栏/浮层/进度线/评论顶部、直播站净化、popup、快捷键；
三层测试齐（静态 36 / 纯函数 65 / 真机 29），登录态弹层播放器已实测：
铺满 1298/1366、进度线逐帧递增、浮层 2 秒收起。
