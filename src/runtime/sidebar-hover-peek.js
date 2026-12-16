// OpenChamber-style Sidebar Hover-Peek Controller (src/runtime/sidebar-hover-peek.js)
(function (r, f) {
  'use strict';
  const a = f();
  if (typeof module === 'object' && module?.exports) module.exports = a;
  for (const g of [r, typeof globalThis !== 'undefined' && globalThis, typeof window !== 'undefined' && window]) {
    if (g) g.__agPrismSidebarHoverPeek = a;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const PEEK_PASSIVE = { passive: true }, PEEK_W_KEY = 'ag-prism:sbPeekW';
  const A_Z = 'data-ag-cs-sb-zero', A_PK = 'data-ag-cs-sb-peek', A_PP = 'data-ag-cs-sb-peek-pane', A_EB = 'data-ag-cs-sb-expand-btn', A_HP = 'data-ag-cs-sb-hdr-pad', A_TN = 'data-ag-cs-sb-top-nav', A_SC = 'data-ag-cs-sidebar-collapsed', A_SP = 'data-ag-cs-sb-spacer', A_PT = 'data-ag-cs-sb-pt-trim', A_MT = 'data-ag-cs-sb-mt-trim', A_TP = 'data-ag-cs-sb-top-pad', A_NC = 'data-ag-cs-sb-native-col';
  const S_TB = '[data-testid="pane-titlebar-toolbar"]', S_BC = '[data-testid="breadcrumb-segment"]', S_AUX = '[data-testid="aux-pane-split"]', S_TRIG = '.ag-cs-nav-outline-trigger', S_NT = '[data-testid="conversation-navigator-turn"]', S_NG = '[data-testid="conversation-navigator-group"]';
  const PEEK_POPUP_SEL = '[role="menu"],[role="dialog"],[role="alertdialog"],[role="listbox"],[data-testid="context-menu-popup"],[data-testid="context-menu-submenu-popup"],.agy-overlay:not([data-hover-card-popup]),.ag-cs-ctx-menu';
  const SB_TOGGLE_TIDS = new Set('sidebar-toggle|sidebar-toggle-button|toggle-sidebar-button|sidebar-collapse-button'.split('|'));
  const SB_NON_TOGGLE = new Set('toggle-aux-sidebar|toggle-overview-panel|sidebar-add-project-button|app-icon-new-conversation-button|sidebar-search-button|new-conversation-button|automations-button|settings-button'.split('|'));
  const SB_TOGGLE_LBL_RE = /(?:toggle|open|close|show|hide|collapse|expand)[\s_-]+(?:the[\s_-]+)?(?:side[\s_-]*panel|sidebar)|sidebar[\s_-]*(?:toggle|collapse|expand)|切换侧边栏|切換側邊欄|折叠侧边栏|收起侧边栏|展開側邊欄|展开侧边栏|サイドバー/i;

  const ga = (e, k) => e?.getAttribute?.(k), sa = (e, k, v) => e?.setAttribute?.(k, String(v)), ha = (e, k) => Boolean(e?.hasAttribute?.(k)), ra = (e, k) => e?.removeAttribute?.(k), raIf = (e, k) => { if (e && ha(e, k)) ra(e, k); };
  const qs = (e, s) => e?.querySelector?.(s) || null, qa = (e, s) => e?.querySelectorAll?.(s) || [], cl = (e, s) => e?.closest?.(s) || null, rc = (e) => e?.getBoundingClientRect?.() || null;
  const isM = (e, s) => Boolean(e && (typeof e.matches === 'function' ? e.matches(s) : cl(e, s) === e)), tagU = (e) => String(e?.tagName || '').toUpperCase();
  const isElementLike = (n) => Boolean(n && (n.nodeType === 1 || (n.nodeType === undefined && typeof n.tagName === 'string'))), isDescOf = (a, n) => { for (let p = n; p; p = p.parentElement) if (p === a) return true; return false; };
  function isEditableElement(el) {
    if (!el) return false;
    const tag = tagU(el);
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (ga(el, 'contenteditable') === 'true' || el.isContentEditable === true) return true;
    return Boolean(cl(el, '[contenteditable="true"], input, textarea, select, [role="textbox"]'));
  }

  function mkPanelLeftSvg(doc) {
    const mkN = (t, a) => {
      const n = doc.createElementNS ? doc.createElementNS('http://www.w3.org/2000/svg', t) : doc.createElement(t);
      for (const k in a) sa(n, k, a[k]);
      return n;
    };
    const svg = mkN('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
    svg.appendChild(mkN('rect', { x: 3, y: 4, width: 18, height: 16, rx: 3 }));
    svg.appendChild(mkN('path', { d: 'M9 4v16' }));
    return svg;
  }

  const stopEv = (ev) => { ev.preventDefault?.(); ev.stopImmediatePropagation?.(); }, clrT = (id) => { if (id) clearTimeout(id); return 0; }, noop = () => {}, no = () => false;

  function create(opts = {}) {
    const {
      doc = typeof document !== 'undefined' ? document : null,
      win = typeof window !== 'undefined' ? window : null,
      getLang = () => 'en',
      getConfig = () => ({}),
      isDead = no,
      isReducedMotionNow = no,
      mut = (fn) => fn(),
      setA = (el, k, v) => { if (el && ga(el, k) !== v) sa(el, k, v); },
      markNoTr = (e) => e,
      isOutlineOpen = no,
      closeNavOutline = noop,
      onPeekOpened = noop,
    } = opts;
    const raQ = (r, a) => { for (const n of qa(r || doc, `[${a}]`)) ra(n, a); };

    let peekState = false, peekOriginMode = null, peekDwellTid = 0, peekHideTid = 0, peekOutTid = 0, peekMountTid = 0;
    let peekAnimPane = null, peekAnimHandler = null, peekBoundPane = null, peekPaneEnterHandler = null, peekPaneLeaveHandler = null;
    let peekBaselinePopups = new WeakSet(), peekBypassClick = false, peekUnmountedWaiting = false;
    let lastPeekPane = null, peekExpandBtn = null, peekHdrPadEl = null, peekTopNavEl = null, peekWidthPx = 256;
    let destroyed = false;
    try { const sw = Number(win?.localStorage?.getItem?.(PEEK_W_KEY) || 0); if (sw >= 220 && sw <= 420) peekWidthPx = Math.round(sw); } catch {}

    const dEl = () => doc?.documentElement;
    const setVar = (k, v) => { try { dEl()?.style?.setProperty?.(k, v); } catch {} };
    const rmVar = (k) => { try { dEl()?.style?.removeProperty?.(k); } catch {} };
    const dead = () => destroyed || isDead();
    const isPeekEnabled = () => (getConfig() || {}).sidebarHoverPeek !== 'off';

    function applyPeekWidth(w, persist) {
      const n = Math.max(220, Math.min(420, Math.round(Number(w) || 0)));
      if (!n) return;
      peekWidthPx = n;
      setVar('--ag-cs-sb-peek-w', n + 'px');
      if (persist) { try { win?.localStorage?.setItem?.(PEEK_W_KEY, String(n)); } catch {} }
    }
    function isSidebarPaneEl(el) {
      if (!isElementLike(el)) return false;
      const tid = ga(el, 'data-testid') || '';
      if (tid === 'sidebar-sash' || tid === 'aux-pane-split' || qs(el, S_AUX)) return false;
      return Boolean(ha(el, 'data-ag-cs-sb-pane') || qs(el, '[data-testid="sidebar-navigation-items"],[data-testid="conversation-list-sidebar"],[data-testid="settings-button"],[data-testid="new-conversation-button"],[data-testid="sidebar-toggle"],[data-testid="sidebar-toggle-button"]'));
    }
    function getSidebarParts() {
      const split = doc ? qs(doc, '[data-testid="sidebar-split"]') : null;
      if (!split) return { split: null, pane: null, sash: null, main: null };
      const kids = Array.from(split.children || []);
      const pane = isSidebarPaneEl(kids[0]) ? kids[0] : null;
      const sash = pane && kids[1] && ga(kids[1], 'data-testid') !== 'aux-pane-split' && !qs(kids[1], S_AUX) ? kids[1] : null;
      let main = qs(split, S_AUX) || kids[kids.length - 1] || null;
      if (main === pane || main === sash) main = null;
      return { split, pane, sash, main };
    }
    const markSidebarParts = (pane, sash) => {
      if (pane || sash) mut(() => { if (pane) setA(pane, 'data-ag-cs-sb-pane', '1'); if (sash) setA(sash, 'data-ag-cs-sb-sash', '1'); });
    };
    function rememberSidebarWidth() {
      const h = dEl(), { pane } = getSidebarParts();
      if (!h || !pane || peekState || ga(h, A_Z) === '1' || ga(h, A_SC) === '1') return;
      const r = rc(pane), w = r && typeof r.width === 'number' ? r.width : pane.offsetWidth || 0;
      if (w >= 140) applyPeekWidth(w, true);
    }
    function isPaneHiddenOrZero(pane) {
      if (!pane || pane.hidden || ga(pane, 'data-collapsed') === 'true') return true;
      const st = win?.getComputedStyle?.(pane);
      if (st && (st.display === 'none' || st.visibility === 'hidden')) return true;
      const r = rc(pane);
      return Boolean(r && typeof r.width === 'number' && r.width <= 2);
    }
    function getCollapseMode() {
      const h = dEl();
      if (!h) return null;
      const { split, pane } = getSidebarParts();
      if (!split) return null;
      if (ga(h, A_Z) === '1') return pane ? 'zero' : 'native-unmounted';
      if (ga(h, A_SC) === '1' && pane) return 'rail';
      if (!pane) return 'native-unmounted';
      if (peekState) return peekOriginMode === 'native-retained' ? 'native-retained' : null;
      return isPaneHiddenOrZero(pane) ? 'native-retained' : null;
    }
    function isSidebarCollapsedNow() {
      const h = dEl();
      if (h && (ga(h, A_Z) === '1' || ga(h, A_SC) === '1' || ga(h, A_NC) === '1')) return true;
      return Boolean(getCollapseMode());
    }
    function isPrimarySidebarToggleBtn(btn) {
      if (!btn || tagU(btn) !== 'BUTTON') return false;
      if (ha(btn, A_EB)) return true;
      const tid = String(ga(btn, 'data-testid') || '');
      if (SB_NON_TOGGLE.has(tid) || cl(btn, `${S_TB},[data-testid="overview-panel"],[role="dialog"],#ag-cs-settings-sec,[data-testid="sidebar-navigation-items"],[data-testid="conversation-list-sidebar"]`)) return false;
      if (SB_TOGGLE_TIDS.has(tid) || ga(btn, 'data-ag-cs-icon-injected') === 'panel-left' || qs(btn, 'svg.lucide-panel-left,[class*="lucide-panel-left"]')) return true;
      if (ga(btn.previousElementSibling, 'data-testid') === 'app-icon-new-conversation-button') return true;
      const meta = `${tid} ${ga(btn, 'aria-label') || ''} ${ga(btn, 'title') || ''} ${ga(btn, 'data-tooltip-id') || ''}`;
      return Boolean(meta.trim() && SB_TOGGLE_LBL_RE.test(meta));
    }
    function isBtnVisible(b) {
      if (!b || b.isConnected === false || b.hidden || ga(b, 'aria-hidden') === 'true' || b.style?.display === 'none' || b.style?.visibility === 'hidden') return false;
      const st = win?.getComputedStyle?.(b);
      return !(st && (st.display === 'none' || st.visibility === 'hidden'));
    }
    function findNativeHeaderExpandBtn(scope, excludePane) {
      if (!scope) return null;
      for (const b of qa(scope, 'button')) if (!ha(b, A_EB) && (!excludePane || !isDescOf(excludePane, b)) && isPrimarySidebarToggleBtn(b) && isBtnVisible(b)) return b;
      return null;
    }
    function findFloatingTopNav(pane) {
      if (!doc) return null;
      const appBtn = qs(doc, '[data-testid="app-icon-new-conversation-button"]');
      const anchor = (appBtn && (!pane || !isDescOf(pane, appBtn)) ? appBtn : null) || findNativeHeaderExpandBtn(doc, pane);
      if (!anchor) return null;
      let bar = anchor.parentElement, ar = rc(anchor);
      let left = ar ? ar.left : 0, top = ar ? ar.top : 0, right = ar ? ar.right : 0, bottom = ar ? ar.bottom : 0, bestBar = bar || anchor;
      for (let d = 0; d < 4 && bar && bar !== doc.body && bar !== dEl(); d++, bar = bar.parentElement) {
        if (qs(bar, `${S_BC},${S_TB},${S_AUX}`)) break;
        const r = rc(bar);
        if (!r || r.width <= 0 || r.height <= 0) continue;
        if (r.height > 64 || r.width > 360 || r.left > 48) break;
        bestBar = bar; left = Math.min(left || r.left, r.left); top = Math.min(top || r.top, r.top); right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom);
      }
      const sb = qs(doc, '[data-testid="sidebar-search-button"]');
      if (sb && (!pane || !isDescOf(pane, sb))) {
        const sr = rc(sb);
        if (sr && sr.width > 0 && sr.right > 0 && sr.right < 360 && (!top || Math.abs(sr.top - top) < 28)) { right = Math.max(right, sr.right); bottom = Math.max(bottom, sr.bottom); }
      }
      if (bestBar) for (const b of qa(bestBar, 'button')) {
        const br = rc(b);
        if (br && br.width > 0 && br.right > 0 && br.right < 360) { right = Math.max(right, br.right); bottom = Math.max(bottom, br.bottom); }
      }
      return right > 20 ? { bar: bestBar, left, top, right, bottom } : null;
    }
    function findMainHeaderRow(main, nav) {
      if (!main) return null;
      const tb = qs(main, S_TB), bc = qs(main, S_BC), limR = nav ? nav.right + 12 : 9999;
      let hdr = null;
      if (bc) for (let cur = bc.parentElement; cur && cur !== main && cur !== doc.body; cur = cur.parentElement) {
        const cr = rc(cur);
        if (cr && cr.height > 68) break;
        if (!cr || cr.left < limR) hdr = cur;
        if (qs(cur, S_TB)) break;
      }
      if (!hdr && tb) for (let cur = tb.parentElement; cur && cur !== main && cur !== doc.body; cur = cur.parentElement) {
        const cr = rc(cur);
        if (cr && cr.height > 68) break;
        if (!cr || cr.left < limR) { hdr = cur; break; }
      }
      return hdr;
    }
    function syncPeekCardTop() {
      const h = dEl();
      if (!h || !doc) return;
      const { split, pane, main } = getSidebarParts(), sr = rc(split), nav = findFloatingTopNav(pane);
      const hdr = (peekHdrPadEl && peekHdrPadEl.isConnected !== false ? peekHdrPadEl : null) || findMainHeaderRow(main, nav);
      const hr = rc(hdr), sTop = sr ? sr.top : 0;
      let hdrH = 0, aboveSplit = false;
      for (const b of [hr?.bottom, nav?.bottom]) {
        if (b > 0) {
          if (b <= sTop + 4) aboveSplit = true;
          else if (b - sTop < 96) hdrH = Math.max(hdrH, b - sTop);
        }
      }
      setVar('--ag-cs-sb-peek-top', (hdrH > 0 ? Math.max(30, Math.min(92, Math.round(hdrH + 6))) : aboveSplit ? 6 : 48) + 'px');
    }
    function clearPeekTopSpacer(scope) {
      const root = scope || doc;
      if (!root) return;
      mut(() => {
        for (const a of [A_SP, A_PT, A_MT, A_TP]) raQ(root, a);
        if (scope && isElementLike(scope)) { raIf(scope, A_PT); raIf(scope, A_MT); raIf(scope, A_TP); }
      });
    }
    function syncPeekTopSpacer(pane) {
      if (!pane) return;
      const anchor = qs(pane, '[data-testid="new-conversation-button"],[data-testid="sidebar-navigation-items"],[data-testid="conversation-list-sidebar"]');
      if (!anchor) return;
      const spacers = [], pts = [], mts = [];
      const topPadEl = cl(anchor, '[data-testid="sidebar-navigation-items"]') || anchor.parentElement || pane;
      for (let cur = anchor; cur && cur !== pane.parentElement; cur = cur.parentElement) {
        const st = win?.getComputedStyle?.(cur);
        const pt = parseFloat(st?.paddingTop || cur.style?.paddingTop || '0') || 0;
        if (pt >= 24 && pt <= 84) pts.push(cur);
        const mt = parseFloat(st?.marginTop || cur.style?.marginTop || '0') || 0;
        if (mt >= 24 && mt <= 84) mts.push(cur);
        if (cur !== pane) {
          const S_INT = 'button,a,input,textarea,select,[role="button"]';
          for (let prev = cur.previousElementSibling; prev; prev = prev.previousElementSibling) {
            if (String(prev.textContent || '').trim() || isM(prev, S_INT) || Array.from(qa(prev, S_INT)).some(isBtnVisible)) continue;
            const pr = rc(prev), cls = String(prev.className || '');
            if ((pr && pr.height >= 20 && pr.height <= 80) || /\b(?:h-(?:8|9|10|11|12|14|\[)|min-h-(?:8|9|10|11|12))\b/.test(cls)) spacers.push(prev);
          }
        }
        if (cur === pane) break;
      }
      mut(() => {
        for (const el of spacers) setA(el, A_SP, '1');
        for (const el of pts) setA(el, A_PT, '1');
        for (const el of mts) setA(el, A_MT, '1');
        if (topPadEl) setA(topPadEl, A_TP, '1');
      });
    }
    function clearTopNavClearance() {
      const h = dEl();
      if (peekHdrPadEl || peekTopNavEl || h?.style?.getPropertyValue?.('--ag-cs-sb-hdr-pad')) {
        mut(() => {
          raIf(peekHdrPadEl, A_HP); raIf(peekTopNavEl, A_TN);
          raQ(doc, A_HP); raQ(doc, A_TN);
          rmVar('--ag-cs-sb-hdr-pad');
        });
      }
      peekHdrPadEl = peekTopNavEl = null;
    }
    function syncTopNavClearance(isZero) {
      if (!doc || !isZero) return clearTopNavClearance();
      const { pane, main } = getSidebarParts(), nav = findFloatingTopNav(pane);
      if (!nav || !main) return clearTopNavClearance();
      const hdr = findMainHeaderRow(main, nav);
      mut(() => {
        if (peekTopNavEl && peekTopNavEl !== nav.bar) raIf(peekTopNavEl, A_TN);
        if (nav.bar) { setA(nav.bar, A_TN, '1'); peekTopNavEl = nav.bar; }
        if (peekHdrPadEl && peekHdrPadEl !== hdr) raIf(peekHdrPadEl, A_HP);
        if (hdr) {
          const hr = rc(hdr), pad = Math.max(0, Math.ceil(nav.right + 12 - (hr ? hr.left : 0)));
          setVar('--ag-cs-sb-hdr-pad', pad + 'px');
          setA(hdr, A_HP, '1'); peekHdrPadEl = hdr;
        }
      });
      syncPeekCardTop();
    }
    function ensureHeaderExpandBtn(show) {
      if (!doc) return;
      const rmExp = () => {
        if (peekExpandBtn || qs(doc, `[${A_EB}="1"]`)) mut(() => { peekExpandBtn?.remove?.(); qa(doc, `[${A_EB}="1"]`).forEach((n) => n.remove()); });
        peekExpandBtn = null;
      };
      if (!show) return rmExp();
      const { pane, main } = getSidebarParts();
      if (!main) return;
      if (findNativeHeaderExpandBtn(doc, pane)) return rmExp();
      const lbl = /^zh/i.test(String(getLang() || '')) ? '展开侧边栏' : 'Expand Sidebar';
      if (peekExpandBtn && peekExpandBtn.isConnected !== false) { setA(peekExpandBtn, 'title', lbl); setA(peekExpandBtn, 'aria-label', lbl); return; }
      const bc = qs(main, S_BC), tb = qs(main, S_TB), tp = tb?.parentElement, tf = tp?.firstElementChild;
      const host = bc?.parentElement || (tf && tf !== tb ? tf : tp) || main.firstElementChild?.firstElementChild;
      if (!host) return;
      mut(() => {
        const b = doc.createElement('button');
        b.className = 'ag-cs-sb-expand-btn';
        markNoTr(b);
        b.type = 'button'; sa(b, A_EB, '1'); sa(b, 'data-ag-no-i18n', ''); sa(b, 'data-ag-owned', '1');
        sa(b, 'aria-label', lbl); sa(b, 'title', lbl);
        b.appendChild(mkPanelLeftSvg(doc));
        if (host.firstChild) host.insertBefore(b, host.firstChild); else host.appendChild(b);
        peekExpandBtn = b;
      });
    }
    function getTopExclusionY() {
      let lim = 0;
      for (const el of [qs(doc, '[data-testid="title-menu-bar"]'), qs(doc, S_TB)?.parentElement || qs(doc, S_BC)?.parentElement]) {
        const r = rc(el);
        if (r && r.bottom > 0 && r.bottom < 140) lim = Math.max(lim, r.bottom);
      }
      return lim > 0 ? lim : 76;
    }
    function isPopupVisible(el) {
      if (!isBtnVisible(el) || ga(el, 'data-state') === 'closed' || ga(el, 'data-open') === 'false' || ga(el, 'data-open') === '0' || ha(el, 'data-closed')) return false;
      if (cl(el, '[data-testid="overview-panel"],[data-testid="title-menu-bar"],.monaco-editor,.agy-toast,.toast-root')) return false;
      const st = win?.getComputedStyle?.(el);
      if (st && (st.opacity === '0' || st.pointerEvents === 'none')) return false;
      if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return false;
      const r = rc(el);
      return !(r && (r.width <= 4 || r.height <= 4));
    }
    const isActiveNewPopup = (el) => Boolean(el && !peekBaselinePopups.has(el) && isPopupVisible(el));
    function isHeldOpen(pane) {
      const ae = doc?.activeElement;
      if (ae && pane && isDescOf(pane, ae) && isEditableElement(ae)) return true;
      for (const p of qa(doc, PEEK_POPUP_SEL)) if (isActiveNewPopup(p)) return true;
      return false;
    }
    function isPointerInPane(pane, ev) {
      if (!pane || !ev) return false;
      if (ev.target && (isDescOf(pane, ev.target) || (cl(ev.target, `[${A_TN}="1"]`) && ev.clientX <= peekWidthPx + 12))) return true;
      const r = rc(pane);
      return Boolean(r && r.width > 10 && r.width <= 460 && r.height > 10 && ev.clientX >= 0 && ev.clientX <= r.right && ev.clientY >= r.top - 10 && ev.clientY <= r.bottom + 8);
    }
    function unbindPeekPaneHover() {
      if (peekBoundPane) {
        try {
          if (peekPaneEnterHandler) peekBoundPane.removeEventListener?.('pointerenter', peekPaneEnterHandler);
          if (peekPaneLeaveHandler) peekBoundPane.removeEventListener?.('pointerleave', peekPaneLeaveHandler);
        } catch {}
      }
      peekBoundPane = peekPaneEnterHandler = peekPaneLeaveHandler = null;
    }
    function bindPeekPaneHover(pane) {
      if (!pane || typeof pane.addEventListener !== 'function' || peekBoundPane === pane) return;
      unbindPeekPaneHover();
      peekBoundPane = pane;
      peekPaneEnterHandler = () => { if (!dead() && peekState) resumePeekIn(); };
      peekPaneLeaveHandler = (ev) => {
        if (dead() || peekState !== 'in') return;
        const rel = ev?.relatedTarget;
        if (rel && (isDescOf(pane, rel) || cl(rel, `[${A_TN}="1"]`))) return;
        if (rel && isActiveNewPopup(cl(rel, PEEK_POPUP_SEL))) return;
        const r = rc(pane);
        if (r && typeof ev?.clientX === 'number' && typeof ev?.clientY === 'number' && ev.clientX >= 0 && ev.clientX <= 8 && ev.clientY >= r.top - 10 && ev.clientY <= r.bottom + 8) return;
        schedulePeekHide();
      };
      pane.addEventListener('pointerenter', peekPaneEnterHandler, PEEK_PASSIVE);
      pane.addEventListener('pointerleave', peekPaneLeaveHandler, PEEK_PASSIVE);
    }
    const cancelPeekDwell = () => { peekDwellTid = clrT(peekDwellTid); };
    const cancelPeekHide = () => { peekHideTid = clrT(peekHideTid); };
    const resumePeekIn = () => { cancelPeekHide(); if (peekState === 'out') { cancelPeekOut(); peekState = 'in'; mut(() => setA(dEl(), A_PK, 'in')); } };
    const hideIfPeek = () => { cancelPeekDwell(); if (peekState === 'in') schedulePeekHide(); };
    function cancelPeekOut() {
      peekOutTid = clrT(peekOutTid);
      if (peekAnimPane && peekAnimHandler) { try { peekAnimPane.removeEventListener?.('animationend', peekAnimHandler); } catch {} }
      peekAnimPane = peekAnimHandler = null;
    }
    function clearPeekTimers() {
      cancelPeekDwell(); cancelPeekHide(); cancelPeekOut();
      peekMountTid = clrT(peekMountTid);
      peekUnmountedWaiting = false;
    }
    function finalizePeekHidden() {
      cancelPeekOut(); unbindPeekPaneHover();
      peekState = false; peekOriginMode = null; peekBaselinePopups = new WeakSet();
      const h = dEl(), p = getSidebarParts().pane || lastPeekPane;
      mut(() => { raIf(h, A_PK); raIf(p, A_PP); });
      clearPeekTopSpacer(p);
      if (p) p.inert = Boolean(h && ga(h, A_Z) === '1');
    }
    function triggerUnmountedNativePeek() {
      if (peekUnmountedWaiting || dead() || !isPeekEnabled()) return;
      const { pane, main } = getSidebarParts(), nativeBtn = findNativeHeaderExpandBtn(main, pane) || findNativeHeaderExpandBtn(doc, pane);
      if (!nativeBtn) return;
      peekUnmountedWaiting = true;
      const h = dEl();
      mut(() => { if (h) setA(h, A_Z, '1'); });
      peekBypassClick = true;
      try { nativeBtn.click?.(); } finally { peekBypassClick = false; }
      let tries = 0;
      const poll = () => {
        peekMountTid = 0;
        if (dead() || !isPeekEnabled()) { peekUnmountedWaiting = false; return; }
        const parts = getSidebarParts();
        if (parts.pane) { peekUnmountedWaiting = false; markSidebarParts(parts.pane, parts.sash); ensureHeaderExpandBtn(true); syncTopNavClearance(true); openPeek(); return; }
        if (++tries <= 4) peekMountTid = setTimeout(poll, tries === 1 ? 16 : 40);
        else { peekUnmountedWaiting = false; mut(() => raIf(h, A_Z)); }
      };
      Promise.resolve().then(poll);
    }
    function openPeek() {
      if (dead() || !isPeekEnabled()) return;
      cancelPeekDwell(); cancelPeekHide(); cancelPeekOut();
      const mode = getCollapseMode();
      if (!mode) return;
      if (mode === 'native-unmounted') return triggerUnmountedNativePeek();
      const { pane, sash } = getSidebarParts();
      if (!pane) return;
      if (isOutlineOpen()) closeNavOutline();
      markSidebarParts(pane, sash); applyPeekWidth(peekWidthPx, false); syncPeekCardTop();
      peekBaselinePopups = new WeakSet();
      for (const p of qa(doc, PEEK_POPUP_SEL)) peekBaselinePopups.add(p);
      peekOriginMode = mode; peekState = 'in'; lastPeekPane = pane;
      bindPeekPaneHover(pane);
      if (pane.inert) pane.inert = false;
      mut(() => { if (dEl()) setA(dEl(), A_PK, 'in'); setA(pane, A_PP, '1'); });
      syncPeekTopSpacer(pane);
      win?.requestAnimationFrame?.(() => { if (!dead() && peekState === 'in') syncPeekTopSpacer(pane); });
      onPeekOpened();
    }
    function closePeek(forceInstant = false) {
      cancelPeekDwell(); cancelPeekHide();
      if (!peekState) return;
      if (forceInstant || isReducedMotionNow()) return finalizePeekHidden();
      if (peekState === 'out') return;
      peekState = 'out';
      const p = getSidebarParts().pane || lastPeekPane;
      mut(() => { if (dEl()) setA(dEl(), A_PK, 'out'); });
      if (p && typeof p.addEventListener === 'function') {
        peekAnimPane = p;
        peekAnimHandler = (ev) => { if (!ev?.animationName || ev.animationName === 'ag-sb-peek-out') finalizePeekHidden(); };
        p.addEventListener('animationend', peekAnimHandler);
      }
      peekOutTid = setTimeout(() => { peekOutTid = 0; if (!dead() && peekState === 'out') finalizePeekHidden(); }, 220);
    }
    function schedulePeekHide() {
      if (peekHideTid || peekState !== 'in') return;
      peekHideTid = setTimeout(() => {
        peekHideTid = 0;
        if (dead() || peekState !== 'in') return;
        if (isHeldOpen(getSidebarParts().pane || lastPeekPane)) return schedulePeekHide();
        closePeek(false);
      }, 280);
    }
    function enterSidebarZero() {
      const h = dEl(), { pane, sash } = getSidebarParts();
      if (!h || !pane) return false;
      if (isOutlineOpen()) closeNavOutline();
      rememberSidebarWidth(); markSidebarParts(pane, sash); clearPeekTimers();
      peekState = false; peekOriginMode = null; lastPeekPane = pane;
      applyPeekWidth(peekWidthPx, false);
      mut(() => { raIf(h, A_SC); raIf(h, A_PK); raIf(pane, A_PP); setA(h, A_Z, '1'); });
      pane.inert = true;
      ensureHeaderExpandBtn(true); syncTopNavClearance(true);
      win?.requestAnimationFrame?.(() => { if (!dead() && ga(dEl(), A_Z) === '1') syncTopNavClearance(true); });
      return true;
    }
    function exitSidebarZero() {
      clearPeekTimers(); unbindPeekPaneHover();
      peekState = false; peekOriginMode = null; peekBaselinePopups = new WeakSet();
      const h = dEl(), { pane } = getSidebarParts();
      mut(() => { raIf(h, A_Z); raIf(h, A_PK); raIf(pane, A_PP); raIf(lastPeekPane, A_PP); rmVar('--ag-cs-sb-peek-top'); });
      clearPeekTopSpacer(pane || lastPeekPane);
      if (pane) pane.inert = false;
      if (lastPeekPane) lastPeekPane.inert = false;
      ensureHeaderExpandBtn(false); clearTopNavClearance();
    }
    function promotePeekToPinned() {
      const h = dEl(), mode = getCollapseMode();
      if (mode === 'zero') { exitSidebarZero(); return true; }
      if (mode === 'rail') { clearPeekTimers(); finalizePeekHidden(); mut(() => raIf(h, A_SC)); return true; }
      if (mode === 'native-retained') { clearPeekTimers(); finalizePeekHidden(); return false; }
      return false;
    }
    function syncSidebarHoverPeek() {
      if (dead() || !doc) return;
      const h = dEl(), { pane, sash } = getSidebarParts();
      const m = getCollapseMode();
      const nativeCol = Boolean(m === 'native-unmounted' || m === 'native-retained');
      if (h) { if (nativeCol && ga(h, A_NC) !== '1') mut(() => setA(h, A_NC, '1')); else if (!nativeCol && ha(h, A_NC)) mut(() => ra(h, A_NC)); }
      if (isOutlineOpen() && isSidebarCollapsedNow()) closeNavOutline();
      if (!isPeekEnabled()) { if (peekState || ga(h, A_Z) === '1' || peekExpandBtn) exitSidebarZero(); return; }
      if (pane) { markSidebarParts(pane, sash); rememberSidebarWidth(); }
      const isZero = ga(h, A_Z) === '1';
      ensureHeaderExpandBtn(isZero); syncTopNavClearance(isZero);
      if (isZero && pane && !peekState) pane.inert = true;
      if (peekState && !m) { clearPeekTimers(); finalizePeekHidden(); }
    }
    function toggleSidebarMode(ev) {
      if (peekState) { if (promotePeekToPinned()) stopEv(ev); return; }
      const mode = getCollapseMode();
      if (mode === 'zero') { stopEv(ev); exitSidebarZero(); return; }
      if (mode === 'rail') { stopEv(ev); mut(() => ra(dEl(), A_SC)); return; }
      if (!mode && enterSidebarZero()) stopEv(ev);
    }
    function onWinClickCapture(ev) {
      try {
        const t = ev?.target;
        if (dead() || !t?.closest || peekBypassClick || !isPeekEnabled()) return;
        const btn = cl(t, 'button');
        if (!btn || !isPrimarySidebarToggleBtn(btn)) return;
        if (ha(btn, A_EB)) { stopEv(ev); exitSidebarZero(); return; }
        toggleSidebarMode(ev);
      } catch {}
    }
    function onWinPointerMove(ev) {
      try {
        if (dead() || !isPeekEnabled() || !ev) return;
        if (ev.pointerType && ev.pointerType !== 'mouse') return;
        if (ev.buttons && ev.buttons !== 0) return cancelPeekDwell();
        const mode = getCollapseMode();
        if (!mode) { if (peekState) { clearPeekTimers(); finalizePeekHidden(); } return; }
        const { pane } = getSidebarParts();
        if (peekState === 'in' || peekState === 'out') {
          if (isPointerInPane(pane || lastPeekPane, ev) || isActiveNewPopup(cl(ev.target, PEEK_POPUP_SEL))) resumePeekIn();
          else if (peekState === 'in') schedulePeekHide();
          return;
        }
        if (ev.clientY < getTopExclusionY() || ev.clientX < 0) return cancelPeekDwell();
        let inEdge = false;
        if (mode === 'rail') {
          const r = rc(pane);
          inEdge = ev.clientX <= (r && r.width > 10 ? Math.max(54, r.right) : 54);
        } else {
          if (cl(ev.target, '.ag-cs-nav-outline-popover')) return cancelPeekDwell();
          const overNav = isOutlineOpen() || Boolean(cl(ev.target, `${S_TRIG},${S_NT},${S_NG}`));
          inEdge = ev.clientX <= (overNav ? 6 : 24);
        }
        if (inEdge) { if (!peekDwellTid) peekDwellTid = setTimeout(() => { peekDwellTid = 0; if (!dead()) openPeek(); }, 60); }
        else cancelPeekDwell();
      } catch {}
    }
    const onWinPointerOut = (ev) => { try { if (!dead() && ev && !ev.relatedTarget) hideIfPeek(); } catch {} };
    const onWinBlur = () => { try { if (!dead()) hideIfPeek(); } catch {} };
    function onWinPointerDownCapture(ev) {
      try {
        if (dead() || peekState !== 'in' || !ev?.target) return;
        const t = ev.target, p = getSidebarParts().pane || lastPeekPane;
        if ((p && isDescOf(p, t)) || isActiveNewPopup(cl(t, PEEK_POPUP_SEL)) || cl(t, `[${A_EB}="1"]`)) return;
        const btn = cl(t, 'button');
        if (btn && isPrimarySidebarToggleBtn(btn)) return;
        closePeek(false);
      } catch {}
    }
    function onWinKeyDownCapture(ev) {
      try {
        if (dead() || !ev || !isPeekEnabled()) return;
        if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && String(ev.key || '').toLowerCase() === 'b' && !isEditableElement(ev.target) && !cl(ev.target, '[role="dialog"],.monaco-editor')) {
          toggleSidebarMode(ev);
        }
      } catch {}
    }
    function handleEscapeKey(ev) {
      if (peekState === 'in' && !ev?.isComposing && ev?.keyCode !== 229 && !isHeldOpen(getSidebarParts().pane || lastPeekPane)) {
        closePeek(false);
        ev?.preventDefault?.();
        return true;
      }
      return false;
    }

    const winEvs = [
      ['click', onWinClickCapture, true],
      ['keydown', onWinKeyDownCapture, true],
      ['pointermove', onWinPointerMove, PEEK_PASSIVE],
      ['pointerout', onWinPointerOut, PEEK_PASSIVE],
      ['pointerdown', onWinPointerDownCapture, true],
      ['blur', onWinBlur, false],
    ];
    if (win?.addEventListener) for (const [e, fn, o] of winEvs) win.addEventListener(e, fn, o);

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      exitSidebarZero();
      if (win?.removeEventListener) {
        try { for (const [e, fn, o] of winEvs) win.removeEventListener(e, fn, o); } catch {}
      }
      if (doc?.querySelectorAll) {
        mut(() => {
          for (const k of ['data-ag-cs-sb-pane', 'data-ag-cs-sb-sash', A_PP]) raQ(doc, k);
          raIf(dEl(), A_NC);
          rmVar('--ag-cs-sb-peek-w');
        });
      }
      lastPeekPane = peekExpandBtn = peekHdrPadEl = peekTopNavEl = null;
    }

    return {
      isSidebarCollapsedNow,
      syncSidebarHoverPeek,
      rememberSidebarWidth,
      exitSidebarZero,
      handleEscapeKey,
      getState: () => ({ peekState, peekWidthPx }),
      destroy,
    };
  }

  return { create };
});
