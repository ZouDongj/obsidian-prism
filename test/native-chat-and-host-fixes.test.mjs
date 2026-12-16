import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = import.meta.dirname;
const ROOT = path.join(__dirname, '..');

const cdp = require(path.join(ROOT, 'cdp.js'));
const dockStore = require(path.join(ROOT, 'vendor', 'prism-dock', 'dock-store.js'));
require(path.join(ROOT, 'vendor', 'prism-dock', 'dock-i18n-cjk.js'));
require(path.join(ROOT, 'vendor', 'prism-dock', 'dock-i18n-latin.js'));
const dockPacks = globalThis.__agPrismDockI18n.packs;
const streamMod = require(path.join(ROOT, 'stream-choreography.js'));
const CANONICAL_9_LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr'];

test('nativeChatRender / nativeChatExtras / sidebarHoverPeek 9-locale Prism Dock i18n, schema, and store normalization', () => {
  assert.equal(cdp.DEFAULT_CONFIG.nativeChatRender, 'on');
  assert.equal(cdp.DEFAULT_CONFIG.nativeChatExtras, 'off');
  assert.equal(cdp.DEFAULT_CONFIG.sidebarHoverPeek, 'on');
  assert.equal(cdp.validateConfigEntry('nativeChatRender', 'on'), true);
  assert.equal(cdp.validateConfigEntry('nativeChatExtras', 'on'), true);
  assert.equal(cdp.validateConfigEntry('sidebarHoverPeek', 'off'), true);
  assert.equal(cdp.reconcileConfigAliases({ nativeChatRender: false }).nativeChatRender, 'off');
  assert.equal(cdp.reconcileConfigAliases({ nativeChatExtras: true }).nativeChatExtras, 'on');
  assert.equal(cdp.reconcileConfigAliases({ sidebarHoverPeek: false }).sidebarHoverPeek, 'off');

  assert.equal(dockStore.DEFAULT_CONFIG.nativeChatRender, 'on');
  assert.equal(dockStore.DEFAULT_CONFIG.nativeChatExtras, 'off');
  assert.equal(dockStore.DEFAULT_CONFIG.sidebarHoverPeek, 'on');
  assert.equal(dockStore.normCfgVal('nativeChatRender', false), 'off');
  assert.equal(dockStore.normCfgVal('nativeChatExtras', true), 'on');
  assert.equal(dockStore.normCfgVal('sidebarHoverPeek', false), 'off');

  for (const loc of CANONICAL_9_LOCALES) {
    const dict = dockPacks[loc];
    assert.ok(dict, `Missing Dock i18n pack for ${loc}`);
    for (const k of [
      'wsNativeChatRender',
      'wsNativeChatRenderDesc',
      'wsNativeChatExtras',
      'wsNativeChatExtrasDesc',
      'wsSidebarHoverPeek',
      'wsSidebarHoverPeekDesc',
    ]) {
      assert.ok(typeof dict[k] === 'string' && dict[k].trim().length > 0, `Missing ${k} for ${loc}`);
      if (loc !== 'zh-CN' && loc !== 'zh-TW' && loc !== 'ja') {
        assert.equal(/[\u4E00-\u9FFF]/.test(dict[k]), false, `Non-CJK locale ${loc} must have 0 Han chars in ${k}`);
      }
    }
  }
});

test('CSS official restorations (spinner, queued card, stop button, overview panel), nativeChat gates, and palette="host" fixes', () => {
  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  assert.equal(css.includes(':has('), false, 'style.css must have 0 :has() selectors');
  assert.equal(/[^\x00-\x7F]/.test(css), false, 'style.css must be strictly ASCII-only');
  let depth = 0;
  for (const ch of css) {
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    assert.ok(depth >= 0, 'style.css has unmatched closing brace');
  }
  assert.equal(depth, 0, 'style.css braces must be balanced');

  // Official chat render gates (including v1.0.9 light-mode inline code & pre)
  assert.ok(css.includes('&[data-ag-cs-native-chat="off"] :is([data-testid="user-message-bubble"],.agy-user-bubble)'));
  assert.ok(css.includes('&[data-ag-cs-native-chat="off"] :is([data-testid="entity-pill"],.inline-pill)'));
  assert.ok(css.includes('& [data-testid="artifact-view"] :not(pre)>code,&[data-ag-cs-native-chat="off"] :is([data-testid="planner-response-text"],[data-testid="agent-response"]) :not(pre)>code'));
  assert.ok(css.includes('&:not([data-ag-cs-native-chat-extras="on"]) [data-testid="artifact-card"]'));

  // Official spinner, queued card, stop button, overview panel restorations (preserving v1.0.9 [data-ag-cs-top-card="1"])
  assert.equal(css.includes('html[data-ag-cs-style] [data-testid="status-loading-spinner"]{'), false);
  assert.equal(css.includes('& [data-testid="input-cancel-button"]{'), false);
  assert.equal(css.includes('& [data-testid="queued-messages-card"]{'), false);
  assert.equal(css.includes('& [data-testid="overview-panel"]{'), false);
  assert.ok(css.includes('& [data-ag-cs-top-card="1"],& :is([data-testid="interaction-takeover-card"],.agy-takeover-frame)'));

  // palette="host" fixes (host-matched --_k0/--_k1/--_k2 + host exclusions on native dialog cards/selects/toggles)
  assert.ok(css.includes('--_k0:var(--card,#141418);--_k1:var(--ag-cs-tonal-0);--_k2:var(--ag-cs-tonal-3);'));
  assert.ok(css.includes('&:not([data-ag-cs-palette="host"]) .agy-select-trigger'));
  assert.ok(css.includes('&:not([data-ag-cs-palette="host"]) [data-slot="toggle-group"]'));
  assert.ok(css.includes('&:not([data-ag-cs-palette="host"]) .proceed-button'));

  // Official stream-choreography keeps overview-panel untouched
  const scSrc = fs.readFileSync(path.join(ROOT, 'stream-choreography.js'), 'utf8');
  assert.ok(scSrc.includes("data-ag-cs-native-chat-extras') !== 'on'"));
  assert.equal(scSrc.includes("setAttrIfChanged(p, 'data-ag-cs-overview-shell', '1')"), false);
  assert.ok(typeof streamMod.createStreamChoreographyController === 'function');
});

test('Prism Dock Appearance layout & Antigravity v2.40.0 text-box/overflow-y vertical clipping fixes', () => {
  const appJs = fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-tab-appearance.js'), 'utf8');
  assert.ok(appJs.includes("M(x,'div',{class:'dock-font-row'},[ip,bt])"), 'custom font input row must use .dock-font-row');

  const dockCss = fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-components.css'), 'utf8');
  assert.ok(dockCss.includes('[data-seg-count="4"]:not(.is-compact) { grid-template-columns: repeat(auto-fit, minmax(64px, 1fr)); }'));
  assert.ok(dockCss.includes('.dock-font-row { display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; }'));
  assert.ok(dockCss.includes('.dock-font-row > .prism-input, .dock-font-row > .prism-input.is-full { flex: 1 1 0; width: auto; min-width: 0; }'));
  assert.ok(dockCss.includes('.dock-font-row > button { flex-shrink: 0; height: 32px; }'));
  assert.ok(dockCss.includes('.ws-subparams:not([data-collapsed="1"]) > .ws-subparams-inner{margin:-3px;padding:3px}'));

  const sliderSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'effort-slider', 'upstream-client.js'), 'utf8');
  const sliderMatch = sliderSrc.match(/var SLIDER_CSS = ("(?:\\.|[^"\\])*");/);
  assert.ok(sliderMatch, 'SLIDER_CSS literal must exist');
  const sliderCss = JSON.parse(sliderMatch[1]);
  assert.ok(
    sliderCss.includes(
      "[data-testid='model-selector-panel'] [role='menuitem']>:is(div,span):not(.shrink-0):not(.rounded-full):not([data-ces-has-icon='1']),[data-testid='model-selector-panel'] [role='menuitem'] [data-testid='model-selector-effort-group']{min-width:0;overflow:hidden;overflow-x:clip;overflow-y:visible;text-overflow:ellipsis;text-box:normal!important;margin-block:0!important}"
    ),
    'model-selector-panel menuitem labels must prevent v2.40.0 vertical text-box clipping'
  );
  assert.ok(
    sliderCss.includes(
      '.ces-ag-effort-title{display:inline-flex;align-items:center;gap:6px;min-width:0;overflow:hidden;overflow-x:clip;overflow-y:visible;text-overflow:ellipsis;white-space:nowrap;text-box:normal!important;margin-block:0!important;color:inherit;font-weight:500;opacity:.9}'
    ),
    '.ces-ag-effort-title must prevent v2.40.0 vertical text-box clipping'
  );

  const styleCss = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  assert.ok(
    styleCss.includes(
      '& [data-testid="model-selector-trigger"]>span:not([data-testid="model-selector-icon"]):not(.ag-pp-mini-keycap){flex:0 1 auto !important;max-width:100% !important;min-width:0 !important;overflow:hidden !important;text-overflow:ellipsis !important;white-space:nowrap!important;overflow-x:clip!important;overflow-y:visible!important;text-box:normal!important;margin-block:0!important;'
    ),
    'model-selector-trigger label must prevent v2.40.0 vertical text-box clipping'
  );
  assert.ok(
    styleCss.includes(
      '& [data-testid="permissions-selector-trigger"]>span{max-width:128px;color:inherit!important;overflow:hidden;overflow-x:clip;overflow-y:visible;text-box:normal!important;margin-block:0!important;white-space:nowrap;'
    ),
    'permissions-selector-trigger label must prevent v2.40.0 vertical text-box clipping'
  );
});

test('#419 scroll-to-top guard in host-workbench-enhancer & #432 WebGL2 canvas pool + isContextLost in orch-crystal-panel', () => {
  // 1) #419: scroll-to-top button (.agy-scroll-bottom.top-4 / "Scroll to top") must NOT trigger fast scroll-to-bottom glide
  const enhancerMod = require(path.join(ROOT, 'host-workbench-enhancer.js'));
  const winLs = new Map();
  let rafCount = 0;
  const makeBtn = (attrs = {}, cls = '') => {
    const a = new Map(Object.entries(attrs));
    const clsSet = new Set(cls.split(/\s+/).filter(Boolean));
    return {
      nodeType: 1,
      tagName: 'BUTTON',
      className: cls,
      style: {},
      isConnected: true,
      parentElement: null,
      children: [],
      classList: { contains: (c) => clsSet.has(c) },
      getAttribute: (k) => a.get(k) ?? null,
      hasAttribute: (k) => a.has(k),
      setAttribute: (k, v) => a.set(k, String(v)),
      removeAttribute: (k) => a.delete(k),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    };
  };
  const topBtn = makeBtn({ 'aria-label': 'Scroll to top' }, 'agy-scroll-bottom top-4');
  const bottomBtn = makeBtn({ 'aria-label': 'Scroll to bottom' }, 'agy-scroll-bottom bottom-4');
  const viewport = {
    nodeType: 1,
    tagName: 'DIV',
    isConnected: true,
    scrollTop: 400,
    scrollHeight: 1600,
    clientHeight: 400,
    parentElement: null,
    children: [topBtn, bottomBtn],
    getAttribute: (k) => (k === 'data-testid' ? 'autoscroll-viewport' : null),
    hasAttribute: (k) => k === 'data-testid',
    matches: (s) => s.includes('autoscroll-viewport'),
    closest(s) { return s.includes('autoscroll-viewport') ? this : null; },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const body = { nodeType: 1, isConnected: true, children: [viewport], querySelector: () => null, querySelectorAll: () => [] };
  const html = { nodeType: 1, style: {}, isConnected: true, getAttribute: () => null, hasAttribute: () => false };
  viewport.parentElement = body;
  for (const btn of [topBtn, bottomBtn]) {
    btn.parentElement = viewport;
    btn.matches = (s) => s.includes('agy-scroll-bottom');
    btn.closest = (s) => (s.includes('agy-scroll-bottom') ? btn : null);
  }
  const mockWin = {
    requestAnimationFrame: () => { rafCount += 1; return rafCount; },
    cancelAnimationFrame() {},
    addEventListener: (k, fn) => { if (!winLs.has(k)) winLs.set(k, new Set()); winLs.get(k).add(fn); },
    removeEventListener: (k, fn) => winLs.get(k)?.delete(fn),
    performance: { now: () => 100 },
  };
  const mockDoc = {
    documentElement: html,
    body,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const ctl = enhancerMod.createHostEnhancerController({
    doc: mockDoc,
    win: mockWin,
    getConfig: () => ({ scrollBottomMotion: 'smooth' }),
    isDestroyed: () => false,
    runGuardedMut: (fn) => fn(),
  });
  try {
    let topPrevented = false;
    for (const fn of winLs.get('click') || []) {
      fn({ target: topBtn, preventDefault: () => { topPrevented = true; }, stopImmediatePropagation: () => {} });
    }
    assert.equal(topPrevented, false, 'Scroll-to-top button must NOT be intercepted');
    assert.equal(ctl.getDebugState().scrollGlideCount, 0, 'Scroll-to-top button must NOT start scroll-to-bottom glide');

    let botPrevented = false;
    for (const fn of winLs.get('click') || []) {
      fn({ target: bottomBtn, preventDefault: () => { botPrevented = true; }, stopImmediatePropagation: () => {} });
    }
    assert.equal(botPrevented, true, 'Scroll-to-bottom button must still be intercepted for smooth glide');
    assert.equal(ctl.getDebugState().scrollGlideCount, 1);
  } finally {
    ctl.destroy();
  }

  // 2) #432: orch-crystal-panel reuses pooled canvas/instance across park -> reopen, and disposes on isContextLost()
  const panelMod = require(path.join(ROOT, 'src', 'runtime', 'orch-crystal-panel.js'));
  const prevDoc = globalThis.document;
  let lost = false, disposeCount = 0, mountCount = 0;
  const createdCanvases = [];
  const makeNode = (tag) => {
    const attrs = new Map();
    const cls = new Set();
    const n = {
      tagName: tag.toUpperCase(),
      isConnected: true,
      parentElement: null,
      children: [],
      style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      hasAttribute: (k) => attrs.has(k),
      removeAttribute: (k) => attrs.delete(k),
      appendChild(c) { c.parentElement = n; c.isConnected = true; n.children.push(c); return c; },
      insertBefore(c, r) { c.parentElement = n; c.isConnected = true; const i = n.children.indexOf(r); i >= 0 ? n.children.splice(i, 0, c) : n.children.push(c); return c; },
      remove() { const p = n.parentElement; if (p) { const i = p.children.indexOf(n); if (i >= 0) p.children.splice(i, 1); } n.parentElement = null; n.isConnected = false; },
      querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (cur) => {
          for (const ch of cur.children || []) {
            if (
              (sel.includes('model-selector-panel') && ch.getAttribute('data-testid') === 'model-selector-panel') ||
              (sel.includes('orchestrator-effort-bar') && ch.getAttribute('data-testid') === 'orchestrator-effort-bar') ||
              (sel.includes('ag-cs-orch-track') && ch.classList.contains('ag-cs-orch-track')) ||
              (sel.includes('data-orch-crystal-canvas') && ch.tagName === 'CANVAS' && ch.getAttribute('data-orch-crystal-canvas') === 'true') ||
              (sel.includes('ces-ag-section') && ch.classList.contains('ces-ag-section'))
            ) out.push(ch);
            walk(ch);
          }
        };
        walk(n);
        return out;
      },
    };
    if (tag === 'canvas') createdCanvases.push(n);
    return n;
  };
  const rootEl = makeNode('html');
  const bodyEl = makeNode('body');
  const panelEl = makeNode('div');
  panelEl.setAttribute('data-testid', 'model-selector-panel');
  bodyEl.appendChild(panelEl);
  globalThis.document = {
    documentElement: rootEl,
    body: bodyEl,
    hidden: false,
    createElement: (t) => makeNode(t),
    querySelector: (s) => bodyEl.querySelector(s),
    querySelectorAll: (s) => bodyEl.querySelectorAll(s),
  };
  const panelCtl = panelMod.createOrchCrystalPanelController({
    crystalPrismCore: {
      mountCrystalPrismBar: () => {
        mountCount += 1;
        lost = false;
        return {
          step: () => true,
          isIdle: () => true,
          isContextLost: () => lost,
          setPointerClient() {},
          setReduceMotion() {},
          wake() {},
          dispose: () => { disposeCount += 1; },
        };
      },
    },
    isDestroyed: () => false,
    isZh: () => false,
    isDarkTheme: () => true,
    motionReduced: () => false,
    getMinFrameGapMs: () => 0,
    canMountRealCanvas: () => true,
    getLastPointerPos: () => null,
    setAttrIfChanged: (e, k, v) => e.setAttribute(k, v),
    getCfg: () => ({}),
    readButtonLabelWithoutGlyph: () => 'Orchestrator Gemini',
    stripTranslatedEffortSuffix: (s) => s,
    syncModelMenuAttrs() {},
    clearPanelRowGlyphs() {},
  });
  try {
    panelCtl.syncModelSelectorPanel({ isOrchestrator: true });
    assert.equal(panelCtl.getLifecycleState(), 'mounted');
    assert.equal(mountCount, 1);
    assert.equal(createdCanvases.length, 1);

    // Park on close -> keeps pooled WebGL2 instance alive without disposing
    panelCtl.parkCrystalMount();
    assert.equal(panelCtl.getLifecycleState(), 'parked');
    assert.equal(disposeCount, 0);

    // Reopen -> reuses pooled canvas & instance (0 rebuild)
    panelCtl.syncModelSelectorPanel({ isOrchestrator: true });
    assert.equal(panelCtl.getLifecycleState(), 'mounted');
    assert.equal(mountCount, 1);
    assert.equal(createdCanvases.length, 1);

    // Context lost while open -> disposes broken pool and remounts a fresh replacement
    lost = true;
    panelCtl.syncModelSelectorPanel({ isOrchestrator: true });
    assert.equal(disposeCount, 1);
    assert.equal(mountCount, 2);
    assert.equal(createdCanvases.length, 2);
    assert.equal(panelCtl.getLifecycleState(), 'mounted');

    // Context lost on close with { park: true } -> must NOT park, must dispose pool
    lost = true;
    panelCtl.teardownCrystalMount({ park: true });
    assert.equal(disposeCount, 2);
    assert.equal(panelCtl.getLifecycleState(), 'disposed');
  } finally {
    panelCtl.teardownCrystalMount();
    globalThis.document = prevDoc;
  }
});
