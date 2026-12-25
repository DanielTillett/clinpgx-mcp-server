import axios from 'axios';
import assert from 'node:assert/strict';

const gene = { id: 'PA1', symbol: 'TEST', name: 'Example gene' };
const drug = { id: 'PA2', name: 'example' };
const annotation = {
  id: 'PA3',
  name: 'Example annotation',
  literature: [
    { title: 'Example source', _sameAs: 'https://example.org/publication' },
  ],
  source: 'CPIC',
  relatedGenes: [gene],
  relatedChemicals: [drug],
};
const retired = {
  ...annotation,
  id: 'PA99',
  retirementReason: { term: 'Other' },
  recommendation: true,
};
const otherGene = { id: 'PA4', symbol: 'TEST2', name: 'Includes TEST' };
const otherDrug = { id: 'PA5', name: 'example derivative' };
let last = -Infinity;
axios.defaults.adapter = async (config) => {
  const { url, params } = config;
  const response = (data, status = 200, headers = {}) => ({
    data,
    status,
    headers,
    config,
  });
  const ok = (data) => response({ status: 'success', data });
  const fail = (message) =>
    response({ status: 'fail', data: { errors: [{ message }] } }, 404);
  if (url === 'https://api.cpicpgx.org/v1/allele') {
    assert.equal(config.headers.get('Prefer'), 'count=exact');
    assert.equal(params.genesymbol, 'eq.TEST');
    assert.equal(params.order, 'name.asc,id.asc');
    if (params.offset >= 3)
      return response({ code: 'PGRST103' }, 416, { 'content-range': '*/3' });
    const items = [1, 2, 3].map((id) => ({
      id,
      name: '*' + id,
      genesymbol: 'TEST',
      activityvalue: id === 1 ? '0' : null,
    }));
    if (params.offset === 1)
      return response(items, 200, { 'content-range': '0-2/3' });
    return response(
      items.slice(params.offset, params.offset + params.limit),
      206,
      { 'content-range': params.offset === 2 ? '2-2/3' : '0-1/3' },
    );
  }
  assert.equal(config.baseURL, 'https://api.clinpgx.org/v1/data/');
  const now = performance.now();
  assert.ok(now - last >= 490, 'ClinPGx requests started too close together');
  last = now;
  if (url === 'gene') {
    assert.equal(params.view, 'max');
    if (params.symbol === 'C1orf21')
      return ok([{ ...gene, symbol: 'C1orf21' }]);
    if (params.name === 'Example gene') return ok([gene]);
    if (params.symbol === 'TEST') return ok([gene, otherGene]);
    if (params.symbol === 'AMBIG')
      return ok([
        { ...gene, symbol: 'AMBIG' },
        { ...otherGene, symbol: 'AMBIG' },
      ]);
    if (params.symbol === 'BAD') return response('<html>Maintenance</html>');
    if (params.symbol === 'NULL') return ok(null);
    if (params.symbol === 'ERROR') return fail('HTTP 404 Not Found');
    if (params.symbol === 'MISSING')
      return fail('No results matching criteria.');
    if (params.symbol === 'BUSY')
      throw new axios.AxiosError('Busy', 'ERR_BAD_REQUEST', config, null, {
        status: 429,
      });
  }
  if (url === 'chemical' && params.name === 'unknown')
    return fail('No results matching criteria.');
  if (url === 'chemical' && params.name === 'example')
    return ok([drug, otherDrug]);
  if (url === 'variant/' && params.symbol === 'rs123')
    return ok([
      { id: 'PA7', symbol: 'rs123' },
      { id: 'PA8', symbol: 'rs1234' },
    ]);
  assert.equal(params.view, 'base');
  if (url === 'guidelineAnnotation') {
    if (params.source) assert.equal(params.source, 'cpic');
    if (params['relatedGenes.accessionId'])
      assert.equal(params['relatedGenes.accessionId'], 'PA1');
    if (params['relatedChemicals.accessionId'])
      assert.equal(params['relatedChemicals.accessionId'], 'PA2');
    return ok([
      retired,
      annotation,
      { ...annotation, id: 'PA6', source: 'DPWG' },
      { ...annotation, id: 'PA7', relatedGenes: [otherGene] },
      { ...annotation, id: 'PA8', relatedChemicals: [otherDrug] },
    ]);
  }
  if (url === 'summaryAnnotation') {
    if (params['location.genes.symbol'] === 'C1orf21') return ok([]);
    if (params['location.fingerprint'])
      assert.equal(params['location.fingerprint'], 'rs123');
    else assert.equal(params['location.genes.symbol'], 'TEST');
    const entry = {
      ...annotation,
      id: 41,
      accessionId: 'PA3',
      location: { genes: [gene], displayName: 'rs123' },
      levelOfEvidence: { term: '2A' },
    };
    return ok([
      entry,
      {
        ...entry,
        id: 42,
        name: 'TEST example',
        location: {
          genes: [otherGene],
          displayName: 'rs1234',
          linkedObjects: [],
        },
      },
    ]);
  }
  if (url === 'label') {
    assert.equal(params['relatedGenes.symbol'], 'TEST');
    assert.equal(params['relatedChemicals.accessionId'], 'PA2');
    return ok([
      { ...retired, source: 'EMA' },
      { ...annotation, source: 'EMA' },
      {
        ...annotation,
        id: 'PA6',
        name: 'TEST example',
        relatedChemicals: [otherDrug],
      },
    ]);
  }
  throw new Error('Unexpected request');
};
