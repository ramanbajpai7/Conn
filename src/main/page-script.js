// Injected into every page in the preview pane. Installs window.__conn, the
// helper the agent tools call through executeJavaScript.
(() => {
  if (window.__conn && window.__conn.version === 3) return 'already-installed';

  const INTERACTIVE = 'a,button,input,select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=switch],[role=combobox],[role=textbox],[contenteditable=""],[contenteditable=true],[onclick],[tabindex]:not([tabindex="-1"])';
  // Refs number on from where the pane's last document stopped (main passes
  // the seed in as __connRefSeed), so a ref from before a navigation or a
  // reload is never stamped on something else here. One at or under the seed
  // is from an earlier page and resolve() says so.
  const seed = Math.max(0, Number(window.__connRefSeed) || 0);
  let counter = seed;

  // When the page last changed, for settle(). Our own pointer, ripple and ref
  // stamps are not the page changing.
  const OURS = (n) => n && n.nodeType === 1 && (n.id === '__conn-cursor' || n.hasAttribute('data-conn-ripple') || n.hasAttribute('data-conn-overlay'));
  let changedAt = 0;
  try {
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'attributes' && r.attributeName === 'data-conn-ref') continue;
        if (OURS(r.target)) continue;
        if (r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].every(OURS)) continue;
        changedAt = Date.now();
        return;
      }
    }).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  } catch { /* no document yet */ }

  // `anywhere` drops the window around the viewport, for find, which looks
  // through the whole page.
  const isVisible = (el, anywhere) => {
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    if (anywhere) return true;
    if (r.bottom < 0 || r.right < 0) return false;
    if (r.top > (window.innerHeight || 0) * 4) return false; // keep some below-fold context
    return true;
  };

  const label = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria) return aria.trim();
    const labelledby = el.getAttribute('aria-labelledby');
    if (labelledby) {
      const t = labelledby.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ').trim();
      if (t) return t;
    }
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      if (el.id) {
        const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (l?.textContent.trim()) return l.textContent.trim();
      }
      const wrap = el.closest('label');
      if (wrap?.textContent.trim()) return wrap.textContent.trim();
      if (el.placeholder) return el.placeholder;
      if (el.name) return el.name;
    }
    if (el.tagName === 'IMG') return el.alt || '';
    const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    return text.slice(0, 120);
  };

  const role = (el) => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return el.href ? 'link' : 'generic';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'img') return 'image';
    if (/^h[1-6]$/.test(tag)) return 'heading';
    if (tag === 'input') {
      const t = (el.type || 'text').toLowerCase();
      if (t === 'checkbox') return 'checkbox';
      if (t === 'radio') return 'radio';
      if (t === 'submit' || t === 'button' || t === 'reset') return 'button';
      if (t === 'range') return 'slider';
      return 'textbox';
    }
    return 'generic';
  };

  const state = (el) => {
    const bits = [];
    if (el.disabled) bits.push('disabled');
    if (el.checked) bits.push('checked');
    if (el.getAttribute('aria-expanded') === 'true') bits.push('expanded');
    if (el.getAttribute('aria-selected') === 'true') bits.push('selected');
    if (el === document.activeElement) bits.push('focused');
    if (el.value && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
      bits.push(`value=${JSON.stringify(String(el.value).slice(0, 60))}`);
    }
    return bits;
  };

  const ref = (el) => {
    let r = el.getAttribute('data-conn-ref');
    if (!r) {
      r = 'e' + ++counter;
      el.setAttribute('data-conn-ref', r);
    }
    return r;
  };

  /* `opts.match`, when given, keeps only the elements it accepts, judged on
     everything a line shows plus the text and placeholder it may not; only
     those get a ref. find passes it with `anywhere`, and its lines carry no
     indent or iframe rows, since they are hits rather than an outline. */
  function walk(root, out, depth, opts) {
    const nodes = root.querySelectorAll(INTERACTIVE + ',h1,h2,h3,h4,h5,h6,[role=heading],[role=alert],[role=dialog],iframe');
    for (const el of nodes) {
      if (opts.cut) return;
      if (!isVisible(el, opts.anywhere)) continue;
      if (el.tagName === 'IFRAME') {
        let doc = null;
        try { doc = el.contentDocument; } catch { /* cross origin */ }
        if (!opts.match) out.push(`${'  '.repeat(depth)}- iframe ${JSON.stringify(el.src || '')}${doc ? '' : ' (cross-origin, not readable)'}`);
        if (doc) walk(doc, out, opts.match ? 0 : depth + 1, opts);
        continue;
      }
      const r = role(el);
      const name = label(el);
      const rawHref = el.tagName === 'A' && el.href ? el.getAttribute('href') : '';
      if (opts.match && !opts.match([r, name, rawHref, el.placeholder, el.value,
        (el.innerText || el.textContent || '').slice(0, 500)])) continue;
      const bits = state(el);
      const href = rawHref ? ` href=${JSON.stringify(rawHref)}` : '';
      const line = `${'  '.repeat(depth)}- ${r} ${JSON.stringify(name)} [ref=${ref(el)}]${href}${bits.length ? ' ' + bits.join(' ') : ''}`;
      out.push(line);
      if (out.length >= opts.max) { opts.cut = true; return; }
    }
  }

  const resolve = (target) => {
    if (!target) throw new Error('missing target');
    const byRef = /^e\d+$/.test(target);
    const find = (doc) => {
      const el = byRef
        ? doc.querySelector(`[data-conn-ref="${target}"]`)
        : doc.querySelector(target);
      if (el) return el;
      for (const frame of doc.querySelectorAll('iframe')) {
        let child = null;
        try { child = frame.contentDocument; } catch { /* cross-origin */ }
        if (!child) continue;
        const hit = find(child);
        if (hit) return hit;
      }
      return null;
    };
    const el = find(document);
    if (!el) {
      if (byRef && Number(target.slice(1)) <= seed) {
        throw new Error(`stale ref ${target}: it is from before this page loaded (a navigation or reload), take a fresh snapshot`);
      }
      throw new Error(
        `no element for ${JSON.stringify(target)}` +
        (byRef ? ' - it is gone from the page, take a fresh snapshot' : ''),
      );
    }
    return el;
  };

  const center = (el) => {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    let x = r.left + r.width / 2;
    let y = r.top + r.height / 2;
    // Elements inside iframes report coords in the frame viewport. sendInputEvent
    // and the on-page cursor are in the top WebContents, so walk out.
    let win = el.ownerDocument.defaultView;
    while (win && win !== window) {
      const frame = win.frameElement;
      if (!frame) break;
      const fr = frame.getBoundingClientRect();
      x += fr.left;
      y += fr.top;
      win = win.parent;
    }
    return { x, y, rect: { x: r.left, y: r.top, w: r.width, h: r.height } };
  };

  // Where the agent just acted. The pane is a real browser with a human
  // watching it, and a field that fills itself with nothing on screen to
  // explain it reads as the page misbehaving. One pointer, moved rather than
  // redrawn, so a run of actions looks like something crossing the page.
  // Anything appended to the page is styled by the page. example.com alone has
  // a bare `div { opacity: .8 }`, which was quietly making these see-through.
  // Starting from initial puts every property in the inline style, where no
  // selector the page owns can reach it.
  const RESET = 'all:initial;';
  const CURSOR_ID = '__conn-cursor';
  const CURSOR_EASE = 'transform .13s cubic-bezier(.2,.8,.3,1), opacity .18s linear';
  // White fill on a dark outline, which is the one combination that stays
  // legible whatever the page underneath is doing. The tip is the origin, so
  // translating by the hit point puts it exactly where the click lands.
  const ARROW = '<svg viewBox="0 0 20 22" style="all:initial;pointer-events:none;display:block;width:20px;height:22px">'
    + '<path d="M2 1.6 2 17.4 6.3 13.5 9 19.7 12 18.4 9.3 12.3 15.2 12.1Z"'
    + ' style="fill:#fff;stroke:#171b26;stroke-width:1.4;stroke-linejoin:round"/></svg>';
  let cursorFade = null;

  function ripple(x, y) {
    const dot = document.createElement('div');
    dot.dataset.connRipple = '';
    // Wider than the arrow that sits on top of it, or the pointer hides the
    // only part that moves. Filled rather than a ring: a 2px border scaled to
    // .4 is a hairline, and at speed nobody sees a hairline.
    dot.style.cssText = `${RESET}position:fixed;left:${x - 21}px;top:${y - 21}px;width:42px;height:42px;`
      + 'border-radius:999px;background:rgba(181,140,246,.42);'
      + 'box-shadow:0 0 0 2px rgba(181,140,246,.85);'
      + 'pointer-events:none;z-index:2147483646;transform:scale(.35);'
      + 'transition:transform .45s ease-out, opacity .45s ease-in';   // ease-in holds it solid, then drops
    document.body.appendChild(dot);
    requestAnimationFrame(() => { dot.style.transform = 'scale(1.25)'; dot.style.opacity = '0'; });
    setTimeout(() => dot.remove(), 520);
  }

  function mark(x, y, kind) {
    if (!document.body) return;
    let el = document.getElementById(CURSOR_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = CURSOR_ID;
      el.style.cssText = RESET + 'position:fixed;left:0;top:0;pointer-events:none;z-index:2147483647;opacity:0;';
      el.style.transition = CURSOR_EASE;
      el.innerHTML = ARROW;
      document.body.appendChild(el);
    }
    // Arriving after a fade, land on the spot instead of gliding the width of
    // the page to reach it. Reading the box forces the jump to take effect
    // before the easing goes back on.
    if (el.style.opacity !== '1') {
      el.style.transition = 'none';
      el.style.transform = `translate(${x}px, ${y}px)`;
      el.getBoundingClientRect();
      el.style.transition = CURSOR_EASE;
    }
    el.style.opacity = '1';
    el.style.transform = `translate(${x}px, ${y}px)`;
    if (kind === 'click') ripple(x, y);

    clearTimeout(cursorFade);
    cursorFade = setTimeout(() => { el.style.opacity = '0'; }, 1800);
  }

  window.__conn = {
    version: 3,

    // The highest ref handed out, which main carries to the next document.
    refs() { return counter; },

    // Resolves once the page has gone quietMs without changing, or at maxMs.
    // A page that has not changed since the action is quiet already.
    settle(quietMs = 150, maxMs = 1000) {
      const until = Date.now() + maxMs;
      return new Promise((res) => {
        const check = () => {
          const now = Date.now();
          if (now - changedAt >= quietMs || now >= until) return res(now - changedAt >= quietMs);
          setTimeout(check, Math.min(quietMs - (now - changedAt), until - now) + 5);
        };
        check();
      });
    },

    // Snapshot lines whose role, name, text, placeholder, value or href hold
    // query, anywhere on the page rather than near the viewport.
    find(query, max = 20) {
      const q = String(query || '').toLowerCase().trim();
      if (!q) throw new Error('query is empty');
      const out = [];
      const opts = { max, anywhere: true, match: (fields) => fields.some((f) => f && String(f).toLowerCase().includes(q)) };
      walk(document, out, 0, opts);
      if (!out.length) return `no element matches ${JSON.stringify(query)}`;
      if (opts.cut) out.push(`… stopped at ${max} matches; pass max for more, or narrow the query`);
      return out.join('\n');
    },

    // Past max lines the reader is told where it stopped and how to ask for
    // more, rather than handed all of it.
    snapshot(opts = {}) {
      const out = [];
      opts.max = opts.max || 600;
      walk(document, out, 0, opts);
      if (opts.cut) out.push(`… stopped at ${opts.max} lines; pass max for more`);
      const head = [
        `url: ${location.href}`,
        `title: ${JSON.stringify(document.title)}`,
        `viewport: ${window.innerWidth}x${window.innerHeight}  scroll: ${Math.round(window.scrollY)}/${Math.round(document.documentElement.scrollHeight)}`,
        '',
      ];
      return head.concat(out.length ? out : ['(no interactive elements found)']).join('\n');
    },

    // All of it: main makes the cut, with the same rule as every other cap.
    text() {
      return (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n');
    },

    // `show` draws the pointer at the point as well as returning it. The
    // callers that are about to act pass a kind; the ones only measuring, like
    // a targeted screenshot, leave it off and stay out of their own picture.
    point(target, show) {
      const el = resolve(target);
      const c = center(el);
      if (show) mark(c.x, c.y, show);
      return { x: c.x, y: c.y, rect: c.rect, tag: el.tagName.toLowerCase() };
    },

    cursor(x, y, kind) { mark(x, y, kind); return { ok: true }; },

    // Called before a screenshot: the pointer is for the human at the window,
    // and an arrow sitting in the agent's own capture is a thing on the page
    // that is not on the page.
    cursorHide() {
      clearTimeout(cursorFade);
      document.getElementById(CURSOR_ID)?.remove();
      document.querySelectorAll('[data-conn-ripple]').forEach((n) => n.remove());
      return { ok: true };
    },

    fill(target, value) {
      const el = resolve(target);
      const c = center(el);
      mark(c.x, c.y, 'click');
      el.focus();
      if (el.isContentEditable) {
        el.textContent = value;
      } else {
        const proto = el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : el instanceof HTMLInputElement
            ? HTMLInputElement.prototype
            : null;
        const setter = proto && Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, value);
        else el.value = value;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, value: el.value ?? el.textContent };
    },

    select(target, value) {
      const el = resolve(target);
      const c = center(el);
      mark(c.x, c.y, 'click');
      const opt = [...el.options].find((o) => o.value === value || o.label === value || o.text === value);
      if (!opt) throw new Error(`no option matching ${JSON.stringify(value)}`);
      el.value = opt.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, value: el.value };
    },

    focus(target) {
      const el = resolve(target);
      const c = center(el);
      mark(c.x, c.y, 'click');
      el.focus();
      return { ok: true };
    },

    scroll(dy, dx = 0) { window.scrollBy({ top: dy, left: dx, behavior: 'instant' }); return { y: window.scrollY }; },

    scrollTo(target) { const el = resolve(target); center(el); return { y: window.scrollY }; },

    waitFor(selector, timeout = 5000) {
      return new Promise((res, rej) => {
        if (document.querySelector(selector)) return res(true);
        const started = Date.now();
        const obs = new MutationObserver(() => {
          if (document.querySelector(selector)) { obs.disconnect(); res(true); }
        });
        obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
        const timer = setInterval(() => {
          if (Date.now() - started > timeout) {
            clearInterval(timer); obs.disconnect();
            rej(new Error(`timed out waiting for ${selector}`));
          }
        }, 100);
      });
    },

    cssPath(el) {
      if (el.id) return '#' + CSS.escape(el.id);
      const parts = [];
      let node = el;
      while (node && node.nodeType === 1 && parts.length < 5) {
        let part = node.tagName.toLowerCase();
        if (node.id) { parts.unshift('#' + CSS.escape(node.id)); break; }
        const cls = [...node.classList].filter((c) => !/^(is|has)-|active|open|hover/.test(c)).slice(0, 2);
        if (cls.length) part += '.' + cls.map((c) => CSS.escape(c)).join('.');
        const sibs = node.parentElement ? [...node.parentElement.children].filter((n) => n.tagName === node.tagName) : [];
        if (sibs.length > 1) part += `:nth-of-type(${sibs.indexOf(node) + 1})`;
        parts.unshift(part);
        node = node.parentElement;
      }
      return parts.join(' > ');
    },

    // Let the human point at something instead of describing it, then say what
    // is wrong with it without leaving the page. A click picks the element under
    // the pointer; a drag picks the stretch of the page it drew over, for the
    // times the thing is a region (two cards that do not line up, a gap) rather
    // than one node. The note bar is drawn in here
    // rather than as a dialog in the app shell for two reasons: the shell would
    // have to move the whole pane out of its own way to be seen over it, and
    // the thing being described would go with it.
    pick() {
      if (this._resolvePick) this._resolvePick(null);
      return new Promise((resolve) => {
        const box = document.createElement('div');
        const tip = document.createElement('div');
        box.dataset.connOverlay = '';
        tip.dataset.connOverlay = '';
        // The page's own rules must not reach these nodes, which is what
        // all:initial is for. The box is then moved by setting left, top,
        // width and height on their own. Writing the whole cssText again
        // makes Chromium serialize `border-inline: initial` after the border
        // shorthand, and the left and right edges vanish.
        box.style.cssText = RESET
          + 'position:fixed;display:block;box-sizing:border-box;visibility:hidden;pointer-events:none;z-index:2147483647;'
          + 'border:2px solid #b58cf6;background:rgba(181,140,246,.12);'
          + 'transition:left .04s linear,top .04s linear,width .04s linear,height .04s linear';
        for (const side of ['top', 'right', 'bottom', 'left']) {
          box.style.setProperty(`border-${side}`, '2px solid #b58cf6', 'important');
        }
        box.style.setProperty('box-sizing', 'border-box', 'important');
        tip.style.cssText = RESET
          + 'position:fixed;display:block;visibility:hidden;pointer-events:none;z-index:2147483647;'
          + 'background:#171b26;color:#e7e4f2;font:600 11px/1 ui-monospace,monospace;'
          + 'padding:4px 7px;border-radius:5px;white-space:nowrap;'
          + 'box-shadow:0 4px 14px rgba(23,27,38,.28), inset 0 0 0 1px rgba(181,140,246,.7)';
        document.body.append(box, tip);

        let current = null;
        let bar = null;
        let locked = false;
        let settled = false;
        let press = null;      // where the button went down, until it comes up
        let dragging = false;

        const ours = (el) => !!(el && el.closest && el.closest('[data-conn-overlay]'));

        const place = (el) => {
          const r = el.getBoundingClientRect();
          const left = Math.round(r.left);
          const top = Math.round(r.top);
          const width = Math.max(0, Math.round(r.width));
          const height = Math.max(0, Math.round(r.height));
          box.style.visibility = 'visible';
          box.style.left = left + 'px';
          box.style.top = top + 'px';
          box.style.width = width + 'px';
          box.style.height = height + 'px';
          box.style.borderRadius = getComputedStyle(el).borderRadius || '0px';
          if (locked) return r;
          tip.style.visibility = 'visible';
          tip.textContent = `${el.tagName.toLowerCase()}  ${width}\u00d7${height}`;
          const tw = tip.offsetWidth;
          const th = tip.offsetHeight || 20;
          const above = top - th - 4;
          const tipTop = above >= 4 ? above : Math.min(window.innerHeight - th - 4, top + height + 4);
          tip.style.left = `${Math.max(4, Math.min(left, window.innerWidth - tw - 4))}px`;
          tip.style.top = `${Math.round(tipTop)}px`;
          return r;
        };

        const follow = () => { if (current && current.isConnected) place(current); };

        // The drawn rectangle reuses the hover box: square corners, the size in
        // the tip, and nothing under it highlighted while it grows.
        const span = (e) => {
          const left = Math.min(press.x, e.clientX);
          const top = Math.min(press.y, e.clientY);
          return { left, top, width: Math.abs(e.clientX - press.x), height: Math.abs(e.clientY - press.y) };
        };
        const drawSpan = (s) => {
          box.style.visibility = 'visible';
          box.style.left = s.left + 'px';
          box.style.top = s.top + 'px';
          box.style.width = s.width + 'px';
          box.style.height = s.height + 'px';
          box.style.borderRadius = '0px';
          box.style.transition = 'none';
          tip.style.visibility = 'visible';
          tip.textContent = `area  ${Math.round(s.width)}\u00d7${Math.round(s.height)}`;
          tip.style.left = `${Math.max(4, Math.min(s.left, window.innerWidth - tip.offsetWidth - 4))}px`;
          tip.style.top = `${Math.max(4, s.top - (tip.offsetHeight || 20) - 4)}px`;
        };

        // What is inside the area, outermost first: an element wholly inside
        // it, named the way the snapshot names things, and not one already
        // covered by an ancestor on the list. Enough to say which controls the
        // area holds without pasting the page.
        const inside = (s) => {
          const out = [];
          const right = s.left + s.width;
          const bottom = s.top + s.height;
          for (const el of document.body.querySelectorAll('*')) {
            if (out.length >= 12) break;
            if (ours(el) || out.some((o) => o.el.contains(el))) continue;
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height) continue;
            if (r.left < s.left || r.top < s.top || r.right > right || r.bottom > bottom) continue;
            const kind = role(el);
            const name = label(el);
            if (kind === 'generic' && !name) continue;
            out.push({ el, ref: ref(el), role: kind, tag: el.tagName.toLowerCase(), name: name.slice(0, 60) });
          }
          return out.map(({ el, ...rest }) => rest);
        };

        const down = (e) => {
          if (e.button !== 0 || ours(e.target)) return;
          // Nothing the page does on a press should run while it is being
          // pointed at, and a drag must not select its text instead.
          e.preventDefault(); e.stopPropagation();
          press = { x: e.clientX, y: e.clientY };
          dragging = false;
        };
        const up = (e) => {
          if (!press) return;
          e.preventDefault(); e.stopPropagation();
          const was = dragging;
          const s = span(e);
          press = null;
          dragging = false;
          if (!was) return;
          // The click Chromium sends after this press would land on the page
          // once the bar is up and the click handler is gone.
          const eat = (c) => { c.preventDefault(); c.stopPropagation(); };
          document.addEventListener('click', eat, { capture: true, once: true });
          setTimeout(() => document.removeEventListener('click', eat, true), 0);
          const w = Math.round(s.width);
          const h = Math.round(s.height);
          ask({
            area: true,
            ref: null,
            css: null,
            role: 'area',
            tag: 'area',
            name: `${w}\u00d7${h}`,
            text: '',
            rect: { x: Math.round(s.left), y: Math.round(s.top), w, h },
            scroll: { x: Math.round(window.scrollX), y: Math.round(window.scrollY) },
            contains: inside(s),
          }, { left: s.left, top: s.top, right: s.left + s.width, bottom: s.top + s.height });
        };

        const move = (e) => {
          if (press) {
            if (!dragging && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6) return;
            dragging = true;
            current = null;
            drawSpan(span(e));
            return;
          }
          const el = document.elementFromPoint(e.clientX, e.clientY);
          if (!el || ours(el) || el === current) return;
          current = el;
          place(el);
        };
        const finish = (value) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(value);
        };

        // The chosen element keeps its outline while the bar is up, so what you
        // are writing about stays in front of you.
        const ask = (hit, r) => {
          locked = true;
          document.removeEventListener('mousemove', move, true);
          document.removeEventListener('click', click, true);
          document.removeEventListener('mousedown', down, true);
          document.removeEventListener('mouseup', up, true);
          tip.remove();

          bar = document.createElement('div');
          bar.dataset.connOverlay = '';
          bar.style.cssText = RESET + 'position:fixed;z-index:2147483647;display:flex;align-items:center;gap:8px;'
            + 'background:#171b26;border:1px solid #2b3346;border-radius:999px;padding:6px 12px 6px 10px;'
            + 'box-shadow:0 6px 20px rgba(0,0,0,.45);font:13px system-ui,-apple-system,sans-serif';

          const chip = document.createElement('span');
          chip.textContent = hit.role === 'generic' ? hit.tag : hit.role;
          chip.style.cssText = RESET + 'flex:none;color:#d7dce6;font:12px ui-monospace,monospace;'
            + 'background:rgba(181,140,246,.16);box-shadow:inset 0 0 0 1px rgba(181,140,246,.45);'
            + 'border-radius:999px;padding:1px 8px';

          const field = document.createElement('input');
          field.type = 'text';
          field.placeholder = 'Describe the change';
          field.style.cssText = RESET + 'flex:1;min-width:220px;cursor:text;background:none;border:0;outline:0;padding:0;'
            + 'color:#d7dce6;font:13px system-ui,-apple-system,sans-serif';

          const hint = document.createElement('span');
          hint.textContent = '↵';
          hint.style.cssText = RESET + 'flex:none;color:#79839a;font:12px ui-monospace,monospace';

          bar.append(chip, field, hint);
          document.body.appendChild(bar);

          // Below the element where there is room, above it where there is not,
          // and never off the side.
          const bw = bar.getBoundingClientRect().width;
          const below = r.bottom + 8;
          const fits = below + 40 < window.innerHeight;
          bar.style.top = (fits ? below : Math.max(8, r.top - 44)) + 'px';
          bar.style.left = Math.round(Math.max(8, Math.min(r.left, window.innerWidth - bw - 8))) + 'px';

          // The page underneath may be listening for the same keys. Nothing
          // typed in here is meant for it.
          field.addEventListener('keydown', (e) => {
            e.stopPropagation();
            if (e.key === 'Enter') { e.preventDefault(); finish({ ...hit, note: field.value.trim() }); }
            if (e.key === 'Escape') { e.preventDefault(); finish(null); }
          }, true);
          field.focus();
        };

        const click = (e) => {
          e.preventDefault(); e.stopPropagation();
          const el = document.elementFromPoint(e.clientX, e.clientY);
          if (!el || ours(el)) return;
          const r = el.getBoundingClientRect();
          ask({
            ref: ref(el),
            css: window.__conn.cssPath(el),
            role: role(el),
            name: label(el),
            tag: el.tagName.toLowerCase(),
            rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
            text: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120),
          }, r);
        };
        const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); finish(null); } };
        const cleanup = () => {
          if (this._resolvePick === finish) this._resolvePick = null;
          box.remove(); tip.remove(); bar?.remove();
          document.removeEventListener('mousemove', move, true);
          document.removeEventListener('click', click, true);
          document.removeEventListener('mousedown', down, true);
          document.removeEventListener('mouseup', up, true);
          document.removeEventListener('keydown', key, true);
          document.removeEventListener('scroll', follow, true);
          window.removeEventListener('resize', follow);
        };
        this._resolvePick = finish;
        document.addEventListener('mousemove', move, true);
        document.addEventListener('mousedown', down, true);
        document.addEventListener('mouseup', up, true);
        document.addEventListener('click', click, true);
        document.addEventListener('keydown', key, true);
        document.addEventListener('scroll', follow, true);
        window.addEventListener('resize', follow);
      });
    },

    cancelPick() {
      if (this._resolvePick) this._resolvePick(null);
      return { ok: true };
    },

    highlight(target) {
      const el = resolve(target);
      const { rect } = center(el);
      const box = document.createElement('div');
      box.style.cssText = `${RESET}position:fixed;left:${rect.x}px;top:${rect.y}px;width:${rect.w}px;height:${rect.h}px;border:2px solid #f0f;border-radius:3px;pointer-events:none;z-index:2147483647;box-shadow:0 0 0 9999px rgba(0,0,0,.25)`;
      document.body.appendChild(box);
      setTimeout(() => box.remove(), 1200);
      return { ok: true };
    },
  };

  return 'installed';
})();
