import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

test('2.42 custom scheme guards reject agy-mcp-app / agy-browser-stream / agy-favicon across CDP, host-guard, Ch1, telemetry-scope, archive, and installers', async () => {
  const transport = require(path.join(ROOT, 'src', 'cdp', 'transport.cjs'));
  const { CHANNEL_OMNI_SIDEBAR_HOST_GUARD, CHANNEL_MAIN_FRAME_HOST_GUARD } = require(path.join(ROOT, 'src', 'channels', 'host-guard.cjs'));
  const { getRendererRpcCandidates } = await import('../src/daemon/telemetry-scope.mjs');
  const { requestCdpBrowserClose } = await import('../sidecars/daemon/archive-host-control.mjs');
  const ch1Src = fs.readFileSync(path.join(ROOT, 'src', 'compiler', 'ch1-templates.cjs'), 'utf8');
  const csSrc = fs.readFileSync(path.join(ROOT, 'installer', 'common', 'CdpClient.cs'), 'utf8');
  const swiftSrc = fs.readFileSync(path.join(ROOT, 'installer', 'macos', 'Common', 'CdpClient.swift'), 'utf8');

  const blockedSchemes = [
    'agy-mcp-app://server/tool?foo=1',
    'agy-browser-stream://live/tab-1',
    'agy-favicon://icon/site',
  ];

  for (const url of blockedSchemes) {
    assert.equal(
      transport.isEligibleTarget({ type: 'page', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/p/1', title: 'Antigravity', url }),
      false,
      `transport.isEligibleTarget must reject ${url}`
    );

    const omniGuardFn = new vm.Script(`(() => {\n${CHANNEL_OMNI_SIDEBAR_HOST_GUARD}\n  return { ok: true };\n})()`);
    const omniRes = omniGuardFn.runInNewContext({ window: { location: { href: url } }, document: { title: 'Antigravity' } });
    assert.equal(omniRes.ok, false, `OMNI guard must reject ${url}`);
    assert.equal(omniRes.status, 'skipped-non-host', `OMNI guard must skip ${url}`);

    const mainGuardFn = new vm.Script(`(() => {\n${CHANNEL_MAIN_FRAME_HOST_GUARD}\n  return { ok: true };\n})()`);
    const topObj = { location: { href: url } };
    topObj.self = topObj;
    topObj.top = topObj;
    const mainRes = mainGuardFn.runInNewContext({ window: topObj, document: { title: 'Antigravity', readyState: 'complete' } });
    assert.equal(mainRes.ok, false, `MAIN_FRAME guard must reject ${url}`);
    assert.equal(mainRes.status, 'skipped-non-host', `MAIN_FRAME guard must skip ${url}`);

    const badSession = { url, session: { closed: false } };
    const goodSession = { url: 'vscode-file://vscode-app/workbench.html', session: { closed: false } };
    const tel = { _getSessions: () => new Map([['bad', badSession], ['good', goodSession]]) };
    assert.deepEqual(getRendererRpcCandidates(tel, { preferredEntry: badSession }), [goodSession]);
    assert.deepEqual(getRendererRpcCandidates(tel, { preferredEntry: badSession, strictEntry: true }), []);

    let wsCalled = false;
    const closeOk = await requestCdpBrowserClose(9222, {
      fetchImpl: async (u) => ({
        ok: true,
        async json() {
          if (u.endsWith('/json/version')) return { Browser: 'Antigravity/2.42.0', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/browser/abc' };
          return [{ type: 'page', title: 'Antigravity', url, webSocketDebuggerUrl: 'ws://127.0.0.1:9222/p/1' }];
        },
      }),
      WebSocketCtor: class { constructor() { wsCalled = true; } },
    });
    assert.equal(closeOk, false, `requestCdpBrowserClose must reject target with ${url}`);
    assert.equal(wsCalled, false);
  }

  assert.ok(ch1Src.includes('agy-(?:mcp-app|browser-stream|favicon)'), 'ch1-templates.cjs must block 2.42 schemes');
  assert.ok(csSrc.includes('agy-mcp-app') && csSrc.includes('agy-browser-stream') && csSrc.includes('agy-favicon'), 'CdpClient.cs must block 2.42 schemes');
  assert.ok(swiftSrc.includes('agy-mcp-app') && swiftSrc.includes('agy-browser-stream') && swiftSrc.includes('agy-favicon'), 'CdpClient.swift must block 2.42 schemes');
});

test('2.42 bootstrap query/fragment token redaction covers csrf, workstation/cloudshell tokens, and #t= across Node & installers', async () => {
  const transport = require(path.join(ROOT, 'src', 'cdp', 'transport.cjs'));
  const { sanitizeSecretText } = await import('../sidecars/daemon/redact.mjs');
  const progCs = fs.readFileSync(path.join(ROOT, 'installer', 'setup', 'Program.cs'), 'utf8');
  const mainSwift = fs.readFileSync(path.join(ROOT, 'installer', 'macos', 'Setup', 'main.swift'), 'utf8');

  const rawUrl = 'https://127.0.0.1:9000/auth?csrf=c123&_workstationAccessToken=wa456&_cloudshellAccessToken=cs789#foo=1&t=boot-secret&other=ok';
  for (const redactFn of [transport.redactSensitiveUrl, sanitizeSecretText]) {
    const out = redactFn(rawUrl);
    assert.equal(out.includes('c123'), false);
    assert.equal(out.includes('wa456'), false);
    assert.equal(out.includes('cs789'), false);
    assert.equal(out.includes('boot-secret'), false);
    assert.ok(out.includes('csrf=<REDACTED>'));
    assert.ok(out.includes('_workstationAccessToken=<REDACTED>'));
    assert.ok(out.includes('_cloudshellAccessToken=<REDACTED>'));
    assert.ok(out.includes('#foo=1&t=<REDACTED>&other=ok'));
  }
  assert.ok(progCs.includes('_workstationAccessToken') && progCs.includes('t=<REDACTED>'));
  assert.ok(mainSwift.includes('_cloudshellAccessToken') && mainSwift.includes('t=<REDACTED>'));
});

test('2.42 titlebar-overlay syncs electronNative.wcvBrowser.setThemeColor and resets on teardown/dispose', () => {
  const mod = require(path.join(ROOT, 'src', 'runtime', 'titlebar-overlay.js'));
  const calls = [];
  let prismActive = true;
  const win = {
    document: null,
    electronNative: {
      customWindowControls: true,
      wcvBrowser: {
        setThemeColor(hex) {
          calls.push(hex);
          return Promise.resolve();
        },
      },
    },
    getComputedStyle: () => ({
      getPropertyValue: (k) => (prismActive ? (k === '--background' ? '#101218' : k === '--sidebar' ? '#141720' : '#cdd6f4') : ''),
    }),
  };
  const docEl = {
    style: { _m: new Map(), setProperty(k, v) { this._m.set(k, v); }, removeProperty(k) { this._m.delete(k); }, getPropertyValue() { return ''; } },
    setAttribute() {},
    removeAttribute() {},
    getAttribute: () => null,
  };
  const doc = {
    documentElement: docEl,
    body: { classList: { contains: (c) => c === 'theme-dark' } },
    getElementById: () => (prismActive ? { sheet: {} } : null),
    querySelector: () => null,
  };
  win.document = doc;

  mod.syncTitleBarOverlay({ win, doc, palette: 'obsidian', isDark: true });
  assert.deepEqual(calls, ['#101218']);
  // Calling again with identical color should deduplicate
  mod.syncTitleBarOverlay({ win, doc, palette: 'obsidian', isDark: true });
  assert.deepEqual(calls, ['#101218']);
  // Teardown switches back to host dark background and clears dedupe cache
  prismActive = false;
  mod.dispose(doc, win);
  assert.deepEqual(calls, ['#101218', '#131313']);
});

test('2.42 M427/M535 placeholders and Gemini Helium (2He) classification work across panel, usage-core, crystal, and periodic-picker while preserving Argon', async () => {
  const ctx = await import('../vendor/pulse-dashboard/sidecars/panel/context.mjs');
  const { quotaModelFamily, classifyQuotaGroupId } = await import('../vendor/pulse-dashboard/sidecars/panel/usage-keys.mjs');
  const { detectRouteMismatch } = await import('../vendor/pulse-dashboard/sidecars/panel/metrics.mjs');
  const { normalizeApiProvider } = await import('../vendor/pulse-dashboard/sidecars/panel/renderer-rpc-normalizers.mjs');
  const { fallbackQuotaFromUserStatus } = await import('../vendor/pulse-dashboard/sidecars/panel/store.mjs');
  const usageCore = require(path.join(ROOT, 'usage-core.js'));
  const crystal = require(path.join(ROOT, 'model-glyph-crystal.js'));
  const hostBridge = require(path.join(ROOT, 'vendor', 'periodic-picker', 'host-bridge.js'));
  const catalog = require(path.join(ROOT, 'vendor', 'periodic-picker', 'model-catalog.js'));
  const stubSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'periodic-picker', 'periodic-picker-stub.js'), 'utf8');

  assert.equal(ctx.formatModelName('model_placeholder_m427'), 'Gemini Carbon (High)');
  assert.equal(ctx.formatModelName('model_placeholder_m535'), 'Gemini Neon (XHigh)');
  assert.equal(ctx.formatModelName('gemini-helium-medium'), 'Gemini Helium (Medium)');
  assert.equal(ctx.formatModelName('Orchestrator Helium'), 'Orchestrator (Helium)');
  assert.equal(ctx.modelContextCapacity('model_placeholder_m535'), 1048576);
  assert.equal(ctx.modelContextCapacity('Gemini Helium (High)'), 1048576);

  assert.equal(quotaModelFamily('Gemini Helium (High)'), 'gemini');
  assert.equal(quotaModelFamily('Gemini Argon'), 'gemini-argon');
  const groups = [{ id: 'gemini', name: 'Gemini' }, { id: 'gemini-argon', name: 'Gemini (Argon)' }, { id: 'claude', name: 'Claude' }];
  assert.equal(classifyQuotaGroupId(groups, 'Gemini Helium'), 'gemini');
  assert.equal(classifyQuotaGroupId(groups, 'Gemini Argon'), 'gemini-argon');
  assert.equal(usageCore.chooseQuotaGroup(groups, 'Gemini Helium')?.id, 'gemini');
  assert.equal(usageCore.chooseQuotaGroup(groups, 'Gemini Argon')?.id, 'gemini-argon');

  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Helium (Medium)', routedModel: 'Gemini Helium (High)' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Helium (Medium)', routedModel: 'Claude Sonnet 4.6' }), true);

  assert.equal(normalizeApiProvider(undefined, { modelDisplayName: 'Gemini Helium (High)' }), 'API_PROVIDER_GOOGLE_GEMINI');
  assert.equal(crystal.parseModelLabelInfo('Antigravity Gemini Helium (Medium)').brand, 'gemini');
  assert.equal(hostBridge.MODEL_TRIGGER_TEXT_RE.test('Gemini Helium'), true);
  assert.equal(catalog.MODEL_TRIGGER_TEXT_RE.test('Gemini Helium'), true);
  assert.equal(hostBridge.formatOrchElementCompactBadge(2), '0\u00b7He');
  assert.equal(catalog.parseElementModelLabel('Gemini Helium (High)')?.slotZ, 2);

  const parsed = fallbackQuotaFromUserStatus({
    userStatus: {
      cascadeModelConfigData: {
        clientModelConfigs: [
          { label: 'Gemini Helium', modelOrAlias: { model: 'gemini-helium' }, quotaInfo: { remainingFraction: 0.85 } },
          { label: 'Gemini Argon', modelOrAlias: { model: 'gemini-4-argon' }, quotaInfo: { remainingFraction: 0.9 } },
        ],
      },
    },
  });
  assert.ok(Array.isArray(parsed));
  assert.equal(parsed.some((g) => g.name === 'Gemini' && g.windows['5h']?.remaining === 0.85), true);
  assert.equal(parsed.some((g) => g.name === 'Gemini (Argon)' && g.windows['5h']?.remaining === 0.9), true);
  assert.ok(Buffer.byteLength(stubSrc, 'utf8') < 4096);
  assert.ok(stubSrc.includes('heli2He'));
});

test('2.42 sidebar virtual list glide across distinct lists & PR #522 overlaid drag-region CSS fixes', () => {
  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  const wpSurfSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'wallpaper', 'optics-css-surfaces.js'), 'utf8');
  assert.ok(css.includes('& .ag-cs-sidebar-glide-pill{background-color:rgba(15,23,42,.075)'));
  assert.ok(css.includes('& #ag-cs-settings-sec [role="group"]:not([data-ui-kind="switch"])'), 'Must preserve v1.0.9 settings toggle-group styling');
  assert.equal(css.includes('[data-testid="live-docked"]') || css.includes('.agy-live-dock-slot'), false);
  assert.equal(wpSurfSrc.includes('[data-testid="live-docked"]') || wpSurfSrc.includes('.agy-live-dock-slot'), false);

  const cssFlatten = require(path.join(ROOT, 'src', 'compiler', 'css-flatten.cjs'));
  const cssPack = require(path.join(ROOT, 'src', 'compiler', 'css-pack.cjs'));
  const flat = cssPack.minifyCss(cssFlatten.flattenNestedCss(cssPack.minifyCss(css)));
  assert.ok(flat.includes('html[data-ag-cs-style] [data-split-overlaid="true"] :is([data-main-content-header],[data-main-content-header]>div,[data-main-content-header] [style*="app-region: drag" i],[data-main-content-header] [style*="app-region:drag" i]){-webkit-app-region:none!important;app-region:none!important}'));
  assert.ok(flat.includes('html[data-ag-cs-style] :is(.agy-aux-tab,[data-testid="side-panel-tab-strip-scroller"],[data-testid="side-panel-custom-extra-header"],[data-testid="side-panel-custom-trailing-tabs"]){-webkit-app-region:no-drag!important;app-region:no-drag!important}'));

  // Live stream-choreography cross-list glide origin guard test
  const scMod = require(path.join(ROOT, 'stream-choreography.js'));
  const prevDoc = globalThis.document;
  const makeNode = (tag, attrs = {}, rect = null) => {
    const attrMap = new Map(Object.entries(attrs));
    const children = [];
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      isConnected: true,
      parentElement: null,
      scrollTop: 0,
      children,
      style: { _m: new Map(), setProperty(k, v) { this._m.set(k, String(v)); } },
      classList: { contains: () => false, add() {}, remove() {} },
      getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
      setAttribute: (k, v) => attrMap.set(k, String(v)),
      hasAttribute: (k) => attrMap.has(k),
      removeAttribute: (k) => attrMap.delete(k),
      appendChild(c) { c.parentElement = this; children.push(c); return c; },
      remove() {
        const i = this.parentElement?.children?.indexOf(this) ?? -1;
        if (i >= 0) this.parentElement.children.splice(i, 1);
      },
      getBoundingClientRect: () => rect,
      getElementsByTagName: () => [],
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const matchOne = (el, s) => {
          const tidM = /\[data-testid="([^"]+)"\]/.exec(s);
          if (tidM) return el.getAttribute('data-testid') === tidM[1];
          if (s.startsWith('#')) return el.id === s.slice(1);
          return false;
        };
        const walk = (root) => {
          for (const c of root.children) {
            if (matchOne(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          const tidM = /\[data-testid="([^"]+)"\]/.exec(sel);
          if (tidM && cur.getAttribute?.('data-testid') === tidM[1]) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
    };
    return node;
  };

  const html = makeNode('HTML', { 'data-ag-cs-motion': 'standard' });
  const body = makeNode('BODY');
  html.appendChild(body);
  const listA = makeNode('DIV', { 'data-testid': 'conversation-list-sidebar' }, { left: 10, top: 80, width: 240, height: 400 });
  listA.scrollTop = 50;
  const rowA = makeNode('DIV', { 'data-testid': 'conversation-row-sidebar', 'data-cascade-id': 'cid-a', 'data-selected': 'true' }, { left: 16, top: 120, width: 220, height: 32 });
  listA.appendChild(rowA);

  const listB = makeNode('DIV', { 'data-testid': 'conversation-list-sidebar' }, { left: 300, top: 200, width: 240, height: 400 });
  listB.scrollTop = 120;
  const rowB = makeNode('DIV', { 'data-testid': 'conversation-row-sidebar', 'data-cascade-id': 'cid-b', 'data-selected': 'false' }, { left: 306, top: 240, width: 220, height: 32 });
  listB.appendChild(rowB);
  body.appendChild(listA);
  body.appendChild(listB);

  globalThis.document = {
    documentElement: html,
    body,
    getElementById: (id) => (id === 'ag-prism-overlay-portal' ? body.children.find((c) => c.id === id) || null : null),
    createElement: (t) => makeNode(t),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
  };

  const glideCalls = [];
  const ctl = scMod.createStreamChoreographyController({
    motionEngine: { glideIndicator: (pill, fromRect, toRect) => glideCalls.push({ pill, fromRect, toRect }) },
    isDestroyed: () => false,
    isMotionStandardOrUltra: () => true,
    isMotionUltra: () => false,
    isConvRunning: () => false,
    setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
    runGuardedMut: (fn) => fn(),
  });

  try {
    ctl.syncSidebarSelectionGlide(ctl.measureSidebarSelectionSnapshot());
    rowA.setAttribute('data-selected', 'false');
    rowB.setAttribute('data-selected', 'true');
    ctl.syncSidebarSelectionGlide(ctl.measureSidebarSelectionSnapshot());

    assert.equal(glideCalls.length, 1);
    assert.deepEqual(
      { left: glideCalls[0].fromRect.left, top: glideCalls[0].fromRect.top, width: glideCalls[0].fromRect.width, height: glideCalls[0].fromRect.height },
      { left: 16, top: 120, width: 220, height: 32 },
      'Crossing separate [data-testid="conversation-list-sidebar"] wrappers must fall back to original sbRect instead of offsetting by target list rect'
    );
  } finally {
    ctl.destroy?.();
    globalThis.document = prevDoc;
  }
});
