import { posix as path } from 'node:path';

function sourcePath(file) {
  if (typeof file !== 'string' || !file || /^[a-z][a-z0-9+.-]*:\/\//i.test(file)) return null;
  return path.normalize(file.replaceAll('\\', '/'));
}

const declarationKinds = 'theorem|lemma|proposition|corollary|assumption|definition|claim|conjecture|example|specification|condition|algorithm|remark';
const declarationNumber = '(?:(?:[a-z]\\.?)?\\d+(?:\\.\\d+)*[a-z]?|[ivxlcdm]+|[a-z])';
const declarationLabel = new RegExp(`^(${declarationKinds}|thm\\.?)\\s+(${declarationNumber})(?=$|[\\s.,(])`, 'iu');
const otherDeclaration = new RegExp(`\\b(?:${declarationKinds}|thm)s?\\.?\\s+\\(?${declarationNumber}\\b`, 'iu');
const citationNote = /\b(?:see|cf|compare|cit(?:ed?|ing|ation)|refer(?:ence[ds]?|red|ring)|mention(?:ed|s|ing)?|quot(?:ed?|ing)|not\s+reproduced)\b/iu;
const equationNumber = '\\(\\d+(?:\\.\\d+)*[a-z]?\\)';
const equationNote = new RegExp(`^,\\s*(?:eqs?\\.?|equations?)\\s+${equationNumber}`
  + `(?:\\s*(?:[-\\u2013\\u2014]|,\\s*(?:and\\s+)?|\\band\\b)\\s*${equationNumber})*`
  + '(?:,?\\s+and\\s+(?:its\\s+)?proof)?\\.?$', 'iu');
const proofNote = /^,?\s*and\s+(?:its\s+)?proof\.?$/iu;
const considerationsNote = /^and\s+(?:[\p{L}-]+\s+)*considerations(?:\s*\([\p{L}-]+(?:\s+[\p{L}-]+)*\))?\.?$/iu;
const unboundLetterIdentifier = /\b(?:[ivxlcdm]+|[a-z])\b/iu;
const wholeNumberedResult = /^(?:(?<source>main|supplement(?:ary)?)\s+)?(?<kind>theorem|lemma|proposition|corollary)\s+\d+(?:\.\d+)*[a-z]?$/iu;

function localStatementName(locatorLabel, source, kind) {
  if (typeof locatorLabel !== 'string') return null;
  let label = locatorLabel.trim().replace(/\s+/gu, ' ');
  const explicitSource = /^(main|supp(?:l(?:ement(?:ary)?)?)?)\.?(?:\s*[:,·]\s*|\s+)/iu.exec(label);
  if (explicitSource) {
    if ((explicitSource[1].toLowerCase() === 'main' ? 'main' : 'supplement') !== source) return null;
    label = label.slice(explicitSource[0].length);
  }
  label = label.replace(/^(?:pdf\s+)?p(?:age)?\.?\s*\d+\s*[:,·]\s*/iu, '');
  const location = /^(?:(appendix|section)\s+|§\s*)([a-z](?:\.\d+)*|\d+(?:\.\d+)*)(?:\s*[:,·]\s*|\s+)/iu.exec(label);
  if (location) label = label.slice(location[0].length);
  const declaration = declarationLabel.exec(label);
  if (!declaration) return null;
  const localKind = declaration[1].toLowerCase().startsWith('thm') ? 'theorem' : declaration[1].toLowerCase();
  if (localKind !== kind) return null;
  let tail = label.slice(declaration[0].length).trim();
  const part = /^\(([a-z]|[ivxlcdm]+|\d+)\)/iu.exec(tail);
  if (part) tail = tail.slice(part[0].length).trim();
  // A declaration can stand alone or be expressly called a statement or reprint.
  // Permit adjacent locator notes only after that marker, with no second declaration.
  const statementNote = /^(?:statement|restatement|reprint(?:ed)?)(?=$|[\s.,])/iu.exec(tail);
  if (statementNote) {
    tail = tail.slice(statementNote[0].length).trim();
    const neutralNote = considerationsNote.test(tail) && !unboundLetterIdentifier.test(tail);
    if (!otherDeclaration.test(tail) && !citationNote.test(tail)
      && (equationNote.test(tail) || proofNote.test(tail) || neutralNote)) tail = '';
  }
  if (tail && tail !== '.') return null;
  // The saved search grammar recognizes lettered locations, including sections written with §.
  const section = location && /^[a-z]/iu.test(location[2])
    ? `${location[1]?.toLowerCase() === 'appendix' ? 'Appendix' : 'Section'} ${location[2]} ` : '';
  const prefix = source === 'main' ? 'Main' : 'Supplement';
  return `${prefix} ${section}${localKind[0].toUpperCase()}${localKind.slice(1)} ${declaration[2]}${part?.[0] || ''}`;
}

// Infer roles from distinct files with the same directory and manuscript name.
// Mixed statements must resolve wholly to the two members of one pair.
export function statementSearchHints(filePaths) {
  const groups = new Map(), files = new Set(), bindings = new Map();
  for (const file of filePaths) {
    const full = sourcePath(file);
    if (!full || files.has(full)) continue;
    files.add(full);
    const extension = path.extname(full).toLowerCase();
    if (!['.pdf', '.tex', '.txt', '.md'].includes(extension)) continue;
    const stem = path.basename(full).slice(0, -extension.length).toLowerCase();
    const markers = [...stem.matchAll(/(?<!\p{L})(main|supp(?:l(?:ement(?:ary)?)?)?)(?!\p{L})/gu)];
    if (markers.length > 1) continue;
    const marker = markers[0];
    const name = marker
      ? [stem.slice(0, marker.index).replace(/[-_. ]+$/u, ''),
        stem.slice(marker.index + marker[0].length).replace(/^[-_. ]+/u, '')].filter(Boolean).join('-')
      : stem;
    const key = JSON.stringify([path.dirname(full), name]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({file:full, supplement:!!marker && marker[0] !== 'main'});
  }
  for (const pair of groups.values()) {
    if (pair.length !== 2 || pair[0].supplement === pair[1].supplement) continue;
    for (const {file, supplement} of pair) bindings.set(file, {pair, source: supplement ? 'supplement' : 'main'});
  }

  return (passages, kind, {allowMixed = true, itemLabel, ownedProofPaths = []} = {}) => {
    const paths = passages.map(passage => sourcePath(passage.path));
    const distinctPaths = [...new Set(paths)];
    const [first, second] = distinctPaths.map(file => bindings.get(file));
    if (distinctPaths.length === 1) {
      const hint = {statementSource: first?.source ?? null};
      if (!first || !ownedProofPaths.length || typeof itemLabel !== 'string') return hint;
      const numbered = wholeNumberedResult.exec(itemLabel.trim());
      if (!numbered || numbered.groups.kind.toLowerCase() !== kind) return hint;
      const qualified = numbered.groups.source?.toLowerCase();
      if (qualified && (qualified === 'main' ? 'main' : 'supplement') !== first.source) return hint;
      const proofFile = first.pair.find(({file}) => file !== distinctPaths[0]);
      if (ownedProofPaths.some(file => sourcePath(file) === proofFile.file)) {
        hint.relatedProofSource = proofFile.supplement ? 'supplement' : 'main';
      }
      return hint;
    }
    if (!allowMixed || distinctPaths.length !== 2 || !first || first.pair !== second?.pair) {
      return {statementSource: null};
    }
    const names = passages.map((passage, index) => localStatementName(passage.label, bindings.get(paths[index]).source, kind));
    return {statementSource: null, mixedStatementNames: [...new Set(names.filter(Boolean))]};
  };
}

// The path-only lookup is also used by saved-report analysis tools.
export function statementSourceLookup(filePaths) {
  const hint = statementSearchHints(filePaths);
  return paths => hint(paths.map(path => ({path})), null, {allowMixed: false}).statementSource;
}
