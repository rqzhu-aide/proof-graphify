// Test the actual emitted palette probe with a lightweight CSS cascade.
// Browser acceptance checks SVG styling, marker references and PNG decoding.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { adaptScientificReaderTemplate, SCIENTIFIC_READER_CSS } from './scientific_reader.mjs';
import { scanHtml } from './html_scan.mjs';

const adapted = adaptScientificReaderTemplate(readFileSync(new URL('./assets/archify/template.html', import.meta.url), 'utf8'));
const start = adapted.indexOf('function setTheme(clone, rules) {');
const end = adapted.indexOf('\n  function figureText(', start);
assert(start >= 0 && end > start, 'Locate the figure palette probe in the emitted browser code.');
const setTheme = adapted.slice(start, end).trim();
const tokens = ['--state-red', '--state-orange', '--state-yellow', '--kind-theorem'];
const expected = { dark: ['#f87171', '#fb923c', '#fde047', '#e879f9'], light: ['#b91c1c', '#9a3412', '#854d0e', '#a21caf'] };

function rules(css, media = '') {
  const output = [];
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (let cursor = 0; cursor < css.length;) {
    const open = css.indexOf('{', cursor);
    if (open < 0) break;
    let close = open + 1, depth = 1;
    while (depth && close < css.length) {
      if (css[close] === '{') depth++;
      if (css[close] === '}') depth--;
      close++;
    }
    assert.equal(depth, 0, 'CSS block boundaries must be complete.');
    const selector = css.slice(cursor, open).trim(), body = css.slice(open + 1, close - 1);
    if (selector.startsWith('@media')) {
      if (selector === '@media (prefers-color-scheme: light)') output.push(...rules(body, 'light'));
    } else if (!selector.startsWith('@')) {
      const declarations = [...body.matchAll(/(--[\w-]+)\s*:\s*([^;{}]*)(?:;|$)/g)].map(([, name, value]) => [name, value.trim()]);
      if (declarations.length) output.push({ selectorText: selector, declarations, media,
        type: 1, cssText: `${selector} { ${declarations.map(([name, value]) => `${name}: ${value};`).join(' ')} }` });
    }
    cursor = close;
  }
  return output;
}
const sourceRules = rules(scanHtml(adapted).elements.filter(element => element.tag === 'style').map(element => element.text).join('\n') + '\n' + SCIENTIFIC_READER_CSS);

function element(tag, attrs = {}, parent = null) {
  return { tag, attrs: { ...attrs }, parent, style: {}, children: [],
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return this.attrs[name] ?? null; },
    removeAttribute(name) { delete this.attrs[name]; },
    insertBefore(child) { this.children.push(child); },
  };
}

function matches(node, selector) {
  selector = selector.trim();
  const parts = selector.split(/\s+/);
  if (parts.length > 1) {
    if (!matches(node, parts.pop())) return false;
    for (let parent = node.parent; parent; parent = parent.parent) if (matches(parent, parts.join(' '))) return true;
    return false;
  }
  let rejected = false;
  selector = selector.replace(/:not\(([^()]*)\)/g, (_, excluded) => { rejected ||= matches(node, excluded); return ''; });
  if (rejected) return false;
  if (selector.includes(':root')) {
    if (node.parent) return false;
    selector = selector.replaceAll(':root', '');
  }
  selector = selector.replace(/\[([\w-]+)(?:=["']?([^\]"']+)["']?)?\]/g, (_, name, value) => {
    rejected ||= value === undefined ? node.getAttribute(name) === null : node.getAttribute(name) !== value;
    return '';
  });
  selector = selector.replace(/\.([\w-]+)/g, (_, name) => { rejected ||= !(node.attrs.class || '').split(/\s+/).includes(name); return ''; });
  return !rejected && (!selector || selector === '*' || selector === node.tag);
}
function specificity(selector) {
  // :not contributes its argument's specificity, without an extra pseudo-class.
  selector = selector.replace(/:not\(([^()]*)\)/g, '$1');
  const classes = (selector.match(/\.[\w-]+|\[[^\]]+\]|:root/g) || []).length;
  const types = selector.replace(/\.[\w-]+|\[[^\]]+\]|:root/g, '').trim().split(/\s+/).filter(part => /^[a-z]+$/i.test(part)).length;
  return classes * 100 + types;
}
function cascade(node, stylesheet, preference) {
  const values = node.parent ? cascade(node.parent, stylesheet, preference) : {};
  const winners = {};
  for (const rule of stylesheet) {
    if (rule.media && rule.media !== preference) continue;
    for (const selector of rule.selectorText.split(',')) {
      if (!matches(node, selector)) continue;
      const weight = specificity(selector);
      for (const [name, value] of rule.declarations) if (!winners[name] || weight >= winners[name].weight) winners[name] = { weight, value };
    }
  }
  for (const [name, winner] of Object.entries(winners)) values[name] = winner.value;
  return values;
}

function palette(parentTheme, figureTheme) {
  const root = element('html', { 'data-theme': parentTheme, 'data-preset': 'classic' });
  const body = element('body', {}, root);
  const live = element('svg', { class: 'proof-svg proof-audit' }, body);
  const clone = element('svg', { class: 'proof-svg proof-audit proof-static-figure', 'data-theme': figureTheme });
  const picked = new Map();
  clone.style.setProperty = (name, value) => picked.set(name, value);
  let appended, removed;
  body.append = probe => { appended = probe; probe.parent = body; };
  const context = vm.createContext({ live, document: { body },
    svgElement: (tag, attrs) => {
      const probe = element(tag, attrs);
      probe.remove = () => { removed = probe; probe.parent = null; };
      return probe;
    },
    getComputedStyle: node => ({ getPropertyValue: name => cascade(node, sourceRules, parentTheme)[name] || '' }),
  });
  vm.runInContext('(' + setTheme + ')', context)(clone, tokens.join(' '));
  assert.equal(appended, removed, 'The figure palette probe must leave the live page intact.');
  return tokens.map(token => picked.get(token));
}
for (const theme of ['dark', 'light']) {
  test('Full figure retains Proof Check severity and kinds under the ' + theme + ' viewer theme', () => {
    assert.deepEqual(palette(theme, theme), expected[theme]);
  });
}
test('The print figure keeps a light scientific palette in a dark reader', () => {
  assert.deepEqual(palette('dark', 'light'), expected.light);
});
