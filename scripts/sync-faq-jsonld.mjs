#!/usr/bin/env node
// Generates the structured data that has to match the visible text of a page, so the two cannot drift.
// No dependencies, Node 18+.
//
//   node scripts/sync-faq-jsonld.mjs                 write the generated JSON-LD into the page
//   node scripts/sync-faq-jsonld.mjs --check         exit 1 if the page is out of date (read-only)
//   node scripts/sync-faq-jsonld.mjs path/to/page.html   use another page (default: the Inner West page)
//
// What it reads (the visible HTML is the single source of truth):
//   - the FAQ between <!-- faq:start --> and <!-- faq:end -->: each <h3> is a question and the
//     <p> after it is the answer
//   - every <span class="area">Suburb</span> in the page (the "Areas we cover" sentence)
//
// What it writes:
//   - <script type="application/ld+json" id="schema-faq">   a FAQPage with the same questions and answers
//   - areaServed on the ProfessionalService inside <script ... id="schema-main">  (the suburbs, then "Sydney")
//
// Answer text is the visible text with tags removed and whitespace collapsed, so links inside an
// answer (phone, email) become plain text in the schema.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const check = args.includes('--check');
const fileArg = args.find((a) => !a.startsWith('--')) ?? 'shopify-expert-sydney-inner-west.html';
const file = resolve(ROOT, fileArg);
const PAGE_URL = 'https://kliks.com.au/' + fileArg.replace(/^.*\//, '').replace(/\.html$/, '');

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&apos;': "'", '&nbsp;': ' ' };
const decode = (s) => s.replace(/&(?:amp|lt|gt|quot|#39|#x27|apos|nbsp);/g, (m) => ENTITIES[m]);
const text = (html) => decode(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
const fail = (msg) => { console.error('error: ' + msg); process.exit(1); };

const html = readFileSync(file, 'utf8');

// ---- FAQ -----------------------------------------------------------------
const region = html.match(/<!-- faq:start -->([\s\S]*?)<!-- faq:end -->/);
if (!region) fail('could not find the <!-- faq:start --> ... <!-- faq:end --> block');
const faq = [...region[1].matchAll(/<h3>([\s\S]*?)<\/h3>\s*<p>([\s\S]*?)<\/p>/g)].map((m) => ({ q: text(m[1]), a: text(m[2]) }));
const h3Count = (region[1].match(/<h3>/g) || []).length;
if (!faq.length) fail('no questions found in the FAQ block');
if (faq.length !== h3Count) fail(`found ${h3Count} <h3> questions but only ${faq.length} had a single <p> answer straight after`);

// ---- Areas ---------------------------------------------------------------
const areas = [...html.matchAll(/<span class="area">([\s\S]*?)<\/span>/g)].map((m) => text(m[1]));
if (!areas.length) fail('no <span class="area"> suburbs found');

// ---- Build the blocks ----------------------------------------------------
const faqSchema = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  '@id': PAGE_URL + '#faq',
  url: PAGE_URL,
  mainEntity: faq.map(({ q, a }) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
};
const json = (obj, pad) => JSON.stringify(obj, null, 2).replace(/<\//g, '<\\/').split('\n').map((l, i) => (i ? pad + l : l)).join('\n');

function replaceScript(src, id, mutate) {
  const re = new RegExp(`(<script type="application/ld\\+json" id="${id}">\\n\\s*)([\\s\\S]*?)(\\n\\s*</script>)`);
  const m = src.match(re);
  if (!m) fail(`could not find <script type="application/ld+json" id="${id}">`);
  const next = mutate(m[2]);
  return src.replace(re, (_, open, _body, close) => open + next + close);
}

let out = html;
out = replaceScript(out, 'schema-faq', () => json(faqSchema, '  '));
out = replaceScript(out, 'schema-main', (body) => {
  const data = JSON.parse(body);
  const node = data['@graph']?.find((n) => n['@type'] === 'ProfessionalService');
  if (!node) fail('no ProfessionalService node in schema-main');
  node.areaServed = [...areas, 'Sydney'];
  return json(data, '  ');
});

if (check) {
  if (out !== html) { console.error(`${fileArg} structured data is out of date. Run: node scripts/sync-faq-jsonld.mjs`); process.exit(1); }
  console.log(`${fileArg} structured data is in sync (${faq.length} FAQ items, ${areas.length} suburbs + Sydney)`);
} else {
  if (out !== html) writeFileSync(file, out);
  console.log(`${out !== html ? 'updated' : 'already up to date'}: ${fileArg} (${faq.length} FAQ items, ${areas.length} suburbs + Sydney)`);
}
