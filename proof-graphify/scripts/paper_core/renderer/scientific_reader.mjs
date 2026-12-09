// Shared display components. Scientific records, evidence and graph construction stay in adapters.
import { readFileSync } from 'node:fs';
import { applyTemplate, esc } from './assets/archify/utils.mjs';
import { scanHtml } from './html_scan.mjs';
import { adaptScientificShell, SCIENTIFIC_SHELL_CSS } from './scientific_shell.mjs';
import { buildScientificPrint } from './scientific_print.mjs';

export const KINDS = {
  assumption: ['Assumption', '#60a5fa', '#2563eb'], definition: ['Definition', '#94a3b8', '#475569'],
  lemma: ['Lemma', '#c4b5fd', '#7c3aed'], proposition: ['Proposition', '#a5b4fc', '#4f46e5'],
  theorem: ['Theorem', '#e879f9', '#a21caf'], corollary: ['Corollary', '#67e8f9', '#0e7490'],
  external_result: ['External result', '#cbd5e1', '#64748b'],
};
export const BOX = { w: 170, h: 64, column: 275, row: 108, margin: 36 };
export const SCIENTIFIC_READER_CSS = readFileSync(new URL('./scientific_reader.css', import.meta.url), 'utf8');

// Keep source prerequisites next to their earliest consumer without moving
// consuming results, isolated nodes, or nodes inside a cycle.
export function alignSourcePrerequisites(nodes, incoming, outgoing) {
  for (const node of nodes.values()) {
    const uses = outgoing.get(node.id);
    if (incoming.get(node.id).length || !uses.length) continue;
    const rank = uses.reduce((nearest, use) => Math.min(nearest, nodes.get(use.to).rank - 1), Infinity);
    node.rank = Math.max(node.rank, rank);
  }
}

function replaceOnce(template, original, replacement) {
  if (template.split(original).length !== 2) throw new Error(`Scientific reader adaptation point changed: ${original}`);
  return template.replace(original, () => replacement);
}

function isComposingKey(event) {
  return event.isComposing || event.keyCode === 229;
}

function adaptScientificCamera(template) {
  const changes = [
    ['var viewBox = svg.viewBox && svg.viewBox.baseVal;\n\n      function clamp()', `var viewBox = svg.viewBox && svg.viewBox.baseVal;
      var smallestLabel = Infinity;
      Array.prototype.forEach.call(svg.querySelectorAll('[data-node-id] text[data-node-label]'), function (label) {
        var size = Number(label.getAttribute('font-size'));
        if (Number.isFinite(size) && size > 0) smallestLabel = Math.min(smallestLabel, size);
      });
      if (!Number.isFinite(smallestLabel)) smallestLabel = 14;

      function maximumZoom(metrics) {
        metrics = metrics || contentMetrics();
        if (!metrics) return 3;
        // Keep the ordinary 3x manual range and allow up to 24 CSS px for the
        // smallest label on dense maps. Keep pathological viewBoxes finite.
        var labelAtFit = smallestLabel * metrics.scale;
        return Math.max(3, Math.min(256, Math.floor(24 / labelAtFit * 4) / 4));
      }
      function fitScale() {
        var metrics = contentMetrics();
        return metrics ? metrics.scale : 0;
      }

      function clamp()`],
    ['var width = svg.clientWidth || 1;\n        var height = svg.clientHeight || 1;\n        var scale = Math.min(width / viewBox.width, height / viewBox.height);', `var width = svg.clientWidth;
        var height = svg.clientHeight;
        var scale = Math.min(width / viewBox.width, height / viewBox.height);
        if (!Number.isFinite(scale) || scale <= 0) return null;`],
    ['inBtn.disabled = state.scale >= 3;', 'inBtn.disabled = state.scale >= maximumZoom();'],
    ['next = Math.max(1, Math.min(3, Math.round(next * 4) / 4));', 'next = Math.max(1, Math.min(maximumZoom(), Math.round(next * 4) / 4));'],
    [`var minimumScale = Math.max(1, Math.min(3, Number(options.minimumScale) || 1));
        var requestedScale = Number(options.scale);
        state.scale = Math.max(minimumScale, Math.min(3, Number.isFinite(requestedScale) ? requestedScale : state.scale));`, `var minimumScale = Math.max(1, Number(options.minimumScale) || 1);
        var requestedScale = Number(options.scale);
        state.scale = Math.min(maximumZoom(metrics), Math.max(minimumScale, Number.isFinite(requestedScale) ? requestedScale : state.scale));`],
    ["if (state.mode === 'semantic') syncSemantic();\n          else apply();", `if (state.mode === 'semantic') syncSemantic();
          else {
            var limit = maximumZoom();
            if (state.scale > limit) zoom(limit, { manual: false });
            else apply();
          }`],
    ['centerAt: centerAt,\n        logicalViewport:', `centerAt: centerAt,
        fitScale: fitScale,
        snapshot: function () { return { view: sampleRenderedState(), scrollLeft: container.scrollLeft }; },
        restore: function (snapshot) {
          stopCameraMotion('reader-return', false);
          container.classList.add('is-camera-transaction');
          state = { ...snapshot.view };
          apply();
          // Commit the saved transform while the existing camera rule suppresses transitions.
          svg.getBoundingClientRect();
          container.classList.remove('is-camera-transaction');
          container.scrollTo({ left: snapshot.scrollLeft, behavior: 'instant' });
        },
        logicalViewport:`],
  ];
  for (const [original, replacement] of changes) template = replaceOnce(template, original, replacement);
  return template;
}

export function nearestProofRelationship(event, target) {
  if (!event.detail) return target;
  const { clientX: x, clientY: y, currentTarget: overlay } = event;
  // The browser supplies the rails hit at this point, including their caps,
  // transforms, and pointer-event state, in top-to-bottom paint order.
  const rails = overlay.ownerDocument.elementsFromPoint(x, y).filter(rail =>
    rail.matches('.relationship-hit-rail') && rail.parentElement?.parentElement === overlay);
  if (!rails.includes(event.target)) {
    // A click can have rounded coordinates even when its target was hit at a
    // fractional position. Keep the confirmed rail in the comparison. Touch
    // can intentionally retarget outside the hit stack, so keep that choice.
    if (event.pointerType === 'touch' || !event.target.matches('.relationship-hit-rail')) return target;
    rails.unshift(event.target);
  }
  if (rails.length < 2) return target;

  function distanceToRail(rail) {
    const matrix = rail.getScreenCTM();
    if (!matrix) return Infinity;
    const screen = (px, py) => ({
      x: matrix.a * px + matrix.c * py + matrix.e,
      y: matrix.b * px + matrix.d * py + matrix.f,
    });
    let previous, bestSquared = Infinity;
    function segment(end) {
      const dx = end.x - previous.x, dy = end.y - previous.y;
      const px = x - previous.x, py = y - previous.y;
      const lengthSquared = dx * dx + dy * dy;
      const t = lengthSquared ? Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared)) : 0;
      bestSquared = Math.min(bestSquared, (px - t * dx) ** 2 + (py - t * dy) ** 2);
      previous = end;
    }

    // Both scientific diagrams emit absolute moves, lines and rounded corners.
    for (const part of (rail.getAttribute('d') || '').trim().split(/(?=[MLQ])/)) {
      const command = part[0];
      const values = part.slice(1).trim().split(/[\s,]+/).map(Number);
      if (values.length !== (command === 'Q' ? 4 : 2) || values.some(value => !Number.isFinite(value))) return Infinity;
      const end = screen(values.at(-2), values.at(-1));
      if (command === 'M') previous = end;
      else if (command === 'L' && previous) segment(end);
      else if (command === 'Q' && previous) {
        const start = previous, control = screen(values[0], values[1]);
        // A quadratic's maximum deviation from its chord decreases as 1 / steps².
        const deviation = Math.hypot(2 * control.x - start.x - end.x, 2 * control.y - start.y - end.y) / 4;
        const steps = Math.max(1, Math.ceil(Math.sqrt(deviation / 0.02)));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps, u = 1 - t;
          segment({ x: u ** 2 * start.x + 2 * u * t * control.x + t ** 2 * end.x,
            y: u ** 2 * start.y + 2 * u * t * control.y + t ** 2 * end.y });
        }
      } else return Infinity;
    }
    return Math.sqrt(bestSquared);
  }

  const distances = rails.map(distanceToRail);
  if (distances.some(distance => !Number.isFinite(distance))) return target;
  // Allow 0.05 CSS pixels for subpixel ties and curve approximation error.
  const indistinguishable = Math.min(...distances) + 0.05;
  const nearest = rails.filter((rail, i) => distances[i] <= indistinguishable);
  return nearest.some(rail => rail.parentElement === target) ? target : nearest[0].parentElement;
}
export function adaptScientificReaderTemplate(template) {
  template = adaptScientificShell(template);
  const cssStart = template.indexOf('\n    .cards {');
  const cssEnd = template.indexOf('\n    .node-outline-item {', cssStart);
  if (cssStart < 0 || cssEnd < cssStart) throw new Error('Missing Archify rail style boundaries');
  template = template.slice(0, cssStart) + template.slice(cssEnd);
  const changes = [
    // Keep broad edge hit areas beneath explicit badges as well as nodes.
    ["if (!relationshipHitTargets.length) return 0;\n        var firstNode = svg.querySelector('[data-node-id]');", "if (!relationshipHitTargets.length) return 0;\n        var firstNode = svg.querySelector('.proof-edge-badge, [data-node-id]');"],
    ['if (chip.hidden || activeIds.length !== 1) return;', 'if (chip.hidden || !container.contains(chip) || activeIds.length !== 1) return;'],
    ['if (chip && !chip.hidden) {', 'if (chip && !chip.hidden && container.contains(chip)) {'],
    ['if (!passport || passport.hidden || passportYielded) return passportYielded;', 'if (!passport || passport.hidden || !container.contains(passport) || passportYielded) return passportYielded;'],
    ['meta.textContent = [viewerKindLabel(item.type), item.id, item.sublabel, item.tag]', 'meta.textContent = [viewerKindLabel(item.type), item.context, item.sublabel, item.tag]'],
    ['meta.title = [viewerKindLabel(item.type), item.id, item.context, item.sublabel, item.tag]', 'meta.title = [viewerKindLabel(item.type), item.context, item.sublabel, item.tag]'],
    ["if (target.closest('[data-node-id], [data-relationship-hit-key], .overview-map')) return;", "if (target.closest('[data-node-id], [data-relationship-hit-key], .overview-map, .toolbar, .diagram-nav, .proof-view-controls, .proof-reader, #proof-selection, .proof-index, .proof-results')) return;"],
    ['function beginLensDrag(event) {', 'function beginLensDrag(event) {\n        if (!container.contains(chip)) return;'],
    ['id="btn-focus-move" type="button"', 'id="btn-focus-move" type="button" hidden disabled tabindex="-1"'],
  ];
  for (const [original, replacement] of changes) template = replaceOnce(template, original, replacement);
  // Keep composition events available to native editing, including under capture listeners.
  template = replaceOnce(template, 'var Archify = {};', `var Archify = {};\n    ${isComposingKey.toString()}`);
  template = template.replace(/(\.addEventListener\('keydown', function \((event|e)\) \{\n)( +)/g,
    (_, start, event, indent) => `${start}${indent}if (isComposingKey(${event})) return;\n${indent}`);
  template = replaceOnce(template, 'function moveLensWithKeyboard(event) {',
    'function moveLensWithKeyboard(event) {\n        if (isComposingKey(event)) return;');
  template = replaceOnce(template, "if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;",
    "if (event.type === 'keydown' && (isComposingKey(event) || (event.key !== 'Enter' && event.key !== ' '))) return;");
  template = replaceOnce(template, "relationshipHitOverlay.addEventListener('click', function (event) {\n          var target = event.target.closest('[data-relationship-hit-key]');\n          if (!target || directRelationshipBlocked()) return;",
    `${nearestProofRelationship.toString()}\n        relationshipHitOverlay.addEventListener('click', function (event) {\n          var target = event.target.closest('[data-relationship-hit-key]');\n          if (!target || directRelationshipBlocked()) return;\n          target = nearestProofRelationship(event, target);`);
  // Keep native node events below route-probe capture and make ordinary activation idempotent.
  // The common document bridge owns external links and badges, not a second node click.
  if (template.split('set(id);').length !== 3) throw new Error('Scientific reader native node handlers changed');
  template = template.replaceAll('set(id);', 'set(id, { toggle: false });');
  return adaptScientificCamera(template);
}
export function archifyPage({ templatePath, template, title, svg, beforeGraph = '', resultsHtml = '', afterGraph = '', css = '', runtime = '', data = '', fontStyle, index = false }) {
  let source = adaptScientificReaderTemplate(template ?? readFileSync(templatePath, 'utf8'));
  if (fontStyle) source = source.replace(/<style id="archify-fonts">[\s\S]*?<\/style>/, () => fontStyle);
  let html = applyTemplate(source, { title, subtitle: '', svg, cards: resultsHtml, locale: 'en' });
  const product = /\bdata-reader-report-state(?:[\s=>])/.test(beforeGraph) ? 'Proof Check' : 'Proof Graphify';
  html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${product} · ${esc(title)}</title>`);
  const scan = scanHtml(html);
  const edits = [];
  for (const element of scan.elements) {
    const classes = (element.attrs.class || '').split(/\s+/);
    if (classes.includes('diagram-container')) {
      edits.push([element.start, index ? element.closeEnd : element.start, `<section class="proof-reader-before">${beforeGraph}</section>\n`]);
    } else if (element.attrs.id === 'reader-rail') {
      edits.push([element.closeEnd, element.closeEnd, `<section id="proof-selection-host" aria-label="Selected scientific content"></section><section class="proof-reader-after">${afterGraph}</section>`]);
      if (index || !resultsHtml) edits.push([element.start, element.closeEnd, '']);
    } else if (element.attrs.id === 'node-outline' || classes.includes('rail-controls') || element.attrs.id === 'rail-reveal') {
      // The entire rail/stage may already be removed in index mode.
      if (!index && (resultsHtml || element.attrs.id === 'rail-reveal')) edits.push([element.start, element.closeEnd, '']);
    } else if (index && classes.includes('toolbar')) {
      edits.push([element.start, element.closeEnd, '<div class="toolbar no-print"><button type="button" id="proof-index-theme" aria-label="Toggle light and dark theme">Theme</button></div>']);
    } else if (index && element.tag === 'script' && html.slice(element.openEnd, element.closeStart).includes('var Archify = {};')) {
      edits.push([element.start, element.closeEnd, '']);
    }
  }
  for (const [start, end, value] of edits.sort((a, b) => b[0] - a[0] || b[1] - a[1])) html = html.slice(0, start) + value + html.slice(end);
  html = html.replace('</head>', () => `<style id="scientific-reader-style">${SCIENTIFIC_READER_CSS}\n${SCIENTIFIC_SHELL_CSS}\n${css}</style>\n</head>`);
  const viewBox = scanHtml(svg).elements.find(element => element.tag === 'svg')?.attrs.viewbox?.trim().split(/[\s,]+/).map(Number);
  const wide = !index && viewBox?.[3] > 0 && viewBox[2] / viewBox[3] >= 1.55;
  // Scientific graphs use the same fitted viewport at every width, not native mobile scrolling.
  html = html.replace('<body>', () => `<body data-reader-layout="${index ? 'index' : 'graph'}" data-proof-layout="${index ? 'index' : 'dag'}"${wide ? ' data-reader-wide="true"' : ''}><script>document.documentElement.setAttribute('data-js','');${wide ? 'document.documentElement.setAttribute("data-diagram-shape","wide");' : ''}</script>`);
  html = html.replace('</body>', () => `${data}${runtime ? `<script id="proof-runtime">${runtime}</script>` : ''}</body>`);
  return html;
}
export function resultsNavigation({ entries, mainIds = [], heading = 'Main results', graphAvailable = true }) {
  if (!graphAvailable || !entries.length) return '';
  const remaining = new Map(entries.map(entry => [entry.nodeId, entry]));
  const main = mainIds.map(id => { const entry = remaining.get(id); remaining.delete(id); return entry; }).filter(Boolean);
  const groups = main.length ? [{heading, entries:main}] : [];
  for (const kind of [...new Set([...remaining.values()].map(entry => entry.kind))]) {
    groups.push({heading:KINDS[kind]?.[0] || 'Other results', entries:[...remaining.values()].filter(entry => entry.kind === kind)});
  }
  // labelHtml is prepared internal presentation, never a saved author-supplied field.
  return `<nav class="proof-results" id="proof-results" aria-labelledby="proof-results-title"><h2 id="proof-results-title">Results</h2>${groups.map(group => `<section class="proof-results-group"><h3>${esc(group.heading)}</h3><ul class="proof-results-list">${group.entries.map(entry => `<li><a class="node-outline-item proof-result-link k-${esc(entry.kind)}" href="${esc(entry.href || '#' + entry.articleId)}" data-reader-open="${esc(entry.key)}" data-reader-node="${esc(entry.nodeId)}"><span class="node-outline-dot" aria-hidden="true"></span><strong>${entry.labelHtml ?? esc(entry.label)}</strong>${entry.caption ? `<small>${esc(entry.caption)}</small>` : ''}</a></li>`).join('')}</ul></section>`).join('')}</nav>`;
}
export function viewControls({ traceHtml = '' } = {}) {
  return '<div class="proof-view-controls"><button id="proof-full-structure" type="button">Fit complete structure</button><button id="proof-readable-view" type="button">Readable view</button><p id="proof-view-status" role="status" aria-live="polite">Complete graph shown. Select a result or connection to read its statement and supporting evidence.</p></div>' + traceHtml;
}
function attributes(attrs = {}) {
  return Object.entries(attrs).map(([key, value]) => ` ${key}="${esc(value)}"`).join('');
}
export function readingSection({ role = 'logic', title, bodyHtml, attrs = {} }) {
  return `<section class="proof-reading-section proof-${role}-section"${attributes(attrs)}>${title ? `<h4>${esc(title)}</h4>` : ''}${bodyHtml}</section>`;
}
export function sourceDisclosure({ title = 'Sources and locators', bodyHtml, attrs = {} }) {
  return `<details class="proof-evidence proof-disclosure" data-reader-disclosure="sources"${attributes(attrs)}><summary>${esc(title)}</summary>${bodyHtml}</details>`;
}
export function scientificSearchPanel() {
  return `<section id="proof-search-panel" class="proof-panel" aria-labelledby="proof-search-heading"><h2 id="proof-search-heading">Search the saved scientific content</h2><div class="proof-search-row"><label for="proof-search">Search statements, source passages, assumptions and explanations</label><input id="proof-search" type="search" autocomplete="off" spellcheck="false" placeholder="Search a result, condition or explanation"></div><p id="proof-search-status" class="proof-muted" role="status" aria-live="polite">Search runs entirely in this page over the saved scientific content.</p><ol id="proof-search-results" class="proof-search-results" aria-label="Search results"></ol></section>`;
}
export function readerBookmark(detail, { nodeId, edgeId, section, record, obligationId, hypothesisId } = {}) {
  var params = new URLSearchParams({ detail: detail });
  for (var pair of [['node', nodeId], ['edge', edgeId], ['section', section], ['record', record], ['examination', obligationId], ['hypothesis', hypothesisId]]) {
    if (pair[1]) params.set(pair[0], pair[1]);
  }
  return '#' + params.toString();
}
export function mathDisplayReason(kind, reason = '') {
  if (kind === 'damaged_escape' || /escape|doubled.*slash/i.test(reason))
    return 'The saved LaTeX appears to contain a damaged backslash command.';
  if (kind === 'unmatched_delimiter' || /closing delimiter|unmatched delimiter/i.test(reason))
    return 'The formula is missing a closing math delimiter.';
  if (kind === 'converter_unavailable' || /converter is unavailable/i.test(reason))
    return 'The tool that typesets formulas was unavailable.';
  const command = reason.match(/(?:unsupported (?:LaTeX )?command(?: remains literal)?\s*:\s*)(\\[a-z]+)/i)?.[1];
  if (command) return `The display does not support the LaTeX command ${command}.`;
  if (/alphabet|Unicode.*form/i.test(reason)) return 'The display does not support the requested mathematical lettering.';
  if (/negative spacing/i.test(reason)) return 'The display does not support a spacing command in this formula.';
  if (/unmatched brace/i.test(reason)) return 'The saved formula has an unmatched brace.';
  if (/not well-formed|invalid token/i.test(reason)) return 'The formula contains a character the display could not interpret.';
  if (/environment/i.test(reason)) return 'The display does not support the formula’s LaTeX layout.';
  if (/source macro/i.test(reason)) return 'The display cannot expand LaTeX definitions from the source document.';
  if (/display limit|formula is too large/i.test(reason)) return 'The formula is empty or exceeds the display’s size limit.';
  if (/equation tag/i.test(reason)) return 'The display cannot preserve the formula’s explicit equation label.';
  return 'The display could not typeset this saved LaTeX.';
}

export function mathDisplayNotes(summary, bodyHtml = '', technicalHtml = '') {
  const messages = (summary?.messages || []).map(message => typeof message === 'string' ? message : message.message || '').filter(Boolean);
  if (!messages.length) return '';
  return `<aside class="proof-render-warnings" role="note" data-reader-math-notes><strong>Math display notes</strong><ul>${messages.slice(0, 8).map(message => `<li>${esc(message)}</li>`).join('')}</ul>${bodyHtml ? sourceDisclosure({title:'Affected formulas and source text',bodyHtml}) : ''}${technicalHtml ? sourceDisclosure({title:'Technical diagnostics',bodyHtml:technicalHtml}) : ''}${messages.length > 8 || summary.messages_truncated || summary.groups_truncated ? '<p>The displayed notes are truncated. The saved build contains the complete diagnostics.</p>' : ''}<p>These notes concern mathematical display and do not change the scientific assessment.</p></aside>`;
}
function safeJson(value) { return JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026'); }
export function readerSearchData(entries, { excerptCandidates = [] } = {}) {
  const ordinary = safeJson(entries);
  const candidates = [...new Set(excerptCandidates.filter(value => typeof value === 'string' && value.length))]
    .sort((a, b) => b.length - a.length);
  if (!candidates.length) return `<script id="proof-reader-search" type="application/json">${ordinary}</script>`;
  const strings = [], references = new Map();
  const pooled = entries.map(entry => {
    let segments = [entry.text];
    for (const excerpt of candidates) {
      segments = segments.flatMap(segment => {
        if (typeof segment !== 'string' || !segment.includes(excerpt)) return [segment];
        if (!references.has(excerpt)) { references.set(excerpt, strings.length); strings.push(excerpt); }
        const parts = segment.split(excerpt), result = [];
        parts.forEach((part, index) => {
          if (index) result.push(references.get(excerpt));
          if (part) result.push(part);
        });
        return result;
      });
    }
    return segments.length === 1 && typeof segments[0] === 'string' ? entry : { ...entry, text: segments };
  });
  const compact = safeJson({ format: 'source-pool-v1', strings, entries: pooled });
  const serialized = Buffer.byteLength(compact, 'utf8') < Buffer.byteLength(ordinary, 'utf8') ? compact : ordinary;
  return `<script id="proof-reader-search" type="application/json">${serialized}</script>`;
}

// Shared by the standalone reader and its existing release-content comparison.
export function decodeReaderSearchData(value) {
  if (Array.isArray(value)) return value;
  if (!value || value.format !== 'source-pool-v1' || !Array.isArray(value.strings)
      || !value.strings.every(text => typeof text === 'string') || !Array.isArray(value.entries)) {
    throw new TypeError('Invalid scientific search payload');
  }
  return value.entries.map(entry => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new TypeError('Invalid scientific search entry');
    if (typeof entry.text === 'string') return entry;
    if (!Array.isArray(entry.text)) throw new TypeError('Invalid scientific search text');
    const text = entry.text.map(segment => {
      if (typeof segment === 'string') return segment;
      if (!Number.isInteger(segment) || segment < 0 || segment >= value.strings.length) {
        throw new TypeError('Invalid scientific search reference');
      }
      return value.strings[segment];
    }).join('');
    return { ...entry, text };
  });
}
export function readerRuntime({ targets, graphAvailable = true, graphItemHeadingId }) {
  return `(${initializeScientificReader.toString()})(${safeJson({ targets, graphAvailable, graphItemHeadingId })}, ${decodeReaderSearchData.toString()}, ${isComposingKey.toString()}, ${buildScientificPrint.toString()}, ${readerBookmark.toString()});`;
}

function initializeScientificReader(data, decodeSearchData, isComposingKey, buildPrint, bookmark) {
  'use strict';
  var doc = document, root = doc.documentElement, viewer = window.Archify;
  var svg = data.graphAvailable ? doc.querySelector('.diagram-container svg') : null;
  var chip = doc.getElementById('focus-chip'), container = doc.querySelector('.diagram-container');
  var graphItemHeading = data.graphItemHeadingId && doc.getElementById(data.graphItemHeadingId);
  if (graphItemHeading) {
    graphItemHeading.setAttribute('role', 'heading');
    graphItemHeading.setAttribute('aria-level', '3');
  }
  var details = doc.getElementById('proof-details'), panel = doc.getElementById('proof-selection');
  var auditReader = !!doc.querySelector('.proof-reader.proof-audit');
  var current = '', currentTarget = null, activator = null, printState = null;
  var activeArticle = null, activeReference = null, pendingNative = null;
  var targets = data.targets, nodeList = svg ? Array.from(svg.querySelectorAll('g[data-node-id]')) : [];
  var byKey = new Map(), byNode = new Map(), byEdge = new Map(), byArticle = new Map(), byRecord = new Map();
  targets.forEach(function (target) {
    if (!byKey.has(target.key)) byKey.set(target.key, target);
    if (target.nodeId) byNode.set(target.nodeId, target);
    if (target.edgeId) byEdge.set(target.edgeId, target);
    if (!byArticle.has(target.articleId)) byArticle.set(target.articleId, target);
    if (target.record) byRecord.set(target.record, target);
  });
  var articles = Array.from(new Set(targets.map(function (target) { return doc.getElementById(target.articleId); }).filter(Boolean)));
  var navigation = Array.from(doc.querySelectorAll('[data-reader-node]'));
  var preview = doc.getElementById('proof-tooltip'), previewTimer = null, previewFrame = null;
  var keyboardNavigation = false, previewNode = null;
  var previewEnabled = !!(svg && preview && nodeList.some(function (node) { return doc.getElementById('proof-hover-' + node.getAttribute('data-node-id')); }));
  root.setAttribute('data-js', '');
  var selectionHost = doc.getElementById('proof-selection-host');
  var fullIndex = doc.getElementById('proof-full-index');
  if (svg && fullIndex) fullIndex.removeAttribute('open');
  if (svg && chip && selectionHost) {
    selectionHost.appendChild(chip);
    chip.removeAttribute('data-radar-yielded'); chip.removeAttribute('aria-hidden');
    if (details) { selectionHost.appendChild(details); details.classList.add('proof-reader'); }
    var reach = chip.querySelector('.semantic-passport-reach-label');
    if (reach) reach.textContent = 'Trace dependencies';
    var eyebrow = chip.querySelector('.relationship-lens-eyebrow');
    if (eyebrow) eyebrow.textContent = 'Result details';
    if (!panel && targets.some(function (target) { var element = doc.getElementById(target.articleId); return element && element.tagName.toLowerCase() === 'template'; })) {
      panel = doc.createElement('div'); panel.id = 'proof-selection'; panel.classList.add('proof-reader'); panel.setAttribute('aria-label', 'Selected statement and connections');
      chip.querySelector('.relationship-lens-head').insertAdjacentElement('afterend', panel);
    }
  }
  // Relocated details retain their original audit styling and severity palette.
  if (auditReader) {
    if (details) details.classList.add('proof-audit');
    if (panel) panel.classList.add('proof-audit');
  }
  var clearButton = doc.getElementById('btn-focus-clear');
  if (clearButton) clearButton.setAttribute('aria-label', 'Close result details');
  var indexTheme = doc.getElementById('proof-index-theme');
  if (indexTheme) indexTheme.addEventListener('click', function () { root.setAttribute('data-theme', root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'); });
  function hidePreview() {
    if (previewTimer !== null) clearTimeout(previewTimer); previewTimer = null;
    if (previewFrame !== null) cancelAnimationFrame(previewFrame); previewFrame = null;
    if (preview) preview.hidden = true;
  }
  function showPreview(node) {
    if (!previewEnabled || current || printState || viewer?.focus?.active() || viewer?.focus?.relationship()) return;
    var template = doc.getElementById('proof-hover-' + node.getAttribute('data-node-id'));
    if (!template) return;
    // The adapter has already escaped and prepared this short scientific preview.
    preview.innerHTML = template.innerHTML; preview.hidden = false;
    var rect = node.getBoundingClientRect();
    var left = Math.max(12, Math.min(rect.left, window.innerWidth - preview.offsetWidth - 12));
    var top = rect.bottom + 10;
    if (top + preview.offsetHeight > window.innerHeight - 12) top = Math.max(12, rect.top - preview.offsetHeight - 10);
    preview.style.left = left + 'px'; preview.style.top = top + 'px';
  }
  function showFocusedPreview() {
    if (previewFrame !== null) cancelAnimationFrame(previewFrame);
    previewFrame = requestAnimationFrame(function () {
      previewFrame = null;
      if (previewNode && doc.activeElement === previewNode) showPreview(previewNode);
    });
  }
  if (previewEnabled) {
    svg.addEventListener('pointerover', function (event) {
      var node = event.target.closest('[data-node-id]'); if (!node || current || printState) return;
      hidePreview(); previewTimer = setTimeout(function () { previewTimer = null; showPreview(node); }, 280);
    });
    svg.addEventListener('pointerout', function (event) {
      var node = event.target.closest('[data-node-id]'); if (node && node.contains(event.relatedTarget)) return;
      hidePreview();
    });
    svg.addEventListener('focusin', function (event) {
      previewNode = keyboardNavigation ? event.target.closest('[data-node-id]') : null;
      if (previewNode) showFocusedPreview();
    });
    svg.addEventListener('focusout', function () { previewNode = null; hidePreview(); });
    doc.addEventListener('pointerdown', function () { keyboardNavigation = false; previewNode = null; hidePreview(); }, true);
    function previewViewportChanged() {
      if (previewNode && doc.activeElement === previewNode) showFocusedPreview(); else hidePreview();
    }
    window.addEventListener('resize', previewViewportChanged);
    window.addEventListener('scroll', previewViewportChanged, true);
  }
  function query(scope, attr, value) {
    var escaped = String(value).replace(/["\\\u0000-\u001f\u007f]/g, function (char) {
      return char === '"' || char === '\\' ? '\\' + char : '\\' + char.charCodeAt(0).toString(16) + ' ';
    });
    return scope.querySelector('[' + attr + '="' + escaped + '"]');
  }
  function hydrate(article) {
    if (!article || article.getAttribute('data-hydrated') === 'true') return;
    article.querySelectorAll('.proof-record-slot[data-record-ref]').forEach(function (slot) {
      var template = query(doc, 'data-record-template', slot.getAttribute('data-record-ref'));
      if (template) slot.replaceChildren(template.content.cloneNode(true));
    });
    article.setAttribute('data-hydrated', 'true');
  }
  doc.addEventListener('toggle', function (event) {
    var passage = event.target;
    if (!passage.hasAttribute('data-proof-passage') || !passage.hasAttribute('open')) return;
    var slot = passage.querySelector('[data-proof-excerpt-slot]');
    if (!slot || slot.firstChild) return;
    var template = query(doc, 'data-record-template', passage.getAttribute('data-proof-passage'));
    var source = template && Array.from(template.content.querySelectorAll('[data-scientific-path]')).find(function (field) {
      return field.getAttribute('data-scientific-path') === '["excerpt"]';
    });
    if (source) {
      var excerpt = doc.createElement('pre');
      excerpt.className = 'proof-excerpt';
      excerpt.textContent = source.textContent;
      slot.appendChild(excerpt);
    }
  }, true);
  function reveal(target) {
    for (var element = target; element; element = element.parentElement) if (element.tagName.toLowerCase() === 'details') element.setAttribute('open', '');
  }
  function focus(target) {
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.scrollIntoView({ block: 'start' });
    if (typeof target.focus === 'function') target.focus({ preventScroll: true });
  }
  function writeFragment(hash) {
    if (location.hash === hash) return;
    window.history.pushState(null, '', hash || location.href.split('#')[0]);
  }
  function rememberOrigin(control) {
    return { control: control, hit: control.getAttribute('data-proof-search-hit'), x: window.scrollX, y: window.scrollY,
      camera: svg?.contains(control) ? viewer?.view?.snapshot?.() : null,
      previous: activeArticle?.contains(control) ? { target: currentTarget, reference: activeReference, hash: location.hash, activator: activator } : null };
  }
  function restoreOrigin(origin) {
    if (!origin) return focus(nodeList[0] || doc.getElementById('proof-results-title') || search);
    var control = origin.control;
    if (!doc.documentElement.contains(control)) {
      control = (origin.hit && query(results, 'data-proof-search-hit', origin.hit)) || search;
    }
    if (origin.camera) viewer.view.restore(origin.camera);
    window.scrollTo?.({left: origin.x, top: origin.y, behavior: 'instant'});
    control?.focus({ preventScroll: true });
    var rect = control?.getBoundingClientRect?.();
    if (rect && (rect.bottom <= 0 || rect.top >= window.innerHeight)) control.scrollIntoView({ block: 'nearest' });
  }
  function destinationWithin(article, target, options) {
    var section = options.section && query(article, 'data-proof-section', options.section);
    if (options.section && !section) return null;
    var scope = section || article;
    if (options.record) {
      return query(scope, 'data-record-ref', options.record) || query(scope, 'data-reader-search-key', options.record);
    }
    if (options.obligationId) return query(scope, 'data-obligation-id', options.obligationId);
    if (options.hypothesisId || target.hypothesisId) return query(scope, 'data-hypothesis-context', options.hypothesisId || target.hypothesisId);
    return section || null;
  }
  function chooseTarget(key, options) {
    var owner = (options.nodeId && byNode.get(options.nodeId)) || (options.edgeId && byEdge.get(options.edgeId));
    return owner && (key === owner.key || key === owner.detailKey) ? owner : byKey.get(key);
  }
  function clearTargets() { doc.querySelectorAll('.is-target').forEach(function (element) { element.classList.remove('is-target'); }); }
  function select(key, options) {
    options = options || {};
    var target = chooseTarget(key, options);
    var article = target && doc.getElementById(target.articleId);
    if (!article) return false;
    previewNode = null; hidePreview();
    if (Object.hasOwn(options, 'activator')) activator = options.activator;
    else if (!options.fromViewer) activator = null;
    var changed = current !== key; current = key; currentTarget = target;
    activeReference = { nodeId:target.nodeId, edgeId:target.edgeId, section:options.section, record:options.record,
      obligationId:options.obligationId, hypothesisId:options.hypothesisId };
    if (svg && viewer && viewer.focus && !options.fromViewer) {
      var focusOptions = { toggle: false, updateUrl: false };
      if (target.nodeId && (viewer.focus.active() !== target.nodeId || viewer.focus.relationship())) viewer.focus.set(target.nodeId, focusOptions);
      else if (target.edgeId && (!viewer.focus.relationship() || viewer.focus.relationship().id !== target.edgeId)) viewer.focus.inspectRelationshipById(target.edgeId, focusOptions);
      else if (!target.nodeId && !target.edgeId && (viewer.focus.active() || viewer.focus.relationship())) viewer.focus.clear({updateUrl:false, preserveView:true});
    }
    if (article.tagName.toLowerCase() === 'template') {
      if (!panel) panel = doc.getElementById('proof-index-item-' + target.nodeId) || doc.getElementById('proof-index-use-' + target.edgeId);
      if (!panel) return false;
      if (changed || !panel.innerHTML) panel.innerHTML = article.innerHTML;
      article = panel;
    } else {
      hydrate(article);
      articles.forEach(function (element) { if (element.tagName.toLowerCase() !== 'template') element.classList.toggle('is-active', element === article); });
      article.classList.add('is-active');
    }
    activeArticle = article;
    var empty = doc.getElementById('proof-detail-empty'); if (empty) empty.classList.add('is-hidden');
    navigation.forEach(function (link) { if (link.getAttribute('data-reader-node') === target.nodeId) link.setAttribute('aria-current', 'true'); else link.removeAttribute('aria-current'); });
    nodeList.forEach(function (node) { node.setAttribute('aria-pressed', String(node.getAttribute('data-node-id') === target.nodeId)); });
    var destination = destinationWithin(article, target, options);
    clearTargets(); if (destination) destination.classList.add('is-target');
    reveal(destination || article);
    if (!options.silent) {
      var owner = target.nodeId ? query(article, 'data-proof-owner-node', target.nodeId)
        : target.edgeId ? query(article, 'data-proof-owner-connection', target.edgeId) : null;
      var heading = (owner || article).querySelector('.proof-detail-heading') || (target.nodeId && article === panel && graphItemHeading);
      focus(destination || heading || article);
    }
    return true;
  }
  function clear(restoreFocus, fromViewer) {
    previewNode = null; hidePreview();
    var origin = activator; activator = null; pendingNative = null;
    if (restoreFocus && origin?.previous?.target) {
      var previous = origin.previous;
      writeFragment(previous.hash);
      select(previous.target.key, { ...previous.reference, silent:true, activator:previous.activator });
      restoreOrigin(origin);
      return;
    }
    if (!fromViewer && viewer && viewer.focus && data.graphAvailable) viewer.focus.clear({updateUrl:false,preserveView:true});
    if (!fromViewer) writeFragment('');
    current = ''; currentTarget = null; if (panel && panel.id === 'proof-selection') panel.innerHTML = '';
    activeArticle = null; activeReference = null;
    articles.forEach(function (article) { if (article.tagName.toLowerCase() !== 'template') article.classList.remove('is-active'); });
    navigation.forEach(function (link) { link.removeAttribute('aria-current'); });
    var empty = doc.getElementById('proof-detail-empty'); if (empty) empty.classList.remove('is-hidden');
    clearTargets(); if (restoreFocus) restoreOrigin(origin);
  }
  function readableView(id) {
    if (!svg || !viewer || !viewer.view) return;
    var node = nodeList.find(function (entry) { return entry.getAttribute('data-node-id') === id; }) || nodeList[0];
    if (!node) return;
    var label = node.querySelector('text[data-node-label]');
    var authoredSize = label ? Number(label.getAttribute('font-size')) : 0;
    var size = Number.isFinite(authoredSize) && authoredSize > 0 ? authoredSize : 14;
    var base = viewer.view.fitScale();
    if (!base) return;
    var scale = Math.ceil(12 / (size * base) * 4) / 4;
    var x = Number(node.getAttribute('data-node-x')), y = Number(node.getAttribute('data-node-y'));
    if (!node.hasAttribute('data-node-x')) { var rect = node.querySelector('rect'); x = rect ? Number(rect.getAttribute('x')) : 0; y = rect ? Number(rect.getAttribute('y')) : 0; }
    viewer.view.centerAt(x + 85, y + 32, { minimumScale: scale, instant: true });
    var status = doc.getElementById('proof-view-status'); if (status) status.textContent = 'Readable view shows part of the selected graph. Drag the background or select a result to navigate.';
  }
  function syncViewer() {
    if (!svg || !viewer || !viewer.focus || printState) return;
    var active = viewer.focus.active(), relation = viewer.focus.relationship();
    var target = relation ? byEdge.get(relation.id) : byNode.get(active);
    if (target && (target !== currentTarget || pendingNative)) {
      select(target.key, { fromViewer: true, nodeId: target.nodeId, edgeId: target.edgeId, activator: pendingNative });
      pendingNative = null;
    } else if (!target && (currentTarget?.nodeId || currentTarget?.edgeId)) clear(false, true);
    svg.querySelectorAll('[data-edge-badge]').forEach(function (badge) {
      var path = query(svg, 'data-edge-id', badge.getAttribute('data-edge-badge'));
      if (path && (svg.hasAttribute('data-reach-active') ? path.hasAttribute('data-reach-match') : path.hasAttribute('data-focus-match'))) badge.setAttribute('data-proof-emphasized', '');
      else badge.removeAttribute('data-proof-emphasized');
    });
  }
  if (svg && viewer && viewer.focus) new MutationObserver(syncViewer).observe(svg, { subtree: true, attributes: true, attributeFilter: ['data-focus-active', 'data-focus-selected', 'data-relationship-pin-active', 'data-relationship-pinned', 'data-reach-active', 'data-reach-match'] });
  else ['btn-export', 'proof-full-structure', 'proof-readable-view'].forEach(function (id) { var button = doc.getElementById(id); if (button) { button.disabled = true; button.hidden = true; } });
  function activation(event) {
    var origin = event.target; if (!origin || typeof origin.closest !== 'function') return;
    var withinCard = origin.closest('button[data-proof-card-focus]');
    if (withinCard) {
      var heading = doc.getElementById(withinCard.getAttribute('data-proof-card-focus'));
      var owner = withinCard.closest('[data-proof-owner-node]');
      if (heading && owner && owner.contains(heading)) focus(heading);
      return;
    }
    var badge = origin.closest('[data-proof-use],[data-edge-badge]');
    var open = origin.closest('[data-reader-open],[data-proof-focus],.proof-jump,[data-focus-node]');
    if (open?.tagName.toLowerCase() === 'a' && (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button > 0)) return;
    var target, request, href;
    if (badge) {
      target = byEdge.get(badge.getAttribute('data-proof-use') || badge.getAttribute('data-edge-badge'));
      if (target) href = bookmark(target.detailKey || target.key, {edgeId:target.edgeId, hypothesisId:target.hypothesisId});
    }
    else if (open) {
      href = open.getAttribute('href');
      request = readFragment(href);
      if (!request) {
        var nodeId = open.getAttribute('data-reader-node') || open.getAttribute('data-proof-focus') || open.getAttribute('data-focus-node');
        var keyedNode = nodeId && byNode.get(nodeId);
        if (keyedNode) href = bookmark(keyedNode.key, {nodeId:nodeId});
      }
    } else if (svg && svg.contains(origin)) {
      var nativeControl = origin.closest('[data-node-id],[data-relationship-hit-key]');
      var route = viewer?.routeProbe?.active();
      if (nativeControl && route !== 'source' && route !== 'target' && container.getAttribute('data-just-panned') !== 'true') {
        previewNode = null; hidePreview(); pendingNative = rememberOrigin(nativeControl);
        setTimeout(function () { syncViewer(); pendingNative = null; }, 0);
        return;
      }
    }
    request = request || readFragment(href);
    if (request) {
      event.preventDefault(); if (badge) event.stopPropagation();
      navigate(request, href, open || badge);
      if (open && (open.hasAttribute('data-reader-node') || open.hasAttribute('data-focus-node'))) readableView(request.options.nodeId);
    } else if (origin.closest('.proof-back,#btn-focus-clear')) clear(true);
    else setTimeout(syncViewer, 0);
  }
  doc.addEventListener('click', activation, true);
  function editable(element) { return !!element?.closest?.('input,textarea,select,[contenteditable]'); }
  function keyboardActions(event) {
    if (isComposingKey(event) || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    if (event.key === '/' && !event.shiftKey && !editable(event.target) && !viewer?.finder?.isOpen()) {
      if (search) { event.preventDefault(); event.stopImmediatePropagation(); openSearch(); }
      return;
    }
    if (event.key !== 'Escape' || event.repeat) return;
    previewNode = null; hidePreview();
    var passage = event.target.closest?.('[data-proof-passage][open],.proof-passages details[open]');
    if (viewer?.finder?.isOpen()) viewer.finder.close();
    else if (viewer?.scientificFigure?.closeSurface()) { /* Auxiliary control consumed Escape. */ }
    else if (passage) {
      passage.removeAttribute('open'); passage.querySelector('summary')?.focus({preventScroll:true});
    } else if (viewer?.routeProbe?.active()) viewer.routeProbe.escape({restoreFocus:true});
    else if (editable(event.target) || !current) return;
    else clear(true);
    event.preventDefault(); event.stopImmediatePropagation();
  }
  window.addEventListener('keydown', keyboardActions, true);
  doc.addEventListener('keydown', function (event) {
    if (isComposingKey(event) || (event.key !== 'Enter' && event.key !== ' ')) return;
    var native = event.target.closest?.('[data-node-id],[data-relationship-hit-key]');
    if (native && svg?.contains(native)) activation(event);
  }, true);
  doc.addEventListener('keydown', function (event) {
    if (isComposingKey(event)) return;
    keyboardNavigation = true;
    if (indexTheme && !event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 't' && !event.target.closest('input,textarea,[contenteditable]')) { event.preventDefault(); indexTheme.click(); }
    var badge = event.target.closest && event.target.closest('[data-proof-use],[data-edge-badge]');
    if (badge && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); activation(event); }
    var node = event.target.closest && event.target.closest('[data-node-id]');
    if (!svg || !node || !svg.contains(node)) return;
    if (event.key === 'Enter' || event.key === ' ') return;
    var next = null, index = nodeList.indexOf(node), y = Number(node.getAttribute('data-node-y'));
    var component = node.getAttribute('data-node-component'), rank = node.getAttribute('data-node-rank');
    if (event.key === 'Home') next = nodeList[0];
    else if (event.key === 'End') next = nodeList[nodeList.length - 1];
    else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      var forward = event.key === 'ArrowRight', id = node.getAttribute('data-node-id');
      var edges = Array.from(svg.querySelectorAll('path[data-edge-' + (forward ? 'from' : 'to') + '="' + id + '"]'));
      var candidates = edges.map(function (edge) { return nodeList.find(function (entry) { return entry.getAttribute('data-node-id') === edge.getAttribute('data-edge-' + (forward ? 'to' : 'from')); }); }).filter(Boolean);
      // Graphify has always followed recorded use order. Proof Check prefers the nearest row.
      if (component === null) candidates.sort(function (a, b) { return Math.abs(Number(a.getAttribute('data-node-y')) - y) - Math.abs(Number(b.getAttribute('data-node-y')) - y); });
      next = candidates[0] || nodeList[index + (forward ? 1 : -1)];
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      var direction = event.key === 'ArrowDown' ? 1 : -1;
      // Node boxes have equal heights, so top and center y give the same distances.
      next = nodeList.filter(function (entry) {
        return entry.getAttribute('data-node-component') === component
          && entry.getAttribute('data-node-rank') === rank
          && (Number(entry.getAttribute('data-node-y')) - y) * direction > 0;
      }).sort(function (a, b) {
        return (Number(a.getAttribute('data-node-y')) - Number(b.getAttribute('data-node-y'))) * direction
          || Number(a.getAttribute('data-node-x')) - Number(b.getAttribute('data-node-x'));
      })[0];
    } else return;
    event.preventDefault(); if (next) { readableView(next.getAttribute('data-node-id')); if (typeof next.focus === 'function') next.focus({ preventScroll: true }); }
  });
  var fit = doc.getElementById('proof-full-structure'), readable = doc.getElementById('proof-readable-view');
  if (fit) fit.addEventListener('click', function () {
    clear(false);
    if (viewer?.routeProbe) viewer.routeProbe.clear({ restoreFocus: false }); if (viewer?.view) viewer.view.reset();
    var status = doc.getElementById('proof-view-status'); if (status) status.textContent = 'Complete graph shown. Use Readable view to zoom, or select a result to read its details.';
  });
  if (readable) readable.addEventListener('click', function () { readableView(viewer?.focus?.active()); });
  var showAll = doc.getElementById('proof-show-all');
  function allDetails() { doc.querySelectorAll('[data-reader-article]').forEach(hydrate); }
  function applyShowAll() { if (showAll?.checked) allDetails(); root.classList.toggle('show-all-details', !!showAll?.checked); }
  if (showAll) showAll.addEventListener('change', applyShowAll); applyShowAll();
  window.addEventListener('beforeprint', function () {
    previewNode = null; hidePreview();
    if (printState) return;
    printState = buildPrint(doc, viewer);
    doc.body.appendChild(printState);
    root.classList.add('proof-printing');
  });
  window.addEventListener('afterprint', function () {
    if (!printState) return;
    root.classList.remove('proof-printing');
    printState.remove(); printState = null;
  });
  var search = doc.getElementById('proof-search'), results = doc.getElementById('proof-search-results'), searchStatus = doc.getElementById('proof-search-status');
  function normalized(value) { return (value || '').trim().toLowerCase().replace(/\s+/g, ' '); }
  function sectionSpelling(value) { return value.replace(/§\s*(?=[a-z]\b)/gu, 'section '); }
  // Direct results also allow descriptive subtitles after a complete literal identifier.
  var declarationKinds = 'theorem|lemma|proposition|corollary|assumption|definition|claim|conjecture|example|specification|condition|algorithm|remark';
  var declarationQuery = new RegExp('^(' + declarationKinds + ')\\s*([^\\s:()]+)$', 'u');
  var declarationTitle = new RegExp('^(' + declarationKinds + ')\\s*([^\\s:()]+)(?=$|\\s*:|\\s+\\()', 'u');
  var directDeclarationTitle = new RegExp('^(' + declarationKinds + ')\\s*([^\\s:()]+)(?=$|\\s*:|\\s+)', 'u');
  function declaration(value, title, direct) {
    var match = value.match(title ? (direct ? directDeclarationTitle : declarationTitle) : declarationQuery);
    return match ? match[1] + ':' + match[2] : null;
  }
  // Parse a complete identifier and keep any attached part and source location.
  var sourceQualifier = '(?<source>main|supplement(?:ary)?|suppl?\\.?)';
  var sourceLocation = '\\s+(?:(?:appendix|section)\\s+)?(?<section>[a-z](?:\\.\\d+)*)';
  var sourcePrefix = sourceQualifier + '(?:' + sourceLocation + ')?'
    + '(?:\\s+(?<proof>proof)(?:\\s+of\\s+|\\s*:\\s*)|\\s*[:,·]\\s*|\\s+)';
  var romanPartPattern = '(?=[ivxlcdm])m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})';
  var romanPart = new RegExp('^' + romanPartPattern + '$', 'u');
  var romanDigits = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  var partName = '[a-z]|' + romanPartPattern + '|\\d+';
  var resultIdentifier = '(?<kind>' + declarationKinds + '|thm\\.?(?=\\s))\\s*(?<identifier>[^\\s:();,·]+)';
  var resultName = resultIdentifier
    + '(?<part>\\s*\\((?<first>' + partName + ')\\)(?:\\s*[-\\u2013\\u2014]\\s*\\((?<last>' + partName + ')\\))?)?';
  var subtitleSeparator = '(?:\\s*[:·]\\s*|\\s+[-\\u2013\\u2014]\\s+|\\s+(?=\\())';
  var resultQuery = new RegExp('^(?:' + sourcePrefix + ')?' + resultName + '$', 'u');
  var resultTitle = new RegExp('^(?:' + sourcePrefix + ')?' + resultName + '(?=$|\\s|:)', 'u');
  var resultSubtitle = new RegExp('^(?:' + sourcePrefix + ')?' + resultName + subtitleSeparator + '(?<subtitle>.+)$', 'u');
  var qualifiedTitleNote = new RegExp('\\((?:[^()]*;\\s*)?' + sourcePrefix + resultName + '\\)(?=$|\\s*:)', 'u');
  var slashTitleNote = new RegExp('\\b(?<titleKind>' + declarationKinds + ')\\s*\\([^()]*\\s+/\\s+'
    + sourcePrefix + resultName + '\\)$', 'u');
  var qualifiedSuffix = new RegExp('^' + resultName + '\\s*\\(' + sourceQualifier
    + '(?:' + sourceLocation + '|;\\s*(?<proof>proof heading))?\\)$', 'u');
  var qualifiedSimpleSuffix = new RegExp('^' + resultName + '(?:' + subtitleSeparator + '(?<subtitle>.+?))?(?:\\s*[,·:]\\s*|\\s+)'
    + sourceQualifier + '$', 'u');
  var qualifiedTrailingSource = new RegExp('^' + resultName + '(?:(?:\\s*(?=\\()|\\s*[:·]\\s*)(?<subtitle>.+))?\\s+in\\s+'
    + sourceQualifier + sourceLocation + '$', 'u');
  function decimalPartValue(part) {
    if (!/^(?:0|[1-9]\d*)$/u.test(part)) return null;
    var value = Number(part);
    return Number.isSafeInteger(value) ? value : null;
  }
  function romanPartValue(part) {
    if (!romanPart.test(part)) return null;
    var value = 0;
    for (var i = 0; i < part.length; i++) {
      var digit = romanDigits[part[i]];
      value += digit < romanDigits[part[i + 1]] ? -digit : digit;
    }
    return value;
  }
  function letterPartValue(part) { return /^[a-z]$/u.test(part) ? part.charCodeAt(0) : null; }
  function partRange(first, last) {
    // Prefer Roman order when both bounds are Roman numerals.
    for (var convert of [decimalPartValue, romanPartValue, letterPartValue]) {
      var start = convert(first), end = convert(last);
      if (start !== null && end !== null) return start <= end ? { start, end, convert } : null;
    }
    return null;
  }
  function resultDeclaration(match) {
    if (!match) return null;
    var { source, kind, identifier, part, first, last, section, proof, subtitle } = match.groups;
    return {
      source: source && (source === 'main' ? 'main' : 'supplement'),
      name: (kind === 'thm' || kind === 'thm.' ? 'theorem' : kind) + ':' + identifier,
      part: part?.trim(),
      spacedPart: Boolean(part?.startsWith(' ')),
      section: section,
      proof: Boolean(proof) || subtitle === '(proof heading)',
      subtitle: subtitle?.replace(/^\((.*)\)$/u, '$1'),
      singlePart: last ? null : first,
      range: last ? partRange(first, last) : null,
    };
  }
  function declaredResult(value) {
    return resultDeclaration(value.match(qualifiedSuffix) || value.match(qualifiedSimpleSuffix)
      || value.match(qualifiedTrailingSource) || value.match(resultQuery));
  }
  function searchDeclaration(value) {
    var name = declaredResult(value) || resultDeclaration(value.match(resultSubtitle));
    return name?.source || !name?.subtitle ? name : null;
  }
  function savedAlternate(value) {
    var name = declaredResult(value) || resultDeclaration(value.match(qualifiedTitleNote) || value.match(resultSubtitle));
    if (name && (name.source || /^thm\.?\s/u.test(value))) return name;
    var leading = resultDeclaration(value.match(resultTitle));
    return leading && leading.source ? leading : null;
  }
  function resultFamilyMatch(query, title) {
    if (!query || !title || query.name !== title.name || (query.source && query.source !== title.source)
      || (query.section && query.section !== title.section) || (query.subtitle && query.subtitle !== title.subtitle)) return 0;
    if (!query.part) return 1;
    if (query.part === title.part) return 2;
    if (!query.singlePart || !title.range) return 0;
    var range = title.range, value = range.convert(query.singlePart);
    return value !== null && range.start <= value && value <= range.end ? 1 : 0;
  }
  var supplementaryNames = new Set();
  function indexBareSources(title, alternateNames) {
    var sources = new Map();
    for (var name of [title, ...alternateNames]) {
      // Keep the bare ordering of saved spaced parentheticals, which also label equations.
      if (!name || (name.part && !name.spacedPart) || (name.proof && title?.name === name.name)) continue;
      // A bare saved declaration remains ahead of a supplement in unqualified search.
      var source = name.source || (name === title ? 'unknown' : null);
      if (!source) continue;
      if (source === 'main' || !sources.has(name.name)) sources.set(name.name, source);
    }
    for (var [declarationName, source] of sources) if (source === 'supplement') supplementaryNames.add(declarationName);
    return sources;
  }
  var entries = decodeSearchData(JSON.parse(doc.getElementById('proof-reader-search').textContent)).map(function (entry) {
    var currentResult = entry.isDirectResult === true;
    var direct = currentResult || entry.key === entry.detail;
    var scientificItem = currentResult || (entry.isDirectResult === undefined && direct && entry.key.startsWith('item:'));
    var label = normalized(entry.label), aliases = entry.aliases || [], exactAliases = aliases.map(normalized);
    var title = scientificItem ? declaredResult(label) || resultDeclaration(label.match(resultSubtitle) || label.match(resultTitle)) : null;
    // Only explicitly saved item names supply declaration matches.
    var alternateNames = scientificItem ? [resultDeclaration(label.match(qualifiedTitleNote)), ...label.split(';').slice(1)
      .map(normalized).concat(exactAliases).map(savedAlternate)].filter(Boolean) : [];
    // A slash note can name an unnumbered heading of the same kind.
    var slashNote = scientificItem && !title ? label.match(slashTitleNote) : null;
    var inferredName = resultDeclaration(slashNote);
    if (inferredName?.source !== 'supplement' || !inferredName.name.startsWith(slashNote.groups.titleKind + ':')) inferredName = null;
    var boundSource = title?.source || entry.statementSource;
    var mixed = scientificItem && Array.isArray(entry.mixedStatementNames);
    // A bare title may inherit a source for legacy ordering. A mixed-source
    // qualified lookup uses only names actually recorded for the requested side.
    var qualifiedTitle = mixed && !title?.source ? null : title;
    if (title && !title.source) {
      // A source note for this same declaration can qualify an otherwise bare title.
      var sourceNotes = alternateNames.filter(function (name) {
        return name.source && !name.proof && name.name === title.name && name.part === title.part;
      });
      var noteSource = sourceNotes[0]?.source;
      if (sourceNotes.some(function (note) { return note.source !== noteSource; })) noteSource = null;
      title.source = boundSource || noteSource || (entry.statementSource === undefined ? 'main' : null);
    }
    // Keep contrary same-number aliases as literal text or explicit proof names.
    var itemNames = alternateNames.filter(function (name) {
      return name.name !== title?.name || !boundSource || !name.source || name.source === boundSource;
    });
    var qualifiedNames = mixed ? alternateNames : itemNames;
    if (scientificItem) {
      var locatorNames = mixed ? entry.mixedStatementNames.map(normalized) : [];
      var sectionNames = [label, ...exactAliases].filter(value => value.includes('§')).map(sectionSpelling);
      var additional = locatorNames.concat(sectionNames).map(savedAlternate).filter(name =>
        name?.source && (mixed || name.name !== title?.name || !boundSource || name.source === boundSource));
      if (additional.length) qualifiedNames = qualifiedNames.concat(additional);
    }
    var key = typeof entry.isDirectResult === 'boolean' ? normalized(entry.key) : '';
    var pinnedKey = key.match(/^[^:]+:(.+):\d+$/u);
    return {
      ...entry,
      lower: entry.text.toLowerCase(),
      lookup: (entry.text + ' ' + aliases.join(' ')).toLowerCase(),
      names: [entry.label, ...aliases].join(' ').toLowerCase(),
      exact: [label].concat(exactAliases),
      declaration: declaration(label, true, direct),
      resultTitle: title,
      qualifiedTitle: qualifiedTitle,
      qualifiedNames: qualifiedNames,
      alternateNames: alternateNames,
      itemNames: itemNames,
      inferredName: inferredName,
      bareSources: scientificItem ? indexBareSources(title, itemNames) : null,
      keyMatch: key,
      idMatch: pinnedKey ? pinnedKey[1] : '',
      direct: direct,
      currentResult: currentResult,
    };
  });
  function element(tag, className, text) { var node = doc.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; }
  function qualifiedRank(query, entry) {
    var title = entry.qualifiedTitle;
    var front = title?.proof ? 0 : resultFamilyMatch(query, title);
    if (front === 2) return 2;
    var best = front ? 4 : Infinity;
    for (var name of entry.qualifiedNames) {
      // A separately numbered name can identify this card even if it names a proof.
      var sameName = name.name === entry.resultTitle?.name;
      if (sameName && name.proof) continue;
      var match = resultFamilyMatch(query, name);
      // An exact part within this declaration family can outrank a covering range.
      if (match) best = Math.min(best, sameName ? (match === 2 ? 3 : 5) : (match === 2 ? 6 : 7));
    }
    if (best < Infinity) return best;
    var inferred = resultFamilyMatch(query, entry.inferredName);
    return inferred ? (inferred === 2 ? 8 : 9) : null;
  }
  function relatedStatementCard(query, entry) {
    if (!Array.isArray(entry.mixedStatementNames) || query.name !== entry.resultTitle?.name
      || entry.resultTitle.proof || query.section || query.part || query.subtitle) return false;
    return !entry.qualifiedNames.some(name => !name.proof && name.source === query.source && name.name !== query.name);
  }
  function relatedProofCard(query, entry) {
    var otherSource = query.source === 'main' ? 'supplement' : 'main';
    var title = entry.resultTitle;
    if (entry.relatedProofSource !== query.source || entry.statementSource !== otherSource
      || !title || title.name !== query.name || title.source !== otherSource
      || query.section || query.part || query.subtitle) return false;
    return !entry.alternateNames.concat(entry.qualifiedNames).some(name => name.source === query.source && name.name !== query.name);
  }
  function relatedQualifiedText(query) {
    function escapePattern(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
    var [kind, identifier] = query.name.split(':');
    var source = query.source === 'main' ? 'main' : 'supp(?:l|lement(?:ary)?)?';
    var wordStart = '(?:^|[^\\p{L}\\p{N}_])', wordEnd = '(?![\\p{L}\\p{N}_])';
    var idEnd = '(?![\\p{L}\\p{N}_]|[.-][\\p{L}\\p{N}])';
    var kindPattern = kind === 'theorem' ? '(?:theorem|thm\\.?)' : kind;
    var hasSource = new RegExp(wordStart + source + wordEnd, 'u');
    var hasName = new RegExp(wordStart + kindPattern + '\\s*' + escapePattern(identifier) + idEnd
      + (query.part ? '\\s*' + escapePattern(query.part) : ''), 'u');
    var hasSection = query.section && new RegExp(wordStart + escapePattern(query.section) + idEnd, 'u');
    return function (entry) {
      var text = normalized(entry.lookup);
      return hasSource.test(text) && hasName.test(text) && (!hasSection || hasSection.test(text))
        && (!query.subtitle || text.includes(query.subtitle));
    };
  }
  function rankedSearch(sourceEntries, raw, namesOnly) {
    var terms = raw.split(/\s+/), exactQuery = normalized(raw), name = declaration(exactQuery, false);
    var scientificName = searchDeclaration(sectionSpelling(exactQuery));
    var qualified = !!scientificName?.source && !scientificName.proof;
    var related = qualified && !namesOnly && relatedQualifiedText(scientificName);
    var orderBySource = scientificName && !scientificName.source && !scientificName.part
      && supplementaryNames.has(scientificName.name);
    // Exact identifiers stay first. A bare name with a saved supplement ranks
    // main declarations before bare unknowns and then supplements, with exact names first within each.
    var buckets = Array.from({length: 16}, function () { return []; });
    var proofCards = [];
    sourceEntries.forEach(function (entry) {
      var rank, statementCard = false, heading = entry.currentResult;
      if (exactQuery === entry.keyMatch || exactQuery === entry.idMatch) {
        rank = entry.direct ? 0 : 1;
        heading = false;
      } else if (qualified) {
        rank = qualifiedRank(scientificName, entry);
        if (rank === null) {
          if (!related) return;
          statementCard = relatedStatementCard(scientificName, entry);
          if (statementCard) { rank = 12; heading = true; }
          else {
            if (relatedProofCard(scientificName, entry))
              proofCards.push({ entry: entry, heading: true, proofCard: true, statementCard: false });
            if (!related(entry)) return;
            rank = entry.exact.includes(exactQuery) ? 13 : 14;
            heading = false;
          }
        }
      } else {
        var front = resultFamilyMatch(scientificName, entry.resultTitle);
        var alternates = scientificName?.proof ? entry.alternateNames : entry.itemNames;
        var note = alternates.reduce(function (best, alternate) {
          return Math.max(best, resultFamilyMatch(scientificName, alternate));
        }, 0);
        var exactLabel = entry.exact.includes(exactQuery);
        var source = orderBySource && entry.bareSources?.get(scientificName.name);
        if (source) rank = (source === 'main' ? 2 : source === 'unknown' ? 4 : 6) + (exactLabel ? 0 : 1);
        else if (entry.direct && exactLabel) rank = 8;
        else if (exactLabel) rank = 9;
        else if (name && entry.declaration === name) rank = entry.direct ? 10 : 11;
        else if (front === 2 || note === 2) rank = 10;
        else if (front || note) rank = front ? 12 : 13;
        else if (resultFamilyMatch(scientificName, entry.inferredName)) rank = 14;
        else if (terms.every(function (term) { return (namesOnly ? entry.names : entry.lookup).includes(term); })) {
          rank = 15;
          heading = false;
        } else return;
      }
      buckets[rank].push({ entry: entry, heading: heading, rank: rank, statementCard: statementCard });
    });
    var best = qualified ? buckets.findIndex(function (bucket) { return bucket.length; }) : -1;
    // Keep the ordinary ordered list whenever a qualified declaration matches.
    if (proofCards.length && (best < 0 || best >= 12)) {
      var promoted = new Set(proofCards.map(match => match.entry));
      buckets[12] = buckets[12].concat(proofCards);
      buckets[13] = buckets[13].filter(match => !promoted.has(match.entry));
      buckets[14] = buckets[14].filter(match => !promoted.has(match.entry));
      best = 12;
    }
    return {
      matches: buckets.flat(),
      qualified: qualified,
      tied: best >= 2 && best < 12 && buckets[best].length > 1,
      hasRelated: qualified && !!(buckets[12].length || buckets[13].length || buckets[14].length),
      relatedOnly: best >= 12,
    };
  }
  var directEntries = new Map(entries.filter(function (entry) { return entry.direct; }).map(function (entry) { return [entry.key, entry]; }));
  var routeNeedsChoice = false;
  doc.getElementById('node-finder-input')?.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && routeNeedsChoice) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  if (viewer) viewer.scientificSearch = {
    matchRoute: function (query, available) {
      routeNeedsChoice = false;
      if (!query) return available;
      var itemsByEntry = new Map(), unmatched = [];
      for (var item of available) {
        var target = byNode.get(item.id);
        var entry = target && directEntries.get(target.record || target.key);
        if (entry) itemsByEntry.set(entry, item);
        else if ((item.label + ' ' + item.id).toLowerCase().includes(query)) unmatched.push(item);
      }
      var eligible = [...directEntries.values()].filter(function (entry) { return itemsByEntry.has(entry); });
      var ranked = rankedSearch(eligible, query, true);
      routeNeedsChoice = ranked.tied;
      var matching = ranked.matches.map(function (match) { return itemsByEntry.get(match.entry); });
      return ranked.qualified ? matching : matching.concat(unmatched);
    }
  };
  function runSearch() {
    if (!search || !results || !searchStatus) return;
    var raw = (search.value || '').trim().toLowerCase(); results.textContent = '';
    if (!raw) { searchStatus.textContent = 'Type to search the saved scientific content.'; return; }
    var terms = raw.split(/\s+/), { matches, qualified, tied, hasRelated, relatedOnly } = rankedSearch(entries, raw, false);
    searchStatus.textContent = matches.length > 40 ? 'Showing the top 40 matching passages; further matches exist.' : matches.length ? matches.length + ' matching passage' + (matches.length === 1 ? '.' : 's.') : 'No matches.';
    var first = matches[0];
    if (first?.statementCard) searchStatus.textContent = 'The local result number is unconfirmed. Select a related card to open it.';
    else if (first?.proofCard) searchStatus.textContent = 'A related result has a proof passage in the requested source.';
    else if (relatedOnly) searchStatus.textContent = 'No saved result matches this qualified name. Related text matches follow.';
    else if (tied) searchStatus.textContent = 'Multiple saved results match this qualified name. Choose a result.';
    else if (qualified && first) searchStatus.textContent = hasRelated
      ? 'Saved result matches appear first. Related text matches follow.' : 'Saved result matches.';
    matches.slice(0, 40).forEach(function ({entry, heading, proofCard}) {
      var li = doc.createElement('li'), button = element('button', 'proof-search-hit'); button.type = 'button';
      button.setAttribute('data-proof-search-hit', encodeURIComponent(JSON.stringify([entry.detail, entry.section, entry.key])));
      var where = proofCard ? 'Proof passage in ' + (entry.relatedProofSource === 'main' ? 'main paper' : 'supplement')
        : 'in ' + (entry.owner || 'Saved paper');
      button.appendChild(element('strong', '', entry.label || 'Scientific evidence'));
      button.appendChild(element('span', 'proof-search-where', where));
      var position = entry.lower.indexOf(terms[0]), start = Math.max(0, position - 60), end = Math.min(entry.text.length, Math.max(0, position) + terms[0].length + 90);
      var snippet = element('span', 'proof-search-snippet');
      if (position >= 0) { snippet.appendChild(doc.createTextNode((start ? '…' : '') + entry.text.slice(start, position))); var mark = element('mark', '', entry.text.slice(position, position + terms[0].length)); snippet.appendChild(mark); snippet.appendChild(doc.createTextNode(entry.text.slice(position + terms[0].length, end) + (end < entry.text.length ? '…' : ''))); }
      else snippet.textContent = entry.text.slice(0, 150) + (entry.text.length > 150 ? '…' : '');
      button.appendChild(snippet); button.addEventListener('click', function () {
        var options = {};
        var node = byRecord.get(entry.key);
        if (node?.key === entry.detail) options.nodeId = node.nodeId;
        if (!heading && entry.key !== entry.detail) { options.section = entry.section; options.record = entry.key; }
        var href = bookmark(entry.detail, options);
        navigate(readFragment(href), href, button);
      });
      li.appendChild(button); results.appendChild(li);
    });
    return !!first && !relatedOnly && !tied;
  }
  function openSearch() {
    search.focus({preventScroll:true});
    search.scrollIntoView({block:'nearest'});
  }
  doc.getElementById('proof-search-trigger')?.addEventListener('click', openSearch);
  var timer = null;
  if (search) {
    search.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(runSearch, 120); });
    search.addEventListener('keydown', function (event) {
      if (isComposingKey(event) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (event.key === 'Enter' || event.key === 'ArrowDown') {
        clearTimeout(timer); var openFirst = runSearch();
        var first = results.querySelector('button');
        if (!first) return;
        event.preventDefault();
        if (event.key === 'ArrowDown') first.focus(); else if (openFirst) first.click();
      }
    });
    runSearch();
  }
  function readFragment(hash) {
    if (!hash || hash[0] !== '#' || hash.length === 1) return null;
    var raw = hash.slice(1), params = new URLSearchParams(raw);
    var key = params.get('detail'), nodeId = params.get('node'), edgeId = params.get('edge');
    if (key) {
      var owner = chooseTarget(key, {nodeId:nodeId, edgeId:edgeId});
      if (!owner) return null;
      var options = {nodeId:owner.nodeId, edgeId:owner.edgeId};
      if ((!nodeId || nodeId === owner.nodeId) && (!edgeId || edgeId === owner.edgeId)) {
        options.section = params.get('section'); options.record = params.get('record');
        options.obligationId = params.get('examination'); options.hypothesisId = params.get('hypothesis');
      }
      return {key:owner.key, options:options};
    }
    var id;
    try { id = decodeURIComponent(raw); } catch (_) { return null; }
    var linked = doc.getElementById(id);
    var target = linked && (byNode.get(linked.getAttribute('data-proof-index-item')) || byEdge.get(linked.getAttribute('data-proof-index-use')) || byArticle.get(id));
    if (!target && !svg) target = byNode.get(params.get('focus') || nodeId) || byEdge.get(params.get('relation') || edgeId);
    return target ? {key:target.key, options:{nodeId:target.nodeId, edgeId:target.edgeId}} : null;
  }
  function navigate(request, hash, control) {
    if (!request) return;
    var origin = rememberOrigin(control);
    writeFragment(hash);
    select(request.key, {...request.options, activator:origin});
  }
  function openArticleFragment() {
    var request = readFragment(location.hash);
    if (request) select(request.key, request.options);
    else if (!location.hash && current) clear(false, true);
  }
  // Native hash handlers run first; restore article selection before their
  // queued focus observer runs, without replacing the public article address.
  window.addEventListener('hashchange', openArticleFragment);
  openArticleFragment();
  syncViewer();
}
