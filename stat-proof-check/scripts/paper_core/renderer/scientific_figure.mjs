// The browser receives this function inside the offline reader.
export function initializeScientificFigure(viewer) {
  const live = document.querySelector('.diagram-container > svg');
  if (!live) return null;

  const namespace = 'http://www.w3.org/2000/svg';
  const identity = ['data-node-id', 'data-node-kind', 'data-node-state', 'data-edge-id',
    'data-edge-from', 'data-edge-to', 'data-edge-state', 'data-edge-kind', 'data-edge-badge',
    'data-graph-role', 'data-use-type', 'data-use-regime'];
  const scope = 'svg.proof-static-figure';
  let sequence = 0;

  function svgElement(tag, attributes = {}, text) {
    const element = document.createElementNS(namespace, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    if (text) element.textContent = text;
    return element;
  }

  function withoutLocalPaths(text) {
    return text.replace(/(?:\bfile:\/\/\/|\b[a-z]:[\\/]|\\\\[\w.-]+\\|\/(?:mnt|home|Users|private|tmp|var|opt|srv)\/)[^\s,;"<>]+/gi, '[local file]');
  }

  function portableText(text) {
    return withoutLocalPaths(String(text || '').replace(/\s+/gu, ' ').trim())
      .replace(/\s+(?:Select for (?:statement|the result|details)|Press Enter for details)[^.]*\.?$/i, '');
  }

  function textOf(element) {
    if (!element) return '';
    const copy = element.cloneNode(true);
    for (const rendered of copy.querySelectorAll('.katex-html, annotation, annotation-xml')) rendered.remove();
    return portableText(copy.textContent);
  }

  function figureMetadata(audit) {
    const read = selector => textOf(document.querySelector(selector));
    const title = read('.header h1');
    const noConnections = live.querySelector('path[data-edge-from]') ? ''
      : 'No connections are recorded between the results shown. Their independence is unestablished.';
    if (!audit) {
      const lead = read('.proof-scope-lead');
      const details = read('.proof-scope > p');
      const declaredScope = lead.endsWith('…') && details.startsWith(lead.slice(0, -1)) ? [details] : [lead, details];
      return {
        product: 'Proof Graphify',
        title,
        notes: [read('.proof-reader-before .proof-caption p:nth-child(2)'), ...declaredScope, noConnections,
          "Source map of selected results and their recorded prerequisites. It describes the paper’s argument. Proof validity and the sufficiency of its prerequisites are outside its scope."]
      };
    }

    const report = read('[data-reader-build-kind]') || textOf(document.querySelector('[data-reader-report-state] strong'));
    const requested = read('[data-reader-requested-scope]');
    const progress = read('[data-reader-examination-progress]');
    const coverage = read('[data-reader-coverage-caveat]');
    const limit = read('[data-reader-partial-note]');
    const review = read('[data-reader-review-level]');
    const savedLimits = [...document.querySelectorAll('[data-reader-report-state] [data-proof-limitation]')].map(textOf);
    return {
      product: 'Proof Check',
      title,
      notes: [[report, requested, progress, coverage].filter(Boolean).join(' · '),
        limit ? 'Reported coverage limit. ' + limit : '', review, ...savedLimits, noConnections,
        'Scoped assessments reflect LLM mathematical understanding. Formal proof verification falls outside this report’s scope.']
    };
  }

  function legend(audit) {
    const kinds = [...document.querySelectorAll('.proof-legend[aria-label] li, .proof-legend-list[aria-label="Item kinds"] li')].map(item => {
      const kind = item.getAttribute('data-kind') || [...item.classList].find(name => name.startsWith('k-'))?.slice(2);
      return { text: textOf(item), color: '--kind-' + kind, sample: 'box' };
    });
    const groups = [{ label: 'Item kinds', entries: kinds }];
    const notes = ['Arrows point from prerequisites to the results that use them. A cycle alone does not establish a circular proof.'];
    if (audit) {
      const states = [...document.querySelectorAll('.proof-legend .proof-state-badge')].map(item => {
        const color = [...item.classList].find(name => name.startsWith('s-'))?.slice(2);
        const glyph = textOf(item.querySelector('.proof-state-glyph'));
        return { text: textOf(item).slice(glyph.length).trim(), color: '--state-' + color, symbol: glyph, sample: 'state' };
      });
      groups.push({ label: 'Scoped assessment states', entries: states });
      notes.push('Rings, corner symbols and proof arrows encode assessment state. IR marks independent review (pending, complete, disputed or compromised). Multiple applications use a badge. Context limits still apply.');
      if (live.querySelector('.proof-hypothesis')) notes.push('Hypothesis or setup uses a neutral open arrow and carries no proof verdict.');
    } else {
      notes.push('Dashed arrows flag a connection with an open issue. Badges identify definition uses, proof arguments and regime-specific uses.');
    }
    return { groups, notes };
  }

  function cloneGraph(id, theme) {
    const clone = live.cloneNode(true);
    clone.setAttribute('class', live.getAttribute('class') + ' proof-static-figure');
    clone.setAttribute('data-theme', theme);
    clone.querySelectorAll('script, a, animate, animateMotion, animateTransform, set, .relationship-hit-overlay, .overview-map, [class*="-overlay"], [data-edge-hit], .proof-edge-hit, [data-relationship-hit-key]').forEach(element => element.remove());
    for (const item of [clone, ...clone.querySelectorAll('*')]) {
      const accessibleLabel = item.getAttribute('aria-label');
      const title = item.querySelector(':scope > title');
      if (title) title.textContent = portableText(accessibleLabel || title.textContent);
      for (const { name, value } of [...item.attributes]) {
        if (/^(?:aria-|on)/.test(name) || ['tabindex', 'focusable', 'role', 'style'].includes(name)
            || (name.startsWith('data-') && name !== 'data-theme' && !identity.includes(name))) item.removeAttribute(name);
        else if (name.startsWith('data-') && name !== 'data-theme') item.setAttribute(name, portableText(value));
        else if (name === 'href' && !value.startsWith('#')) item.removeAttribute(name);
      }
    }
    clone.querySelectorAll(':scope > title, :scope > desc').forEach(element => element.remove());
    for (const label of clone.querySelectorAll('text, tspan')) {
      for (const part of label.childNodes) if (part.nodeType === Node.TEXT_NODE) part.textContent = withoutLocalPaths(part.textContent);
    }
    const ids = new Map();
    for (const element of clone.querySelectorAll('[id]')) {
      const previous = element.id, replacement = id + '-' + previous;
      ids.set(previous, replacement);
      element.id = replacement;
    }
    for (const element of clone.querySelectorAll('*')) {
      for (const { name, value } of [...element.attributes]) {
        if (name === 'href' && ids.has(value.slice(1))) element.setAttribute(name, '#' + ids.get(value.slice(1)));
        else if (value.includes('url(#')) element.setAttribute(name, value.replace(/url\(#([^)]+)\)/g,
          (original, target) => ids.has(target) ? 'url(#' + ids.get(target) + ')' : original));
      }
    }
    return clone;
  }

  function figureStyles(clone) {
    // Reuse the SVG paint rules which match the cleaned scientific graph, as
    // Archify's full SVG export does. Scope the rules for the inline print SVG.
    const scoped = rules => [...rules].flatMap(rule => {
      if (rule.constructor.name === 'CSSSupportsRule') return ['@supports ' + rule.conditionText + '{' + scoped(rule.cssRules).join('\n') + '}'];
      const selector = rule.selectorText;
      if (!selector || /:(?:hover|focus|focus-visible|active)\b/.test(selector)) return [];
      try {
        if (!clone.matches(selector) && !clone.querySelector(selector)) return [];
      } catch (_) { return []; }
      return [scope + ':is(' + selector + '), ' + scope + ' :is(' + selector + '){' + rule.style.cssText + '}'];
    });
    const rules = [...document.styleSheets].flatMap(sheet => {
      try { return scoped(sheet.cssRules); } catch (_) { return []; }
    }).join('\n');
    const fontCss = document.getElementById('archify-fonts')?.textContent || '';
    return fontCss + '\n' + rules + '\n' + scope + ' *{cursor:default;pointer-events:none;animation:none!important;transition:none!important}';
  }

  function setTheme(clone, rules) {
    const probe = svgElement('svg', { class: live.getAttribute('class'), 'data-theme': clone.getAttribute('data-theme'),
      style: 'position:absolute;width:0;height:0;visibility:hidden;pointer-events:none' });
    document.body.append(probe);
    try {
      const paint = getComputedStyle(probe);
      const names = new Set(['--bg', '--text', '--text-muted', '--panel-border', '--muted', '--ink',
        ...rules.match(/--[\w-]+/g) || []]);
      for (const name of names) {
        const value = paint.getPropertyValue(name).trim();
        if (value) clone.style.setProperty(name, value);
      }
    } finally { probe.remove(); }
  }

  function figureText(canvas, parent, value, { x, y, width, size, leading, fill, weight = 400 }) {
    const font = 'system-ui, -apple-system, sans-serif';
    canvas.font = weight + ' ' + size + 'px ' + font;
    const lines = [];
    let line = '';
    for (const word of value.split(/\s+/u)) {
      const next = line ? line + ' ' + word : word;
      if (canvas.measureText(next).width <= width) { line = next; continue; }
      if (line) { lines.push(line); line = ''; }
      for (const character of word) {
        if (line && canvas.measureText(line + character).width > width) { lines.push(line); line = ''; }
        line += character;
      }
    }
    if (line) lines.push(line);
    const label = svgElement('text', { x, y, 'data-static-text': '', fill,
      style: 'font:' + weight + ' ' + size + 'px ' + font + ';fill:' + fill });
    lines.forEach((part, index) => label.append(svgElement('tspan', { x, dy: index ? leading : 0 }, part)));
    parent.append(label);
    return y + lines.length * leading;
  }

  function create({ print = false } = {}) {
    const bounds = live.viewBox.baseVal;
    if (!(bounds.width > 0 && bounds.height > 0)) return null;
    const audit = live.classList.contains('proof-audit');
    const metadata = figureMetadata(audit);
    const key = 'proof-figure-' + (++sequence);
    const theme = print ? 'light' : document.documentElement.getAttribute('data-theme') || 'light';
    const clone = cloneGraph(key, theme);
    const style = figureStyles(clone);
    setTheme(clone, style);
    const sample = legend(audit);
    const canvas = document.createElement('canvas').getContext('2d');
    if (!canvas) return null;

    const padding = 26;
    const width = Math.max(760, bounds.width + padding * 2);
    const typeScale = Math.max(1, width / 1300);
    const textWidth = width / typeScale;
    const header = svgElement('g', { transform: 'scale(' + typeScale + ')', 'data-static-heading': '' });
    const foot = svgElement('g', { 'data-static-legend': '' });
    let headerY = padding;
    if (!print) {
      headerY = figureText(canvas, header, metadata.product, { x: padding, y: 34, width: textWidth - 2 * padding, size: 16, leading: 24, fill: 'var(--muted)', weight: 700 });
      headerY = figureText(canvas, header, metadata.title, { x: padding, y: headerY + 18, width: textWidth - 2 * padding, size: 30, leading: 38, fill: 'var(--ink)', weight: 700 });
      for (const note of metadata.notes.filter(Boolean)) {
        headerY = figureText(canvas, header, note, { x: padding, y: headerY + 2, width: textWidth - 2 * padding, size: 15, leading: 21, fill: 'var(--ink)' });
      }
    }
    const graphY = headerY * typeScale + 12;
    const graphX = (width - bounds.width) / 2;
    const geometry = svgElement('g', { transform: 'translate(' + (graphX - bounds.x) + ' ' + (graphY - bounds.y) + ')', 'data-static-graph': '' });
    for (const child of [...clone.children]) {
      if (child.localName === 'defs') continue;
      if (child.localName === 'rect' && child.getAttribute('width') === '100%' && child.getAttribute('height') === '100%') {
        for (const name of ['x', 'y', 'width', 'height']) child.setAttribute(name, bounds[name]);
      }
      geometry.append(child);
    }

    let legendY = 20;
    for (const group of sample.groups) {
      if (!group.entries.length) continue;
      legendY = figureText(canvas, foot, group.label, { x: padding, y: legendY, width: textWidth - 2 * padding, size: 16, leading: 25, fill: 'var(--ink)', weight: 700 });
      let x = padding;
      for (const entry of group.entries) {
        canvas.font = '400 15px system-ui, sans-serif';
        const entryWidth = 35 + canvas.measureText(entry.text).width;
        if (x > padding && x + entryWidth > textWidth - padding) { x = padding; legendY += 25; }
        const color = 'var(' + entry.color + ',var(--muted))';
        if (entry.sample === 'box') foot.append(svgElement('rect', { x, y: legendY - 14, width: 15, height: 15, rx: 2, fill: color }));
        else {
          foot.append(svgElement('circle', { cx: x + 8, cy: legendY - 6, r: 8, fill: color }));
          foot.append(svgElement('text', { x: x + 8, y: legendY - 2, 'text-anchor': 'middle',
            style: 'font:700 11px system-ui,sans-serif;fill:var(--panel)' }, entry.symbol));
        }
        figureText(canvas, foot, entry.text, { x: x + 21, y: legendY, width: textWidth - x - 21, size: 15, leading: 20, fill: 'var(--ink)' });
        x += entryWidth;
      }
      legendY += 27;
    }
    for (const note of sample.notes) {
      legendY = figureText(canvas, foot, note, { x: padding, y: legendY, width: textWidth - 2 * padding, size: 14, leading: 19, fill: 'var(--muted)' });
    }
    const footY = graphY + bounds.height + padding;
    foot.setAttribute('transform', 'translate(0 ' + footY + ') scale(' + typeScale + ')');
    const height = Math.ceil(footY + (legendY + padding) * typeScale);
    const title = svgElement('title', { id: key + '-title' }, metadata.product + ' · ' + metadata.title);
    const desc = svgElement('desc', { id: key + '-desc' }, [...metadata.notes, ...sample.notes].filter(Boolean).join(' '));
    clone.setAttribute('xmlns', namespace);
    clone.setAttribute('width', Math.ceil(width));
    clone.setAttribute('height', height);
    clone.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    clone.setAttribute('role', 'img');
    clone.setAttribute('aria-labelledby', title.id);
    clone.setAttribute('aria-describedby', desc.id);
    clone.append(title, desc, svgElement('style', {}, style),
      svgElement('rect', { width, height, style: 'fill:var(--bg,#fff)' }), header, geometry, foot);
    clone.prepend(title, desc);
    return clone;
  }

  function save(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function png(svg) {
    const figureWidth = Number(svg.getAttribute('width')), figureHeight = Number(svg.getAttribute('height'));
    const scale = Math.min(3, 8192 / Math.max(figureWidth, figureHeight), Math.sqrt(32000000 / (figureWidth * figureHeight)));
    svg.setAttribute('width', Math.max(1, Math.floor(figureWidth * scale)));
    svg.setAttribute('height', Math.max(1, Math.floor(figureHeight * scale)));
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml;charset=utf-8' }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext('2d').drawImage(image, 0, 0);
      return await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    } finally { URL.revokeObjectURL(url); }
  }

  const exportButton = document.getElementById('btn-export');
  const menu = document.getElementById('export-menu');
  const helpButton = document.getElementById('btn-diagram-guide');
  const help = document.getElementById('diagram-guide');
  const status = document.getElementById('proof-export-status');
  function togglePanel(button, panel, open, restoreFocus = false) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (restoreFocus) button.focus({ preventScroll: true });
  }
  function closeSurface() {
    if (!menu.hidden) { togglePanel(exportButton, menu, false, true); return true; }
    if (!help.hidden) { togglePanel(helpButton, help, false, true); return true; }
    return false;
  }
  exportButton.addEventListener('click', () => {
    togglePanel(helpButton, help, false);
    togglePanel(exportButton, menu, menu.hidden);
  });
  helpButton.addEventListener('click', () => {
    togglePanel(exportButton, menu, false);
    togglePanel(helpButton, help, help.hidden);
  });
  document.addEventListener('click', event => {
    if (!menu.hidden && !exportButton.contains(event.target) && !menu.contains(event.target)) togglePanel(exportButton, menu, false);
    if (!help.hidden && !helpButton.contains(event.target) && !help.contains(event.target)) togglePanel(helpButton, help, false);
  });
  menu.addEventListener('click', async event => {
    const button = event.target.closest('[data-format]');
    if (!button) return;
    const format = button.getAttribute('data-format');
    status.textContent = 'Preparing the full graph figure.';
    try {
      const svg = create();
      if (!svg) throw new Error('Figure geometry unavailable');
      const { product, title } = figureMetadata(live.classList.contains('proof-audit'));
      const filename = product.toLowerCase().replace(' ', '-') + '-' +
        (title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100) || 'figure');
      const blob = format === 'png' ? await png(svg) :
        new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml;charset=utf-8' });
      if (!blob) throw new Error('Figure image unavailable');
      save(blob, filename + '.' + format);
      status.textContent = 'Full graph figure downloaded.';
    } catch (_) {
      status.textContent = 'Could not prepare the ' + format.toUpperCase() + ' figure.';
    }
  });

  document.addEventListener('keydown', event => {
    const target = event.target;
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.altKey || event.metaKey ||
        target?.matches('input, textarea, select') || target?.isContentEditable) return;
    const action = {
      '?': () => helpButton.click(), e: () => exportButton.click(), t: () => viewer.theme.toggle(),
      r: () => viewer.routeProbe.toggle({ focusNode: true }), m: () => viewer.radar.toggle(),
      '+': () => viewer.view.zoomIn(), '=': () => viewer.view.zoomIn(), '-': () => viewer.view.zoomOut(),
      '0': () => viewer.view.reset()
    }[event.key.toLowerCase()];
    if (action) { event.preventDefault(); action(); }
  });
  return { create, closeSurface };
}
