// Serialized into the standalone reader. Build the paper copy only when printing.
export function buildScientificPrint(doc, viewer) {
  const report = doc.createElement('main');
  report.setAttribute('id','proof-print-report');
  const printedStatements = new Set();
  function add(parent, tag, text) {
    const child = doc.createElement(tag);
    if (text) child.textContent = text;
    parent.appendChild(child);
    return child;
  }

  // Walk only scientific fragments. Do not clone or hydrate whole evidence inventories.
  function copy(source, parent) {
    if (!source) return;
    if (source.nodeType === 3 || source.nodeType === 4) {
      parent.appendChild(source.cloneNode());
      return;
    }
    if (source.nodeType !== 1 || source.matches('script,style,template,[hidden],details,input,button:not([data-proof-focus]),.proof-reader-finding-control,.proof-back')) return;
    if (source.matches('[data-reader-field="statement"],[data-reader-field="statement.text"]')) printedStatements.add(source.getAttribute('data-reader-ref'));
    const element = source.matches('a,button') ? doc.createElement('span') : source.cloneNode(false);
    for (const name of element.getAttributeNames()) {
      if (/^(?:data-|aria-(?:controls|labelledby|describedby|expanded|pressed)|on)/i.test(name)
          || ['id','tabindex','role','href','title'].includes(name)) element.removeAttribute(name);
    }
    for (const child of source.childNodes) copy(child, element);
    parent.appendChild(element);
  }

  const opening = doc.querySelector('.proof-reader-before');
  const audit = !!doc.querySelector('.proof-audit');
  add(report, 'p', audit ? 'Proof Check' : 'Proof Graphify');
  add(report, 'h1', doc.querySelector('h1')?.textContent || doc.title);
  if (audit) {
    copy(doc.querySelector('.proof-report-state'), report);
    const targets = doc.querySelector('[data-proof-scope-targets]');
    const exclusions = doc.querySelector('[data-proof-scope-exclusions]');
    if (targets || exclusions) {
      const scope = add(report, 'section');
      add(scope, 'h2', 'Audit scope');
      copy(doc.querySelector('[data-proof-fact="scope_explanation"]'), scope);
      if (targets) add(scope, 'p', 'Requested targets: ' + targets.textContent.trim());
      if (exclusions) {
        add(scope, 'h3', 'Exclusions');
        for (const part of exclusions.children) copy(part, scope);
      }
      copy(doc.querySelector('[data-proof-overview-scope]'), scope);
    }
    const limits = doc.querySelectorAll('[data-proof-source-limit]');
    if (limits.length) {
      const list = add(report, 'section');
      add(list, 'h2', 'Scope and source limitations');
      for (const entry of limits) copy(entry, list);
    }
  } else if (opening) {
    for (const field of opening.querySelectorAll('.proof-caption, .proof-scope-lead, .proof-scope > p, .proof-empty-connections, .proof-render-warnings:not(details), .proof-cycles > p, .proof-trace-note, .proof-reader > .proof-hint')) copy(field, report);
  }
  const figure = viewer?.scientificFigure?.create({print:true});
  if (figure) report.appendChild(figure);

  const findingNumbers = new Map();
  for (const entry of doc.querySelectorAll('[data-proof-finding]')) {
    if (entry.closest('[data-proof-finding-history]')) continue;
    const card = entry.querySelector('.proof-issue-card');
    if (!card) continue;
    if (!findingNumbers.size) add(report, 'h2', 'Current findings');
    const id = entry.getAttribute('data-proof-finding');
    const number = findingNumbers.size + 1;
    findingNumbers.set(id, number);
    const section = add(report, 'section');
    section.setAttribute('data-print-finding', id);
    add(section, 'h3', 'Finding ' + number);
    copy(card, section);
    const locators = card.querySelector('details .proof-reader-sources');
    if (locators) add(section, 'p', 'Source: ' + locators.textContent.trim());
  }

  add(report, 'h2', 'Results');
  const items = doc.querySelectorAll(audit ? '[data-proof-owner-node]' : '[data-proof-index-item]');
  for (const item of items) {
    const card = add(report, 'article');
    card.setAttribute('data-print-result', item.getAttribute(audit ? 'data-proof-owner-node' : 'data-proof-index-item'));
    if (audit) {
      // The contextual reader contains the exact target, assessment and proof idea;
      // older frozen reports can instead carry a single saved synopsis.
      const ownerHeading = item.querySelector(':scope > .proof-detail-heading');
      copy(ownerHeading, card);
      const overview = item.querySelector('[data-reader-overview]');
      if (!overview) {
        copy(item.querySelector('.proof-assessment'), card);
        continue;
      }
      for (const part of overview.children) {
        if (part.matches('.proof-reader-findings')) continue;
        if (part.matches('.proof-reader-dependencies')) {
          copy(part.querySelector(':scope > h4'), card);
          for (const input of part.querySelectorAll('.proof-reader-premise h6,.proof-reader-application')) {
            if (input.matches('h6') && input.closest('.proof-reader-application')) continue;
            if (input.matches('h6')) {
              copy(input, card);
              for (const statement of input.parentElement.querySelectorAll(':scope > [data-reader-field]')) copy(statement, card);
            }
            else {
              const block = add(card, 'section');
              for (const child of input.children) {
                if (child.matches('h6,.proof-reader-label,[data-reader-field],.proof-application-status,[data-reader-support],[data-proof-local-qualification]')) copy(child, block);
                else if (child.matches('details')) {
                  const required = child.querySelectorAll(':scope > [data-reader-field^="needed_form"]');
                  if (required.length) {
                    add(block, 'p', 'Required form and conditions');
                    for (const field of required) copy(field, block);
                  }
                }
              }
            }
          }
        } else copy(part, card);
      }
      const related = new Set();
      for (const issue of item.querySelectorAll('[data-issue-ref]')) {
        const number = findingNumbers.get(issue.getAttribute('data-issue-ref'));
        if (number) related.add(number);
      }
      if (related.size) add(card, 'p', 'See findings ' + [...related].join(', ') + '.');
    } else {
      copy(item.querySelector('.proof-detail-heading'), card);
      for (const part of item.querySelectorAll(':scope > .proof-reading-section, :scope > [data-reader-search-key] > .proof-reading-section')) copy(part, card);
    }
  }

  // Some explicitly requested targets are parts of a result or sit outside the
  // map. Use only the exact frozen record addressed by the scope link.
  if (audit) {
    let appendix;
    let records;
    for (const row of doc.querySelectorAll('[data-proof-scope-target]')) {
      const pin = row.querySelector('[data-jump-record]')?.getAttribute('data-jump-record');
      if (!pin || printedStatements.has(pin)) continue;
      if (!records) records = new Map(Array.from(doc.querySelectorAll('#proof-record-templates > template'), t => [t.getAttribute('data-record-template'), t.content]));
      const stored = records.get(pin);
      const statement = stored?.querySelector('[data-scientific-path=\'["statement","text"]\'],[data-scientific-path=\'["statement"]\']');
      if (!statement) continue;
      if (!appendix) {
        appendix = add(report, 'section');
        add(appendix, 'h2', 'Statements of additional audit targets');
        add(appendix, 'p', 'These are the claims selected for examination. Their wording alone does not establish support.');
      }
      printedStatements.add(pin);
      const entry = add(appendix, 'article');
      entry.setAttribute('data-print-scope-target', pin);
      add(entry, 'h3', row.textContent.trim());
      copy(statement, entry);
    }
  }

  // Collect only opened passage leaves in a visible reader, preserving provenance.
  const passages = new Set();
  for (const leaf of doc.querySelectorAll('details[data-proof-passage][open], .proof-passages > details[open]')) {
    if (leaf.parentElement.closest('details:not([open]), [hidden]')) continue;
    const article = leaf.closest('[data-reader-article]');
    if (article && !article.classList.contains('is-active') && !doc.documentElement.classList.contains('show-all-details')) continue;
    const excerpt = leaf.querySelector('.proof-excerpt');
    if (!excerpt) continue;
    const location = leaf.querySelector('.proof-source')?.textContent || leaf.querySelector('summary')?.textContent || '';
    const id = leaf.getAttribute('data-proof-passage') || leaf.getAttribute('data-print-source') || JSON.stringify([location, excerpt.textContent]);
    if (passages.has(id)) continue;
    if (!passages.size) add(report, 'h2', 'Selected source excerpts');
    passages.add(id);
    const block = add(report, 'section');
    block.setAttribute('data-print-passage', id);
    add(block, 'h3', location);
    for (const warning of leaf.querySelectorAll('.proof-hint,.proof-reader-notice')) copy(warning, block);
    copy(excerpt, block);
  }
  return report;
}
