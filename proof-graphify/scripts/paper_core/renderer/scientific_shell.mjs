import { scanHtml } from './html_scan.mjs';
import { initializeScientificFigure } from './scientific_figure.mjs';

function replacePart(source, start, end, value = '') {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw new Error('Missing Archify boundary: ' + start);
  return source.slice(0, from) + value + source.slice(to);
}

function removeIife(source, marker) {
  const start = source.indexOf(marker);
  const close = '\n    })();';
  const end = source.indexOf(close, start);
  if (start < 0 || end < start) throw new Error('Missing Archify runtime: ' + marker);
  return source.slice(0, start) + source.slice(end + close.length);
}

const EXPORT = `<div class="proof-figure-controls export-wrap">
  <button id="btn-export" type="button" aria-expanded="false" aria-controls="export-menu" aria-keyshortcuts="E">Export figure</button>
  <div id="export-menu" class="proof-figure-menu" hidden>
    <button type="button" data-format="svg">Download SVG</button>
    <button type="button" data-format="png">Download PNG</button>
    <span id="proof-export-status" role="status"></span>
  </div>
</div>`;
const HELP = `<div id="diagram-guide" class="proof-graph-help" hidden aria-labelledby="proof-graph-help-heading">
  <h3 id="proof-graph-help-heading">Read the dependency graph</h3>
  <p>Arrows point from a prerequisite to the result that uses it. Select a result or connection to read its scientific details.</p>
  <p>Use the path tool to choose two connected results. Follow arrows forward for dependents and backward for prerequisites.</p>
  <p><kbd>/</kbd> Search · <kbd>R</kbd> Path · <kbd>M</kbd> Map overview · <kbd>0</kbd> Fit · <kbd>E</kbd> Export</p>
</div>`;

function pruneMarkup(template) {
  const removals = new Set(['btn-motion', 'btn-present', 'btn-semantic-lens', 'semantic-lens', 'route-journey-play']);
  const changes = [];
  for (const { attrs, start, closeEnd } of scanHtml(template).elements) {
    if (removals.has(attrs.id) || attrs.class === 'preset-wrap' || attrs.class === 'pulse-dot') changes.push([start, closeEnd, '']);
    if (attrs.class === 'export-wrap') changes.push([start, closeEnd, EXPORT]);
    if (attrs.id === 'diagram-guide') changes.push([start, closeEnd, HELP]);
    if (attrs.id === 'btn-node-finder') changes.push([start, closeEnd,
      '<button id="proof-search-trigger" type="button" aria-label="Search scientific content" aria-controls="proof-search" aria-keyshortcuts="/"><span class="diagram-nav-icon find" aria-hidden="true"></span></button>']);
    if (attrs.id === 'btn-diagram-guide') changes.push([start, closeEnd,
      '<button id="btn-diagram-guide" type="button" aria-label="Graph help" aria-expanded="false" aria-controls="diagram-guide" aria-keyshortcuts="?"><span class="diagram-nav-icon guide" aria-hidden="true"></span></button>']);
  }
  for (const [start, end, value] of changes.reverse()) template = template.slice(0, start) + value + template.slice(end);
  return template
    .replace(/\n +data-preset-badge-[^\n>]+/g, '')
    .replace('id="route-probe-find" type="button"', 'id="route-probe-find" type="button" aria-expanded="false" aria-controls="node-finder"')
    .replaceAll('{{i18n:viewer.passport.upstream.trace}}', 'Trace prerequisites')
    .replaceAll('{{i18n:viewer.passport.downstream.trace}}', 'Trace dependents')
    .replaceAll('{{i18n:viewer.passport.upstream}}', 'Depends on')
    .replaceAll('{{i18n:viewer.passport.downstream}}', 'Used by')
    .replace('{{i18n:viewer.nav.radar}}', 'Map overview')
    .replace('{{i18n:viewer.nav.radar.title}}', 'Map overview (M)')
    .replace('{{i18n:viewer.nav.radar.short}}', 'Map')
    .replace('{{i18n:viewer.nav.reset}}', 'Fit graph')
    .replace('{{i18n:viewer.nav.reset.title}}', 'Fit graph (0)')
    .replace('{{i18n:viewer.nav.route}}', 'Trace a directed path')
    .replace('{{i18n:viewer.nav.route.title}}', 'Trace a directed path (R)')
    .replace('{{i18n:viewer.nav.route.short}}', 'Path')
    .replace('{{i18n:viewer.route.eyebrow}}', 'Directed path')
    .replace('{{i18n:viewer.route.controls}}', 'Path steps')
    .replaceAll('{{i18n:viewer.route.previous}}', 'Previous step')
    .replaceAll('{{i18n:viewer.route.next}}', 'Next step')
    .replace('{{i18n:viewer.route.clear.aria}}', 'Clear the path')
    .replace("viewerText(active ? 'viewer.route.trigger.clear' : 'viewer.guide.route.aria')", "active ? 'Clear the path' : 'Trace a directed path'")
    .replaceAll("viewerText('viewer.nav.radar')", "'Map overview'")
    .replaceAll("viewerText('viewer.nav.radar.title')", "'Map overview (M)'")
    .replace('{{i18n:viewer.passport.copy.focus}}', 'Copy bookmark in this file')
    .replace('>{{i18n:viewer.passport.copy}}</button>', '>Copy bookmark</button>')
    .replace('{{i18n:viewer.route.copy.aria}}', 'Copy path bookmark in this file')
    .replace('>{{i18n:viewer.route.copy}}</button>', '>Copy path bookmark</button>');
}

function adaptManualPath(template) {
  const start = '    Archify.routeProbe = (function () {';
  const end = '\n    })();';
  const offset = template.indexOf(start), stop = template.indexOf(end, offset);
  let route = template.slice(offset, stop);
  route = replacePart(route, '      function exportSnapshot()', '      function edgeShapes(');
  route = replacePart(route, '      function removeJourneyPulse(', '      function clearJourneyPresentation(');
  route = replacePart(route, '      function resetJourneyState()', '      function cleanSvgState(');
  route = replacePart(route, '      function journeyMotionAllowed()', '      function routeOverviewStatus(');
  route = replacePart(route, '      function journeyGeometry(', '      function applyJourneyState(');
  route = replacePart(route, '      function pauseJourney(', '      function showJourneyOverview(', `      function selectJourneyIndex(index) {
        return applyJourneyState(index, { reveal: true });
      }
`);
  route = replacePart(route, '      function scheduleJourney()', '      function previousJourney(');
  route = replacePart(route, '      function syncJourneyMotion()', '      trigger.addEventListener(');
  route = replacePart(route, "      path.addEventListener('focusin',", "      path.addEventListener('keydown',");
  route = replacePart(route, "      window.addEventListener('beforeprint',", "      window.addEventListener('hashchange',");
  route = replacePart(route, '        if (journeyPlaying) {\n          pauseJourney({ preserveElapsed: true });', '        if (journeyIndex >= 0) {\n');
  route = replacePart(route, '      function renderJourneyControls()', '      function applyJourneyState(', `      function renderJourneyControls() {
        var hasRoute = mode === 'result' && activeNodeIds.length > 1;
        journeyControls.hidden = !hasRoute;
        journeyPrevBtn.disabled = !hasRoute || journeyIndex <= 0;
        journeyNextBtn.disabled = !hasRoute || journeyIndex >= activeNodeIds.length - 1;
        journeyOverviewBtn.disabled = !hasRoute || journeyIndex < 0;
      }
`);
  route = route
    .replace("hops: activeEdges.length, journey: journeyIndex, playing: journeyPlaying", "hops: activeEdges.length, step: journeyIndex")
    .replace(/\n        var phase = viewerText\([\s\S]*?'viewer.route.phase.inspecting'\);/, '')
    .replace('          phase: phase,', "          phase: viewerText('viewer.route.phase.inspecting'),")
    .replace(/^.*\b(?:journeyPlayBtn|journeyPlayIcon|journeyPlayLabel|journeyComplete|journeyGeneration|journeyTimer|journeyStartedAt|journeyElapsedMs|journeyOwnerToken|journeyPlaying|JOURNEY_DWELL_MS)\b.*\n/gm, '')
    .replace(/^.*\b(?:removeJourneyPulse|stopJourneyTimer|renderJourneyPulse)\(.*\n/gm, '')
    .replace(/^.*(?:playJourney:|pauseJourney:|syncMotion:|exportSnapshot:).*\n/gm, '')
    .replace('        resetJourneyState();', '        journeyIndex = -1;\n        clearJourneyPresentation();')
    .replace(/,\n            instant: !journeyMotionAllowed\(\)/, '')
    .replace(", instant: !journeyMotionAllowed()", '')
    .replace("        journeyControls.setAttribute('data-playing', 'false');\n", '');
  return template.slice(0, offset) + route + template.slice(stop);
}

function adaptBookmarks(template) {
  return replacePart(template, '      function renderRelationshipCopyAction()', '      function relationshipHitGeometry(', `      function renderRelationshipCopyAction() {
        copyBtn.textContent = 'Copy bookmark';
        copyBtn.setAttribute('aria-label', 'Copy bookmark in this file');
      }
`)
    .replace('        var copy = navigator.clipboard', "        if (new URLSearchParams(location.hash.slice(1)).has('detail')) value = location.href;\n        var copy = navigator.clipboard")
    .replace("          copyBtn.textContent = viewerText(copied ? 'viewer.common.copied' : 'viewer.common.copyFailed');", "          copyBtn.textContent = copied ? 'Bookmark copied' : 'Copy failed';")
    .replace(/\n          copyBtn.setAttribute\('aria-label', copied[\s\S]+?'viewer.passport.copy.focused.failed'\)\);/, "\n          copyBtn.setAttribute('aria-label', copied ? 'Bookmark copied' : 'Bookmark copy failed');")
    .replaceAll("viewerText('viewer.route.copy')", "'Copy path bookmark'")
    .replaceAll("viewerText('viewer.route.copy.aria')", "'Copy path bookmark in this file'")
    .replace("          copyBtn.textContent = viewerText(copied ? 'viewer.common.copied' : 'viewer.common.copyFailed');", "          copyBtn.textContent = copied ? 'Bookmark copied' : 'Copy failed';")
    .replace("viewerText(copied ? 'viewer.route.copy.success' : 'viewer.route.copy.failed')", "copied ? 'Path bookmark copied' : 'Path bookmark copy failed'");
}

export function adaptScientificShell(template) {
  for (const name of ['readerLayout', 'outline', 'preset', 'presentation', 'semanticLens', 'guide', 'motionGovernor']) {
    template = removeIife(template, '    Archify.' + name + ' = (function () {');
  }
  template = removeIife(template, '    (function () {\n      var RASTER_SCALE = 4;');
  template = replacePart(template, "          if (new URLSearchParams(window.location.search).get('embed')", '        } catch (_) {}');
  template = replacePart(template, '    /* ============================================================\n       Global keyboard shortcuts', '  </script>',
    '\n    Archify.scientificFigure = (' + initializeScientificFigure.toString() + ')(Archify);\n  ');
  template = adaptManualPath(template)
    .replace(/^[ ]*if \([^\n]*\bArchify\.(?:semanticLens|exportMenu|routeProbe\.isJourneyPlaying)\b.*\{\n[^\n]*\n *\}\n/gm, '')
    .replace(/^.*\bArchify\.(?:semanticLens|exportMenu|motionGovernor)\b.*\n/gm, '')
    .replace("      var trigger = document.getElementById('btn-node-finder');", "      var trigger = document.getElementById('route-probe-find');")
    .replace("      trigger.addEventListener('click', toggle);\n      closeBtn.addEventListener", "      closeBtn.addEventListener")
    .replace("        context = resolveContext(options || {});", "        context = resolveContext(options || {});\n        if (!context.kind.startsWith('route-')) return false;")
    .replace("        visibleItems = available.filter(function (item) { return !query || item.search.indexOf(query) !== -1; });",
      "        visibleItems = Archify.scientificSearch?.matchRoute(query, available, context) ?? available.filter(function (item) { return !query || item.search.includes(query); });")
    .replace("      window.addEventListener('beforeprint', schedule);\n      window.addEventListener('afterprint', reprobe);\n", '');
  return pruneMarkup(adaptBookmarks(template));
}

export const SCIENTIFIC_SHELL_CSS = `
.proof-figure-controls { position:relative; }
.proof-figure-menu, .proof-graph-help { color:var(--text); background:var(--mask); border:1px solid var(--panel-border); padding:.65rem; border-radius:.5rem; box-shadow:0 .35rem 1.2rem #0002; }
.proof-figure-menu { position:absolute; top:calc(100% + .35rem); right:0; display:grid; gap:.3rem; min-width:10rem; z-index:2; }
.proof-graph-help { position:absolute; bottom:3.4rem; right:.6rem; width:min(27rem,calc(100% - 1.2rem)); z-index:5; font-size:.9rem; }
.proof-figure-menu[hidden], .proof-graph-help[hidden] { display:none; }
.proof-graph-help h3, .proof-graph-help p { margin:.35rem 0; }
.diagram-nav #proof-search-trigger { padding:0; min-width:34px; display:grid; place-items:center; }
`;
