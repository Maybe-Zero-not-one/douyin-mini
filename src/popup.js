/**
 * 工具栏弹窗：只做三件事 —— 读设置、画设置、把改动告诉当前页。
 * 不放任何 DOM 逻辑；页面那边收不到消息（不在抖音、脚本未注入）就直接写 storage，
 * 下次打开抖音时生效。
 *
 * 0.1.5 起所有"减法"都在这张表里（S.SWITCHES），分组渲染，逐项能关。
 */
(function () {
  'use strict';

  var S = window.DYJSettings;
  var state = S.normalizeSettings(null);

  var modesEl = document.getElementById('modes');
  var statusEl = document.getElementById('status');
  var navEl = document.getElementById('nav');
  var modeTip = document.getElementById('modeTip');

  var MODE_BUTTONS = [
    ['off', '原样'],
    ['lite', '轻简'],
    ['theater', '影院'],
    ['zen', '极简']
  ];

  /** 每个开关归到哪一组（决定长在哪个小标题下面）。 */
  var GROUP_OF = {
    topbar: 'gUi', searchRight: 'gUi', rail: 'gUi', overlay: 'gUi', progress: 'gUi',
    cmtop: 'gComment', cmhead: 'gComment', cmFold: 'gComment',
    live: 'gLive', liveGift: 'gLive', liveBanner: 'gLive', liveRank: 'gLive', liveClean: 'gLive', liveFill: 'gLive',
    promo: 'gMisc', shortcut: 'gMisc'
  };

  var inputs = {};

  function setStatus(text, cls) {
    statusEl.textContent = text;
    statusEl.className = 'status' + (cls ? ' ' + cls : '');
  }

  function buildSwitches() {
    S.SWITCHES.forEach(function (sw) {
      var host = document.getElementById(GROUP_OF[sw.key] || 'gMisc');
      if (!host) return;

      var row = document.createElement('label');
      row.className = 'row' + (sw.key.indexOf('live') === 0 && sw.key !== 'live' ? ' sub' : '');
      row.title = sw.hint || '';

      var name = document.createElement('span');
      name.textContent = sw.label;

      var box = document.createElement('input');
      box.type = 'checkbox';
      box.dataset.flag = sw.key;
      box.addEventListener('change', function () {
        var patch = {};
        patch[sw.key] = box.checked;
        send(patch);
      });

      row.appendChild(name);
      row.appendChild(box);
      host.appendChild(row);
      inputs[sw.key] = box;
    });
  }

  function render() {
    modesEl.textContent = '';
    MODE_BUTTONS.forEach(function (pair) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = pair[1];
      b.dataset.mode = pair[0];
      if (state.mode === pair[0]) b.classList.add('active');
      b.addEventListener('click', function () { send({ mode: pair[0] }); });
      modesEl.appendChild(b);
    });

    Object.keys(inputs).forEach(function (k) { inputs[k].checked = !!state[k]; });
    navEl.value = state.nav;

    // 直播总开关关掉时，下面几项变灰（仍然保留，方便下一档预设直接开）
    var liveOff = !state.live;
    ['liveGift', 'liveBanner', 'liveRank', 'liveRec', 'liveClean'].forEach(function (k) {
      var el = inputs[k];
      if (!el) return;
      el.disabled = liveOff;
      el.parentElement.classList.toggle('disabled', liveOff);
    });

    var custom = S.isCustom(state) && state.mode !== 'off';
    statusEl.classList.toggle('custom', custom);
    modeTip.textContent = custom
      ? '当前是「自定义」：与所选档位的预设不同'
      : '档位是一套预设；下面任何一项改动都会记成「自定义」。';
  }

  function activeTab() {
    return browser.tabs.query({ active: true, currentWindow: true })
      .then(function (tabs) { return tabs && tabs[0]; })
      .catch(function () { return null; });
  }

  function send(patch) {
    var next = S.normalizeSettings(Object.assign({}, state, patch));
    if (Object.prototype.hasOwnProperty.call(patch, 'mode')) next = S.applyPreset(next, patch.mode);
    state = next;
    render();

    activeTab().then(function (tab) {
      if (!tab || tab.id == null) return writeStorage(next);
      return browser.tabs.sendMessage(tab.id, { type: 'dyj:change', patch: patch })
        .then(function (res) {
          if (!res || !res.ok) writeStorage(next);
        })
        .catch(function () { writeStorage(next); });
    });
  }

  function writeStorage(next) {
    return browser.storage.local.set({ settings: next }).catch(function () { /* ignore */ });
  }

  function refreshStatus() {
    return activeTab().then(function (tab) {
      if (!tab || tab.id == null) { setStatus('没有活动标签', 'off'); return; }
      return browser.tabs.sendMessage(tab.id, { type: 'dyj:status' })
        .then(function (st) {
          if (!st || !st.ok) { setStatus('当前页未生效', 'off'); return; }
          state = S.normalizeSettings(st.state);
          render();
          setStatus(st.live ? '直播站 · 已生效' : '已生效', 'on');
        })
        .catch(function () { setStatus('当前页未生效', 'off'); });
    });
  }

  var navGroup = document.getElementById('navGroup');
  var navList = document.getElementById('navList');

  function renderNav(items, keep) {
    navList.textContent = '';
    if (!items || !items.length) { navGroup.hidden = true; return; }
    navGroup.hidden = false;
    var selected = Array.isArray(keep) ? keep : [];
    items.forEach(function (it) {
      var label = document.createElement('label');
      label.className = 'chip';
      label.dataset.key = it.key;
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = selected.indexOf(it.key) >= 0;
      cb.addEventListener('change', function () {
        var next = [];
        Array.prototype.forEach.call(navList.querySelectorAll('input[type="checkbox"]'), function (box) {
          if (box.checked) next.push(box.parentElement.dataset.key);
        });
        send({ navKeep: next });
      });
      label.appendChild(cb);
      label.appendChild(document.createTextNode(it.label));
      navList.appendChild(label);
    });
  }

  function loadNav() {
    return activeTab().then(function (tab) {
      if (!tab || tab.id == null) { navGroup.hidden = true; return; }
      return browser.tabs.sendMessage(tab.id, { type: 'dyj:nav' })
        .then(function (res) {
          if (res && res.ok) renderNav(res.items, res.keep);
          else navGroup.hidden = true;
        })
        .catch(function () { navGroup.hidden = true; });
    });
  }

  navEl.addEventListener('change', function () { send({ nav: navEl.value }); });

  document.getElementById('reset').addEventListener('click', function () {
    state = S.normalizeSettings(S.DEFAULTS);
    render();
    activeTab().then(function (tab) {
      if (tab && tab.id != null) {
        browser.tabs.sendMessage(tab.id, { type: 'dyj:change', patch: state }).catch(function () { writeStorage(state); });
      } else {
        writeStorage(state);
      }
    });
  });

  buildSwitches();

  browser.storage.local.get('settings').then(function (res) {
    state = S.normalizeSettings(res && res.settings);
    render();
    refreshStatus();
    loadNav();
  }).catch(function () {
    render();
    setStatus('读取设置失败', 'off');
    loadNav();
  });

  browser.storage.onChanged.addListener(function (changes, area) {
    if (area !== 'local' || !changes.settings) return;
    var incoming = S.normalizeSettings(changes.settings.newValue);
    if (JSON.stringify(incoming) === JSON.stringify(state)) return;
    state = incoming;
    render();
  });
})();
