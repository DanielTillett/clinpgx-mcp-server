import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'test', version: '1' });
before(async () => {
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ['--import', './fixtures/api.js', 'build/index.js'],
    }),
  );
  const { tools } = await client.listTools();
  assert.equal(tools.length, 1);
});
after(() => client.close());

async function call(method, args) {
  const result = await client.callTool({
    name: 'clinpgx_data',
    arguments: { method, ...args },
  });
  const text = result.content[0].text;
  if (result.isError) throw new Error(text);
  return JSON.parse(text);
}

const both = { gene: 'test', drug: 'example' };
test('looks up exact symbols, names and rsIDs concurrently within the rate limit', async () => {
  const results = await Promise.all([
    call('get_gene', { gene: ' test ' }),
    call('search_genes', { gene: 'Example gene' }),
    call('get_chemical', { drug: 'example' }),
    call('search_variants', { rsid: 'RS123' }),
  ]);
  assert.deepEqual(
    results.map((r) => r.total),
    [1, 1, 1, 1],
  );
  assert.deepEqual(
    results.map((r) => r.results[0].id),
    ['PA1', 'PA1', 'PA2', 'PA7'],
  );
});
test('matches both accessions before paginating guideline records', async () => {
  const first = await call('get_gene_drug_pairs', { ...both, limit: 1 });
  assert.match(first.total_basis, /before pagination/);
  assert.equal(first.total, 2);
  assert.equal(first.excluded_retired, 1);
  assert.equal(first.results[0].id, 'PA3');
  assert.equal(first.showing, 1);
  assert.equal(first.has_more, true);
  const rest = await call('get_gene_drug_pairs', { ...both, offset: 1 });
  assert.equal(rest.results[0].source, 'DPWG');
  assert.equal(rest.has_more, false);
});
test('filters guidelines by source, gene and drug', async () => {
  const r = await call('get_guidelines', { ...both, source: 'CPIC' });
  assert.equal(r.total, 1);
  assert.equal(r.excluded_retired, 1);
  assert.equal(r.results[0].id, 'PA3');
  assert.equal(
    r.results[0].literature[0].url,
    'https://example.org/publication',
  );
  assert.equal(
    r.results[0].record_url,
    'https://api.clinpgx.org/v1/data/guidelineAnnotation/PA3?view=base',
  );
});
test('uses the summary location and evidence fields, never free text', async () => {
  const r = await call('get_clinical_annotations', both);
  assert.equal(r.total, 1);
  assert.equal(r.results[0].levelOfEvidence.term, '2A');
  const byVariant = await call('get_clinical_annotations', { rsid: 'rs123' });
  assert.equal(byVariant.total, 1);
  assert.equal(
    byVariant.results[0].record_url,
    'https://api.clinpgx.org/v1/data/summaryAnnotation/41?view=base',
  );
  assert.equal(byVariant.results[0].location, 'rs123');
});
test('rejects partial chemical matches in label names', async () => {
  const r = await call('get_drug_labels', both);
  assert.equal(r.total, 1);
  assert.equal(r.excluded_retired, 1);
  assert.equal(r.results[0].source, 'EMA');
});
test('checks the CPIC page and keeps zero activity values', async () => {
  const args = { gene: 'TEST', limit: 2 };
  const first = await call('get_alleles', args);
  assert.equal(first.pharmgkb_id, 'PA1');
  assert.equal(first.source, 'CPIC');
  assert.equal(first.alleles[0].activityvalue, '0');
  assert.equal(first.total_basis, 'CPIC Content-Range');
  assert.equal(first.total, 3);
  assert.equal(first.has_more, true);
  const last = await call('get_alleles', { ...args, offset: 2 });
  assert.equal(last.showing, 1);
  assert.equal(last.has_more, false);
  const end = await call('get_alleles', { ...args, offset: 3 });
  assert.deepEqual(end.alleles, []);
  assert.equal(end.total, 3);
  await assert.rejects(
    call('get_alleles', { ...args, offset: 1 }),
    /Inconsistent/,
  );
});
test('never picks the first of multiple resolutions', async () => {
  await assert.rejects(call('get_alleles', { gene: 'AMBIG' }), /Ambiguous/);
});
test('distinguishes missing records, invalid data, endpoint errors and rate limits', async () => {
  assert.equal((await call('get_gene', { gene: 'MISSING' })).total, 0);
  await assert.rejects(
    call('get_gene_drug_pairs', { gene: 'MISSING' }),
    /Unresolved gene/,
  );
  await assert.rejects(
    call('get_drug_labels', { drug: 'unknown' }),
    /Unresolved drug/,
  );
  for (const [gene, pattern] of [
    ['BAD', /successful/],
    ['NULL', /Invalid/],
    ['BUSY', /429/],
    ['ERROR', /endpoint/],
  ])
    await assert.rejects(call('get_gene', { gene }), pattern);
});
test('validates method parameters before making requests', async () => {
  for (const [method, args] of [
    ['get_gene', {}],
    ['get_guidelines', { source: 'OTHER' }],
    ['get_gene_drug_pairs', {}],
    ['get_drug_labels', {}],
    ['get_clinical_annotations', {}],
    ['get_gene', { gene: 'a b' }],
    ['search_variants', { query: 'text' }],
    ['search_variants', { rsid: 'rs0' }],
    ['get_chemical', { drug: '  ' }],
    ['get_gene', { ...both }],
    ['get_alleles', { gene: 'TEST', offset: -1 }],
    ['get_gene', { gene: 'TEST', limit: 101 }],
    ['bad', {}],
  ])
    await assert.rejects(call(method, args), /must|Expected/);
});

test('preserves the case of approved mixed-case gene symbols across lookups', async () => {
  const gene = await call('get_gene', { gene: 'C1orf21' });
  assert.equal(gene.results[0].symbol, 'C1orf21');
  assert.equal(
    (await call('get_clinical_annotations', { gene: 'C1ORF21' })).total,
    0,
  );
});
