// Deterministic adapter contract simulation. This does not claim browser/CSS acceptance.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { BOX, layoutGraph, renderProjection } from './render_projection.mjs';
import { scanHtml, textOf, decodeEntities } from './html_scan.mjs';
import { readerFixture } from './selftest.mjs';
import { readerRuntime, readerSearchData } from './scientific_reader.mjs';

function disconnectedLayout() {
  const isolated = {nodeList:Array.from({length:18}, (_, i) => ({id:`isolated_${i}`})), connectionList:[], layout:{mode:'dag'}};
  const compact = layoutGraph(isolated);
  assert(compact.height < 1200, 'An unconnected inventory must not become an unreadably tall single column.');
  assert(new Set([...compact.nodes.values()].map(node => node.x)).size > 1,
    'Disconnected components should use the available horizontal space.');
  assert.deepEqual([...compact.nodes.keys()], isolated.nodeList.map(node => node.id));
  assert.deepEqual([...layoutGraph(isolated).nodes.values()], [...compact.nodes.values()], 'Packing must remain deterministic.');

  // Different component widths/heights and a return edge exercise row packing,
  // while all inferential ranks and directions stay inside their own component.
  const mixed = {nodeList:Array.from({length:14}, (_, i) => ({id:`mixed_${i}`})),
    connectionList:[[0,1],[1,2],[2,0],[3,4],[4,5],[3,5],[6,7],[6,8],[6,9]]
      .map(([from,to],i) => ({id:`edge_${i}`,from:`mixed_${from}`,to:`mixed_${to}`})), layout:{mode:'cyclic'}};
  const graph = layoutGraph(mixed);
  for (const edge of mixed.connectionList)
    assert.equal(graph.nodes.get(edge.from).component, graph.nodes.get(edge.to).component);
  for (const component of graph.components) {
    assert(component.left >= 0 && component.left + component.width <= graph.width);
    assert(component.top >= 0 && component.bottom <= graph.height);
    for (const node of component.members) {
      assert(node.x >= component.left && node.x + BOX.w <= component.left + component.width);
      assert(node.y >= component.top && node.y + BOX.h <= component.bottom);
    }
    for (const other of graph.components) if (component !== other)
      assert(component.left + component.width <= other.left || other.left + other.width <= component.left ||
        component.bottom <= other.top || other.bottom <= component.top, 'Packed components must not overlap.');
  }
  return {fixture:'disconnected components', nodes:compact.nodes.size, width:compact.width, height:compact.height,
    mixed_components:graph.components.length, stable_layout:true};
}

function familySearchFixture(input, scenario) {
  const projection = input.projection;
  const main = projection.nodes.find(node => node.id === 'itm_t1');
  const supplement = projection.nodes.find(node => node.id === 'itm_t2');
  const grouped = projection.nodes.find(node => node.kind === 'proposition');
  const incidental = projection.nodes[0];
  const withSlashCompetition = scenario === 'family-slash-competition';
  const parts = scenario === 'family-grouped' || withSlashCompetition ? [] : projection.nodes.slice(1,4);
  const competingSlashNote = withSlashCompetition ? projection.nodes[1] : null;
  const narrativeSlashNote = withSlashCompetition ? projection.nodes[2] : null;
  const idCollision = projection.nodes[4];
  const withSubtitles = scenario === 'family-subtitles';
  const withBareSupplementTitle = scenario === 'family-bare-supplement-title';
  const withPunctuatedTitle = ['family-middle-dot', 'family-slash-note', 'family-slash-competition'].includes(scenario);
  const mainAlias = withSubtitles ? 'Supp. Theorem 11' : 'Supplement proof of Theorem 11';
  const supplementAlias = withPunctuatedTitle || scenario === 'family-absent' ? null
    : withSubtitles ? 'Theorem 111 (Supplement Appendix C.4)' : 'Theorem 111 (supplement; proof heading)';
  const auditedTitles = {
    'family-leading-subtitle': 'Supp. Theorem 1 · Lyapunov CLT',
    'family-abbreviated-subtitle': 'Supp. Thm 1 (Lyapunov CLT)',
    'family-parenthetical-section': 'Lyapunov CLT (Supplement A.2, Theorem 1)',
    'family-trailing-section': 'Lyapunov central limit theorem (Billingsley 1995)',
    'family-qualified-note': 'Theorem 1 (Supplement A.2, Theorem 1)',
    'family-bare-supplement-title': 'Theorem 1',
    'family-middle-dot': 'Supplement · Theorem 1',
    'family-slash-note': 'Lyapunov Central Limit Theorem (Billingsley 1995 / Supp Theorem 1)',
    'family-slash-competition': 'Lyapunov Central Limit Theorem (Billingsley 1995 / Supp A.2, Theorem 1)',
    'family-absent': 'Lyapunov central limit theorem (Billingsley 1995)',
  };
  const trailingAlias = 'Theorem 1 (Lyapunov CLT) in Supp. A.2';
  const partLabels = withSubtitles ? [
    'Proposition 1(i): Closed-form overlap coefficient for Beta propensity score (Eq. (11))',
    'Proposition 1(ii): Monotonicity of overlap coefficient in a and b',
    'Proposition 1(iii): Bijection between (r, phi) and (a, b)',
  ] : ['Proposition 1(i)', 'Proposition 1(ii)', 'Proposition 1(iii)'];
  // These declarations and the earlier incidental hit reproduce the search
  // cases from AOS2649 Proof Check slots 31, 36 and 38 on rendered cards.
  const titles = [
    [incidental, {
      'family-middle-dot': 'Lemma 2 (via Supp Theorem 1)',
      'family-slash-note': 'Lemma 2 (Billingsley 1995 / Supp Theorem 1)',
      'family-slash-competition': 'Supplement A.2, Theorem 1',
    }[scenario] ?? 'Algorithm 1: beta integration for ATT and ATO'],
    [main, withBareSupplementTitle || ['family-leading-subtitle', 'family-abbreviated-subtitle', 'family-trailing-section', 'family-qualified-note'].includes(scenario)
      ? 'Theorem 1: Covariate CLT' : 'Main Theorem 1 (7)'],
    [supplement, auditedTitles[scenario] ?? (withSubtitles
      ? 'Lyapunov Central Limit Theorem (Billingsley 1995; Supplement Theorem 1)'
      : 'Lyapunov CLT (supplement Theorem 1)')],
    [grouped, 'Proposition 1(i)–(iii)'],
    ...parts.map((part, i) => [part, partLabels[i]]),
    [idCollision, idCollision.item_ref.id],
  ];
  if (competingSlashNote) titles.push(
    [competingSlashNote, 'Another central limit theorem (Other 1996 / Supp A.2, Theorem 1)'],
    [narrativeSlashNote, 'Variance calculation (Billingsley 1995 / Supp A.2, Theorem 1)'],
  );
  assert.equal(new Set(titles.map(([node]) => node.detail_key)).size,titles.length,
    'Each named fixture result must have its own saved destination.');
  for (const [node,label] of titles) {
    node.label = label;
    const saved = projection.records.find(record => record.ref.collection === 'items' && record.ref.id === node.item_ref.id);
    saved.body.label = label;
    if (node === main) saved.body.aliases = [mainAlias];
    if (node === supplement) {
      saved.body.aliases = supplementAlias ? [supplementAlias] : [];
      if (scenario === 'family-trailing-section') saved.body.aliases.push(trailingAlias);
      if (scenario === 'family-qualified-note') saved.body.aliases.push('Theorem 1');
      if (withBareSupplementTitle) saved.body.aliases.push('Supplement A.2, Theorem 1');
      if (withSubtitles) saved.body.aliases.push('Supplement Theorem 1 (proof heading)', 'Supp. Thm. 1');
      if (scenario === 'family-absent') saved.body.statement = {form:'text',
        text:'The central limit theorem is cited in the discussion of Supplement Theorem 1.'};
    }
    if (node === grouped) saved.body.aliases = ['Supplementary Proposition 1(i)–(iii)'];
    if (node === parts[0]) saved.body.aliases = ['Proposition 1(i) (supp.)'];
    if (node === incidental) saved.body.statement = {form:'text',
      text:'A discussion of Main Theorem 1, supplement Theorem 1, Proposition 1(i), Proposition 1(ii), and Proposition 10.'};
  }
  // Place the group ahead of every individual location to test ranking
  // independently of the order of the saved entries.
  const locations = projection.record_locations;
  const groupIndex = locations.findIndex(({ref}) => ref.collection === grouped.item_ref.collection &&
    ref.id === grouped.item_ref.id && ref.version === grouped.item_ref.version);
  assert(groupIndex >= 0);
  locations.unshift(...locations.splice(groupIndex,1));
  if (auditedTitles[scenario]) {
    const supplementIndex = locations.findIndex(({ref}) => ref.collection === supplement.item_ref.collection &&
      ref.id === supplement.item_ref.id && ref.version === supplement.item_ref.version);
    assert(supplementIndex >= 0);
    locations.unshift(...locations.splice(supplementIndex,1));
  }
  return {main,supplement,grouped,incidental,parts,idCollision,mainAlias,supplementAlias,trailingAlias,
    withPunctuatedTitle,competingSlashNote,narrativeSlashNote};
}

function runFixture(name, withWork = false, withReader = false, buildKind = null, sharedOwners = false, searchScenario = null) {
  const familySearch = searchScenario?.startsWith('family');
  const fixtureName = familySearch ? 'dag_small.json' : name;
  const input = withReader ? readerFixture() : JSON.parse(readFileSync(new URL(`./fixtures/${fixtureName}`, import.meta.url), 'utf8'));
  if (familySearch && name === 'index_fallback.json') input.projection.layout.mode = 'index';
  const family = familySearch && familySearchFixture(input, searchScenario);
  if (withReader && !searchScenario) {
    const projection = input.projection, strategy = projection.details[projection.nodes.find(node => node.kind === 'theorem').detail_key].reader.strategy_ref;
    const record = projection.records.find(row => row.ref.id === strategy.id && row.ref.version === strategy.version);
    const anchor = projection.records.find(row => row.ref.collection === 'anchors' && row.ref.id === record.body.passages[0]);
    record.body.passages[0] = {role:'proof',anchor_id:anchor.ref.id,anchor_version:anchor.ref.version};
    anchor.body.limitation = 'The faint proof line was transcribed from the saved page.';
    const later = {ref:{...anchor.ref,version:anchor.ref.version + 1},body:{...anchor.body,excerpt:'Later passage revision.'}};
    projection.records.push(later);
  }
  let relocated;
  if (searchScenario === 'relocated') {
    input.projection.layout.mode = name === 'index_fallback.json' ? 'index' : 'dag';
    const projection = input.projection;
    const major = projection.nodes.find(node => node.kind === 'theorem');
    const earlier = projection.nodes.find(node => node.kind === 'definition');
    const other = projection.details[earlier.detail_key], own = projection.details[major.detail_key];
    const old = {...major.item_ref,version:1};
    const pin = ref => `${ref.collection}:${ref.id}:${ref.version}`;
    const argument = own.reader.arguments.find(row => row.relation === 'target');
    const target = own.reader.arguments.find(row => row.relation === 'subsidiary').target_ref;
    own.reader.targets.push({...own.reader.targets[0],target_ref:target,statement_ref:target});
    const observation = {collection:'observations',id:'obs_navigation',version:1};
    projection.records.push({ref:observation,body:{label:'Source comparison',target:{collection:target.collection,id:target.id}}});
    own.record_refs.push(observation); own.sections[0].record_refs.push(observation);
    projection.record_locations.push({ref:observation,detail_key:major.detail_key,section_key:own.sections[0].key});
    const owned = [argument.argument_ref,argument.groups[0].group_ref,observation];
    for (const ref of [major.item_ref,old,...owned]) {
      other.record_refs.push(ref); other.sections[0].record_refs.push(ref);
      Object.assign(projection.record_locations.find(row => pin(row.ref) === pin(ref)),
        {detail_key:earlier.detail_key,section_key:other.sections[0].key});
    }
    const anchors = projection.records.filter(row => row.ref.collection === 'anchors');
    for (const anchor of anchors) anchor.body.excerpt = ('pool-source-needle α 🧪 </script> & literal source passage. ').repeat(16);
    relocated = {major,earlier,old,pin,owned,source:anchors[0].ref};
  }
  if (sharedOwners) {
    // The article's saved assessment is shared too; only graph identity differs.
    input.projection.nodes[1].detail_key = input.projection.nodes[0].detail_key;
    input.projection.nodes[1].assessment = structuredClone(input.projection.nodes[0].assessment);
  }
  if (buildKind) input.build.kind = buildKind;
  if (withWork) {
    input.projection.projection_version = 2;
    const target = input.projection.records.find(row => row.body.kind === 'intermediate_result') ||
      input.projection.records.find(row => row.ref.collection === 'uses');
    const location = input.projection.record_locations.find(row => row.ref.id === target.ref.id && row.ref.collection === target.ref.collection);
    const detailKey = location.detail_key;
    const detail = input.projection.details[detailKey];
    const section = detail.sections.find(row => row.key === location.section_key);
    const baseObligation = input.projection.obligations[0];
    const tasks = [];
    for (let index = 0; index < 25; index++) {
      const id = 'obl_work_' + index;
      input.projection.obligations.push({...baseObligation, id, target:{collection:target.ref.collection, id:target.ref.id}});
      section.obligation_ids.push(id);
      tasks.push({id, target:{collection:target.ref.collection, id:target.ref.id}, kind:'derivation', role:'primary', required:true,
        label:'Hidden bound: local derivation ' + index, state:index ? 'waiting' : 'ready',
        waiting_on:index ? ['obl_work_0'] : [], next_action:index ? null : 'Read the last inequality.',
        outcome:index < 2 ? 'gap' : null, freshness:index === 0 ? 'current' : index === 1 ? 'needs_review' : null, dependency_support:'conditional',
        location:{ref:target.ref, detail_key:detailKey, section_key:section.key, obligation_id:id}});
    }
    input.projection.worklist = {revision:input.projection.snapshot_revision, analysis_complete:true, tasks,
      coordinator_actions:[{message:'An upstream proof is incomplete; local support remains conditional.'}]};
  }
  input.projection.summary.limitations = ['Coverage incomplete: a < b & c.'];
  const { html } = renderProjection(Buffer.from(JSON.stringify(input)));
  const scan = scanHtml(html);
  assert.equal(scan.elements.filter(element => element.attrs.id === 'proof-reader-search').length,1,
    'Each report must retain exactly one scientific search payload.');
  if (searchScenario === 'relocated')
    assert.equal(JSON.parse(scan.elements.find(element => element.attrs.id === 'proof-reader-search').text).format,'source-pool-v1');
  const reportState = scan.elements.find(e => Object.hasOwn(e.attrs, 'data-reader-report-state'));
  const openingText = textOf(scan, reportState);
  const progress = input.projection.summary.progress;
  const completion = scan.elements.find(e => Object.hasOwn(e.attrs, 'data-reader-examination-progress'));
  const completionText = textOf(scan, completion);
  const required = progress.required_obligations, completed = progress.completed_current_obligations;
  assert.equal(completionText, required === completed ? (required === 0 ? 'No examinations are registered.' :
    required === 1 ? 'The one registered examination is complete.' : `All ${required} registered examinations are complete.`) :
    `${completed} of ${required} registered examinations are complete.`, 'The opening must use the saved examination counts.');
  assert(openingText.startsWith('Proof Check'), 'The opening identifies the reader.');
  assert(openingText.includes(input.build.kind === 'release' ? 'Release report' : 'Working report'), 'The opening must retain the frozen report kind.');
  const caveat = {full: 'Whole-paper coverage is unconfirmed.', focused: 'Completion of the requested focus is unconfirmed.',
    triage: 'Triage records preliminary review.'}[input.projection.summary.scope.mode];
  if (caveat) assert.equal(openingText.includes(caveat), input.build.kind === 'working',
    'The opening must match the limitations of the requested scope.');
  const scripts = scan.elements.filter(e => e.tag === 'script' && e.attrs.type !== 'application/json');
  scripts.forEach((script, i) => new vm.Script(script.text, { filename: `generated-${i}.js` }));
  const native = scripts.find(s => s.text.includes('var Archify = {}'))?.text || '';
  if (native) {
  for (const api of ['Archify.focus =', 'Archify.view =', 'Archify.scientificFigure =', 'Archify.routeProbe =', 'Archify.finder ='])
    assert(native.includes(api), `Native runtime missing ${api}`);
  for (const owner of ['presentation', 'preset', 'semanticLens', 'exportMenu', 'motionGovernor'])
    assert(!native.includes(`Archify.${owner}`), `The reader still initializes or calls ${owner}`);
  assert(!native.includes('Archify.readerLayout = (function'), 'Scientific output must omit the unused adaptive layout.');
  assert(!native.includes('Archify.outline = (function'), 'Scientific output must not build a competing outline.');
  const exportFormats = scan.elements
    .filter(element => element.tag === 'button' && element.attrs['data-format'])
    .map(element => element.attrs['data-format']);
  assert.deepEqual(exportFormats, ['svg', 'png']);
  assert(!scan.elements.some(element => element.attrs['data-action']?.endsWith('share-card')));
  const publicSearch = scan.elements.find(element => element.attrs.id === 'proof-search-trigger');
  assert.equal(publicSearch?.attrs['aria-controls'], 'proof-search');
  assert(scan.elements.some(element => element.attrs.id === 'node-finder'), 'Retain the private path endpoint picker.');
  }

  const callbacks = new Map(), observers = [], moves = [];
  let timer = 0, document;
  class Element {
    constructor(row = {}) {
      this.tagName = row.tag || 'div'; this.attrs = { ...row.attrs }; this.children = [];
      this.parentElement = null; this.listeners = []; this._text = row.text || '';
      this.hidden = Object.hasOwn(this.attrs, 'hidden'); this.checked = false;
      this.clientWidth = 600; this.clientHeight = 300;
      const vb = (this.attrs.viewbox || '0 0 600 300').split(' ').map(Number);
      this.viewBox = { baseVal: { x: vb[0], y: vb[1], width: vb[2], height: vb[3] } };
      for (const child of row.children || []) this.appendChild(new Element(child));
    }
    get id() { return this.attrs.id; }
    get firstChild() { return this.children[0]; }
    get parentNode() { return this.parentElement; }
    get className() { return this.attrs.class || ''; }
    set className(value) { this.attrs.class = value; }
    get classList() {
      const self = this;
      return { contains(c) { return self.className.split(/\s+/).includes(c); },
        add(c) { if (!this.contains(c)) self.className = `${self.className} ${c}`.trim(); },
        remove(c) { self.className = self.className.split(/\s+/).filter(s => s !== c).join(' '); },
        toggle(c, on) { if (on === undefined) on = !this.contains(c); if (on) this.add(c); else this.remove(c); } };
    }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
    set textContent(value) { this._text = value; this.children.forEach(c => c.parentElement = null); this.children = []; }
    getAttribute(key) { return this.attrs[key] ?? null; }
    hasAttribute(key) { return Object.hasOwn(this.attrs, key); }
    setAttribute(key, value) { this.attrs[key] = String(value); }
    removeAttribute(key) { delete this.attrs[key]; }
    remove() { if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); this.parentElement = null; }
    appendChild(child) {
      if (child.parentElement) child.parentElement.children.splice(child.parentElement.children.indexOf(child), 1);
      this.children.push(child); child.parentElement = this; return child;
    }
    cloneNode(deep) {
      const clone = new Element({tag:this.tagName, attrs:this.attrs, text:this._text});
      if (deep) this.children.forEach(child => clone.appendChild(child.cloneNode(true)));
      return clone;
    }
    get content() {
      const fragment = new Element({tag:'#fragment'});
      this.children.forEach(child => fragment.appendChild(child.cloneNode(true)));
      return fragment;
    }
    replaceChildren(child) {
      this.textContent = '';
      if (child.tagName === '#fragment') [...child.children].forEach(entry => this.appendChild(entry));
      else this.appendChild(child);
    }
    insertAdjacentElement(position, child) {
      assert.equal(position, 'afterend');
      if (child.parentElement) child.parentElement.children.splice(child.parentElement.children.indexOf(child), 1);
      const p = this.parentElement; p.children.splice(p.children.indexOf(this) + 1, 0, child); child.parentElement = p;
    }
    contains(e) { return e === this || this.children.some(c => c.contains(e)); }
    matches(selector) {
      const tag = selector.match(/^[\w-]+/);
      if (tag && this.tagName !== tag[0]) return false;
      for (const match of selector.matchAll(/#([\w-]+)|\.([\w-]+)|\[([^\]=]+)(?:="([^"]*)")?\]/g)) {
        if (match[1] && this.id !== match[1]) return false;
        if (match[2] && !this.classList.contains(match[2])) return false;
        if (match[3] && (!this.hasAttribute(match[3]) || match[4] !== undefined && this.getAttribute(match[3]) !== match[4])) return false;
      }
      return true;
    }
    closest(selector) {
      for (let e = this; e; e = e.parentElement) if (selector.split(',').some(s => e.matches(s.trim()))) return e;
      return null;
    }
    querySelectorAll(selector) {
      const result = [], selectors = selector.split(',').map(s => s.trim());
      const matches = (child, s) => {
        const terms = s.split(/\s+/), last = terms.pop();
        if (!child.matches(last)) return false;
        let ancestor = child.parentElement;
        while (terms.length) {
          const term = terms.pop();
          while (ancestor && !ancestor.matches(term)) ancestor = ancestor.parentElement;
          if (!ancestor) return false;
          ancestor = ancestor.parentElement;
        }
        return true;
      };
      const walk = e => e.children.forEach(child => { if (selectors.some(s => matches(child,s))) result.push(child); walk(child); });
      walk(this); return result;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    addEventListener(type, callback, options) { this.listeners.push({ type, callback, capture: options === true }); }
    scrollIntoView() { moves.push(this); }
    focus() { document.activeElement = this; }
    click() { dispatch(this, { type: 'click' }); }
  }
  const directText = el => {
    if (el.tag === 'script' || el.tag === 'style') return el.text;
    let cursor = el.openEnd, text = '';
    for (const child of el.children) { text += scan.html.slice(cursor,child.start); cursor = child.closeEnd; }
    return decodeEntities((text + scan.html.slice(cursor,el.closeStart)).replace(/<[^>]*>/g,''));
  };
  const row = el => ({ tag: el.tag, attrs: el.attrs, text: directText(el), children: el.children.map(row) });
  document = new Element(row(scan.root));
  document.documentElement = document.querySelector('html'); document.body = document.querySelector('body');
  document.getElementById = id => document.querySelectorAll('[id]').find(element => element.id === id) || null;
  document.createElement = tag => new Element({ tag });
  document.createTextNode = text => new Element({ tag: '#text', text });
  const svg = document.querySelector('svg.proof-svg'), container = document.querySelector('.diagram-container');
  const chip = document.getElementById('focus-chip');
  const schedule = cb => { callbacks.set(++timer, cb); return timer; };
  const flush = () => {
    for (let i = 0; callbacks.size && i < 20; i++) { const list = [...callbacks.values()]; callbacks.clear(); list.forEach(cb => cb()); }
    assert.equal(callbacks.size, 0, 'Adapter never settled.');
  };
  const notify = attribute => observers.forEach(o => { if (o.options.attributeFilter.includes(attribute)) schedule(o.callback); });
  function dispatch(target, event) {
    event.target = target; event.preventDefault = () => { event.defaultPrevented = true; }; event.stopPropagation = () => { event.stopped = true; };
    event.stopImmediatePropagation = () => { event.stopped = true; };
    windowEvents.get(event.type)?.(event);
    if (event.stopped) return;
    const path = []; for (let e = target; e; e = e.parentElement) path.push(e);
    for (const capture of [true, false]) for (const e of capture ? [...path].reverse() : path) {
      e.listeners.filter(l => l.type === event.type && l.capture === capture).forEach(l => l.callback(event));
      if (event.stopped) return;
    }
  }
  let active = null, relation = null, reset = 0, centers = 0;
  const location = {hash: '', href:'file:///reader.html'};
  const browserHistory = [];
  const history = { pushState(state, title, href) {
    browserHistory.push(location.hash);
    location.hash = href.startsWith('#') ? href : '';
  } };
  const focus = {
    active: () => active, relationship: () => relation,
    set(id,options) { if (active === id && options?.toggle !== false) return this.clear(); active = id; relation = null; chip.hidden = false; svg.setAttribute('data-focus-active', id); if (options?.updateUrl !== false) location.hash = '#focus='+id; notify('data-focus-active'); return true; },
    clear(options) { active = null; relation = null; chip.hidden = true; svg.removeAttribute('data-focus-active'); if (options?.updateUrl !== false) location.hash = ''; notify('data-focus-active'); },
    inspectRelationshipById(id,options) {
      relation = input.projection.connections.find(c => c.id === id); active = relation.from; chip.hidden = false;
      if (options?.updateUrl !== false) location.hash = '#relation='+id;
      svg.setAttribute('data-relationship-pin-active', id); notify('data-relationship-pin-active'); return true;
    },
  };
  const Archify = { focus, view: {
    fitScale() { return Math.min(svg.clientWidth / svg.viewBox.baseVal.width, svg.clientHeight / svg.viewBox.baseVal.height); },
    centerAt(x, y, options) {
      assert(Number.isFinite(x) && Number.isFinite(y));
      assert(options.minimumScale > 0 && !Object.hasOwn(options, 'scale'));
      centers++;
    },
    reset() { reset++; },
  } };
  if (svg) {
    const native = scripts.flatMap(script => [...script.text.matchAll(/svg\.addEventListener\('click', function \(event\) \{\s*if \(container\.getAttribute\('data-just-panned'\) === 'true'\) return;[\s\S]*?\n      \}\);/g)]).find(([source]) => source.includes('set(id,'))?.[0];
    assert(native,'Emitted native node handler is missing.');
    vm.runInNewContext(native,{svg,container,set:(id,options)=>focus.set(id,options),clear:()=>focus.clear(),get activeIds(){return active?[active]:[];},Archify});
    const outside = scripts.flatMap(script => [...script.text.matchAll(/document\.addEventListener\('click', function \(event\) \{[\s\S]*?\}, true\);/g)]).find(([source])=>source.includes('chip.hidden || !target'))?.[0];
    assert(outside,'Emitted outside-click handler is missing.');
    vm.runInNewContext(outside,{document,chip,container,lensDragClickPointer:null,clear:()=>focus.clear()});
  }
  const windowEvents = new Map();
  const initialArticle = document.querySelector('[data-reader-article]');
  location.hash = '#'+initialArticle.id;
  let searchParses = 0;
  const context = vm.createContext({ document, window: { Archify, history, addEventListener(type,callback) { windowEvents.set(type,callback); } }, location, URLSearchParams,
    JSON:{stringify:JSON.stringify,parse(value) { searchParses++; return JSON.parse(value); }},
    MutationObserver: class { constructor(callback) { this.callback = callback; } observe(target, options) { observers.push({ callback: this.callback, options }); } },
    requestAnimationFrame: schedule, setTimeout: schedule, clearTimeout: id => callbacks.delete(id) });
  const stateBeforeInteraction = document.querySelector('[data-reader-report-state]').textContent;
  const runtime = scripts.find(s => s.attrs.id === 'proof-runtime');
  let runtimeText = runtime.text;
  if (family) {
    // These older reports contain saved titles and aliases but no source hint.
    const element = document.getElementById('proof-reader-search');
    const payload = JSON.parse(element.textContent);
    for (const entry of (Array.isArray(payload) ? payload : payload.entries)) delete entry.statementSource;
    element.textContent = JSON.stringify(payload);
  }
  const mixedFixture = searchScenario === 'qualified-mixed';
  const proofFixture = searchScenario === 'qualified-proof';
  const qualifiedFixture = mixedFixture || proofFixture || ['qualified-plain', 'qualified-pooled'].includes(searchScenario);
  if (searchScenario === 'exact' || searchScenario === 'declaration' || qualifiedFixture) {
    const [first,second] = input.projection.nodes;
    const detail = first.detail_key;
    const source = (key,label,text,aliases=[]) => ({key,label,text,aliases,detail,section:null,owner:first.label});
    let entries = [source('source:80','Lemma 80','A discussion of Lemma 80 with ordinary content.')];
    for (let i=0;i<45;i++) entries.push(source(`source:${i}`,`Earlier passage ${i}`,'Incidental Lemma 8 and ordinary content.'));
    entries.push(source('source:exact','Lemma 8','The label is absent from this scientific body.', ['result-eight','items:lemma8:2']));
    entries.push(source(detail,'Lemma 8','Full result body without its title.', ['result-eight','items:lemma8:2']));
    entries.push({...source(second.detail_key,'Lemma 8','Another full result.', ['result-eight']),detail:second.detail_key});
    if (searchScenario === 'declaration') {
      entries = Array.from({length:45}, (_, i) => source(`passage:${i}`,`Earlier passage ${i}`,'Incidental Theorem 3 and ordinary content.'));
      for (const identifier of ['30','3.1','3a','3(a)']) entries.push(source(`boundary:${identifier}`,`Theorem ${identifier}: Boundary`,`Theorem ${identifier}: Boundary`));
      entries.push(source('prose','Theorem 3 is false','Theorem 3 is false'));
      entries.push(source('external','Author (2018), Theorem 3','Author (2018), Theorem 3'));
      entries.push(source('items:theorem3:1','Theorem 3: Consistency','Historical theorem body.', ['items:theorem3:1']));
      entries.push(source('evidence:exact','Theorem 3','Exact evidence body.'));
      entries.push({...source('items:theorem3:2','Theorem 3: Consistency','Current theorem body.', ['items:theorem3:2']),isDirectResult:true});
      entries.push({...source(second.detail_key,'Theorem 3 (Graphify)','Graphify theorem body.'),detail:second.detail_key});
      entries.push(source('evidence:declaration','Theorem 3: Evidence','Declaration evidence body.'));
      entries.push({...source('items:alias:2','Alias result','Exact direct alias body.', ['Theorem 3']),isDirectResult:true});
      entries.push({...source('items:alpha:2','Lemma α: Continuity','Greek identifier body.'),isDirectResult:true});
      entries.push({...source('items:math:2','Theorem $3$: Consistency','Literal mathematical identifier body.'),isDirectResult:true});
      for (let i=0;i<45;i++) entries.push(source('subtitle:passage:'+i,'Incidental passage '+i,'Theorem 1 appears in this passage.'));
      entries.push(source('subtitle:narrative','Theorem 1 and narrative evidence','Narrative evidence body.'));
      for (const identifier of ['10','1.1','1.']) entries.push({...source('subtitle:boundary:'+identifier,
        'Theorem '+identifier+' Title','Boundary body.'),isDirectResult:true});
      entries.push({...source('itm_clt','Theorem 1 and use of normal approximations','Direct subtitle theorem body.'),isDirectResult:true});
      entries.push({...source('subtitle:algorithm','Algorithm 1 computing the estimate','Direct subtitle algorithm body.'),isDirectResult:true});
      for (const identifier of ['3(a)','3a','3.','3.1','30','3']) {
        const label = `Proposition ${identifier}: Distinct result`;
        entries.push({...source(`items:part_${identifier}:2`,label,label),isDirectResult:true});
      }
    }
    if (qualifiedFixture) {
      const [main, reprint, supplement, other, unqualified, appendix] = input.projection.nodes;
      const result = (node, label, statementSource, aliases = []) => ({
        key:node.detail_key, detail:node.detail_key, label, owner:label, aliases,
        text:'The limiting distribution is identified under the moment conditions recorded in the paper.', section:null, isDirectResult:true, statementSource,
      });
      entries = [
        result(main, 'Theorem 1: Limiting law', 'main', ['Supplement Theorem 1', 'Supplement proof of Theorem 11']),
        result(reprint, 'Theorem 2: First formulation', 'supplement'),
        result(supplement, 'Lemma 9', 'supplement'),
        result(other, 'Theorem 2: Second formulation', 'supplement'),
        result(appendix, 'Supplement Theorem 3: Alternate formulation', 'supplement'),
        result(unqualified, 'Theorem 3: Limit of the estimate', null),
        result(input.projection.nodes[6], 'Proposition 1 (i)–(iii)', 'main'),
        result(input.projection.nodes[7], 'Theorem 8: Example', 'supplement'),
        source('passage:incidental', 'Auxiliary passage', 'We suppose Theorem 5 applies.'),
      ];
      if (mixedFixture) entries = [
        {...result(main, 'Main Theorem 1', null), mixedStatementNames:['Supplement Theorem 7'],
          text:'Supplement page 6 also mentions Theorem 1.'},
        result(reprint, 'Supplement Theorem 1', 'supplement'),
        source('passage:mention', 'Earlier passage', 'Main Theorem 2 occurs on that page.'),
        {...result(other, 'Theorem 2: Conditional law', null, ['Supplement §C Theorem 2']), mixedStatementNames:[]},
      ];
      if (proofFixture) {
        const [first, second, reverse, mixed, other, conflicting, suppressed, aliased] = input.projection.nodes;
        const supplementProof = {relatedProofSource:'supplement'};
        entries = [
          source('passage:mention', 'Earlier passage', 'Supplement page 4 mentions Theorem 1.'),
          {...result(first, 'Theorem 1', 'main'), ...supplementProof, text:'Supplement page 5 proves Theorem 1.'},
          {...result(second, 'Main Theorem 1', 'main'), ...supplementProof},
          {...result(reverse, 'Lemma 9', 'supplement'), relatedProofSource:'main'},
          {...result(mixed, 'Theorem 6', null), mixedStatementNames:['Main Theorem 6']},
          {...result(other, 'Main Theorem 6', 'main'), ...supplementProof},
          {...result(conflicting, 'Theorem 4', 'main', ['Supplement proof of Theorem 9']), ...supplementProof},
          {...result(suppressed, 'Theorem 5', 'main'), ...supplementProof, text:'Supplement page 7 mentions Theorem 5.'},
          result(aliased, 'Theorem 10', 'main', ['Supplement Theorem 5']),
        ];
      }
    }
    const targets = input.projection.nodes.map(node => ({key:node.detail_key,nodeId:node.id,
      articleId:document.querySelector(`[data-proof-detail="${node.detail_key}"]`).id}));
    const excerpt = searchScenario === 'exact' ? entries[1].text : entries[0].text;
    const plainPayload = searchScenario === 'qualified-plain' || mixedFixture || proofFixture;
    const searchPayload = plainPayload ? JSON.stringify(entries)
      : scanHtml(readerSearchData(entries,{excerptCandidates:[excerpt]})).elements.find(element => element.tag === 'script').text;
    if (!plainPayload) assert.equal(JSON.parse(searchPayload).format,'source-pool-v1');
    document.getElementById('proof-reader-search').textContent = searchPayload;
    runtimeText = readerRuntime({targets,graphAvailable:!!svg});
  }
  vm.runInContext(runtimeText, context); flush();
  assert.equal(searchParses,1,'Reader initialization must parse the retained search payload once.');
  if (searchScenario) {
    const search = document.getElementById('proof-search'), results = document.getElementById('proof-search-results');
    const status = document.getElementById('proof-search-status');
    const query = value => { search.value = value; dispatch(search,{type:'input'}); flush(); return results.querySelectorAll('button'); };
    const labels = buttons => buttons.map(button => button.querySelector('strong').textContent);
    const pin = ref => `${ref.collection}:${ref.id}:${ref.version}`;
    function expectSearchFocus(value, owner, record = null, clickLabel = null) {
      for (const method of clickLabel ? ['click'] : ['click','Enter']) {
        const buttons = query(value);
        const button = clickLabel ? buttons.find(hit => labels([hit])[0] === clickLabel) : buttons[0];
        assert(button, `${value} must return its saved hit.`);
        const priorMoves = moves.length;
        if (method === 'click') button.click();
        else { search.focus(); dispatch(search,{type:'keydown',key:'Enter'}); }
        flush();
        const article = document.querySelector(`[data-proof-detail="${owner.detail_key}"]`);
        const destination = article.querySelector(record ? `[data-record-ref="${record}"]` : '.proof-detail-heading');
        assert(destination, `The destination for ${value} must exist.`);
        const focused = document.activeElement;
        const focusLabel = focused?.getAttribute('data-record-ref') || focused?.className;
        assert(focused === destination, `${method} for ${value} focused "${focusLabel}", expected ${record || 'the heading'}.`);
        assert(moves.length > priorMoves && moves.at(-1) === destination,
          `${method} for ${value} must scroll to its focused element.`);
        assert(document.querySelector('.is-target') === (record ? destination : null),
          `${method} for ${value} must mark evidence destinations only.`);
        if (svg) assert.equal(active,owner.id);
      }
    }
    function expectExplicitChoice(value) {
      const hits = query(value);
      assert(hits.length > 0, value);
      search.focus();
      const before = location.hash;
      dispatch(search,{type:'keydown',key:'Enter'}); flush();
      assert.equal(location.hash,before,value);
      assert.equal(document.activeElement,search,value);
      dispatch(search,{type:'keydown',key:'ArrowDown'}); flush();
      assert.equal(document.activeElement,results.querySelectorAll('button')[0],value);
    }
    if (mixedFixture) {
      const [main, supplement, , uncertain] = input.projection.nodes;
      expectSearchFocus('Supplement Theorem 7',main);
      expectSearchFocus('Supplement Theorem 1',supplement);
      expectSearchFocus('Supplement Section C Theorem 2',uncertain);
      expectSearchFocus('Supplement §C Theorem 2',uncertain);
      assert.equal(labels(query('Main Theorem 2'))[0], 'Theorem 2: Conditional law');
      expectExplicitChoice('Main Theorem 2');
      expectSearchFocus('Main Theorem 2',uncertain,null,'Theorem 2: Conditional law');
      assert.equal(query('Main Section C Theorem 2').length, 0);
      assert.equal(query('Supplement Theorem 2: Conditional law').length, 0);
    } else if (proofFixture) {
      const [first, second, reverse, , other, , , aliased] = input.projection.nodes;
      const reason = button => button.querySelector('.proof-search-where').textContent;
      for (const value of ['Supplement Theorem 1', 'Theorem 1 (supp)']) {
        const hits = query(value);
        assert.deepEqual(labels(hits), ['Theorem 1', 'Main Theorem 1', 'Earlier passage']);
        assert.deepEqual(hits.slice(0,2).map(reason), ['Proof passage in supplement', 'Proof passage in supplement']);
        assert.equal(status.textContent, 'A related result has a proof passage in the requested source.');
        expectExplicitChoice(value);
        expectSearchFocus(value, first, null, 'Theorem 1');
        expectSearchFocus(value, second, null, 'Main Theorem 1');
      }
      assert.equal(reason(query('Main Lemma 9')[0]), 'Proof passage in main paper');
      expectExplicitChoice('Main Lemma 9');
      expectSearchFocus('Main Lemma 9', reverse, null, 'Lemma 9');
      expectSearchFocus('Theorem 1', first);
      assert.deepEqual(labels(query('Supplement Theorem 6')), ['Theorem 6', 'Main Theorem 6']);
      assert.match(status.textContent, /The local result number is unconfirmed/);
      expectSearchFocus('Supplement Theorem 6', other, null, 'Main Theorem 6');
      const direct = query('Supplement Theorem 5');
      assert.deepEqual(labels(direct), ['Theorem 10', 'Theorem 5']);
      assert(direct.every(button => !reason(button).startsWith('Proof passage')));
      expectSearchFocus('Supplement Theorem 5', aliased);
      for (const value of ['Supplement Theorem 4', 'Supplement Theorem 1(ii)', 'Supplement Section C Theorem 1',
        'Supplement Theorem 1: Another claim', 'Supplement Theorem 10']) {
        assert(query(value).every(button => !reason(button).startsWith('Proof passage')), value);
      }
      const available = input.projection.nodes.map(node => ({id:node.id,label:node.label}));
      assert.deepEqual(Array.from(Archify.scientificSearch.matchRoute('supplement theorem 1',available)), []);
    } else if (qualifiedFixture) {
      const [main, reprint, supplement, other] = input.projection.nodes;
      expectSearchFocus('Main Theorem 1',main);
      expectSearchFocus('Supplement proof of Theorem 11',main);
      for (const value of ['Supplement Lemma 9','Suppl. Lemma 9','Lemma 9 · Supplement']) expectSearchFocus(value,supplement);
      assert.deepEqual(labels(query('Supplement Theorem 2')),['Theorem 2: First formulation','Theorem 2: Second formulation']);
      expectExplicitChoice('Supplement Theorem 2');
      expectSearchFocus('Supplement Theorem 2',other,null,'Theorem 2: Second formulation');
      expectSearchFocus('Supplement Theorem 2',reprint,null,'Theorem 2: First formulation');
      expectExplicitChoice('Supplement Theorem 1');
      expectSearchFocus('Theorem 3',input.projection.nodes[4]);
      expectSearchFocus('Main Proposition 1(ii)',input.projection.nodes[6]);
      expectSearchFocus('Proposition 1 (i)–(iii) Main',input.projection.nodes[6]);
      expectSearchFocus('Theorem 8: Example Supplement',input.projection.nodes[7]);
      assert.deepEqual(labels(query('Main Theorem 3')),[],'A bare declaration with unknown source cannot certify a main-paper heading.');
      assert.deepEqual(labels(query('Supplement Theorem 5')),[],'“Suppose” is not a supplement marker.');
    } else if (searchScenario === 'exact') {
      assert.equal(status.textContent,'Type to search the saved scientific content.');
      assert.equal(results.children.length,0);
      let buttons = query('  lEmMa   8  ');
      assert.equal(buttons.length,40);
      assert.deepEqual(labels(buttons).slice(0,5),['Lemma 8','Lemma 8','Lemma 8','Lemma 80','Earlier passage 0']);
      assert.equal(status.textContent,'Showing the top 40 matching passages; further matches exist.');
      assert(buttons[0].textContent.includes('Full result body'), 'A full card precedes an earlier source inheriting its label.');
      assert(buttons[1].textContent.includes('Another full result'), 'Multiple direct exact matches retain input order.');
      buttons[0].click(); flush();
      assert(document.activeElement.closest(`[data-proof-detail="${input.projection.nodes[0].detail_key}"]`));
      for (const alias of ['  RESULT-EIGHT  ','ITEMS:LEMMA8:2']) {
        buttons = query(alias); assert.equal(labels(buttons)[0],'Lemma 8');
        assert(buttons[0].textContent.includes('Full result body'));
      }
      assert.deepEqual(labels(query('Lemma 80')),['Lemma 80'],'Whole label equality must distinguish 8 from 80.');
      assert.equal(query('ordinary content').length,40);
      assert.equal(labels(results.querySelectorAll('button'))[0],'Lemma 80','Ordinary content search retains input order.');
      search.value='Lemma 8'; dispatch(search,{type:'keydown',key:'Enter'}); flush();
      assert(document.activeElement.closest(`[data-proof-detail="${input.projection.nodes[0].detail_key}"]`), 'Enter reaches the first exact result.');
      assert.equal(query('not present anywhere').length,0); assert.equal(status.textContent,'No matches.');
      assert.equal(query(' \t ').length,0); assert.equal(status.textContent,'Type to search the saved scientific content.');
    } else if (searchScenario === 'declaration') {
      let subtitleButtons = query('Theorem 1');
      assert.equal(subtitleButtons.length,40);
      assert.equal(labels(subtitleButtons)[0],'Theorem 1 and use of normal approximations',
        'A direct result with a descriptive subtitle precedes incidental passages.');
      assert.deepEqual(labels(query('Theorem1')),['Theorem 1 and use of normal approximations'],
        'Narrative subtitles and literal identifiers 10, 1.1 and 1. stay outside the declaration bucket.');
      subtitleButtons = query('Theorem 1'); subtitleButtons[0].click(); flush();
      assert(document.activeElement.closest('[data-proof-detail="'+input.projection.nodes[0].detail_key+'"]'),
        'The descriptive theorem opens its pinned detail.');
      search.value='Theorem 1'; search.focus();
      const activeBeforeComposition = active;
      let compositionKeys = 0;
      search.addEventListener('keydown', () => { compositionKeys++; });
      dispatch(search,{type:'keydown',key:'Enter',isComposing:true,keyCode:229});
      dispatch(search,{type:'compositionend'});
      dispatch(search,{type:'keyup',key:'Enter',isComposing:false,keyCode:13});
      dispatch(search,{type:'keydown',key:'Enter',isComposing:false,keyCode:229});
      dispatch(search,{type:'keydown',key:'Escape',isComposing:true});
      dispatch(search,{type:'keydown',key:'Escape',isComposing:false,keyCode:229});
      flush();
      assert.equal(compositionKeys,4,'Composition must still reach the focused search input.');
      assert.equal(document.activeElement,search,'A composing Enter or Escape must preserve editing focus.');
      assert.equal(active,activeBeforeComposition,'Composition must preserve the selected content.');
      dispatch(search,{type:'keydown',key:'Enter',isComposing:false,keyCode:13}); flush();
      assert(document.activeElement.closest('[data-proof-detail="'+input.projection.nodes[0].detail_key+'"]'),
        'Enter opens the descriptive theorem detail.');
      for (const identifier of ['10','1.1','1.'])
        assert.equal(labels(query('Theorem'+identifier))[0],'Theorem '+identifier+' Title',
          'Declaration identifiers retain their literal punctuation.');
      assert.deepEqual(labels(query('Algorithm1')),['Algorithm 1 computing the estimate'],
        'Descriptive subtitles work for another result kind.');
      let buttons = query('  tHeOrEm   3  ');
      assert.equal(buttons.length,40);
      assert.equal(status.textContent,'Showing the top 40 matching passages; further matches exist.');
      assert.deepEqual(labels(buttons).slice(0,8),['Alias result','Theorem 3','Theorem 3: Consistency','Theorem 3 (Graphify)','Theorem 3: Consistency','Theorem 3: Evidence','Earlier passage 0','Earlier passage 1'],
        'The five match buckets retain their input order and fit declarations inside the display limit.');
      assert(buttons[2].textContent.includes('Current theorem body.'),'The pinned current result precedes the historical same-label record.');
      buttons = query('Theorem3');
      assert.deepEqual(labels(buttons),['Theorem 3: Consistency','Theorem 3 (Graphify)','Theorem 3: Consistency','Theorem 3','Theorem 3: Evidence'],
        'Optional kind spacing promotes complete declaration names only.');
      buttons[0].click(); flush();
      assert(document.activeElement.closest(`[data-proof-detail="${input.projection.nodes[0].detail_key}"]`),'Click opens the first declaration result.');
      search.value='Theorem3'; dispatch(search,{type:'keydown',key:'Enter'}); flush();
      assert(document.activeElement.closest(`[data-proof-detail="${input.projection.nodes[0].detail_key}"]`),'Enter opens the first declaration result.');
      for (const identifier of ['30','3.1','3a','3(a)']) {
        const hits = query(`Theorem ${identifier}`);
        assert.equal(hits.length,1,`Identifier ${identifier} must remain distinct from 3.`);
        assert.equal(labels(hits)[0],`Theorem ${identifier}: Boundary`);
      }
      for (const [value,body] of [['items:theorem3:1','Historical theorem body.'],['items:theorem3:2','Current theorem body.']]) {
        buttons=query(value); assert.equal(buttons.length,1); assert(buttons[0].textContent.includes(body),'Pinned historical/current IDs retain precise priority.');
      }
      buttons=query('Theorem 3: Consistency');
      assert(buttons[0].textContent.includes('Current theorem body.')); assert(buttons[1].textContent.includes('Historical theorem body.'));
      assert.deepEqual(labels(query('Lemmaα')),['Lemma α: Continuity'],'Opaque Greek identifiers remain literal.');
      assert.deepEqual(labels(query('Theorem$3$')),['Theorem $3$: Consistency'],'Mathematical identifier punctuation is preserved.');
      assert(!labels(query('Theorem3')).includes('Theorem $3$: Consistency'),'Declaration lookup must not infer TeX equivalence.');
      assert.deepEqual(labels(query('Proposition3')),['Proposition 3: Distinct result','Proposition 3(a): Distinct result'],
        'A lettered part follows a literal declaration in the bare family lookup.');
      for (const identifier of ['3(a)','3a','3.','3.1','30']) {
        assert.deepEqual(labels(query(`Proposition${identifier}`)),[`Proposition ${identifier}: Distinct result`],
          'A part query and each neighboring identifier retain their literal identity.');
      }
      assert.deepEqual(labels(query('ordinary content')).slice(0,3),['Earlier passage 0','Earlier passage 1','Earlier passage 2'],
        'Passage-only search retains the original order.');
    } else if (family) {
      const {main,supplement,grouped,incidental,parts,idCollision,mainAlias,supplementAlias,trailingAlias,
        withPunctuatedTitle,competingSlashNote,narrativeSlashNote} = family;
      if (searchScenario === 'family-absent') {
        expectExplicitChoice('Supplement Theorem 1');
        assert.match(status.textContent,/No saved result matches this qualified name/);
        expectSearchFocus('Supplement Theorem 1', supplement, pin(supplement.item_ref), supplement.label);
        expectSearchFocus('Supplement Theorem 1', incidental, pin(incidental.item_ref), incidental.label);
      } else if (competingSlashNote) {
        assert.deepEqual(labels(query('Theorem 1')).slice(0,2),[main.label,incidental.label],
          'The main and explicit supplementary declarations precede inferred names.');
        for (const value of ['Supplement Theorem 1','Supp. Thm 1','Supp. A.2, Thm 1']) {
          expectSearchFocus(value, incidental);
          expectSearchFocus(value, supplement, null, supplement.label);
          expectSearchFocus(value, competingSlashNote, null, competingSlashNote.label);
        }
        expectSearchFocus('Supp A.2, Theorem 1', narrativeSlashNote, pin(narrativeSlashNote.item_ref), narrativeSlashNote.label);
      } else {
        const hits = labels(query('Theorem 1'));
        assert.deepEqual(hits.slice(0,2),[main.label,supplement.label],
          'The main declaration must precede the supplement, and both must precede incidental mentions.');
        assert.equal(hits.filter(hit => hit === supplement.label).length, 1,
          'Several saved names for the same declaration must lead to one item.');
        expectSearchFocus('Theorem 1', supplement, null, supplement.label);
        expectSearchFocus('supplement theorem 1', supplement);
        expectSearchFocus('supp thm. 1', supplement);
        if (withPunctuatedTitle) {
          expectSearchFocus('Supp. Thm 1', supplement);
          expectSearchFocus('Supplement Theorem 1', incidental, pin(incidental.item_ref), incidental.label);
          assert.deepEqual(labels(query('Supp. Thm 10')),[]);
          assert.deepEqual(labels(query('Supp. Thm 1.1')),[]);
        }
      }
      expectSearchFocus('Theorem 1', main);
      expectSearchFocus('main theorem 1', main);
      expectSearchFocus('Main Thm. 1', main);
      if (withPunctuatedTitle) {
        const source = input.projection.record_locations.find(({ref,detail_key}) =>
          ref.collection === 'anchors' && detail_key === incidental.detail_key).ref;
        expectSearchFocus(pin(source), incidental, pin(source));
      }
      if (searchScenario === 'family-qualified-note' || withPunctuatedTitle) {
        assert(!labels(query('Main Thm. 1')).includes(supplement.label),
          'A supplementary name must not enter the main namespace.');
      }
      expectSearchFocus(main.label, main);
      if (supplement.label !== 'Theorem 1') expectSearchFocus(supplement.label, supplement);
      if (searchScenario === 'family-parenthetical-section' || searchScenario === 'family-trailing-section') {
        expectSearchFocus('Supp. A.2, Thm. 1', supplement);
        expectSearchFocus('Theorem 1 (Supp Appendix A.2)', supplement);
        assert(!labels(query('Supplement A.3, Theorem 1')).includes(supplement.label),
          'A section-qualified query must preserve the saved locator.');
        if (searchScenario === 'family-trailing-section') expectSearchFocus(trailingAlias, supplement);
        assert.deepEqual(labels(query('Main A.2, Thm. 1')),[], 'A main query cannot infer a section from a supplement title.');
      }
      for (const value of [mainAlias, 'Theorem 11', 'Supplement Theorem 11', 'Theorem 11 (supp.)']) {
        expectSearchFocus(value, main);
      }
      assert.deepEqual(labels(query('Theorem11')), [main.label], 'Theorem 11 must not gain a declaration match to 111.');
      if (supplementAlias) {
        for (const value of [supplementAlias, 'Theorem 111', 'Supplement: Theorem 111']) expectSearchFocus(value, supplement);
      }
      assert.deepEqual(labels(query('Main Theorem111')), [], 'A saved supplementary alias must retain its source.');
      assert.deepEqual(labels(query('Theorem 111 (Supplement Appendix C.5)')), [], 'A source location must remain literal.');
      expectSearchFocus(main.item_ref.id, main, pin(main.item_ref));
      expectSearchFocus(pin(main.item_ref), main, pin(main.item_ref));
      expectSearchFocus(pin(supplement.item_ref), supplement, pin(supplement.item_ref));
      expectSearchFocus(idCollision.label, idCollision, pin(idCollision.item_ref));
      expectSearchFocus('Proposition 10', incidental, pin(incidental.item_ref));
      const names = [grouped,...parts].map(node => node.label).sort();
      assert.deepEqual(labels(query('Proposition 1')).slice(0,names.length).sort(),names,
        'A bare family name must list all saved sibling titles, including the grouped card.');
      expectSearchFocus('Proposition 1', grouped, null, grouped.label);
      expectSearchFocus(grouped.label, grouped);
      for (const [index,suffix] of ['i','ii','iii'].entries()) {
        const name = `Proposition 1(${suffix})`;
        const individual = parts[index];
        if (individual) {
          assert.deepEqual(labels(query(name)).slice(0,2),[individual.label,grouped.label],
            'The exact individual part must precede its saved group.');
        }
        expectSearchFocus(name, individual || grouped);
      }
      assert.deepEqual(labels(query('Proposition 1(iv)')),[],
        'The grouped proposition cannot match a part outside its range.');
      expectSearchFocus('Supp. Proposition 1(i)', parts[0] || grouped);
      if (parts.length) expectSearchFocus('Main Proposition 1(ii)', parts[1]);
      expectSearchFocus('Proposition 1(iii) (supplement)', grouped);
      assert.deepEqual(labels(query('Proposition 1(iv) (supplement)')), []);
    } else {
      const {major,earlier,old,owned,source} = relocated;
      const passages = query('pool-source-needle');
      assert(passages.length);
      assert(passages[0].textContent.includes('pool-source-needle α 🧪 </script> & literal source passage.'));
      query(pin(source))[0].click(); flush();
      assert.equal(document.querySelector('.is-target').getAttribute('data-record-ref'),pin(source));
      expectSearchFocus(major.label, major);
      expectSearchFocus(major.item_ref.id, major, pin(major.item_ref));
      expectSearchFocus(pin(major.item_ref), major, pin(major.item_ref));
      expectSearchFocus(pin(old), earlier, pin(old));
      for (const ref of owned) expectSearchFocus(pin(ref), major, pin(ref));
    }
    return {fixture:name,search_scenario:searchScenario,exact_search_and_navigation:true};
  }
  assert.equal(location.hash,'#'+initialArticle.id,'Fresh article links retain their public address.');
  assert(initialArticle.classList.contains('is-active'));
  assert(initialArticle.contains(document.activeElement),'Fresh links focus the requested scientific content.');
  assert(moves.length,'Fresh links must bring the content into view.');
  {
    const search = document.getElementById('proof-search'), trigger = document.getElementById('proof-search-trigger');
    dispatch(document.body,{type:'keydown',key:'/'});
    assert.equal(document.activeElement,search,'The public shortcut focuses scientific search in graph and index views.');
    if (trigger) {
      trigger.focus(); trigger.click();
      assert.equal(document.activeElement,search,'The graph magnifier focuses the same search.');
    }
  }
  if (svg) {
    const hashHandler = native.match(/function syncFocusFromHash\(\) \{[\s\S]*?\n      \}/)?.[0];
    assert(hashHandler,'Native hash integration must be exercised.');
    const hashContext = {location,URLSearchParams,html:document.documentElement,set:(...args)=>focus.set(...args),clear:(...args)=>focus.clear(...args),inspectRelationshipById:(...args)=>focus.inspectRelationshipById(...args),applyReachability(){}};
    const nativeHashChange = vm.runInNewContext(hashHandler+'; syncFocusFromHash;',hashContext);
    const navigateHash = hash => { location.hash = hash; nativeHashChange(); windowEvents.get('hashchange')(); flush(); };
    for (const owner of [input.projection.nodes[1],input.projection.connections[0],input.projection.nodes[0]]) {
      const article = document.querySelector(`[data-proof-detail="${owner.detail_key}"]`);
      navigateHash('#'+article.id);
      assert.equal(location.hash,'#'+article.id,'Same-document links must survive native hash changes.');
      assert(article.classList.contains('is-active'));
      assert(article.contains(document.activeElement));
    }
    navigateHash('#focus='+input.projection.nodes[1].id);
    assert.equal(active,input.projection.nodes[1].id,'Native graph focus links remain available.');
    navigateHash('#relation='+input.projection.connections[0].id);
    assert.equal(relation.id,input.projection.connections[0].id,'Native connection links remain available.');
    for (const hash of ['#unknown-fragment','#lens=theorem','#route=start,end']) {
      navigateHash('#focus='+input.projection.nodes[0].id);
      navigateHash(hash);
      assert.equal(location.hash,hash,'Mirroring native dismissal must not erase unrelated or reserved hashes.');
      assert(!document.querySelector('.proof-detail.is-active'));
    }
    focus.clear(); flush();
  }
  assert.equal(centers, 0, 'Opening a report must retain the complete graph instead of zooming into an arbitrary node.');
  const detail = key => document.querySelector(`[data-proof-detail="${key}"]`);
  if (withWork) {
    assert.equal(document.getElementById('proof-work-panel'), null, 'The coordinator queue must not enter the scientific reader.');
    const limits = document.querySelectorAll('[data-proof-review-limit]');
    assert.equal(limits.length,25,'Every unfinished saved examination needs its scientific consequence.');
    assert(limits[0].textContent.includes('Initial assessment: gap. Examination remains incomplete for the current material.'),
      'A partial current opinion must not imply a completed current examination.');
    assert(limits[1].textContent.includes('Earlier initial assessment: gap.'), 'Stale saved opinions need their historical context.');
    assert(limits[0].textContent.includes('Premise support: conditional'), 'Readiness must not replace proof support.');
    assert(limits.every(row => !row.textContent.includes('obl_work_') && !row.textContent.includes('Waiting for:')),
      'Review limits must omit scheduling identifiers and instructions.');
    const evidenceLink = limits[0].querySelector('[data-jump-record]');
    evidenceLink.click(); flush();
    assert.equal(document.querySelector('.is-target').getAttribute('data-record-ref'), evidenceLink.getAttribute('data-jump-record'),
      'An incomplete-examination notice must reach the affected scientific material.');
    if (svg) assert.equal(active, input.projection.worklist.tasks[0].location.detail_key.slice('item:'.length),
      'Review-limit navigation selects the existing major owner.');
    const search = document.getElementById('proof-search'); search.value = 'obl_work_24';
    dispatch(search, {type:'input'}); flush();
    const hit = document.getElementById('proof-search-results').querySelector('button');
    assert.equal(hit,null, 'Scheduling IDs must not supply ordinary scientific search results.');
  }
  const first = input.projection.nodes[0];
  if (svg) {
    assert(!container.contains(chip));
    assert(!container.contains(document.getElementById('proof-details')));
    assert.equal(chip.parentElement.id,'proof-selection-host');
    const nativeNode = svg.querySelector('[data-node-id]');
    nativeNode.click(); flush(); nativeNode.click(); flush();
    assert.equal(active,first.id,'Repeated native activation must retain its scientific selection.');
    focus.set(first.id,{toggle:false}); flush();
    assert(detail(first.detail_key).classList.contains('is-active'));
    const sourceSummary = detail(first.detail_key).querySelector('summary');
    if (sourceSummary) { sourceSummary.click(); flush(); assert.equal(active,first.id,'Source and audit disclosures must preserve the selected result.'); }
    const edge = input.projection.connections[0];
    focus.inspectRelationshipById(edge.id); flush();
    assert(detail(edge.detail_key).classList.contains('is-active'), 'Native edge selection must open its canonical evidence.');
    assert(!detail(first.detail_key).classList.contains('is-active'));
    focus.clear(); flush();
    assert(!detail(edge.detail_key).classList.contains('is-active'), 'Native close must clear the reader.');
    const main = document.querySelector('.proof-results [data-reader-node]'); main.click(); flush();
    assert.equal(active, main.getAttribute('data-reader-node'));
    assert.equal(main.getAttribute('aria-current'),'true');
    document.getElementById('proof-full-structure').click(); flush(); assert.equal(reset, 1);
    const beforeReadable = centers;
    document.getElementById('proof-readable-view').click(); assert(centers > beforeReadable);
    const previousCenters = centers;
    const showInGraph = document.querySelector('[data-focus-node]'); showInGraph.click(); flush();
    assert.equal(active, showInGraph.getAttribute('data-focus-node'));
    assert(centers > previousCenters, 'Show in graph must center the native camera on the requested item.');
    const beforeKeyboard = centers, selectedBeforeKeyboard = active;
    dispatch(svg.querySelector('[data-node-id]'), { type: 'keydown', key: 'End' }); flush();
    assert(centers > beforeKeyboard, 'Keyboard navigation must bring off-screen items into the native camera.');
    assert.equal(active, selectedBeforeKeyboard, 'Moving keyboard focus must not open a different evidence panel before Enter.');
    const badge = svg.querySelector('[data-edge-badge]');
    if (badge) { badge.click(); flush(); assert.equal(relation.id, badge.getAttribute('data-edge-badge')); }
  } else {
    assert.equal(native,'','Index mode must not initialize an unused graph viewer.');
    assert.equal(document.getElementById('btn-export'),null, 'Index fallback must omit graph-only controls.');
    assert(document.getElementById('proof-index-theme'),'Index mode retains theme selection.');
    assert.equal(document.querySelector('.proof-results'),null, 'Index mode uses its complete scientific index.');
  }
  if (sharedOwners) {
    const owners = input.projection.nodes.slice(0,2);
    const article = detail(owners[0].detail_key);
    assert.equal(document.querySelectorAll(`[data-proof-detail="${owners[0].detail_key}"]`).length,1,
      'Shared ownership must not duplicate the scientific article.');
    for (const owner of owners) {
      const link = document.querySelector(`.proof-results [data-reader-node="${owner.id}"]`);
      assert(link,'Each graph owner needs its own Results entry.');
      link.click(); flush();
      assert.equal(active,owner.id,'Selecting a shared article must focus the clicked graph owner.');
      assert(article.classList.contains('is-active'));
      assert.equal(link.getAttribute('aria-current'),'true');
      assert.equal(new URLSearchParams(location.hash.slice(1)).get('node'), owner.id);
      assert.equal(document.activeElement.closest('[data-proof-owner-node]').getAttribute('data-proof-owner-node'),owner.id,
        'A shared detail must focus the chosen result heading.');
      assert.equal(document.querySelectorAll('.proof-results [aria-current="true"]').length,1);
      dispatch(article,{type:'keydown',key:'Escape'}); flush();
      assert.equal(document.activeElement,link,'Closing shared content must restore the clicked owner entry.');
    }
  }
  const hidden = input.projection.records.find(r => r.body.kind === 'intermediate_result');
  const record = hidden || input.projection.records.find(r => r.ref.collection === 'uses');
  const search = document.getElementById('proof-search'); search.value = record.ref.id;
  dispatch(search, { type: 'input' }); flush();
  const hit = document.getElementById('proof-search-results').querySelector('button');
  assert(hit, 'Hidden/canonical record must be searchable.'); hit.click(); flush();
  assert(document.querySelector('.is-target'), 'Search must reach the actual canonical record section.');
  const reached = document.querySelector('.is-target');
  const exactHash = location.hash;
  assert.equal(new URLSearchParams(exactHash.slice(1)).get('record'), reached.getAttribute('data-record-ref'));
  const olderHash = browserHistory.at(-1);
  location.hash = olderHash; windowEvents.get('hashchange')(); flush();
  location.hash = exactHash; windowEvents.get('hashchange')(); flush();
  assert.equal(document.activeElement, reached, 'Browser history must restore the exact saved destination.');
  const stale = new URLSearchParams(exactHash.slice(1));
  stale.set('record','absent:old:1');
  location.hash = '#' + stale; windowEvents.get('hashchange')(); flush();
  assert.equal(document.querySelector('.is-target'),null,'An unavailable bookmark destination falls back to its owner.');
  assert(reached.closest('[data-proof-detail]').contains(document.activeElement));
  location.hash = exactHash; windowEvents.get('hashchange')(); flush();
  for (let ancestor = reached; ancestor; ancestor = ancestor.parentElement)
    if (ancestor.tagName === 'details') assert(ancestor.hasAttribute('open'), 'Every enclosing evidence disclosure must open before focus.');
  const fields = document.querySelectorAll('[data-reader-field]');
  const fieldState = fields.map(field => [field,field.getAttribute('data-reader-ref'),field.children.length]);
  const disclosures = document.querySelectorAll('details').filter(element => element.closest('.proof-reader'));
  assert(disclosures.some(element => !element.hasAttribute('open')), 'Secondary evidence should initially be collapsed.');
  const priorOpen = disclosures.map(element => element.hasAttribute('open'));
  windowEvents.get('beforeprint')();
  assert.deepEqual(disclosures.map(element => element.hasAttribute('open')), priorOpen, 'Printing must not open closed evidence.');
  windowEvents.get('beforeprint')();
  windowEvents.get('afterprint')();
  assert.deepEqual(disclosures.map(element => element.hasAttribute('open')), priorOpen, 'Printing must restore every disclosure to its previous state.');
  for (const [field,ref,children] of fieldState) {
    assert.equal(field.getAttribute('data-reader-ref'),ref);
    assert.equal(field.children.length,children,'Hydration must leave overview fields intact.');
    assert(!field.hasAttribute('data-record-ref'),'Overview text must not act as a canonical record slot.');
  }
  if (withReader) {
    const strategy = document.querySelector('[data-reader-field="proof_idea"]');
    assert(strategy && strategy.closest('[data-reader-overview]'),'Saved strategy must be static overview content.');
    const owner = strategy.closest('[data-proof-owner-node]');
    const cardArticle = owner.closest('[data-reader-article]');
    const openingLink = document.querySelector('[data-jump-detail="' + cardArticle.getAttribute('data-reader-article') + '"]');
    openingLink.click(); flush();
    const cardHash = location.hash;
    const movesOnCard = owner.querySelectorAll('button[data-proof-card-focus]');
    assert.equal(movesOnCard.length, 2);
    for (const button of movesOnCard) {
      button.click(); flush();
      assert(cardArticle.classList.contains('is-active'));
      assert.equal(location.hash, cardHash, 'Moving within an item should retain its public address.');
      assert(document.activeElement === document.getElementById(button.getAttribute('data-proof-card-focus')),
        'In-card navigation must focus its named heading.');
    }
    const passage = strategy.closest('section').querySelector('[data-proof-passage]');
    assert(passage,'The saved proof passage should open in its owning card.');
    assert.equal(passage.querySelector('.proof-excerpt'),null,'Load source passage on demand.');
    passage.setAttribute('open',''); dispatch(passage,{type:'toggle'}); flush();
    const anchor = input.projection.records.find(row =>
      [row.ref.collection,row.ref.id,row.ref.version].join(':') === passage.getAttribute('data-proof-passage'));
    assert.equal(anchor.ref.version,1,'Use the explicitly saved revision even when the report contains a newer anchor.');
    assert(passage.textContent.includes(anchor.body.limitation),'Display the saved extraction warning.');
    assert.equal(passage.querySelector('.proof-excerpt').textContent,anchor.body.excerpt,'Use the pinned source record in the card.');
    dispatch(passage.querySelector('summary'),{type:'keydown',key:'Escape'}); flush();
    assert(!passage.hasAttribute('open'),'Escape first closes the visible excerpt.');
    assert(cardArticle.classList.contains('is-active'));
    assert.equal(location.hash,cardHash,'Closing an excerpt keeps the result selected and its address intact.');
    const label = document.querySelector('[data-reader-context="application:0:from"]');
    assert(label.querySelector('math'), 'A linked supplier label must retain its typeset formula.');
    const labelLink = label.closest('.proof-jump');
    labelLink.click(); flush();
    if (labelLink.hasAttribute('data-jump-record')) {
      assert.equal(document.querySelector('.is-target').getAttribute('data-record-ref'), labelLink.getAttribute('data-jump-record'),
        'Typesetting a label must preserve its exact evidence destination.');
    } else {
      assert(detail(labelLink.getAttribute('data-jump-detail')).contains(document.activeElement),
        'Typesetting a current result label must preserve its full-card destination.');
    }
    search.value = 'Bound $J_\\lambda$';
    dispatch(search, {type:'input'}); flush();
    const labelHit = document.getElementById('proof-search-results').querySelector('button');
    assert(labelHit, 'Search must keep the original plain-text mathematical label.');
    labelHit.click(); flush();
    assert(document.activeElement.classList.contains('proof-detail-heading'), 'A result label must focus its scientific heading.');
    assert.equal(document.querySelector('.is-target'),null);
    for (const role of ['application','blocking_scope']) {
      const supportLink = document.querySelector(`[data-reader-support-link="${role}"]`).querySelector('.proof-jump');
      supportLink.click(); flush();
      assert.equal(document.querySelector('.is-target').getAttribute('data-record-ref'), supportLink.getAttribute('data-jump-record'),
        'Blocking support must link to the exact application or scope evidence.');
    }
  }
  assert.equal(document.querySelector('[data-reader-report-state]').textContent, stateBeforeInteraction,
    'Navigation and printing must preserve registered completion and the working scope limitation.');
  const notices = scan.elements.filter(e => Object.hasOwn(e.attrs, 'data-proof-limitation'));
  assert.deepEqual(notices.map(e => textOf(scan, e)), input.projection.summary.limitations);
  return { fixture: name, compiled_scripts: scripts.length, canonical_reader_bridge: true, worklist:withWork, contextual_reader:withReader, shared_detail_owners:sharedOwners, print_state_restored:true };
}

console.log(JSON.stringify([
  disconnectedLayout(),
  ...['dag_small.json', 'index_fallback.json', 'long_math.json'].map(name => runFixture(name)),
  runFixture('dag_small.json', true), runFixture('index_fallback.json', true),
  runFixture('dag_small.json', false, true),
  runFixture('long_math.json', false, false, 'release'),
  runFixture('dag_small.json', false, false, null, true),
  runFixture('dag_small.json', false, false, null, false, 'exact'),
  runFixture('dag_small.json', false, false, null, false, 'qualified-plain'),
  runFixture('dag_small.json', false, false, null, false, 'qualified-pooled'),
  runFixture('dag_small.json', false, false, null, false, 'qualified-mixed'),
  runFixture('dag_small.json', false, false, null, false, 'qualified-proof'),
  runFixture('dag_small.json', false, false, null, false, 'declaration'),
  runFixture('index_fallback.json', false, false, null, false, 'declaration'),
  runFixture('dag_small.json', false, false, null, false, 'family'),
  runFixture('index_fallback.json', false, false, null, false, 'family-subtitles'),
    ...['leading-subtitle', 'abbreviated-subtitle', 'parenthetical-section', 'trailing-section', 'qualified-note',
      'bare-supplement-title', 'middle-dot', 'slash-note', 'slash-competition', 'absent']
    .map(scenario => runFixture('dag_small.json', false, false, null, false, 'family-' + scenario)),
  runFixture('dag_small.json', false, false, null, false, 'family-grouped'),
  runFixture('index_fallback.json', false, false, null, false, 'family-grouped'),
  runFixture('dag_small.json', false, true, null, false, 'relocated'),
  runFixture('index_fallback.json', false, true, null, false, 'relocated'),
]));
