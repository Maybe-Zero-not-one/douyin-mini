/**
 * 抖音精简 —— 背景脚本。
 *
 * 这是模板骨架，跑起来什么都不做。从下面几件事里挑你需要的：
 *   - 持久化设置：await browser.storage.local.get/set
 *   - 拦请求：    browser.webRequest.onBeforeRequest.addListener(...)
 *   - 改代理：    browser.proxy.onRequest.addListener(...)  ← 只能按请求决定，没法按站点全局切
 *   - 工具栏弹窗：manifest 里加 "browser_action": { "default_popup": "popup.html" }
 *
 * 调试：about:debugging → 本临时附加组件 → 选 src/manifest.json
 * 日志看 about:debugging → 检查 → 控制台。
 */

const LOG = '[douyin-mini]';

browser.runtime.onInstalled.addListener(({ reason }) => {
  console.log(LOG, 'installed:', reason);
});

browser.runtime.onStartup?.addListener(() => {
  console.log(LOG, 'startup');
});
