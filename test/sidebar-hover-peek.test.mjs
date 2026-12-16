import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = import.meta.dirname;
const ROOT = path.join(__dirname, '..');

const enhancerMod = require(path.join(ROOT, 'host-workbench-enhancer.js'));
const dockStore = require(path.join(ROOT, 'vendor', 'prism-dock', 'dock-store.js'));
require(path.join(ROOT, 'vendor', 'prism-dock', 'dock-i18n-cjk.js'));
require(path.join(ROOT, 'vendor', 'prism-dock', 'dock-i18n-latin.js'));
const dockPacks = globalThis.__agPrismDockI18n.packs;
const cdpMod = require(path.join(ROOT, 'cdp.js'));
const CANONICAL_9_LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr'];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function createClassList(el) {
  const set = new Set();
  const sync = () => {
    const s = Array.from(set).join(' ');
    if (s) el._attrs.set('class', s);
    else el._attrs.delete('class');
  };
  return {
    _syncFromString(str) {
      set.clear();
      for (const tok of String(str || '').split(/\s+/).filter(Boolean)) set.add(tok);
    },
    add(...ts) { for (const t of ts) if (t) set.add(t); sync(); },
    remove(...ts) { for (const t of ts) set.delete(t); sync(); },
    contains(t) { return set.has(t); },
    toString() { return Array.from(set).join(' '); },
  };
}

function matchesSimple(el, rawSel) {
  if (!el || el.nodeType !== 1) return false;
  const sel = rawSel.trim();
  if (!sel) return false;
  if (sel.includes(' ')) {
    const parts = sel.split(/\s+/).filter(Boolean);
    if (!matchesSimple(el, parts[parts.length - 1])) return false;
    let cur = el.parentElement;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (cur && !matchesSimple(cur, parts[i])) cur = cur.parentElement;
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  }
  let rem = sel;
  const notMatches = [];
  rem = rem.replace(/:not\(([^)]+)\)/g, (_, inner) => {
    notMatches.push(inner.trim());
    return '';
  });
  for (const neg of notMatches) {
    if (matchesSimple(el, neg)) return false;
  }
  const tagMatch = rem.match(/^[a-zA-Z0-9-]+/);
  if (tagMatch) {
    if (el.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false;
    rem = rem.slice(tagMatch[0].length);
  }
  for (const im of rem.matchAll(/#([a-zA-Z0-9_-]+)/g)) {
    if ((el.getAttribute('id') || '') !== im[1]) return false;
  }
  rem = rem.replace(/#[a-zA-Z0-9_-]+/g, '');
  for (const cm of rem.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
    if (!el.classList.contains(cm[1])) return false;
  }
  rem = rem.replace(/\.[a-zA-Z0-9_-]+/g, '');
  for (const am of rem.matchAll(/\[([a-zA-Z0-9_-]+)(?:(\*?=)"([^"]*)")?\]/g)) {
    const [, k, op, v] = am;
    if (!el.hasAttribute(k)) return false;
    if (op === '=' && el.getAttribute(k) !== v) return false;
    if (op === '*=' && !String(el.getAttribute(k) || '').includes(v)) return false;
  }
  return true;
}

function matchesAny(el, selList) {
  return String(selList || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .some((s) => matchesSimple(el, s));
}

function createHarness(initialCfg = {}) {
  const storage = new Map();
  const winListeners = new Map();
  let reducedMotion = false;
  const cfg = {
    sidebarRestyle: true,
    sidebarHoverPeek: 'on',
    motionLevel: 'ultra',
    ...initialCfg,
  };

  function makeEl(tag, attrs = {}) {
    const listeners = new Map();
    const styleProps = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag || 'div').toUpperCase(),
      parentElement: null,
      parentNode: null,
      children: [],
      childNodes: [],
      isConnected: true,
      hidden: false,
      inert: false,
      type: '',
      _attrs: new Map(),
      _rect: { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
      _text: '',
      style: {
        display: '',
        visibility: '',
        setProperty(k, v) { styleProps.set(k, String(v)); },
        getPropertyValue(k) { return styleProps.get(k) || ''; },
        removeProperty(k) { styleProps.delete(k); },
      },
      get firstChild() { return this.children[0] || null; },
      get firstElementChild() { return this.children[0] || null; },
      get previousElementSibling() {
        const p = this.parentElement;
        if (!p) return null;
        const i = p.children.indexOf(this);
        return i > 0 ? p.children[i - 1] : null;
      },
      get textContent() { return this._text; },
      set textContent(v) { this._text = String(v ?? ''); },
      get innerHTML() { return this._innerHTML || ''; },
      set innerHTML(v) { this._innerHTML = String(v ?? ''); },
      get className() { return this._attrs.get('class') || ''; },
      set className(v) { this.classList._syncFromString(v); },
      getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; },
      setAttribute(k, v) {
        const s = String(v);
        this._attrs.set(k, s);
        if (k === 'class') this.classList._syncFromString(s);
      },
      hasAttribute(k) { return this._attrs.has(k); },
      removeAttribute(k) {
        this._attrs.delete(k);
        if (k === 'class') this.classList._syncFromString('');
      },
      appendChild(child) {
        if (child.parentElement) child.remove();
        child.parentElement = this;
        child.parentNode = this;
        child.isConnected = this.isConnected;
        this.children.push(child);
        this.childNodes.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (!ref) return this.appendChild(child);
        if (child.parentElement) child.remove();
        const idx = this.children.indexOf(ref);
        child.parentElement = this;
        child.parentNode = this;
        child.isConnected = this.isConnected;
        if (idx >= 0) {
          this.children.splice(idx, 0, child);
          this.childNodes.splice(idx, 0, child);
        } else {
          this.children.push(child);
          this.childNodes.push(child);
        }
        return child;
      },
      remove() {
        const p = this.parentElement;
        if (p) {
          const i = p.children.indexOf(this);
          if (i >= 0) p.children.splice(i, 1);
          const j = p.childNodes.indexOf(this);
          if (j >= 0) p.childNodes.splice(j, 1);
        }
        this.parentElement = null;
        this.parentNode = null;
        this.isConnected = false;
      },
      closest(sel) {
        for (let cur = this; cur; cur = cur.parentElement) {
          if (matchesAny(cur, sel)) return cur;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (matchesAny(ch, sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev).add(fn);
      },
      removeEventListener(ev, fn) { listeners.get(ev)?.delete(fn); },
      dispatchEvent(ev) {
        const list = Array.from(listeners.get(ev.type) || []);
        for (const fn of list) fn(ev);
      },
      getBoundingClientRect() { return { ...this._rect }; },
      getClientRects() { return this._rect.width > 0 && this._rect.height > 0 ? [{ ...this._rect }] : []; },
      click() {
        this._clicked = (this._clicked || 0) + 1;
        dispatchWin('click', { target: this });
      },
    };
    el.classList = createClassList(el);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') el.className = v;
      else el.setAttribute(k, v);
    }
    return el;
  }

  const html = makeEl('html', { 'data-ag-cs-style': '1', 'data-ag-cs-lang': 'zh-CN' });
  const body = makeEl('body');
  html.appendChild(body);

  const titleBar = makeEl('div', { 'data-testid': 'title-menu-bar' });
  titleBar._rect = { left: 0, top: 0, right: 1200, bottom: 35, width: 1200, height: 35 };
  body.appendChild(titleBar);

  const split = makeEl('div', { 'data-testid': 'sidebar-split' });
  body.appendChild(split);

  const pane = makeEl('div', { id: 'ag-sidebar-pane' });
  pane._rect = { left: 0, top: 35, right: 290, bottom: 900, width: 290, height: 865 };
  const toggleBtn = makeEl('button', { 'data-testid': 'sidebar-toggle', title: '折叠侧边栏' });
  const nav = makeEl('div', { 'data-testid': 'sidebar-navigation-items' });
  const newConv = makeEl('button', { 'data-testid': 'new-conversation-button' });
  nav.appendChild(newConv);
  const convList = makeEl('div', { 'data-testid': 'conversation-list-sidebar' });
  const convRow = makeEl('div', { 'data-testid': 'conversation-row-sidebar' });
  convList.appendChild(convRow);
  const searchInput = makeEl('input');
  pane.appendChild(toggleBtn);
  pane.appendChild(nav);
  pane.appendChild(convList);
  pane.appendChild(searchInput);

  const sash = makeEl('div', { 'data-testid': 'sidebar-sash' });

  const mainWrap = makeEl('div');
  const auxSplit = makeEl('div', { 'data-testid': 'aux-pane-split' });
  const mainCol = makeEl('div');
  const paneHdr = makeEl('div');
  paneHdr._rect = { left: 0, top: 35, right: 1200, bottom: 75, width: 1200, height: 40 };
  const crumbGroup = makeEl('div');
  crumbGroup._rect = { left: 0, top: 35, right: 600, bottom: 75, width: 600, height: 40 };
  const crumb = makeEl('span', { 'data-testid': 'breadcrumb-segment' });
  crumbGroup.appendChild(crumb);
  const rightToolbar = makeEl('div', { 'data-testid': 'pane-titlebar-toolbar' });
  const auxToggleBtn = makeEl('button', { 'data-testid': 'toggle-aux-sidebar' });
  rightToolbar.appendChild(auxToggleBtn);
  paneHdr.appendChild(crumbGroup);
  paneHdr.appendChild(rightToolbar);

  const convView = makeEl('div', { 'data-testid': 'conversation-view' });
    const navRail = makeEl('div', { 'data-testid': 'conversation-navigator' });
    const navTrig = makeEl('button', { class: 'ag-cs-nav-outline-trigger' });
    const navDot = makeEl('button', { 'data-testid': 'conversation-navigator-turn' });
    navRail.appendChild(navTrig);
    navRail.appendChild(navDot);
    convView.appendChild(navRail);

  mainCol.appendChild(paneHdr);
  mainCol.appendChild(convView);
  auxSplit.appendChild(mainCol);
  mainWrap.appendChild(auxSplit);

  split.appendChild(pane);
  split.appendChild(sash);
  split.appendChild(mainWrap);

  const doc = {
    documentElement: html,
    body,
    activeElement: body,
    createElement: (t) => makeEl(t),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
  };

  function dispatchWin(type, props = {}) {
    let prevented = false;
    let stopped = false;
    const ev = {
      type,
      pointerType: 'mouse',
      buttons: 0,
      clientX: 0,
      clientY: 0,
      target: convView,
      relatedTarget: null,
      preventDefault() { prevented = true; },
      stopImmediatePropagation() { stopped = true; },
      stopPropagation() { stopped = true; },
      ...props,
    };
    const entries = Array.from(winListeners.get(type) || []);
    entries.sort((a, b) => (b.capture ? 1 : 0) - (a.capture ? 1 : 0));
    for (const entry of entries) {
      entry.fn(ev);
      if (stopped) break;
    }
    return { ev, prevented, stopped };
  }

  const win = {
    document: doc,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    matchMedia: (q) => ({ matches: q.includes('prefers-reduced-motion') ? reducedMotion : false }),
    getComputedStyle: (el) => ({
      display: el?.style?.display || 'flex',
      visibility: el?.style?.visibility || 'visible',
      opacity: '1',
    }),
    addEventListener(ev, fn, opts) {
      if (!winListeners.has(ev)) winListeners.set(ev, []);
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      winListeners.get(ev).push({ fn, capture });
    },
    removeEventListener(ev, fn) {
      const list = winListeners.get(ev);
      if (!list) return;
      winListeners.set(ev, list.filter((x) => x.fn !== fn));
    },
  };

  const ctl = enhancerMod.createHostEnhancerController({
    doc,
    win,
    getLang: () => 'zh-CN',
    getConfig: () => ({ ...cfg }),
  });
  ctl.sync();

  return {
    cfg,
    doc,
    win,
    html,
    body,
    split,
    pane,
    sash,
    toggleBtn,
    auxToggleBtn,
    convRow,
    searchInput,
    crumbGroup,
    convView,
    navRail,
    navTrig,
    navDot,
    ctl,
    storage,
    makeEl,
    dispatchWin,
    setReducedMotion: (v) => { reducedMotion = Boolean(v); },
  };
}

test('sidebarHoverPeek config schema, validators, 9-language i18n, and ASCII/zero-:has() CSS invariants', () => {
  assert.equal(cdpMod.DEFAULT_CONFIG.sidebarHoverPeek, 'on');
  assert.equal(cdpMod.validateConfigEntry('sidebarHoverPeek', 'on'), true);
  assert.equal(cdpMod.validateConfigEntry('sidebarHoverPeek', 'off'), true);
  assert.equal(cdpMod.validateConfigEntry('sidebarHoverPeek', 'invalid'), false);
  assert.equal(cdpMod.reconcileConfigAliases({ sidebarHoverPeek: false }).sidebarHoverPeek, 'off');
  assert.equal(cdpMod.reconcileConfigAliases({ sidebarHoverPeek: true }).sidebarHoverPeek, 'on');

  assert.equal(dockStore.DEFAULT_CONFIG.sidebarHoverPeek, 'on');
  assert.equal(dockStore.normCfgVal('sidebarHoverPeek', false), 'off');
  assert.equal(dockStore.normCfgVal('sidebarHoverPeek', true), 'on');

  const HAN_RE = /[\u4E00-\u9FFF]/;
  for (const lang of CANONICAL_9_LOCALES) {
    const ui = dockPacks[lang];
    assert.ok(ui && ui.wsSidebarHoverPeek && ui.wsSidebarHoverPeek.length > 0, `Missing title for ${lang}`);
    assert.ok(ui && ui.wsSidebarHoverPeekDesc && ui.wsSidebarHoverPeekDesc.length > 0, `Missing desc for ${lang}`);
    if (!['zh-CN', 'zh-TW', 'ja'].includes(lang)) {
      assert.equal(HAN_RE.test(ui.wsSidebarHoverPeek), false, `Unexpected Han char in title for ${lang}`);
      assert.equal(HAN_RE.test(ui.wsSidebarHoverPeekDesc), false, `Unexpected Han char in desc for ${lang}`);
    }
  }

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
  assert.ok(css.includes('@keyframes ag-sb-peek-in'), 'must define slide-in keyframes');
  assert.ok(css.includes('@keyframes ag-sb-peek-out'), 'must define slide-out keyframes');
  assert.ok(css.includes('[data-ag-cs-sb-zero="1"]'), 'must style zero-collapse mode');
  assert.ok(css.includes('[data-ag-cs-sb-peek-pane="1"]'), 'must style peek overlay pane');
});

test('0px collapse interception, width memory, edge hover-peek, Q3=B session click persistence, and Q4 pin promotion', async () => {
  const h = createHarness();
  try {
    // 1. Clicking sidebar-toggle intercepts collapse into CSS 0px mode + remembers 290px width
    const resCollapse = h.dispatchWin('click', { target: h.toggleBtn });
    assert.equal(resCollapse.prevented, true);
    assert.equal(h.html.getAttribute('data-ag-cs-sb-zero'), '1');
    assert.equal(h.pane.inert, true);
    assert.equal(h.html.style.getPropertyValue('--ag-cs-sb-peek-w'), '290px');
    assert.equal(h.storage.get('ag-prism:sbPeekW'), '290');
    const expBtn = h.doc.querySelector('[data-ag-cs-sb-expand-btn="1"]');
    assert.ok(expBtn, 'Header expand button must be injected when zero-collapsed');
    assert.equal(h.crumbGroup.firstElementChild, expBtn);

    // Clicking toggle-aux-sidebar must NOT interfere with left sidebar
    const auxRes = h.dispatchWin('click', { target: h.auxToggleBtn });
    assert.equal(auxRes.prevented, false);

    // 2. Guard checks: touch, drag, top header bar, and Conversation Navigator conflict (Q7)
    h.dispatchWin('pointermove', { pointerType: 'touch', clientX: 5, clientY: 200 });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, false, 'Touch pointer must not trigger peek');

    h.dispatchWin('pointermove', { buttons: 1, clientX: 5, clientY: 200 });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, false, 'Dragging (buttons!==0) must not trigger peek');

    h.dispatchWin('pointermove', { clientX: 5, clientY: 40 });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, false, 'Top header y < 75 must not trigger peek');

    // Q7: hovering .ag-cs-nav-outline-trigger or a turn dot at x=12 suppressed; blank rail space at x=20 & extreme edge x=4 allowed
    h.dispatchWin('pointermove', { clientX: 28, clientY: 200, target: h.convView });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, false, 'Beyond 24px edge must not trigger peek');

    h.dispatchWin('pointermove', { clientX: 12, clientY: 200, target: h.navTrig });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, false, 'Outline trigger at x=12 must suppress peek');

    h.dispatchWin('pointermove', { clientX: 12, clientY: 200, target: h.navDot });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, false, 'Navigator turn dot at x=12 must suppress peek');

    h.dispatchWin('pointermove', { clientX: 20, clientY: 200, target: h.navRail });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, 'in', 'Blank vertical space inside conversation-navigator at x=20 must open peek (24px edge)');
    h.dispatchWin('pointerdown', { clientX: 500, clientY: 200, target: h.convView });
    h.pane.dispatchEvent({ type: 'animationend', animationName: 'ag-sb-peek-out' });
    assert.equal(h.ctl.getDebugState().peekState, false);

    h.dispatchWin('pointermove', { clientX: 4, clientY: 200, target: h.navTrig });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, 'in', 'Extreme left edge x=4 must open peek even over outline trigger');
    assert.equal(h.html.getAttribute('data-ag-cs-sb-peek'), 'in');
    assert.equal(h.pane.getAttribute('data-ag-cs-sb-peek-pane'), '1');
    assert.equal(h.pane.inert, false);

    // 3. Q3=B: Clicking a conversation row inside peeking sidebar MUST keep peek open
    h.dispatchWin('pointerdown', { target: h.convRow, clientX: 120, clientY: 240 });
    h.dispatchWin('click', { target: h.convRow, clientX: 120, clientY: 240 });
    await wait(50);
    assert.equal(h.ctl.getDebugState().peekState, 'in', 'Clicking a session row must NOT immediately collapse peek (Q3=B)');

    // 4. Leaving sidebar triggers 280ms grace, re-entering cancels hide
    h.dispatchWin('pointermove', { clientX: 500, clientY: 250, target: h.convView });
    await wait(120);
    assert.equal(h.ctl.getDebugState().peekState, 'in', 'Should still be in grace period at 120ms');
    h.dispatchWin('pointermove', { clientX: 100, clientY: 250, target: h.convRow });
    await wait(220);
    assert.equal(h.ctl.getDebugState().peekState, 'in', 'Re-entering pane must cancel scheduled hide');

    // 5. Leaving sidebar fully -> 'out' -> hidden
    h.dispatchWin('pointermove', { clientX: 500, clientY: 250, target: h.convView });
    await wait(320);
    assert.equal(h.ctl.getDebugState().peekState, 'out', 'After 280ms grace should transition to slide-out');
    h.pane.dispatchEvent({ type: 'animationend', animationName: 'ag-sb-peek-out' });
    assert.equal(h.ctl.getDebugState().peekState, false);
    assert.equal(h.html.hasAttribute('data-ag-cs-sb-peek'), false);
    assert.equal(h.pane.inert, true);

    // 6. Re-open peek, re-enter during 'out' reverses back to 'in'
    h.dispatchWin('pointermove', { clientX: 8, clientY: 220, target: h.convView });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, 'in');
    h.dispatchWin('pointermove', { clientX: 500, clientY: 220, target: h.convView });
    await wait(320);
    assert.equal(h.ctl.getDebugState().peekState, 'out');
    h.dispatchWin('pointermove', { clientX: 80, clientY: 220, target: h.convRow });
    assert.equal(h.ctl.getDebugState().peekState, 'in', 'Re-entering during out animation must flip back to in');

    // 7. Q4: Clicking sidebar-toggle while peeking promotes to pinned expanded
    const resPin = h.dispatchWin('click', { target: h.toggleBtn });
    assert.equal(resPin.prevented, true);
    assert.equal(h.ctl.getDebugState().peekState, false);
    assert.equal(h.html.hasAttribute('data-ag-cs-sb-zero'), false);
    assert.equal(h.pane.inert, false);
    assert.equal(h.doc.querySelector('[data-ag-cs-sb-expand-btn="1"]'), null);
  } finally {
    h.ctl.destroy();
  }
});

test('Q8 hold-open (popup & focused input), Escape IME guard, click outside, pointerout window exit, and Ctrl+B', async () => {
  const h = createHarness();
  try {
    // Collapse via Ctrl+B
    const kb = h.dispatchWin('keydown', { key: 'b', ctrlKey: true, target: h.convView });
    assert.equal(kb.prevented, true);
    assert.equal(h.html.getAttribute('data-ag-cs-sb-zero'), '1');

    // Open peek
    h.dispatchWin('pointermove', { clientX: 6, clientY: 180, target: h.convView });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, 'in');

    // Q8: visible context menu holds peek open when pointer leaves
    const menu = h.makeEl('div', { role: 'menu' });
    menu._rect = { left: 100, top: 200, right: 260, bottom: 340, width: 160, height: 140 };
    h.body.appendChild(menu);
    h.dispatchWin('pointermove', { clientX: 500, clientY: 200, target: h.convView });
    await wait(330);
    assert.equal(h.ctl.getDebugState().peekState, 'in', 'Visible role=menu must hold peek open');

    // IME composing Escape must NOT close; Escape while menu open must NOT close peek
    h.dispatchWin('keydown', { key: 'Escape', isComposing: true });
    assert.equal(h.ctl.getDebugState().peekState, 'in');
    h.dispatchWin('keydown', { key: 'Escape' });
    assert.equal(h.ctl.getDebugState().peekState, 'in', 'Escape while popup open should let popup handle first');

    // Remove menu -> focused input inside pane still holds open
    menu.remove();
    h.doc.activeElement = h.searchInput;
    await wait(330);
    assert.equal(h.ctl.getDebugState().peekState, 'in', 'Focused sidebar input must hold peek open');

    // Blur input -> Escape now closes cleanly (motionLevel=off -> instant)
    h.doc.activeElement = h.body;
    h.cfg.motionLevel = 'off';
    h.dispatchWin('keydown', { key: 'Escape' });
    assert.equal(h.ctl.getDebugState().peekState, false, 'Escape with motionLevel=off closes immediately');

    // Open again -> click outside closes immediately
    h.dispatchWin('pointermove', { clientX: 5, clientY: 180, target: h.convView });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, 'in');
    h.dispatchWin('pointerdown', { clientX: 600, clientY: 300, target: h.convView });
    assert.equal(h.ctl.getDebugState().peekState, false, 'Clicking outside pane must dismiss immediately');

    // Open again -> pointerout (leaving window) schedules hide
    h.dispatchWin('pointermove', { clientX: 5, clientY: 180, target: h.convView });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, 'in');
    h.dispatchWin('pointerout', { relatedTarget: null });
    await wait(330);
    assert.equal(h.ctl.getDebugState().peekState, false, 'Window exit pointerout must auto-collapse after 280ms');

    // Clicking injected expand button restores fixed expanded
    const expBtn = h.doc.querySelector('[data-ag-cs-sb-expand-btn="1"]');
    assert.ok(expBtn);
    expBtn.click();
    assert.equal(h.html.hasAttribute('data-ag-cs-sb-zero'), false);
    assert.equal(h.doc.querySelector('[data-ag-cs-sb-expand-btn="1"]'), null);
  } finally {
    h.ctl.destroy();
  }
});

test('Q1/Q11 [ 52px rail mode hover-peek, Q9 native-unmounted fallback, and Q5 live disable + destroy cleanup', async () => {
  const h = createHarness({ motionLevel: 'off' });
  try {
    // 1. [ 52px rail mode
    h.html.setAttribute('data-ag-cs-sidebar-collapsed', '1');
    h.pane._rect = { left: 0, top: 35, right: 52, bottom: 900, width: 52, height: 865 };
    h.dispatchWin('pointermove', { clientX: 32, clientY: 200, target: h.pane });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, 'in', 'Hovering 52px rail must trigger peek');
    assert.equal(h.html.getAttribute('data-ag-cs-sb-peek'), 'in');

    // Clicking toggle while peeking from rail mode promotes to pinned expanded
    h.dispatchWin('click', { target: h.toggleBtn });
    assert.equal(h.ctl.getDebugState().peekState, false);
    assert.equal(h.html.hasAttribute('data-ag-cs-sidebar-collapsed'), false);

    // 2. Q9 native-unmounted fallback (sidebar unmounted before hover)
    h.pane.remove();
    const nativeExpand = h.makeEl('button', { 'data-testid': 'sidebar-toggle-button', title: 'Expand sidebar' });
    let nativeClicked = 0;
    const origClick = nativeExpand.click.bind(nativeExpand);
    nativeExpand.click = () => {
      nativeClicked++;
      // Simulate Antigravity React remounting sidebar pane on click
      h.split.insertBefore(h.pane, h.sash);
      h.pane._rect = { left: 0, top: 35, right: 256, bottom: 900, width: 256, height: 865 };
      nativeExpand.remove();
      origClick();
    };
    h.crumbGroup.insertBefore(nativeExpand, h.crumbGroup.firstChild);

    h.dispatchWin('pointermove', { clientX: 6, clientY: 200, target: h.convView });
    await wait(110);
    assert.equal(nativeClicked, 1, 'First hover on natively unmounted sidebar must trigger native expand');
    assert.equal(h.html.getAttribute('data-ag-cs-sb-zero'), '1', 'Must immediately enter 0px mode to avoid layout shift');
    assert.equal(h.ctl.getDebugState().peekState, 'in', 'Must open floating peek overlay once remounted');

    // 3. Q5: Disabling sidebarHoverPeek live restores normal state and stops intercepting clicks
    h.cfg.sidebarHoverPeek = 'off';
    h.ctl.syncSidebarHoverPeek();
    assert.equal(h.ctl.getDebugState().peekState, false);
    assert.equal(h.html.hasAttribute('data-ag-cs-sb-zero'), false);
    assert.equal(h.pane.inert, false);
    assert.equal(h.doc.querySelector('[data-ag-cs-sb-expand-btn="1"]'), null);
    const nativePass = h.dispatchWin('click', { target: h.toggleBtn });
    assert.equal(nativePass.prevented, false, 'When disabled, toggle button must pass through natively');
  } finally {
    h.ctl.destroy();
  }
  assert.equal(h.html.hasAttribute('data-ag-cs-sb-peek'), false);
  assert.equal(h.html.hasAttribute('data-ag-cs-sb-zero'), false);
  assert.equal(h.pane.hasAttribute('data-ag-cs-sb-pane'), false);
});

test('Regression: floating top-left nav bar clearance (no breadcrumb overlap / no duplicate button) and reliable auto-hide with pre-existing overlays & pane pointerleave', async () => {
  const h = createHarness({ motionLevel: 'off' });
  try {
    // Move toggle button into a floating top-left nav bar OUTSIDE pane (exact real Antigravity layout)
    h.toggleBtn.remove();
    const floatBar = h.makeEl('div');
    floatBar._rect = { left: 8, top: 35, right: 156, bottom: 75, width: 148, height: 40 };
    const appBtn = h.makeEl('button', { 'data-testid': 'app-icon-new-conversation-button' });
    appBtn._rect = { left: 12, top: 41, right: 40, bottom: 69, width: 28, height: 28 };
    h.toggleBtn._rect = { left: 44, top: 41, right: 72, bottom: 69, width: 28, height: 28 };
    const searchBtn = h.makeEl('button', { 'data-testid': 'sidebar-search-button' });
    searchBtn._rect = { left: 128, top: 41, right: 156, bottom: 69, width: 28, height: 28 };
    floatBar.appendChild(appBtn);
    floatBar.appendChild(h.toggleBtn);
    floatBar.appendChild(searchBtn);
    h.body.appendChild(floatBar);

    // Pre-existing Antigravity overlays / portals that must NEVER block auto-hide
    const bgDialog = h.makeEl('div', { role: 'dialog' });
    bgDialog._rect = { left: 400, top: 100, right: 800, bottom: 500, width: 400, height: 400 };
    const ovPanel = h.makeEl('div', { 'data-testid': 'overview-panel', class: 'agy-overlay' });
    ovPanel._rect = { left: 900, top: 80, right: 1180, bottom: 380, width: 280, height: 300 };
    const zeroListbox = h.makeEl('div', { role: 'listbox' });
    h.body.appendChild(bgDialog);
    h.body.appendChild(ovPanel);
    h.body.appendChild(zeroListbox);

    // 1. Collapse via floating native toggle -> shifts pane header right of floating nav, NO duplicate expand btn
    const res = h.dispatchWin('click', { target: h.toggleBtn });
    assert.equal(res.prevented, true);
    assert.equal(h.html.getAttribute('data-ag-cs-sb-zero'), '1');
    assert.equal(h.doc.querySelector('[data-ag-cs-sb-expand-btn="1"]'), null, 'Must not inject duplicate expand button when native floating toggle is visible');
    assert.equal(floatBar.getAttribute('data-ag-cs-sb-top-nav'), '1');
    assert.equal(h.html.style.getPropertyValue('--ag-cs-sb-hdr-pad'), '168px');
    const paddedHdr = h.doc.querySelector('[data-ag-cs-sb-hdr-pad="1"]');
    assert.ok(paddedHdr, 'Pane header must receive clearance padding when collapsed');

    // 2. Open peek -> move pointer out WITHOUT clicking -> MUST auto-hide despite pre-existing dialog/overview-panel
    h.dispatchWin('pointermove', { clientX: 6, clientY: 200, target: h.convView });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, 'in');

    h.dispatchWin('pointermove', { clientX: 500, clientY: 220, target: h.convView });
    await wait(330);
    assert.equal(h.ctl.getDebugState().peekState, false, 'Must auto-hide after 280ms without clicking even with pre-existing overlays');

    // 3. Open peek again -> fire direct pane pointerleave (e.g. entering iframe/webview) -> MUST auto-hide without clicking
    h.dispatchWin('pointermove', { clientX: 6, clientY: 200, target: h.convView });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, 'in');
    h.pane.dispatchEvent({ type: 'pointerleave', relatedTarget: null });
    await wait(330);
    assert.equal(h.ctl.getDebugState().peekState, false, 'Direct pane pointerleave must auto-hide after 280ms');

    // 4. Expand back -> clears header padding & top-nav tags cleanly
    h.dispatchWin('click', { target: h.toggleBtn });
    assert.equal(h.html.hasAttribute('data-ag-cs-sb-zero'), false);
    assert.equal(h.html.style.getPropertyValue('--ag-cs-sb-hdr-pad'), '');
    assert.equal(h.doc.querySelector('[data-ag-cs-sb-hdr-pad="1"]'), null);
    assert.equal(floatBar.hasAttribute('data-ag-cs-sb-top-nav'), false);
  } finally {
    h.ctl.destroy();
  }
});

test('Floating card below top header bar: dynamic --ag-cs-sb-peek-top, internal top spacer trim/restore, and 0..6px left hover bridge', async () => {
  const h = createHarness({ motionLevel: 'off' });
  try {
    // Simulate split starting below 28px menu bar, with 40px top header (bottom=68) & empty top spacer inside pane
    h.split._rect = { left: 0, top: 28, right: 1280, bottom: 800, width: 1280, height: 772 };
    h.crumbGroup.parentElement._rect = { left: 0, top: 28, right: 1280, bottom: 68, width: 1280, height: 40 };
    const topSpacer = h.makeEl('div', { class: 'h-10 app-region-drag' });
    topSpacer._rect = { left: 0, top: 28, right: 290, bottom: 68, width: 290, height: 40 };
    h.pane.insertBefore(topSpacer, h.pane.firstChild);

    // Collapse to zero mode
    h.dispatchWin('click', { target: h.toggleBtn });
    assert.equal(h.html.getAttribute('data-ag-cs-sb-zero'), '1');

    // Hover left edge -> floating card opens below header bar (40px + 6px = 46px) & hides empty internal top spacer
    h.dispatchWin('pointermove', { clientX: 4, clientY: 200, target: h.convView });
    await wait(85);
    assert.equal(h.ctl.getDebugState().peekState, 'in');
    assert.equal(h.html.style.getPropertyValue('--ag-cs-sb-peek-top'), '46px');
    assert.equal(topSpacer.getAttribute('data-ag-cs-sb-spacer'), '1', 'Empty top spacer inside peek card must be collapsed');
    assert.equal(h.toggleBtn.hasAttribute('data-ag-cs-sb-spacer'), false, 'Interactive icon button sibling must never be collapsed as spacer');
    assert.ok(h.doc.querySelector('[data-ag-cs-sb-top-pad="1"]'), 'Top nav wrapper inside peek card must get balanced 8px top padding');

    // Moving within 0..6px left edge gap must keep floating card open (hover bridge)
    h.pane._rect = { left: 6, top: 74, right: 296, bottom: 792, width: 290, height: 718 };
    h.dispatchWin('pointermove', { clientX: 2, clientY: 200, target: h.convView });
    await wait(320);
    assert.equal(h.ctl.getDebugState().peekState, 'in', 'Hovering 0..6px left gap must bridge and stay open');

    // Leaving right into main view auto-hides & restores internal top spacer for normal pinned mode
    h.dispatchWin('pointermove', { clientX: 500, clientY: 200, target: h.convView });
    await wait(320);
    assert.equal(h.ctl.getDebugState().peekState, false);
    assert.equal(topSpacer.hasAttribute('data-ag-cs-sb-spacer'), false, 'Top spacer attribute must be cleared when peek closes');
    assert.equal(h.doc.querySelector('[data-ag-cs-sb-top-pad="1"]'), null, 'Top pad attribute must be cleared when peek closes');

    // Verify floating card CSS invariants
    const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
    assert.ok(css.includes('top:var(--ag-cs-sb-peek-top,48px)!important'));
    assert.ok(css.includes('left:6px!important'));
    assert.ok(css.includes('border-radius:14px!important'));
    assert.ok(css.includes('[data-ag-cs-sb-spacer="1"]'));
    assert.ok(css.includes('[data-ag-cs-sb-top-pad="1"]'));
  } finally {
    h.ctl.destroy();
    assert.equal(h.html.style.getPropertyValue('--ag-cs-sb-peek-top'), '');
  }
});

test('Prompt outline trigger & popover hide when sidebar is collapsed while keeping native turn dots intact', () => {
  const h = createHarness({ motionLevel: 'off' });
  try {
    // 1. Expanded: outline works normally
    assert.equal(h.ctl.openNavOutline(h.navRail), true);
    assert.equal(h.ctl.getDebugState().outlineOpen, true);

    // 2. Collapse into 0px zero mode -> closes active outline & blocks re-opening
    h.dispatchWin('click', { target: h.toggleBtn });
    assert.equal(h.html.getAttribute('data-ag-cs-sb-zero'), '1');
    assert.equal(h.ctl.getDebugState().outlineOpen, false, 'Collapsing sidebar must close open outline popover');
    assert.equal(h.ctl.openNavOutline(h.navRail), false, 'Outline must stay disabled while sidebar is collapsed');

    // 3. Expand back -> outline works again
    h.dispatchWin('click', { target: h.toggleBtn });
    assert.equal(h.html.hasAttribute('data-ag-cs-sb-zero'), false);
    assert.equal(h.ctl.openNavOutline(h.navRail), true, 'Expanding sidebar must restore prompt outline');

    // 4. Native collapse (pane unmounted) -> stamps data-ag-cs-sb-native-col="1" & blocks outline
    h.pane.remove();
    h.ctl.syncSidebarHoverPeek();
    assert.equal(h.html.getAttribute('data-ag-cs-sb-native-col'), '1');
    assert.equal(h.ctl.getDebugState().outlineOpen, false);
    assert.equal(h.ctl.openNavOutline(h.navRail), false);

    // 5. CSS hides only outline trigger & popover on collapse, preserving native conversation-navigator dots
    const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
    assert.ok(
      css.includes('&:is([data-ag-cs-sb-zero="1"],[data-ag-cs-sidebar-collapsed="1"],[data-ag-cs-sb-native-col="1"]) :is(.ag-cs-nav-outline-trigger,.ag-cs-nav-outline-popover){display:none!important}')
    );
    assert.equal(css.includes('[data-testid="conversation-navigator"]{display:none'), false);
  } finally {
    h.ctl.destroy();
    assert.equal(h.html.hasAttribute('data-ag-cs-sb-native-col'), false);
  }
});

