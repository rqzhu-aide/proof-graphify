// Renderer self-test: vendored-file hashes, fixture renders, and explicit cycle modes.
//
// Usage: node selftest.mjs            (exit 0 when every check passes, 1 otherwise)
// Prints one JSON object with the individual check results.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderProjection, representationReceipt } from './render_projection.mjs';
import { decodeReaderSearchData } from './scientific_reader.mjs';
import { scanHtml, textOf } from './html_scan.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, 'render_projection.mjs');
const NOTICES = path.join(HERE, 'THIRD_PARTY_NOTICES.md');
const FIXTURES = path.join(HERE, 'fixtures');
const PASSING = ['dag_small.json', 'index_fallback.json', 'long_math.json'];
const FAILING = [{ file: 'cycle_dag.json', stage: 'layout' }];

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function noticeTable() {
  const rows = [];
  for (const line of readFileSync(NOTICES, 'utf8').split(/\r?\n/)) {
    const match = /^\|\s*`([^`]+)`\s*\|[^|]*\|[^|]*\|\s*`([0-9a-f]{64})`\s*\|/.exec(line);
    if (match) rows.push({ file: match[1], sha256: match[2] });
  }
  return rows;
}

function checkHashes(results) {
  const rows = noticeTable();
  if (rows.length === 0) results.push({ check: 'notices', ok: false, error: 'no hash rows found in THIRD_PARTY_NOTICES.md' });
  for (const row of rows) {
    const target = path.join(HERE, ...row.file.split('/'));
    if (!existsSync(target)) {
      results.push({ check: `hash:${row.file}`, ok: false, error: 'vendored file missing' });
      continue;
    }
    const bytes = readFileSync(target), actual = sha256(bytes);
    // Git may check out these vendored text assets with CRLF on Windows.
    const normalized = sha256(Buffer.from(bytes.toString('utf8').replace(/\r\n/g,'\n'),'utf8'));
    results.push({ check: `hash:${row.file}`, ok: actual === row.sha256 || normalized === row.sha256,
      expected: row.sha256, actual, newline_normalization:actual !== row.sha256 && normalized === row.sha256 });
  }
}

function runRenderer(input, output) {
  const run = spawnSync(process.execPath, [RENDERER, input, output], { encoding: 'utf8' });
  let stdout = null;
  let stderr = null;
  try { stdout = run.stdout.trim() ? JSON.parse(run.stdout) : null; } catch { stdout = { unparsable: run.stdout }; }
  try { stderr = run.stderr.trim() ? JSON.parse(run.stderr) : null; } catch { stderr = { unparsable: run.stderr }; }
  return { status: run.status, stdout, stderr };
}

// A compact reader fixture exercises pinned text and context; it makes no
// claim that a browser has rendered or visually inspected the page.
export function readerFixture() {
  const input = JSON.parse(readFileSync(path.join(FIXTURES, 'dag_small.json'), 'utf8'));
  const projection = input.projection, node = projection.nodes.find(row => row.kind === 'theorem');
  const detail = projection.details[node.detail_key], old = projection.records.find(row => row.ref.id === node.item_ref.id);
  const put = (collection, id, body, version = 1) => {
    const record = {ref:{collection,id,version},body}; projection.records.push(record);
    detail.record_refs.push(record.ref); detail.sections[0].record_refs.push(record.ref);
    projection.record_locations.push({ref:record.ref,detail_key:node.detail_key,section_key:detail.sections[0].key});
    return record.ref;
  };
  const current = put('items', old.ref.id, {...old.body, statement:{form:'text',text:'Current synopsis differs from the pinned claim.'}, proof_idea:'Reduce by the supplier criterion, then verify the final restriction.'}, 2);
  node.item_ref = current;
  const supplier = projection.nodes.find(row => row.kind === 'assumption').item_ref;
  const definition = projection.nodes.find(row => row.kind === 'definition').item_ref;
  const scope = put('scopes','scp_reader',{argument_id:null,parent_id:null,assumptions:[supplier,definition].map(ref => ({collection:ref.collection,id:ref.id})),binders:[{symbol:'x',domain:'positive reals',quantifier:'forall'}],conditions:['x > 0'],evidence_refs:[]});
  const spec = put('target_specs','tgt_reader',{target:{collection:current.collection,id:current.id},statement_ref:old.ref,statement:null,scope_id:scope.id,evidence_refs:[],state:'registered',fidelity_ref:null});
  const argument = put('arguments','arg_reader',{target:{collection:current.collection,id:current.id},label:'Written argument',origin:'source',lifecycle:'registered',scope_id:scope.id,final_group_id:'grp_reader',evidence_refs:[]});
  const group = put('groups','grp_reader',{argument_id:argument.id,conclusion:{collection:current.collection,id:current.id},kind:'cases',scope_id:scope.id,case_scope_ids:[scope.id],discharges:[scope.id],rationale:'Apply the criterion in the recorded case.',evidence_refs:[]});
  const use = put('uses','use_reader',{from:{collection:supplier.collection,id:supplier.id},to:{collection:current.collection,id:current.id},type:'dependency',reason:'Supplies the criterion used at the final inference.',regime:'Only for x > 0.',uncertainty:'The boundary case is unexamined.',evidence_refs:[]});
  const application = put('application_details','app_reader',{use_id:use.id,group_id:group.id,needed_form:{form:'text',text:'Criterion at positive x.'},scope_id:scope.id,state:'registered',substitutions:[]});
  const finding = put('findings','fnd_reader',{target:{collection:'groups',id:group.id},category:'inconclusive',lifecycle:'open',description:'Boundary case remains unable to verify.',impact_reason:'The conclusion is restricted to positive x.',evidence_refs:[],check_refs:[],affected_uses:[use.id]});
  const localPremise = put('items','itm_reader_application_premise',{kind:'assumption',label:'Application assumption C',statement:{form:'text',text:'Assume the application-specific integrability condition.'},owner_id:null,scope_id:null});
  const local = put('scopes','scp_reader_local',{argument_id:argument.id,parent_id:scope.id,assumptions:[{collection:localPremise.collection,id:localPremise.id}],binders:[{symbol:'y',domain:'strictly positive reals',quantifier:'forall'}],conditions:['x < 1'],evidence_refs:[]});
  const newPremise = put('items','itm_reader_new_premise',{kind:'assumption',label:'Local assumption B',statement:{form:'text',text:'Assume the local sign restriction.'},owner_id:null,scope_id:null});
  const formerlyHidden = put('scopes','scp_reader_hidden',{argument_id:null,parent_id:null,assumptions:[supplier,newPremise].map(ref => ({collection:ref.collection,id:ref.id})),binders:[],conditions:['y < 0'],evidence_refs:[]});
  const auxiliary = put('items','itm_reader_aux',{kind:'intermediate_result',label:'Subsidiary calculation',statement:{form:'text',text:'Auxiliary target.'},owner_id:current.id,scope_id:formerlyHidden.id});
  const subsidiary = put('arguments','arg_reader_subsidiary',{target:{collection:auxiliary.collection,id:auxiliary.id},label:'Subsidiary argument',origin:'reconstruction',lifecycle:'registered',scope_id:formerlyHidden.id,final_group_id:null,evidence_refs:[]});
  const chain = [{scope_ref:scope,assumption_refs:[supplier,definition]}];
  const hiddenChain = [{scope_ref:formerlyHidden,assumption_refs:[supplier,newPremise]}];
  detail.reader = {version:1,item_ref:current,strategy_ref:current,
    targets:[{target_ref:current,spec_ref:spec,statement_ref:old.ref,statement_field:'statement',exact_state:'registered',scope_chain:chain,assessment:node.assessment}],
    arguments:[{argument_ref:subsidiary,target_ref:auxiliary,relation:'subsidiary',reaches_target_refs:[],scope_chain:hiddenChain,groups:[]},
      {argument_ref:argument,target_ref:current,relation:'target',reaches_target_refs:[current],scope_chain:[...hiddenChain,...chain],groups:[{group_ref:group,scope_chain:chain,case_scopes:[{scope_ref:scope,scope_chain:chain}],discharged_scope_refs:[scope]}]}],
    applications:[{use_ref:use,application_ref:application,from_ref:supplier,to_ref:current,argument_ref:argument,group_ref:group,scope_chain:[{scope_ref:local,assumption_refs:[localPremise]},...chain],relation:'target',reaches_target_refs:[current],assessment:node.assessment,refinement_refs:[],refined_use_refs:[],summary_use_refs:[]}],
    provenance_groups:[],finding_refs:[finding],source_limit_refs:[]};
  input.display ||= {}; input.display.refs ||= {};
  input.display.refs[`${current.collection}:${current.id}:${current.version}`] = {proof_idea_html:'Reduce by the supplier criterion, then verify the final restriction.'};
  const labels = [[current, 'Theorem $S$', 'Theorem <math display="inline"><semantics><mi>S</mi><annotation encoding="application/x-tex">S</annotation></semantics></math>'],
    [supplier, 'Bound $J_\\lambda$', 'Bound <math display="inline"><semantics><msub><mi>J</mi><mi>λ</mi></msub><annotation encoding="application/x-tex">J_\\lambda</annotation></semantics></math>']];
  for (const [ref, label, labelHtml] of labels) {
    projection.records.find(row => row.ref.collection === ref.collection && row.ref.id === ref.id && row.ref.version === ref.version).body.label = label;
    projection.nodes.find(row => row.item_ref.id === ref.id).label = label;
    const key = `${ref.collection}:${ref.id}:${ref.version}`;
    input.display.refs[key] = {...input.display.refs[key],label_html:labelHtml};
  }
  const blocked = {...node.assessment,state:'amber',label:'premise unavailable',explanation:'premise unavailable',
    availability:'unavailable',local_state:'green',local_label:'supported'};
  node.assessment = blocked;
  detail.reader.targets[0].assessment = blocked;
  detail.reader.applications[0].assessment = blocked;
  const explanation = {availability:'unavailable',code:'scope_unavailable',
    message:'The supplier depends on a private scope that is not active or discharged at this use.',
    target_ref:supplier,path_refs:[use,supplier],source_scope_ref:formerlyHidden,
    active_scope_ref:local,blocking_scope_ref:formerlyHidden};
  detail.reader.targets[0].support_explanation = explanation;
  detail.reader.applications[0].support_explanation = explanation;
  return input;
}

function checkReader(results) {
  const input = readerFixture(), rendered = renderProjection(Buffer.from(JSON.stringify(input)));
  const scan = scanHtml(rendered.html), overview = scan.elements.find(row => row.attrs['data-reader-overview'] && row.attrs.class === 'proof-reader-overview');
  const overviewText = textOf(scan, overview), problems = [];
  for (const text of ['Statement selected for review','Proof idea','Inputs shown for this result','Boundary case remains unable to verify.','Only for x > 0.','cases inference','One blocking requirement','private scope'])
    if (!overviewText.includes(text)) problems.push(`missing ${text}`);
  const fields = scan.elements.filter(row => row.attrs['data-reader-detail'] === overview.attrs['data-reader-overview'] && row.attrs['data-reader-field']);
  if (!fields.some(row => row.attrs['data-reader-context'] === 'target:0' && row.attrs['data-reader-field'] === 'statement.text' && row.attrs['data-reader-ref'].endsWith(':1')))
    problems.push('the opening statement lost its historical pin');
  const strategy = fields.find(row => row.attrs['data-reader-field'] === 'proof_idea');
  const inputsHeading = scan.elements.find(row => row.tag === 'h4' && row.start > overview.start &&
    row.closeEnd < overview.closeEnd && textOf(scan, row) === 'Inputs shown for this result');
  const finding = fields.find(row => row.attrs['data-reader-context'] === 'finding:0' && row.attrs['data-reader-field'] === 'description');
  if (!(strategy && inputsHeading && finding && strategy.start < inputsHeading.start && inputsHeading.start < finding.start))
    problems.push('the selected result must explain its argument and inputs before the full findings');
  const enclosedBy = (element, attribute) => { for (let parent = element.parent; parent; parent = parent.parent) if (Object.hasOwn(parent.attrs,attribute)) return true; return false; };
  const repeated = fields.find(row => row.attrs['data-reader-context'] === 'application:0:scope:1' && row.attrs['data-reader-field'] === 'conditions.0');
  const novel = fields.find(row => row.attrs['data-reader-context'] === 'application:0:scope:0' && row.attrs['data-reader-field'] === 'conditions.0');
  const previouslyHidden = fields.find(row => row.attrs['data-reader-context'] === 'argument:1:scope:0' && row.attrs['data-reader-field'] === 'conditions.0');
  if (!repeated || !enclosedBy(repeated,'data-reader-repeated-scope')) problems.push('identical setup repeated after its visible occurrence did not fold');
  if (!novel || enclosedBy(novel,'data-reader-repeated-scope')) problems.push('an additional local condition was folded');
  if (!previouslyHidden || enclosedBy(previouslyHidden,'data-reader-repeated-scope')) problems.push('a collapsed subsidiary context incorrectly seeded visible setup');
  const premiseField = (context,field) => fields.find(row => row.attrs['data-reader-context'] === context && row.attrs['data-reader-field'] === field);
  const initiallyDisclosed = element => { for (let parent = element?.parent; parent; parent = parent.parent) if (parent.tag === 'details' && !Object.hasOwn(parent.attrs,'open')) return false; return Boolean(element); };
  for (const [context,field] of [['application:0:scope:0:assumption:0','label'],['application:0:scope:0:assumption:0','statement.text'],['application:0:scope:0','binders.0.domain'],['application:0:scope:0','binders.0.quantifier']])
    if (!initiallyDisclosed(premiseField(context,field))) problems.push(`application-only restriction was initially hidden: ${context} ${field}`);
  const definitionText = premiseField('target:0:scope:0:assumption:1','statement.text');
  const definitionLabel = premiseField('target:0:scope:0:assumption:1','label');
  if (!definitionText || !enclosedBy(definitionText,'data-reader-definition') || enclosedBy(definitionLabel,'data-reader-definition')) problems.push('definition disclosure must preserve its visible named label');
  const initialAssumption = premiseField('target:0:scope:0:assumption:0','statement.text');
  const repeatedAssumption = premiseField('argument:1:scope:0:assumption:0','statement.text');
  const hiddenAssumption = premiseField('argument:1:scope:0:assumption:1','statement.text');
  if (initiallyDisclosed(initialAssumption) || !enclosedBy(initialAssumption,'data-reader-premise-details')) problems.push('shared target premise should retain its named disclosure');
  if (enclosedBy(repeatedAssumption,'data-reader-repeated-premise') || !initiallyDisclosed(repeatedAssumption)) problems.push('a folded target premise incorrectly seeded an already-shown statement');
  if (enclosedBy(hiddenAssumption,'data-reader-repeated-premise')) problems.push('a collapsed context incorrectly seeded a premise');
  const applicationAssessment = scan.elements.find(row => row.attrs['data-reader-assessment'] === 'application:0');
  const applicationSupport = scan.elements.find(row => row.attrs['data-reader-support'] === 'application:0');
  if (!applicationAssessment || initiallyDisclosed(applicationAssessment)) problems.push('full application assessment should be disclosed');
  if (applicationSupport && !initiallyDisclosed(applicationSupport)) problems.push('application support notice was hidden with assessment details');
  for (const level of ['target:0', 'application:0']) {
    const notice = scan.elements.find(row => row.attrs['data-reader-support'] === level);
    const pin = notice && scan.elements.find(row => row.attrs['data-reader-support-link'] === 'application' &&
      row.start > notice.start && row.closeEnd < notice.closeEnd);
    if (!pin || initiallyDisclosed(pin) !== (level === 'target:0')) problems.push('blocking application access is misplaced for ' + level);
  }
  const changed = rendered.html.slice(0,strategy.openEnd) + 'Changed strategy.' + rendered.html.slice(strategy.closeStart);
  if (representationReceipt(rendered.model,scanHtml(changed)).status !== 'fail') problems.push('altered opening strategy passed representation acceptance');
  const removed = rendered.html.slice(0,strategy.start) + rendered.html.slice(strategy.closeEnd);
  if (representationReceipt(rendered.model,scanHtml(removed)).status !== 'fail') problems.push('hidden template strategy masked missing overview strategy');
  const mathLabel = fields.find(row => row.attrs['data-reader-context'] === 'application:0:from');
  if (!mathLabel || !rendered.html.slice(mathLabel.openEnd, mathLabel.closeStart).includes('<math')) problems.push('supplier label lost its typeset math');
  const support = scan.elements.find(row => row.attrs['data-reader-support'] === 'target:0');
  const supportChanged = rendered.html.slice(0,support.openEnd) + 'Support available.' + rendered.html.slice(support.closeStart);
  if (representationReceipt(rendered.model,scanHtml(supportChanged)).status !== 'fail') problems.push('altered support explanation passed representation acceptance');
  results.push({check:'reader:pinned-context-and-tampering',ok:!problems.length,problems});
  const node = input.projection.nodes.find(row => row.kind === 'theorem');
  delete input.projection.records.find(row => row.ref.id === node.item_ref.id && row.ref.version === 2).body.proof_idea;
  delete input.display.refs[`${node.item_ref.collection}:${node.item_ref.id}:${node.item_ref.version}`];
  node.assessment.label = 'stale'; node.assessment.explanation = 'stale';
  const missing = renderProjection(Buffer.from(JSON.stringify(input))).html;
  results.push({check:'reader:missing-strategy',ok:!missing.includes('Proof-strategy summary not recorded.') && !missing.includes('<h4>Main proof strategy</h4>') && (missing.match(/proof-muted proof-stale-hint/g) || []).length === 1 && missing.includes('The earlier opinion does not establish a completed current examination.')});
}

function checkReaderClutter(results) {
  const input = readerFixture(), projection = input.projection, summary = projection.summary;
  const target = projection.records.find(row => row.ref.collection === 'items' && row.body.kind === 'theorem');
  const diagnostics = [`register establishment for items:${target.ref.id}: no exact registered proof route or local group`];
  const mixed = 'For the literal 0xdeadbeef, the request_id condition still requires x > 0.';
  diagnostics.push(mixed);
  summary.limitations = diagnostics;
  summary.progress.process_complete = false;
  summary.factual = {
    revision: projection.snapshot_revision, process_complete: false,
    scope: {exclusions: []},
    work: {checks: {current_complete: 0, draft: 0, needs_review: 0, historical_complete: 0, superseded: 0},
      current_primary_outcomes: {supported: 0, gap: 0, refuted: 0, inconclusive: 0}},
    statement_support: {counts: {available: 0, conditional: 0, unavailable: 0}, unresolved: []},
    source_limits: [{label: 'Supplement', source_path: 'supplement.pdf', description: 'The final proof page is unavailable.'}],
    unresolved_external_sources: [],
    independent_review: {state: 'pending', qualification_limitations: ['Independent review is unavailable.']},
  };
  projection.worklist = {revision: projection.snapshot_revision, analysis_complete: true, tasks: [],
    coordinator_actions: [{message:'Schedule coordinator request_id for the next worker.'}]};
  const saved = JSON.stringify(projection), {html, receipt} = renderProjection(Buffer.from(JSON.stringify(input)));
  const scan = scanHtml(html), problems = [];
  const opening = scan.elements.find(row => Object.hasOwn(row.attrs, 'data-reader-report-state'));
  const openingText = textOf(scan, opening);
  if (openingText.includes(target.ref.id)) problems.push('technical record IDs still precede the graph');
  for (const text of ['8 of 13 registered examinations are complete.', 'The final proof page is unavailable.', 'Independent review is unavailable.', 'no exact establishing argument is registered.', mixed])
    if (!openingText.includes(text)) problems.push(`reader lost a material limitation: ${text}`);
  const diagnosticRows = scan.elements.filter(row => Object.hasOwn(row.attrs, 'data-proof-limitation'));
  const isFolded = row => { for (let parent = row.parent; parent; parent = parent.parent)
    if (parent.tag === 'details' && !Object.hasOwn(parent.attrs, 'open')) return true; return false; };
  if (!diagnosticRows.some(row => textOf(scan,row) === mixed) || diagnosticRows.some(isFolded))
    problems.push('current review qualifications were changed or initially hidden');
  const panel = scan.elements.find(row => row.attrs.id === 'proof-work-panel');
  if (panel || scan.elements.some(row => row.attrs['data-proof-count'])) problems.push('administrative queue or counters entered the reader');
  const targets = scan.elements.find(row => Object.hasOwn(row.attrs, 'data-proof-scope-targets'));
  if (textOf(scan, targets).includes('items:')) problems.push('scope targets still display internal references');
  const embedded = scan.elements.find(row => row.attrs.id === 'proof-projection');
  if (JSON.stringify(JSON.parse(embedded.text)) !== saved || receipt.nodes !== projection.nodes.length)
    problems.push('reader cleanup changed the saved evidence or omitted graph nodes');
  results.push({check: 'reader:clutter-preserves-evidence-and-limitations', ok: !problems.length, problems});
}

function checkReportStates(results) {
  const cases = [
    {name:'working-complete', fixture:'long_math.json', kind:'working', mode:'full', complete:true,
      completion:'All 7 registered examinations are complete.', caveat:'Whole-paper coverage is unconfirmed.'},
    {name:'working-incomplete', fixture:'dag_small.json', kind:'working', mode:'focused', complete:false,
      completion:'8 of 13 registered examinations are complete.', caveat:'Completion of the requested focus is unconfirmed.'},
    {name:'working-triage', fixture:'dag_small.json', kind:'working', mode:'triage', complete:false,
      completion:'8 of 13 registered examinations are complete.', caveat:'Triage records preliminary review.'},
    {name:'working-historical-counts', fixture:'long_math.json', kind:'working', mode:'full', complete:true,
      omitCounts:true, completion:'Registered examination counts are unavailable.', caveat:'Whole-paper coverage is unconfirmed.'},
    {name:'release', fixture:'long_math.json', kind:'release', mode:'full', complete:true,
      completion:'All 7 registered examinations are complete.'},
  ];
  for (const entry of cases) {
    const input = JSON.parse(readFileSync(path.join(FIXTURES, entry.fixture), 'utf8'));
    input.build.kind = entry.kind;
    input.projection.summary.scope.mode = entry.mode;
    if (entry.omitCounts) {
      delete input.projection.summary.progress.required_obligations;
      delete input.projection.summary.progress.completed_current_obligations;
    }
    const saved = JSON.stringify(input.projection), rendered = renderProjection(Buffer.from(JSON.stringify(input)));
    const scan = scanHtml(rendered.html), problems = [];
    const opposite = 'All 100 registered examinations are complete.';
    const opening = scan.elements.find(row => Object.hasOwn(row.attrs, 'data-reader-report-state'));
    const process = scan.elements.find(row => Object.hasOwn(row.attrs, 'data-proof-process-complete'));
    const rejectChange = (element, original, replacement, diagnostic, label) => {
      const body = rendered.html.slice(element.openEnd, element.closeStart);
      if (!body.includes(original)) { problems.push(`missing mutation target: ${label}`); return; }
      const changed = rendered.html.slice(0, element.openEnd) + body.replace(original, replacement) + rendered.html.slice(element.closeStart);
      const receipt = representationReceipt(rendered.model, scanHtml(changed));
      if (receipt.status !== 'fail' || !receipt.diagnostics.includes(diagnostic))
        problems.push(`${label} passed its representation check`);
    };
    for (const [label, element, diagnostic] of [
      ['headline', opening, 'the report state, limitations or source evidence differ from the saved snapshot'],
      ['summary', process, 'the visible audit scope, exclusions or completion text differs from the saved summary'],
    ]) {
      if (!element) { problems.push(`missing ${label}`); continue; }
      const text = textOf(scan, element);
      if (!text.includes(entry.completion) || text.includes(opposite) || text.includes('Required examinations'))
        problems.push(`${label} misstated registered examination completion`);
      rejectChange(element, entry.completion, opposite, diagnostic, `${label}: altered registered completion`);
      if (entry.caveat && text.includes(entry.caveat) !== (label === 'headline'))
        problems.push(`${label} misplaced the working scope limitation`);
      if (entry.caveat && label === 'headline')
        rejectChange(element, entry.caveat, '', diagnostic, `${label}: omitted working scope limitation`);
    }
    if (!textOf(scan, opening).startsWith(entry.kind === 'release' ? 'Proof Check · Release report' : 'Proof Check · Working report'))
      problems.push('report kind label changed');
    const embedded = scan.elements.find(row => row.attrs.id === 'proof-projection');
    if (input.projection.summary.progress.process_complete !== entry.complete || JSON.stringify(JSON.parse(embedded.text)) !== saved)
      problems.push('report wording changed saved completion or scientific evidence');
    results.push({check:`reader:report-state:${entry.name}`, ok:!problems.length, problems});
  }
}

function checkPreparedLabels(results) {
  const math = '<math display="inline"><semantics><mi>V</mi><annotation encoding="application/x-tex">V</annotation></semantics></math>';
  const cases = [
    {name:'prepared',label:'Supplier criterion: $V$',fragment:`Supplier criterion: ${math}`,expected:'Supplier criterion'},
    {name:'missing',label:'Supplier criterion: $V$',expected:'Supplier criterion: $V$'},
    {name:'failed',label:'Supplier criterion: $V$ and $\\bad$',fragment:`Supplier criterion: ${math} and <span class="math-fallback"><code>\\bad</code></span>`,expected:'Supplier criterion: $V$ and $\\bad$'},
    {name:'formula-only',label:'$V$',fragment:math,expected:'$V$'},
    {name:'separator-after-math',label:'$V$: criterion',fragment:`${math}: criterion`,expected:'$V$: criterion'},
    {name:'plain-unsafe',label:'Supplier <script>alert(1)</script>: literal',expected:'Supplier <script>alert(1)</script>: literal'},
    {name:'ordinary-collision',label:'Supplier criterion: $V$',fragment:`Supplier criterion: ${math}`,collision:'Supplier criterion',expected:'Supplier criterion: $V$'},
    {name:'prefix-collision',label:'Supplier criterion: $V$',fragment:`Supplier criterion: ${math}`,collision:'Supplier criterion: $W$',expected:'Supplier criterion: $V$'},
  ];
  for (const entry of cases) {
    const input = JSON.parse(readFileSync(path.join(FIXTURES,'dag_small.json'),'utf8'));
    const node = input.projection.nodes.find(row => row.kind === 'external_result');
    const putLabel = (target,label,fragment) => {
      target.label = label;
      const key = `${target.item_ref.collection}:${target.item_ref.id}:${target.item_ref.version}`;
      input.projection.records.find(row => `${row.ref.collection}:${row.ref.id}:${row.ref.version}` === key).body.label = label;
      input.display ||= {}; input.display.refs ||= {};
      if (fragment !== undefined) input.display.refs[key] = {...input.display.refs[key],label_html:fragment};
      else if (input.display.refs[key]) delete input.display.refs[key].label_html;
    };
    putLabel(node,entry.label,entry.fragment);
    if (entry.name === 'prepared') input.projection.summary.scope.target_refs = [{collection:node.item_ref.collection,id:node.item_ref.id}];
    if (entry.collision) {
      const other = input.projection.nodes.find(row => row.id !== node.id);
      if (entry.name === 'prefix-collision') {
        other.kind = 'external_result';
        input.projection.records.find(row => row.ref.id === other.item_ref.id).body.kind = 'external_result';
      }
      putLabel(other,entry.collision,entry.name === 'prefix-collision' ? `Supplier criterion: ${math}` : undefined);
    }
    const saved = JSON.stringify(input.projection), rendered = renderProjection(Buffer.from(JSON.stringify(input)));
    const scan = scanHtml(rendered.html), problems = [];
    const group = scan.elements.find(row => row.tag === 'g' && row.attrs['data-node-id'] === node.id);
    const box = group.children.find(row => row.tag === 'text' && row.attrs.class === 'proof-node-label');
    const link = scan.elements.find(row => row.tag === 'a' && row.attrs['data-reader-node'] === node.id);
    const linkHtml = rendered.html.slice(link.start,link.closeEnd);
    if (textOf(scan,box) !== entry.expected) problems.push(`SVG text was ${textOf(scan,box)}`);
    if (group.attrs['data-node-label'] !== entry.label || box.attrs['data-node-label'] !== entry.label
        || !group.attrs['aria-label'].startsWith(entry.label + '.') || !textOf(scan,group.children.find(row => row.tag === 'title')).startsWith(entry.label)) problems.push('canonical full identity lost');
    if (!linkHtml.includes('<math') && entry.fragment?.includes('<math')) problems.push('Results lost prepared math');
    if (entry.name === 'plain-unsafe' && (linkHtml.includes('<script>') || !linkHtml.includes('&lt;script&gt;'))) problems.push('Results treated plain text as HTML');
    if (JSON.stringify(input.projection) !== saved) problems.push('saved projection mutated');
    const reject = (element,body,label,diagnostic) => {
      const changed = rendered.html.slice(0,element.openEnd) + body + rendered.html.slice(element.closeStart);
      const receipt = representationReceipt(rendered.model,scanHtml(changed));
      if (receipt.status !== 'fail' || (diagnostic && !receipt.diagnostics.includes(diagnostic))) problems.push(`${label} mutation passed`);
    };
    if (entry.name === 'prepared') {
      const strong = link.children.find(row => row.tag === 'strong');
      reject(strong,'Wrong result','Results prose');
      reject(strong,rendered.html.slice(strong.openEnd,strong.closeStart).replace('<mi>V</mi>','<mi>W</mi>'),'Results formula');
      const other = scan.elements.find(row => row.tag === 'a' && row.attrs['data-reader-node'] && row.attrs['data-reader-node'] !== node.id);
      const destination = rendered.html.slice(link.start,link.openEnd)
        .replace(link.attrs.href,other.attrs.href).replace(link.attrs['data-reader-open'],other.attrs['data-reader-open']).replace(`data-reader-node="${node.id}"`,`data-reader-node="${other.attrs['data-reader-node']}"`);
      const redirected = rendered.html.slice(0,link.start) + destination + rendered.html.slice(link.openEnd);
      if (representationReceipt(rendered.model,scanHtml(redirected)).status !== 'fail') problems.push('Results valid-node redirect passed');
      const scope = scan.elements.find(row => row.attrs['data-proof-scope-target'] === `items:${node.item_ref.id}`);
      const scopeBody = rendered.html.slice(scope.openEnd,scope.closeStart);
      const changedScope = scopeBody.replace('<mi>V</mi>','<mn>V</mn>');
      if (changedScope === scopeBody) problems.push('scope MathML mutation target missing');
      else reject(scope,changedScope,'scope MathML structure',
        'the visible audit scope, exclusions or completion text differs from the saved summary');
      const usedBy = scan.elements.find(row => row.tag === 'details' && row.parent?.attrs['data-proof-detail'] === node.detail_key
        && row.children.some(child => child.tag === 'summary' && textOf(scan,child).startsWith('Used by')));
      const usedByLink = usedBy?.children.find(row => row.tag === 'ul')?.children[0]?.children.find(row => row.tag === 'a');
      if (!usedByLink) problems.push('Used by mutation target missing');
      else {
        const original = rendered.html.slice(usedBy.openEnd,usedBy.closeStart);
        const altered = original.replace(usedByLink.attrs.href,other.attrs.href)
          .replace(`data-jump-detail="${usedByLink.attrs['data-jump-detail']}"`,`data-jump-detail="${other.attrs['data-reader-open']}"`);
        if (altered === original) problems.push('Used by destination mutation was unchanged');
        else reject(usedBy,altered,'Used by valid destination',
          'outgoing relationship labels or destinations differ from the saved connections');
      }
    } else if (entry.label.includes(': ') && entry.expected === entry.label) {
      reject(box,entry.label.slice(0,entry.label.indexOf(': ')),'ineligible SVG abbreviation');
    }
    results.push({check:`labels:${entry.name}`,ok:!problems.length,problems});
  }
}

function checkScientificRecords(results) {
  const input = readerFixture();
  const application = input.projection.records.find(row => row.ref.id === 'app_reader');
  application.body.needed_form.form = 'synopsis';
  application.body.substitutions = [{symbol:'x',value:'0xdeadbeef',condition:'request_id is a mathematical symbol and x > 0'}];
  const check = input.projection.records.find(row => row.ref.collection === 'checks');
  check.body.reasoning = 'Under x > 0, the uniform bound follows; 0xdeadbeef is the chosen literal.';
  check.body.outcome = 'gap';
  check.body.request_id = 'internal_request_secret';
  const rendered = renderProjection(Buffer.from(JSON.stringify(input))), scan = scanHtml(rendered.html);
  const problems = [];
  const marked = scan.elements.find(row => row.attrs['data-scientific-ref'] === 'application_details:app_reader:1'
    && row.attrs['data-scientific-path'] === '["substitutions",0,"condition"]');
  if (!marked || textOf(scan,marked) !== application.body.substitutions[0].condition)
    problems.push('structured application condition was not preserved independently');
  const templates = scan.elements.filter(row => row.tag === 'template');
  const templateText = templates.map(row => textOf(scan,row)).join(' ');
  if (!templateText.includes(check.body.reasoning) || templateText.includes('internal_request_secret'))
    problems.push('scientific reasoning or administrative selection failed');
  if (!templateText.includes('Saved synopsis')) problems.push('the saved form was presented as an exact transcription');
  const search = decodeReaderSearchData(JSON.parse(scan.elements.find(row => row.attrs.id === 'proof-reader-search').text));
  if (!search.some(row => row.text.includes(application.body.substitutions[0].condition))
      || search.some(row => row.text.includes('internal_request_secret')))
    problems.push('search does not share scientific selection');
  if (marked) {
    const changed = rendered.html.slice(0,marked.openEnd) + 'Condition removed.' + rendered.html.slice(marked.closeStart);
    if (representationReceipt(rendered.model,scanHtml(changed)).status !== 'fail')
      problems.push('removing the consequential nested condition passed acceptance');
  }
  const assessment = scan.elements.find(row => row.attrs['data-scientific-ref'] === `${check.ref.collection}:${check.ref.id}:${check.ref.version}`
    && row.attrs['data-scientific-path'] === '["outcome"]');
  if (assessment) {
    const changed = rendered.html.slice(0,assessment.openEnd) + 'supported' + rendered.html.slice(assessment.closeStart);
    if (check.body.outcome !== 'supported' && representationReceipt(rendered.model,scanHtml(changed)).status !== 'fail')
      problems.push('altering the saved scientific outcome passed acceptance');
  }
  results.push({check:'reader:selected-evidence-search-and-tampering',ok:!problems.length,problems});
}

function checkFixtures(results, workdir) {
  for (const name of PASSING) {
    const output = path.join(workdir, name.replace(/\.json$/, '.html'));
    const run = runRenderer(path.join(FIXTURES, name), output);
    const receipt = run.stdout || {};
    const problems = [];
    if (run.status !== 0) problems.push(`exit ${run.status}: ${JSON.stringify(run.stderr)}`);
    if (!receipt.representation || receipt.representation.status !== 'pass') problems.push('representation check did not pass');
    if (!receipt.geometry || receipt.geometry.status === 'fail') problems.push('geometry check failed');
    if (run.status === 0) {
      const actual = sha256(readFileSync(output));
      if (actual !== receipt.artifact_sha256) problems.push('artifact hash does not match the written file');
    }
    results.push({ check: `render:${name}`, ok: problems.length === 0, problems, layout_mode: receipt.layout_mode,
      nodes: receipt.nodes, connections: receipt.connections });
  }
  for (const entry of FAILING) {
    const output = path.join(workdir, entry.file.replace(/\.json$/, '.html'));
    const run = runRenderer(path.join(FIXTURES, entry.file), output);
    const problems = [];
    if (run.status !== 1) problems.push(`expected exit 1, got ${run.status}`);
    if (!run.stderr || run.stderr.stage !== entry.stage) problems.push(`expected failure stage ${entry.stage}, got ${JSON.stringify(run.stderr && run.stderr.stage)}`);
    if (existsSync(output)) problems.push('a failed render left an output file behind');
    results.push({ check: `fail:${entry.file}`, ok: problems.length === 0, problems });
  }
  // The same cyclic dataset is drawable when it declares its actual layout
  // mode. The dag declaration above must still fail, rather than change mode.
  const cyclic = JSON.parse(readFileSync(path.join(FIXTURES, 'cycle_dag.json'), 'utf8'));
  cyclic.title = 'Cycle sample with every recorded direction';
  cyclic.projection.layout = { mode: 'cyclic', reasons: ['Every recorded arrow is retained.'] };
  const source = path.join(workdir, 'cyclic.json'), output = path.join(workdir, 'cyclic.html');
  writeFileSync(source, JSON.stringify(cyclic));
  const run = runRenderer(source, output), receipt = run.stdout || {};
  const problems = [];
  if (run.status !== 0) problems.push(`exit ${run.status}: ${JSON.stringify(run.stderr)}`);
  if (receipt.representation?.status !== 'pass') problems.push('representation check did not pass');
  if (receipt.geometry?.status !== 'pass') problems.push('geometry check did not pass');
  if (receipt.nodes !== cyclic.projection.nodes.length || receipt.connections !== cyclic.projection.connections.length)
    problems.push('cycle rendering changed the graph counts');
  results.push({ check: 'render:cyclic', ok: problems.length === 0, problems, layout_mode: receipt.layout_mode,
    nodes: receipt.nodes, connections: receipt.connections });
  // Dense return edges exercise distinct rails, both directions between each
  // pair, and routes that pass other ranks and rows without crossing boxes.
  const template = cyclic.projection.connections[0];
  cyclic.projection.connections = cyclic.projection.nodes.flatMap((from) => cyclic.projection.nodes
    .filter((to) => to.id !== from.id).map((to) => ({ ...template, id: `dense_${from.id}_${to.id}`, from: from.id, to: to.id })));
  writeFileSync(source, JSON.stringify(cyclic));
  const denseRun = runRenderer(source, output), denseReceipt = denseRun.stdout || {};
  results.push({ check: 'render:cyclic-dense', ok: denseRun.status === 0 && denseReceipt.geometry?.status === 'pass'
    && denseReceipt.representation?.status === 'pass' && denseReceipt.connections === cyclic.projection.connections.length,
  diagnostics: denseRun.stderr, nodes: denseReceipt.nodes, connections: denseReceipt.connections });
}

export function main() {
  const results = [];
  const workdir = mkdtempSync(path.join(tmpdir(), 'paper-core-selftest-'));
  try {
    checkHashes(results);
    checkFixtures(results, workdir);
    checkReader(results);
    checkReaderClutter(results);
    checkReportStates(results);
    checkPreparedLabels(results);
    checkScientificRecords(results);
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
  const ok = results.every((r) => r.ok);
  process.stdout.write(JSON.stringify({ ok, checks: results }, null, 1) + '\n');
  return ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
