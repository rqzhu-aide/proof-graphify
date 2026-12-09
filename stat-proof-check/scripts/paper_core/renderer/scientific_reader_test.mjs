// Shared display contract checks. This is not a browser or visual review.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { adaptScientificReaderTemplate, archifyPage, resultsNavigation, mathDisplayNotes,
  readerRuntime, readerSearchData, decodeReaderSearchData, SCIENTIFIC_READER_CSS, sourceDisclosure, nearestProofRelationship } from './scientific_reader.mjs';
import { layoutGraph, renderProjection, validateInput } from './render_projection.mjs';
import { scanHtml, textOf } from './html_scan.mjs';
import { readerFixture } from './selftest.mjs';
import { statementSearchHints, statementSourceLookup } from './statement_source.mjs';

const pinnedKey = ref => `${ref.collection}:${ref.id}:${ref.version}`;

test('mixed statement names require a single manuscript pair and an identifiable local declaration', () => {
  const files = ['p/main.pdf', 'p/supp.pdf', 'q/main.pdf', 'q/supp.pdf'];
  const scalar = statementSourceLookup(files);
  assert.equal(scalar([files[0], files[0]]), 'main');
  assert.equal(scalar(files.slice(0, 2)), null);
  const hint = statementSearchHints(files);
  const main = {path:files[0], label:'Theorem 1'};
  const supplement = {path:files[1], label:'Appendix C, Theorem A restatement'};
  assert.deepEqual(hint([main, supplement], 'theorem'), {
    statementSource:null, mixedStatementNames:['Main Theorem 1', 'Supplement Appendix C Theorem A'],
  });
  for (const label of ['Theorem 7 statement and Lemma A', 'Theorem 7 statement, not reproduced here',
      'Proof of Theorem 7', 'Theorem 7(i)–(iii)']) {
    assert.deepEqual(hint([main, {...supplement, label}], 'theorem').mixedStatementNames, ['Main Theorem 1'], label);
  }
  assert.deepEqual(hint([main, {...supplement, path:files[3]}], 'theorem'), {statementSource:null});
  assert.deepEqual(hint([main, supplement, {path:null}], 'theorem'), {statementSource:null});
});

test('owned proof hints require a whole numbered item and the other file of its own manuscript pair', () => {
  const [main, supplement, otherMain, otherSupplement] = ['p/main.pdf', 'p/supp.pdf', 'q/main.pdf', 'q/supp.pdf'];
  const hint = statementSearchHints([main, supplement, otherMain, otherSupplement]);
  const fromMain = (itemLabel, ownedProofPaths = [supplement], kind = 'theorem') =>
    hint([{path:main}], kind, {itemLabel, ownedProofPaths});
  assert.deepEqual(fromMain('Main Theorem 2.1a'), {statementSource:'main', relatedProofSource:'supplement'});
  assert.deepEqual(hint([{path:supplement}], 'lemma', {itemLabel:'Supplementary Lemma 2', ownedProofPaths:[main]}),
    {statementSource:'supplement', relatedProofSource:'main'});
  for (const label of ['Theorem 2(i)', 'Theorem 2: Consistency', 'Theorem 2 and Theorem 3', 'Supplement Theorem 2'])
    assert.deepEqual(fromMain(label), {statementSource:'main'}, label);
  for (const proofPaths of [[otherSupplement], [main], [null], []])
    assert.deepEqual(fromMain('Theorem 2', proofPaths), {statementSource:'main'});
  assert.deepEqual(fromMain('Theorem 2', [supplement], 'lemma'), {statementSource:'main'});
  assert.deepEqual(hint([{path:main}, {path:null}], 'theorem', {itemLabel:'Theorem 2', ownedProofPaths:[supplement]}),
    {statementSource:null});
});

test('Proof Check indexes an owned proof only through pinned records from the registered paper', () => {
  const input = readerFixture(), projection = input.projection;
  const theorem = projection.nodes.find(node => node.kind === 'theorem');
  const item = projection.records.find(record => pinnedKey(record.ref) === pinnedKey(theorem.item_ref));
  const add = (collection, id, version, body) => {
    const ref = {collection, id, version};
    projection.records.push({ref, body});
    return ref;
  };
  const paperId = 'pap_fixture';
  add('audits', projection.audit_id, 1, {paper_id:paperId});
  add('sources', 'src_main', 3, {paper_id:paperId, path:'p/main.pdf'});
  add('sources', 'src_supp', 2, {paper_id:paperId, path:'p/supp.pdf'});
  add('sources', 'src_supp', 3, {paper_id:'pap_other', path:'q/supp.pdf'});
  const proof = {source_id:'src_supp', source_version:2, locator:{label:'Proof of Theorem 2'}};
  add('anchors', 'anc_proof', 1, {...proof, source_version:3});
  const proofRef = add('anchors', 'anc_proof', 2, proof);
  item.body.label = 'Theorem 2';
  const passage = {role:'proof', anchor_id:proofRef.id};
  item.body.passages = [{role:'statement', anchor_id:'anc_3'}, passage];
  input.source_files = ['p/main.pdf', 'p/supp.pdf'];
  const entries = () => {
    const {html} = renderProjection(Buffer.from(JSON.stringify(input)));
    return decodeReaderSearchData(JSON.parse(scanHtml(html).elements.find(element => element.attrs.id === 'proof-reader-search').text));
  };
  const proofRows = () => entries().filter(row => 'relatedProofSource' in row).map(row => [row.key, row.relatedProofSource]);
  assert.deepEqual(proofRows(), [[pinnedKey(item.ref), 'supplement']]);
  passage.role = 'evidence';
  assert.deepEqual(proofRows(), []);
  passage.role = 'proof';
  passage.anchor_ref = proofRef;
  assert.deepEqual(proofRows(), [[pinnedKey(item.ref), 'supplement']]);
  for (const version of [1, 4, '2']) {
    passage.anchor_ref = {...proofRef, version};
    assert.deepEqual(proofRows(), []);
  }
  delete passage.anchor_ref;
  delete proof.source_version;
  assert.deepEqual(proofRows(), []);
  proof.source_version = 3;
  assert.deepEqual(proofRows(), []);
  proof.source_version = 2;
  input.source_files.pop();
  assert.deepEqual(proofRows(), []);
});

test('source prerequisites sit beside the earliest consumer including hypothesis connections', () => {
  const edges = pairs => pairs.map(([from, to], i) => ({id:`edge_${i}`, from, to}));
  const model = {nodeList:['a','b','c','t','late','setup','shared','isolated'].map(id => ({id})),
    connectionList:edges([['a','b'],['b','c'],['c','t'],['late','t'],['late','t'],['shared','t']]),
    layout:{mode:'dag'}};
  model.graphConnectionList = [...model.connectionList,
    {id:'setup_use',from:'setup',to:'c',kind:'setup'},
    {id:'shared_hypothesis',from:'shared',to:'b',kind:'hypothesis'}];
  const saved = JSON.stringify(model), graph = layoutGraph(model);
  assert.deepEqual(Object.fromEntries([...graph.nodes].map(([id,node]) => [id,node.rank])),
    {a:0,b:1,c:2,t:3,late:2,setup:1,shared:0,isolated:0});
  for (const edge of model.graphConnectionList)
    assert(graph.nodes.get(edge.from).rank < graph.nodes.get(edge.to).rank);
  assert.deepEqual([...graph.nodes.values()].filter(node => node.component === graph.nodes.get('a').component && node.rank === 0)
    .map(node => node.id), ['a','shared'], 'Late prerequisites should no longer occupy the first column.');
  assert.equal(JSON.stringify(model), saved, 'Layout must not change recorded nodes or connections.');
  assert.deepEqual([...layoutGraph(model).nodes.values()], [...graph.nodes.values()]);
});

test('cycle members and isolated nodes retain their ranks while a true source moves beside its use', () => {
  const model = {nodeList:['q','x','y','z','isolated'].map(id => ({id})),
    connectionList:[['q','x'],['x','y'],['y','q'],['z','y']]
      .map(([from,to],i) => ({id:`cycle_${i}`,from,to})), layout:{mode:'cyclic'}};
  const graph = layoutGraph(model);
  assert.deepEqual(Object.fromEntries([...graph.nodes].map(([id,node]) => [id,node.rank])),
    {q:0,x:1,y:2,z:1,isolated:0});
  assert.deepEqual([...graph.feedback], ['cycle_2']);
  assert.equal(graph.outgoing.get('y')[0].to, 'q', 'The return arrow is preserved.');
});

function relocatedEvidenceFixture() {
  const input = readerFixture(), projection = input.projection;
  const major = projection.nodes.find(node => node.kind === 'theorem');
  const earlier = projection.nodes.find(node => node.kind === 'definition');
  const own = projection.details[major.detail_key], other = projection.details[earlier.detail_key];
  const argument = own.reader.arguments.find(row => row.relation === 'target');
  const hidden = own.reader.arguments.find(row => row.relation === 'subsidiary').target_ref;
  own.reader.targets.push({...own.reader.targets[0],target_ref:hidden,statement_ref:hidden});
  const observation = {collection:'observations',id:'obs_navigation',version:1};
  projection.records.push({ref:observation,body:{label:'Source comparison',target:{collection:hidden.collection,id:hidden.id},evidence_refs:[]}});
  own.record_refs.push(observation);
  // A different owner section catches accidental reuse of the downstream section key.
  own.sections.push({key:'source_comparison',kind:'sources',title:'Source comparison',record_refs:[observation],obligation_ids:[]});
  projection.record_locations.push({ref:observation,detail_key:major.detail_key,section_key:'source_comparison'});
  const owned = [argument.argument_ref,argument.groups[0].group_ref,observation];
  const oldArgument = {...argument.argument_ref,version:2};
  projection.records.push({ref:oldArgument,body:{label:'Historical argument'}});
  projection.record_locations.push({ref:oldArgument,detail_key:earlier.detail_key,section_key:other.sections[0].key});
  for (const ref of [...owned,oldArgument]) {
    other.record_refs.push(ref); other.sections[0].record_refs.push(ref);
    Object.assign(projection.record_locations.find(row => pinnedKey(row.ref) === pinnedKey(ref)),
      {detail_key:earlier.detail_key,section_key:other.sections[0].key});
  }
  return {input,projection,major,earlier,own,other,owned,hidden,oldArgument};
}

function relationshipHits(paths) {
  const identity = {a:1,b:0,c:0,d:1,e:0,f:0};
  const overlay = {ownerDocument:{elementsFromPoint:() => rails}};
  const rails = paths.map(([id, path, matrix = identity]) => ({
    parentElement:{id,parentElement:overlay},
    matches: selector => selector === '.relationship-hit-rail',
    getAttribute: () => path,
    getScreenCTM: () => matrix,
  }));
  const byId = Object.fromEntries(rails.map(rail => [rail.parentElement.id, rail]));
  const click = (native, clientX, clientY, pointerType = 'mouse') => nearestProofRelationship({
    detail:1, clientX, clientY, pointerType, currentTarget:overlay, target:byId[native],
  }, byId[native].parentElement).id;
  return {click, rails, byId};
}

test('the AOS2649 Graphify click opens the propensity-model connection under overlapping rails', () => {
  // v3.5.0 round 1 slot 30. These are the hit rails and screen transform at
  // the audited 1440-by-1000 viewport after scrolling the graph into view.
  const matrix = {a:0.9880774962742176,b:0,c:0,d:0.9880774962742176,e:57,f:273.07030085693};
  const {click, rails} = relationshipHits([
    ['use-39949de0a7764728', 'M 756 77.5 L 809.6666666666666 77.5 Q 817.6666666666666 77.5 817.6666666666666 85.5 L 817.6666666666666 164.2 Q 817.6666666666666 172.2 825.6666666666666 172.2 L 861 172.2', matrix],
    ['use-a47ad775dcf53f73', 'M 481 185.5 L 509 185.5 Q 517 185.5 517 177.5 L 517 130 Q 517 122 525 122 L 830.2 122 Q 838.2 122 838.2 130 L 838.2 156.6 Q 838.2 164.6 846.2 164.6 L 861 164.6', matrix],
    ['use-5e21826cda8e3d11', 'M 206 284 L 228 284 Q 236 284 236 276 L 236 238 Q 236 230 244 230 L 819 230 Q 827 230 827 222 L 827 82.33333333333333 Q 827 74.33333333333333 835 74.33333333333333 L 861 74.33333333333333', matrix],
  ]);
  assert.equal(click('use-39949de0a7764728', 885.884521484375, 431.7548522949219), 'use-a47ad775dcf53f73');
  rails.shift();
  assert.equal(click('use-39949de0a7764728', 885, 431), 'use-a47ad775dcf53f73',
    'The mouse click rounds its coordinates and omits the outermost rail from the hit stack.');
});

test('relationship picking measures transformed curves and preserves the native target for ties or missing hits', () => {
  const matrix = {a:2,b:0,c:0,d:3,e:100,f:40};
  const {click, rails, byId} = relationshipHits([
    ['line', 'M 70 74 L 170 74'],
    ['curve', 'M 0 0 Q 10 20 20 0', matrix],
    ['tied', 'M 30 70.02 L 200 70.02'],
  ]);
  assert.equal(click('line', 120, 70), 'curve', 'A farther native target yields to the first closest rail in paint order.');
  assert.equal(click('tied', 120, 70), 'tied', 'An indistinguishable stroke keeps the actual target.');
  const tiedTarget = byId.tied.parentElement;
  assert.equal(nearestProofRelationship({detail:0}, tiedTarget), tiedTarget, 'Keyboard activation bypasses coordinate picking.');
  rails.shift();
  assert.equal(click('line', 120, 70, 'touch'), 'line', 'Keep the browser target when touch adjustment misses its rail at the event coordinates.');
  rails.pop();
  rails[0].getScreenCTM = () => assert.fail('An isolated hit needs no geometry.');
  assert.equal(click('curve', 120, 70), 'curve');
});

test('result links select the exact major card while historical and hidden records retain evidence destinations', () => {
  const pin = ref => `${ref.collection}:${ref.id}:${ref.version}`;
  for (const mode of ['dag', 'index']) {
    const input = readerFixture(), projection = input.projection;
    projection.layout.mode = mode;
    const major = projection.nodes.find(node => node.kind === 'theorem');
    const earlier = projection.nodes.find(node => node.kind === 'definition');
    const own = projection.details[major.detail_key], other = projection.details[earlier.detail_key];
    const old = {...major.item_ref, version:1};
    for (const ref of [major.item_ref, old]) {
      other.record_refs.push(ref);
      other.sections[0].record_refs.push(ref);
      Object.assign(projection.record_locations.find(row => pin(row.ref) === pin(ref)),
        {detail_key:earlier.detail_key, section_key:other.sections[0].key});
    }
    const hidden = own.reader.arguments.find(argument => argument.relation === 'subsidiary').target_ref;
    for (const ref of [major.item_ref, old, hidden]) {
      own.reader.applications[0].from_ref = ref;
      const before = JSON.stringify(projection);
      const {html} = renderProjection(Buffer.from(JSON.stringify(input)));
      const scan = scanHtml(html);
      const entries = decodeReaderSearchData(JSON.parse(scan.elements.find(element => element.attrs.id === 'proof-reader-search').text));
      for (const searched of [major.item_ref, old, hidden]) {
        const entry = entries.find(row => row.key === pin(searched));
        const recorded = projection.record_locations.find(row => pin(row.ref) === pin(searched));
        const isCurrent = pin(searched) === pin(major.item_ref);
        assert(entry, 'Pinned scientific records must remain searchable.');
        assert.equal(entry.detail, isCurrent ? major.detail_key : recorded.detail_key);
        assert.equal(entry.section, isCurrent ? null : recorded.section_key,
          'Rerouted current results must not retain a section from the evidence owner.');
        assert.equal(entry.owner, isCurrent ? major.label : searched === hidden ? major.label : earlier.label);
        assert(entry.aliases.includes(pin(searched)) && entry.aliases.includes(searched.id));
        assert.equal(entry.isDirectResult, isCurrent);
      }
      const label = scan.elements.find(element => element.attrs['data-reader-context'] === 'application:0:from'
        && element.attrs['data-reader-field'] === 'label');
      const location = projection.record_locations.find(row => pin(row.ref) === pin(ref));
      const current = pin(ref) === pin(major.item_ref);
      assert.equal(label.parent.attrs['data-jump-detail'], current ? major.detail_key : location.detail_key);
      assert.equal(label.attrs['data-reader-ref'], pin(ref));
      if (current) {
        assert(!label.parent.attrs['data-jump-record'], 'Named result links open the card rather than its evidence appendix.');
        const links = scan.elements.filter(element => element.tag === 'a' && element.attrs['data-jump-record'] === pin(ref));
        assert(links.length > 0);
        assert(links.every(link => link.attrs['data-jump-detail'] === major.detail_key));
      } else {
        assert.equal(label.parent.attrs['data-jump-record'], pin(ref));
        assert.equal(label.parent.attrs['data-jump-section'], location.section_key);
      }
      assert.equal(JSON.stringify(projection), before, 'Navigation must not change the scientific payload.');
    }
    // Legacy payloads may link a current result without listing it in the search inventory.
    projection.record_locations = projection.record_locations.filter(row => pin(row.ref) !== pin(major.item_ref));
    own.reader.applications[0].from_ref = major.item_ref;
    const scan = scanHtml(renderProjection(Buffer.from(JSON.stringify(input))).html);
    const named = scan.elements.find(row => row.attrs['data-reader-context'] === 'application:0:from' && row.attrs['data-reader-field'] === 'label');
    assert.equal(named.parent.attrs['data-jump-detail'],major.detail_key);
    const links = scan.elements.filter(row => row.tag === 'a' && row.attrs['data-jump-record'] === pin(major.item_ref));
    assert(links.length && links.every(row => row.attrs['data-jump-detail'] === major.detail_key));
    const entries = decodeReaderSearchData(JSON.parse(scan.elements.find(row => row.attrs.id === 'proof-reader-search').text));
    assert(!entries.some(row => row.key === pin(major.item_ref)), 'Navigation must not expand a legacy search inventory.');
  }
});

test('owned proof evidence shares exact destinations across search, record and named links', () => {
  for (const mode of ['dag','index']) {
    const {input,projection,major,own,owned,oldArgument} = relocatedEvidenceFixture();
    projection.layout.mode = mode;
    for (const ref of owned) {
      own.reader.applications[0].from_ref = ref;
      const before = JSON.stringify(projection);
      const {html,receipt} = renderProjection(Buffer.from(JSON.stringify(input)));
      assert.equal(receipt.representation.status,'pass');
      const scan = scanHtml(html), entries = decodeReaderSearchData(JSON.parse(scan.elements.find(row => row.attrs.id === 'proof-reader-search').text));
      for (const evidence of owned) {
        const key = pinnedKey(evidence), entry = entries.find(row => row.key === key);
        const section = own.sections.find(row => row.record_refs.some(value => pinnedKey(value) === key)).key;
        assert.equal(entry.detail,major.detail_key);
        assert.equal(entry.section,section);
        assert.equal(entry.isDirectResult,false);
        const links = scan.elements.filter(row => row.tag === 'a' && row.attrs['data-jump-record'] === key);
        if (key === pinnedKey(ref) || evidence.collection !== 'observations') assert(links.length);
        for (const link of links) {
          assert.equal(link.attrs['data-jump-detail'],major.detail_key);
          assert.equal(link.attrs['data-jump-section'],section);
        }
      }
      const history = entries.find(row => row.key === pinnedKey(oldArgument));
      assert.equal(history.detail,projection.record_locations.find(row => pinnedKey(row.ref) === history.key).detail_key);
      assert.equal(JSON.stringify(projection),before);
    }
  }
});

test('ambiguous or missing ownership retains saved evidence navigation', () => {
  const cases = [
    ['target history', fixture => fixture.projection.records.push({ref:{...fixture.hidden,version:2},body:{label:'Historical target'}}), 'observations'],
    ['observation history', fixture => fixture.projection.records.push({ref:{...fixture.owned[2],version:2},body:{label:'Historical comparison'}}), 'observations'],
    ['two owners', fixture => { fixture.other.reader = structuredClone(fixture.own.reader); fixture.other.reader.item_ref = fixture.earlier.item_ref; }, 'arguments'],
    ['missing exact section', fixture => { for (const section of fixture.own.sections) section.record_refs = section.record_refs.filter(ref => pinnedKey(ref) !== pinnedKey(fixture.owned[0])); }, 'arguments'],
    ['no reader', fixture => { delete fixture.own.reader; }, 'arguments'],
    ['historical reader', fixture => { fixture.own.reader.item_ref = {...fixture.major.item_ref,version:1}; }, 'arguments'],
    ['legacy shared refs in ownership fields', fixture => {
      const refs = ['anchors','uses'].map(collection => fixture.projection.records.find(row => row.ref.collection === collection).ref);
      for (const ref of refs) {
        for (const detail of [fixture.own,fixture.other]) {
          if (!detail.record_refs.some(row => pinnedKey(row) === pinnedKey(ref))) detail.record_refs.push(ref);
          if (!detail.sections[0].record_refs.some(row => pinnedKey(row) === pinnedKey(ref))) detail.sections[0].record_refs.push(ref);
        }
        Object.assign(fixture.projection.record_locations.find(row => pinnedKey(row.ref) === pinnedKey(ref)), {detail_key:fixture.earlier.detail_key,section_key:fixture.other.sections[0].key});
      }
      fixture.own.reader.arguments[1].argument_ref = refs[0];
      fixture.own.reader.arguments[1].groups[0].group_ref = refs[1];
      fixture.own.reader.provenance_groups = [{...fixture.own.reader.arguments[1].groups[0],group_ref:refs[0]}];
    }, 'arguments'],
    ['already owned section', fixture => { const saved = fixture.projection.record_locations.find(row => pinnedKey(row.ref) === pinnedKey(fixture.owned[0])); fixture.own.sections.push({key:'saved_owner_section',kind:'derivations',title:'Saved section',record_refs:[fixture.owned[0]],obligation_ids:[]}); Object.assign(saved,{detail_key:fixture.major.detail_key,section_key:'saved_owner_section'}); }, 'arguments'],
  ];
  for (const [name,change,collection] of cases) {
    const fixture = relocatedEvidenceFixture(); change(fixture);
    const before = JSON.stringify(fixture.projection);
    const {html} = renderProjection(Buffer.from(JSON.stringify(fixture.input)));
    const entries = decodeReaderSearchData(JSON.parse(scanHtml(html).elements.find(row => row.attrs.id === 'proof-reader-search').text));
    const refs = [fixture.owned.find(ref => ref.collection === collection), ...fixture.projection.records.filter(row => ['anchors','uses','application_details'].includes(row.ref.collection)).map(row => row.ref)];
    for (const ref of refs) {
      const saved = fixture.projection.record_locations.find(row => pinnedKey(row.ref) === pinnedKey(ref));
      const entry = entries.find(row => row.key === pinnedKey(ref));
      if (!saved || !entry) continue;
      assert.equal(entry.detail,saved.detail_key,name);
      assert.equal(entry.section,saved.section_key,name);
    }
    assert.equal(JSON.stringify(fixture.projection),before,name);
  }
});

test('native node activation remains below route capture and cannot toggle off a repeated selection', () => {
  const template = readFileSync(new URL('./assets/archify/template.html', import.meta.url),'utf8');
  const adapted = adaptScientificReaderTemplate(template);
  assert(!/\bset\(id\);/.test(adapted),'Ordinary node activation must remain idempotent.');
  assert(adapted.includes("svg.addEventListener('click', interceptSelection, true)"));
  assert(adapted.includes('.proof-results'), 'Results clicks must not clear the scientific selection.');
  assert(!adapted.includes('Archify.readerLayout = (function'), 'Scientific pages must not run the competing adaptive layout.');
  assert(!adapted.includes('Archify.outline = (function'), 'Scientific pages must not build a second navigator.');
  assert(adapted.includes('Archify.waitForStableLayout ='), 'Camera/export layout settling remains available.');
  const page = archifyPage({template,title:'Test',svg:'<svg viewBox="0 0 100 100"></svg>',runtime:''});
  assert(!page.includes('id="proof-runtime"'),'The content adapter must be able to supply exactly one runtime.');
});

test('scientific camera shares the Readable and manual scale limits across viewport sizes', () => {
  const template = readFileSync(new URL('./assets/archify/template.html', import.meta.url), 'utf8');
  const adapted = adaptScientificReaderTemplate(template);
  const start = adapted.indexOf('    Archify.view = (function () {');
  const end = adapted.indexOf('\n    })();', start) + '\n    })();'.length;
  const element = () => ({
    handlers: new Map(),
    addEventListener(type, handler) { this.handlers.set(type, handler); },
    setAttribute() {}, removeAttribute() {}, toggleAttribute() {}, hasAttribute() { return false; },
    style: { setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {}, toggle() {} },
  });
  const dimensions = { x: 0, y: 0, width: 9360, height: 3900 };
  const svg = Object.assign(element(), { clientWidth: 390, clientHeight: 390,
    viewBox: { baseVal: dimensions },
    querySelectorAll: () => [12, 14].map(size => ({ getAttribute: () => size })),
  });
  const buttons = { out: element(), in: element(), reset: { ...element(), querySelector: () => null } };
  const container = { ...element(), querySelector: selector => selector === 'svg' ? svg : buttons[selector.split('"')[1]] };
  const window = element(), Archify = {};
  const frames = new Map();
  let frame = 0;
  vm.runInNewContext(adapted.slice(start, end), {
    Archify, document: { querySelector: () => container }, window,
    getComputedStyle: () => ({ transform: 'none' }),
    viewerText: key => key,
    requestAnimationFrame(callback) { frames.set(++frame, callback); return frame; },
    cancelAnimationFrame(id) { frames.delete(id); },
    setTimeout() {},
  });
  function resize(width, height) {
    Object.assign(svg, { clientWidth: width, clientHeight: height });
    window.handlers.get('resize')();
    for (const [id, callback] of frames) { frames.delete(id); callback(); }
  }
  const view = Archify.view;
  const entryTransform = svg.style.transform;
  function read(size = 12) {
    const minimumScale = Math.ceil(12 / (size * view.fitScale()) * 4) / 4;
    return view.centerAt(dimensions.width / 2, dimensions.height / 2, { minimumScale, instant: true });
  }
  assert.equal(view.fitScale() * 12, 0.5);
  assert(read());
  assert.equal(view.state().scale, 24);
  const readableTransform = svg.style.transform;
  assert(read());
  assert.equal(svg.style.transform, readableTransform);
  for (let step = 0; step < 100 && !buttons.in.disabled; step++) view.zoomIn();
  assert.equal(view.state().scale, 48);
  assert(buttons.in.disabled);
  view.zoomOut();
  assert.equal(view.state().scale, 47.75);
  assert.equal(buttons.in.disabled, false);
  view.zoomIn();
  assert(buttons.in.disabled);
  function drag(x, y) {
    container.handlers.get('pointerdown')({ button: 0, target: { closest: () => null }, clientX: 0, clientY: 0 });
    container.handlers.get('pointermove')({ clientX: x, clientY: y });
    container.handlers.get('pointerup')({});
  }
  drag(-100000, -100000);
  assert.equal(view.state().x, 390 * (1 - 48));
  assert.equal(view.state().y, 390 * (1 - 48));
  drag(100000, 100000);
  assert.equal(view.state().x, 0);
  assert.equal(view.state().y, 0);
  view.reset();
  assert.equal(svg.style.transform, entryTransform);
  assert(buttons.out.disabled);
  resize(1440, 750);
  assert(read());
  assert(view.state().scale * view.fitScale() * 12 >= 12);
  view.reset();
  resize(390, 390);
  assert(read());
  assert.equal(svg.style.transform, readableTransform);
  view.reset();
  resize(0, 0);
  assert.equal(view.fitScale(), 0);
  resize(390, 390);
  Object.assign(dimensions, { width: 300, height: 150 });
  assert(read());
  assert.equal(view.state().scale, 1);
  for (let step = 0; step < 8; step++) view.zoomIn();
  assert.equal(view.state().scale, 3);
  assert(buttons.in.disabled);
  dimensions.width = 1e20;
  assert(read());
  assert.equal(view.state().scale, 256);
  assert(Number.isFinite(view.state().x));
  dimensions.width = 0;
  assert.equal(view.fitScale(), 0);
  assert.equal(read(), false);
});

test('native scientific shortcuts return during composition without intercepting the event', () => {
  const template = readFileSync(new URL('./assets/archify/template.html', import.meta.url), 'utf8');
  const adapted = adaptScientificReaderTemplate(template);
  const inlineKeyListeners = /.addEventListener\('keydown', function \((event|e)\) \{\s*([^\n]+)/g;
  const listeners = [...adapted.matchAll(inlineKeyListeners)];
  assert(listeners.length > 0);
  for (const [, event, firstStatement] of listeners) assert.equal(firstStatement, `if (isComposingKey(${event})) return;`);
  assert.match(adapted, /function moveLensWithKeyboard\(event\) \{\s*if \(isComposingKey\(event\)\) return;/);
  assert.match(adapted, /if \(event.type === 'keydown' && \(isComposingKey\(event\)/);

  // Run the emitted Finder handler with search records available, so an
  // accidental Enter shortcut would consume the key and select a result.
  const guard = adapted.match(/function isComposingKey\(event\) \{[^}]+\}/)[0];
  const input = { addEventListener(type, handler) { assert.equal(type, 'keydown'); this.keydown = handler; } };
  const handler = adapted.match(/input\.addEventListener\('keydown', function \(event\) \{[\s\S]*?\n      \}\);/)[0];
  let selected = 0;
  vm.runInNewContext(guard + handler, {input, resultButtons: () => [], visibleItems: [{id:'result'}], select() { selected++; }});
  for (const detail of [{isComposing:true, keyCode:13}, {isComposing:false, keyCode:229}]) {
    input.keydown({key:'Enter', ...detail, preventDefault() { assert.fail('Composition must retain default editing.'); }});
    assert.equal(selected, 0);
  }
  let prevented = 0;
  input.keydown({key:'Enter', keyCode:13, isComposing:false, preventDefault() { prevented++; }});
  assert.equal(prevented, 1);
  assert.equal(selected, 1);
});

test('replacing the native rail preserves complete upstream font, responsive, print and toolbar CSS', () => {
  const template = readFileSync(new URL('./assets/archify/template.html', import.meta.url),'utf8');
  const adapted = adaptScientificReaderTemplate(template);
  const styles = scanHtml(template).elements.filter(element=>element.tag==='style');
  const fonts = styles.find(element=>element.attrs.id==='archify-fonts');
  assert(fonts && adapted.includes(template.slice(fonts.start,fonts.closeEnd)), 'Bundled font rules must survive intact.');
  for (const marker of ['@media (min-width: 768px) and (max-height: 920px)', '@media print', '.toolbar']) {
    const start = template.indexOf('\n    '+marker+' {');
    assert(start>=0, 'Missing upstream CSS section '+marker);
    const open = template.indexOf('{',start);
    let end = open + 1, depth = 1;
    while (depth && end < template.length) {
      if (template[end]==='{') depth++;
      if (template[end]==='}') depth--;
      end++;
    }
    assert.equal(depth,0);
    assert(adapted.includes(template.slice(start,end)), 'Scientific rail replacement cut the '+marker+' section.');
  }
  for (const style of scanHtml(adapted).elements.filter(element=>element.tag==='style')) {
    const css = style.text.replace(/\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,'');
    let depth = 0;
    for (const character of css) {
      if (character==='{') depth++;
      if (character==='}') depth--;
      assert(depth>=0,'Generated CSS must not close an absent media/rule block.');
    }
    assert.equal(depth,0,'Generated CSS must not leave a media/rule block open.');
  }
});

test('graphless pages clear graph presentation URL modes while retaining the theme', () => {
  const template = readFileSync(new URL('./assets/archify/template.html', import.meta.url),'utf8');
  const html = archifyPage({template,title:'Index',svg:'',index:true});
  const scripts = scanHtml(html).elements.filter(element=>element.tag==='script');
  const attributes = new Map();
  const root = {setAttribute:(key,value)=>attributes.set(key,value),removeAttribute:key=>attributes.delete(key)};
  const context = vm.createContext({document:{documentElement:root},window:{location:{search:'?present=1&embed=1&theme=light'}},URLSearchParams});
  vm.runInContext(scripts.find(script=>script.text.includes('window.location.search')).text,context);
  assert(!attributes.has('data-present'));
  assert(!attributes.has('data-embed'));
  vm.runInContext(scripts.find(script=>script.text.includes("setAttribute('data-js'")).text,context);
  assert(!attributes.has('data-present'));
  assert(!attributes.has('data-embed'));
  assert.equal(attributes.get('data-theme'),'light');
});

test('pretruncated math summaries disclose the limit and preserve literal source bytes', () => {
  const html = mathDisplayNotes({total:12,messages:['5 expressions use a literal fallback.'],messages_truncated:true});
  assert(html.includes('displayed notes are truncated'));
  assert(html.includes('do not change the scientific assessment'));
  const quoted = sourceDisclosure({title:'Statement source: main.tex:42',bodyHtml:'<pre>literal source excerpt</pre>',attrs:{'data-reader-search-key':'source:42'}});
  assert(quoted.includes('<summary>Statement source: main.tex:42</summary>'));
  assert(quoted.includes('<pre>literal source excerpt</pre>'));
});

test('reader payload keeps scientific text literal and aliases out of navigation labels', () => {
  const searchText = '</script><script>alert(1)</script> & <literal>';
  const searchEntries = [{key:'source:1',aliases:['opaque-id'],label:'Theorem 1',detail:'item:opaque-id',section:null,owner:'Main result',text:searchText}];
  const payload = readerSearchData(searchEntries);
  const searchScripts = scanHtml(payload).elements.filter(element => element.tag === 'script');
  assert.equal(searchScripts.length,1);
  assert.equal(searchScripts[0].attrs.id,'proof-reader-search');
  assert.equal(searchScripts[0].attrs.type,'application/json');
  assert(!/[<>&]/.test(searchScripts[0].text),'Saved text must not terminate the JSON script.');
  assert.deepEqual(decodeReaderSearchData(JSON.parse(searchScripts[0].text)),searchEntries);
  const runtime = readerRuntime({targets:[{key:'item:opaque-id',articleId:'article-1',nodeId:'opaque-id'}],graphAvailable:false});
  new vm.Script(runtime);
  assert(!runtime.includes('source:1'),'The runtime must not serialize the search entries again.');
  const entries = [{key:'item:opaque-id',nodeId:'opaque-id',articleId:'article-1',label:'Theorem 1',caption:'Variance identity',kind:'theorem'}];
  const navigation = resultsNavigation({entries,mainIds:['opaque-id'],heading:'Main results',graphAvailable:true});
  const scan = scanHtml(navigation), link = scan.elements.find(element=>element.tag==='a');
  assert.equal(link.attrs.href,'#article-1','Navigation needs a real article destination without JavaScript.');
  assert.equal(link.attrs['data-reader-node'],'opaque-id');
  assert(!navigation.slice(link.openEnd,link.closeStart).includes('opaque-id'));
  assert(!navigation.includes('proof-full-structure'));
  assert.equal(resultsNavigation({entries,mainIds:['opaque-id'],graphAvailable:false}),'','Index mode must not duplicate the complete index with a Results rail.');
});

test('source pooling restores complete entries, literal source bytes and property order', () => {
  const excerpt = ('e\u0301 α 🧪 </script><script>literal_source()</script> & <source>\r\n\t').repeat(12);
  const normalized = excerpt.replace(/\s+/gu,' ').trim();
  const short = excerpt.slice(0,-3);
  const entries = Array.from({length:8}, (_,index) => ({
    key:`source:${index}`,aliases:['opaque-id'],label:'Theorem 1',detail:'item:1',
    section:'sources',owner:'Main result',text:` before ${excerpt}${excerpt}${short} after ${normalized} `,
    isDirectResult:false,
  }));
  entries.push({...entries[0],key:'empty',text:''});
  const before = JSON.stringify(entries);
  const payload = readerSearchData(entries,{excerptCandidates:['',short,excerpt,excerpt,normalized,'unused candidate']});
  const scripts = scanHtml(payload).elements.filter(row => row.tag === 'script');
  assert.equal(scripts.length,1);
  assert(!/[<>&]/.test(scripts[0].text));
  const encoded = JSON.parse(scripts[0].text);
  assert.equal(encoded.format,'source-pool-v1');
  assert(encoded.strings.includes(excerpt));
  assert(encoded.strings.includes(normalized));
  assert(!encoded.strings.includes('unused candidate'));
  assert(encoded.entries[0].text.some(segment => Number.isInteger(segment)));
  assert.deepEqual(decodeReaderSearchData(encoded),entries);
  assert.equal(JSON.stringify(decodeReaderSearchData(encoded)),before);
  assert.equal(JSON.stringify(entries),before);
  const ordinary = scanHtml(readerSearchData(entries)).elements.find(row => row.tag === 'script').text;
  assert(Buffer.byteLength(scripts[0].text,'utf8') < Buffer.byteLength(ordinary,'utf8'));
});

test('search pooling preserves arrays and chooses the ordinary payload when it cannot save bytes', () => {
  for (const entries of [[],[{text:''}],[{key:'small',text:'α 🧪'}]]) {
    assert.equal(decodeReaderSearchData(entries),entries);
    const ordinary = scanHtml(readerSearchData(entries)).elements.find(row => row.tag === 'script').text;
    for (const excerptCandidates of [[],['absent'],['α 🧪']]) {
      const payload = scanHtml(readerSearchData(entries,{excerptCandidates})).elements.find(row => row.tag === 'script').text;
      assert.equal(payload,ordinary);
      assert.deepEqual(decodeReaderSearchData(JSON.parse(payload)),entries);
    }
  }
});

test('search decoding rejects malformed pools and invalid references', () => {
  const envelope = text => ({format:'source-pool-v1',strings:['source'],entries:[{key:'source:1',text}]});
  assert.deepEqual(decodeReaderSearchData(envelope('literal')),[{key:'source:1',text:'literal'}]);
  assert.deepEqual(decodeReaderSearchData(envelope(['before ',0,0,' after'])),[{key:'source:1',text:'before sourcesource after'}]);
  for (const segment of [-1,1,0.5,null,{},['nested']]) assert.throws(() => decodeReaderSearchData(envelope([segment])));
  for (const value of [
    {...envelope([0]),strings:[7]}, {...envelope([0]),strings:null},
    {...envelope([0]),entries:null}, {...envelope([0]),format:'unknown-pool'},
    envelope(true),
  ]) assert.throws(() => decodeReaderSearchData(value));
});

test('located diagnostics survive validation and rendering without entering scientific records', () => {
  const input = JSON.parse(readFileSync(new URL('./fixtures/dag_small.json',import.meta.url),'utf8'));
  const record = input.projection.records[0];
  const records = JSON.stringify(input.projection.records);
  input.display.math_diagnostics=[{kind:'literal_fallback',classification:'literal_fallback',reason:'Unknown mathematical command',excerpt:'\\unknown{x}',display:'inline',expression_index:0,collection:record.ref.collection,record_id:record.ref.id,record_version:record.ref.version,field_path:'statement.text'}];
  input.display.math_diagnostic_summary={total:1,messages:['One formula remains labeled TeX.'],groups_truncated:true};
  const model = validateInput(input);
  assert.deepEqual(model.mathDiagnostics,input.display.math_diagnostics);
  const rendered = renderProjection(Buffer.from(JSON.stringify(input)));
  assert(rendered.html.includes('The display could not typeset this saved LaTeX.'));
  assert(rendered.html.includes('Affected formulas and source text'));
  assert(rendered.html.includes('displayed notes are truncated'));
  assert.equal(JSON.stringify(input.projection.records),records);
  const parsed = scanHtml(rendered.html);
  const notes = parsed.elements.find(element=>Object.hasOwn(element.attrs,'data-reader-math-notes'));
  const raw = notes.children.find(element=>element.tag === 'details' && element.children[0]
    && textOf(parsed,element.children[0]) === 'Technical diagnostics');
  assert(raw && !Object.hasOwn(raw.attrs,'open'));
  assert(rendered.html.slice(raw.openEnd,raw.closeStart).includes('Unknown mathematical command'));
  assert(!rendered.html.slice(notes.openEnd,raw.start).includes('Unknown mathematical command'));
});

test('print styles keep source and qualification labels visible while long formulas remain bounded', () => {
  assert(SCIENTIFIC_READER_CSS.includes('.proof-formula{display:inline-block;max-width:100%'));
  assert(SCIENTIFIC_READER_CSS.includes('overflow-x:auto'));
  const printRules = [...SCIENTIFIC_READER_CSS.slice(SCIENTIFIC_READER_CSS.indexOf('@media print')).matchAll(/([^{}]+)\{([^{}]+)\}/g)];
  const indexSummary = printRules.find(([,selectors]) => selectors.split(',').some(selector => selector.trim() === '.proof-index summary'));
  assert(indexSummary && /display\s*:\s*list-item\s*!important/.test(indexSummary[2]), 'Print must keep source and qualification labels visible.');
  assert(!SCIENTIFIC_READER_CSS.includes('[data-reader-article]{display:block!important}'));
  assert(SCIENTIFIC_READER_CSS.includes('html.proof-printing #proof-print-report{display:block'));
  assert(!SCIENTIFIC_READER_CSS.includes('[data-proof-detail]:not(.is-active)'));
});

test('printing a presentation or embedded reader retains the title and scientific content in page flow', () => {
  // Screen-only stage hiding must not hide expanded scientific sections during print.
  const printableCss = SCIENTIFIC_READER_CSS.replace(/@media\s+screen\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, '');
  const hiddenContent = [...printableCss.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
    .filter(([, selector, declarations]) => /\.proof-reader-before|#proof-selection-host|\.proof-reader-after/.test(selector)
      && /display\s*:\s*none\b/.test(declarations));
  assert.equal(hiddenContent.length, 0, 'Stage mode must not hide the scientific content when printing.');
  const rules = [...SCIENTIFIC_READER_CSS.slice(SCIENTIFIC_READER_CSS.indexOf('@media print')).matchAll(/([^{}]+)\{([^{}]+)\}/g)];
  for (const selector of ['html body[data-reader-layout]', 'html body[data-reader-layout]>.container']) {
    const rule = rules.find(([, selectors]) => selectors.trim() === selector);
    assert(rule && /height\s*:\s*auto\s*!important/.test(rule[2]) && /overflow\s*:\s*visible\s*!important/.test(rule[2]),
      'Print must remove the viewport clipping imposed by presentation/embed mode: ' + selector);
  }
  const header = rules.find(([, selectors]) => selectors.includes('.container>.header'));
  assert(header && /display\s*:\s*block\s*!important/.test(header[2]) && /padding-right\s*:\s*0\s*!important/.test(header[2]),
    'Print must show the paper title without the presentation toolbar gutter.');
});
