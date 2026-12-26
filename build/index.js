#!/usr/bin/env node
import { calls, callSignal } from './call-scope.js';
import { setTimeout as delayForSlot } from 'node:timers/promises';
/**
 * ClinPGx (PharmGKB) MCP Server
 * Single-tool server providing access to pharmacogenomics data:
 * gene-drug interactions, clinical annotations, guidelines, alleles,
 * drug labels, and variant information.
 */
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, } from '@modelcontextprotocol/sdk/types.js';
import axios from 'axios';
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function txt(data) {
    return {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    };
}
function err(msg) {
    return {
        content: [{ type: 'text', text: JSON.stringify({ error: msg }) }],
        isError: true,
    };
}
const METHODS = [
    'get_gene',
    'search_genes',
    'get_chemical',
    'get_gene_drug_pairs',
    'get_guidelines',
    'get_alleles',
    'get_clinical_annotations',
    'get_drug_labels',
    'search_variants',
];
const api = axios.create({
    baseURL: 'https://api.clinpgx.org/v1/data/',
    timeout: 30000,
    headers: {
        Accept: 'application/json',
        'User-Agent': 'ClinPGx-MCP-Server/1.0.0',
    },
});
// ClinPGx permits two requests per second across all concurrent tool calls.
let slot = Promise.resolve();
let lastStart = -Infinity;
async function pace() {
    const signal = callSignal();
    const ready = slot.then(async () => {
        signal?.throwIfAborted();
        let remaining;
        while ((remaining = lastStart + 510 - performance.now()) > 0)
            await delayForSlot(Math.ceil(remaining), undefined, { signal });
        signal?.throwIfAborted();
        lastStart = performance.now();
    });
    slot = ready.catch(() => { });
    await ready;
}
function isRow(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function rows(value, context) {
    if (!Array.isArray(value) || !value.every(isRow))
        throw new Error(`Invalid ${context} response`);
    return value;
}
function string(value) {
    if (typeof value !== 'string' || !value.trim())
        throw new Error('Missing or invalid ClinPGx field');
    return value.trim();
}
function matches(value, target) {
    return string(value).toLowerCase() === target.toLowerCase();
}
async function lookup(resource, params, view = 'base') {
    await pace();
    const res = await api.get(resource, {
        signal: callSignal(),
        params: { view, ...params },
        validateStatus: (status) => status === 200 || status === 404,
    });
    const body = res.data;
    if (res.status === 404) {
        if (body?.status === 'fail' &&
            body.data?.errors?.length === 1 &&
            body.data.errors[0]?.message === 'No results matching criteria.')
            return [];
        throw new Error(`ClinPGx endpoint unavailable: ${resource} (HTTP 404)`);
    }
    if (body?.status !== 'success')
        throw new Error(`ClinPGx ${resource} did not return a successful response`);
    const data = rows(body.data, `ClinPGx ${resource}`);
    if (data.some((item) => !((typeof item.id === 'string' && item.id.trim()) ||
        Number.isSafeInteger(item.id))))
        throw new Error(`Invalid ClinPGx ${resource} identifier`);
    return data;
}
async function genes(query, byName = false) {
    if (!byName || !/\s/.test(query)) {
        // ClinPGx matches symbols case-sensitively. Some approved symbols include lower-case letters.
        const upper = query.toUpperCase();
        const preferred = upper.replace(/^(C(?:\d+|X|Y))ORF(?=\d)/, '$1orf');
        const candidates = /[a-z]/.test(query) && /[A-Z]/.test(query)
            ? [query, preferred]
            : [preferred, query];
        for (const symbol of new Set(candidates)) {
            const data = await lookup('gene', { symbol }, 'max');
            const exact = data.filter((r) => matches(r.symbol, symbol));
            if (exact.length)
                return exact;
        }
        if (!byName)
            return [];
    }
    return (await lookup('gene', { name: query }, 'max')).filter((r) => matches(r.name, query));
}
async function chemicals(drug) {
    // Chemical names on the API are case-sensitive, including mixed-case names.
    for (const name of new Set([drug, drug.toLowerCase()])) {
        const result = (await lookup('chemical', { name })).filter((r) => matches(r.name, drug));
        if (result.length)
            return result;
    }
    return [];
}
function uniqueId(data, kind) {
    if (data.length !== 1)
        throw new Error(`Ambiguous ClinPGx ${kind}`);
    const id = string(data[0].id);
    if (!/^PA\d+$/.test(id))
        throw new Error(`Invalid ClinPGx ${kind} accession`);
    return id;
}
function page(data, args) {
    const offset = args.offset ?? 0;
    const results = data.slice(offset, offset + (args.limit ?? 25));
    return {
        total_basis: 'Matching ClinPGx records after filtering, before pagination',
        excluded_retired: 0,
        total: data.length,
        offset,
        showing: results.length,
        has_more: offset + results.length < data.length,
        results,
    };
}
async function alleles(args) {
    const hits = await genes(args.gene);
    if (!hits.length)
        throw new Error(`Gene ${args.gene} not found in ClinPGx`);
    const pharmgkb_id = uniqueId(hits, 'gene');
    const gene = string(hits[0].symbol);
    const offset = args.offset ?? 0;
    const limit = args.limit ?? 25;
    // The ClinPGx gene endpoint has no allele collection. Use CPIC's own table.
    const res = await axios.get('https://api.cpicpgx.org/v1/allele', {
        signal: callSignal(),
        params: {
            genesymbol: `eq.${gene}`,
            select: 'id,genesymbol,name,functionalstatus,clinicalfunctionalstatus,activityvalue,clinicalfunctionalsubstrate,version',
            order: 'name.asc,id.asc',
            limit,
            offset,
        },
        headers: { Accept: 'application/json', Prefer: 'count=exact' },
        timeout: 30000,
        validateStatus: (s) => s === 200 || s === 206 || s === 416,
    });
    const range = String(res.headers['content-range'] ?? '').match(/^(?:(\d+)-(\d+)|\*)\/(\d+)$/);
    if (!range)
        throw new Error('Missing CPIC allele count');
    const total = Number(range[3]);
    if (res.status === 416 && (res.data?.code !== 'PGRST103' || offset < total))
        throw new Error('Unexpected CPIC range error');
    const items = res.status === 416 ? [] : rows(res.data, 'CPIC allele');
    if (!Number.isSafeInteger(total) ||
        items.length !== Math.min(limit, Math.max(total - offset, 0)) ||
        (items.length
            ? Number(range[1]) !== offset ||
                Number(range[2]) !== offset + items.length - 1
            : range[1] !== undefined) ||
        items.some((r) => r.genesymbol !== gene ||
            typeof r.name !== 'string' ||
            !r.name.trim() ||
            !Number.isSafeInteger(r.id)))
        throw new Error('Inconsistent CPIC allele page');
    return {
        gene,
        pharmgkb_id,
        total_basis: 'CPIC Content-Range',
        source: 'CPIC',
        total,
        offset,
        showing: items.length,
        has_more: offset + items.length < total,
        alleles: items,
    };
}
async function annotations(args) {
    const summary = args.method === 'get_clinical_annotations';
    const label = args.method === 'get_drug_labels';
    const guideline = !summary && !label;
    const gene = args.gene;
    const params = {};
    if (args.source)
        params.source = args.source.toLowerCase();
    if (args.rsid)
        params['location.fingerprint'] = args.rsid.toLowerCase();
    if (gene) {
        const hits = await genes(gene);
        if (!hits.length)
            throw new Error('Unresolved gene filter. Check the ClinPGx symbol.');
        const id = uniqueId(hits, 'gene');
        if (guideline)
            params['relatedGenes.accessionId'] = id;
        else
            params[summary ? 'location.genes.symbol' : 'relatedGenes.symbol'] =
                string(hits[0].symbol);
    }
    if (args.drug) {
        const hits = await chemicals(args.drug);
        if (!hits.length)
            throw new Error('Unresolved drug filter. Check the exact ClinPGx chemical name.');
        params['relatedChemicals.accessionId'] = uniqueId(hits, 'chemical');
    }
    const resource = summary
        ? 'summaryAnnotation'
        : label
            ? 'label'
            : 'guidelineAnnotation';
    const data = await lookup(resource, params);
    const results = [];
    let excludedRetired = 0;
    for (const item of data) {
        if (args.source && !matches(item.source, args.source))
            continue;
        const location = isRow(item.location) ? item.location : undefined;
        const relatedGenes = rows(summary ? location?.genes : item.relatedGenes, 'related genes');
        const relatedChemicals = rows(item.relatedChemicals, 'related chemicals');
        if (gene &&
            !relatedGenes.some((g) => matches(g.symbol, gene) &&
                (!guideline || g.id === params['relatedGenes.accessionId'])))
            continue;
        if (args.drug &&
            !relatedChemicals.some((c) => c.id === params['relatedChemicals.accessionId'] &&
                matches(c.name, args.drug)))
            continue;
        if (args.rsid &&
            !matches(location?.displayName, args.rsid) &&
            !rows(location?.linkedObjects, 'variant links').some((v) => v.objCls === 'Variant' && matches(v.symbol, args.rsid)))
            continue;
        // Retired records can still carry positive recommendation flags.
        if (item.retirementReason != null || item.retired === true) {
            excludedRetired++;
            continue;
        }
        const base = {
            id: item.id,
            record_url: `https://api.clinpgx.org/v1/data/${resource}/${encodeURIComponent(String(item.id))}?view=base`,
            name: item.name,
            relatedGenes,
            relatedChemicals,
        };
        if (summary) {
            results.push({
                ...base,
                accessionId: item.accessionId,
                location: location?.displayName,
                levelOfEvidence: item.levelOfEvidence,
                types: item.types,
                relatedChemicalsLogic: item.relatedChemicalsLogic,
            });
        }
        else {
            results.push({
                ...base,
                source: string(item.source),
                literature: rows(item.literature ?? [], 'literature').map((entry) => ({
                    title: entry.title,
                    url: entry._sameAs ?? entry.fullTextUrl ?? null,
                })),
                dosingInformation: item.dosingInformation,
                ...(label
                    ? { testing: item.testing, biomarkerStatus: item.biomarkerStatus }
                    : { recommendation: item.recommendation }),
            });
        }
    }
    return { ...page(results, args), excluded_retired: excludedRetired };
}
async function run(args) {
    switch (args.method) {
        case 'get_gene':
        case 'search_genes':
            return page(await genes(args.gene, args.method === 'search_genes'), args);
        case 'get_chemical':
            return page(await chemicals(args.drug), args);
        case 'get_alleles':
            return alleles(args);
        case 'search_variants': {
            const symbol = args.rsid.toLowerCase();
            const data = await lookup('variant/', { symbol }, 'max');
            return page(data.filter((r) => matches(r.symbol, symbol)), args);
        }
        default:
            return annotations(args);
    }
}
const filters = ['gene', 'drug'];
const required = {
    get_gene: ['gene'],
    search_genes: ['gene'],
    get_chemical: ['drug'],
    get_alleles: ['gene'],
    get_guidelines: ['source'],
    get_gene_drug_pairs: [],
    get_drug_labels: [],
    get_clinical_annotations: [],
    search_variants: ['rsid'],
};
const methodRules = METHODS.map((method) => {
    const keys = required[method];
    const alternatives = method === 'get_clinical_annotations' ? [...filters, 'rsid'] : filters;
    const allowed = ['method', ...keys, 'limit', 'offset'];
    if (!keys.length || method === 'get_guidelines')
        allowed.push(...alternatives);
    return {
        if: { required: ['method'], properties: { method: { const: method } } },
        then: {
            required: ['method', ...keys],
            additionalProperties: false,
            properties: Object.fromEntries(allowed.map((k) => [k, {}])),
            ...(!keys.length
                ? { anyOf: alternatives.map((key) => ({ required: [key] })) }
                : {}),
        },
    };
});
const inputSchema = {
    type: 'object',
    required: ['method'],
    additionalProperties: false,
    properties: {
        method: { type: 'string', enum: [...METHODS] },
        gene: {
            type: 'string',
            pattern: '\\S',
            maxLength: 200,
            description: 'Gene symbol. search_genes also accepts an exact full name.',
        },
        drug: {
            type: 'string',
            pattern: '\\S',
            maxLength: 240,
            description: 'Exact ClinPGx chemical name',
        },
        source: { type: 'string', enum: ['CPIC', 'DPWG'] },
        rsid: { type: 'string', pattern: '^[rR][sS][1-9][0-9]*$', maxLength: 32 },
        limit: {
            type: 'integer',
            minimum: 1,
            maximum: 100,
            description: 'Page size, default 25',
        },
        offset: {
            type: 'integer',
            minimum: 0,
            maximum: 2147483647,
            description: 'Zero-based offset, default 0',
        },
    },
};
const validate = new AjvJsonSchemaValidator().getValidator({
    ...inputSchema,
    allOf: methodRules,
});
const server = new Server({ name: 'clinpgx-server', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
        {
            name: 'clinpgx_data',
            inputSchema,
            _meta: { methodRules },
            description: 'Query public ClinPGx annotations, not patient-specific guidance. get_gene, search_genes and get_alleles (CPIC allele table) require gene. get_chemical requires drug. search_variants requires rsid. get_guidelines needs source with optional gene and drug. get_gene_drug_pairs and get_drug_labels need gene or drug. get_clinical_annotations needs gene, drug or rsid. Filters combine. Results are reference records.',
        },
    ],
}));
server.setRequestHandler(CallToolRequestSchema, async (request, extra) => calls.run(extra.signal, async () => {
    if (request.params.name !== 'clinpgx_data')
        return err('Unknown tool');
    const args = Object.fromEntries(Object.entries(request.params.arguments ?? {}).map(([k, v]) => [
        k,
        typeof v === 'string' ? v.trim() : v,
    ]));
    const result = validate(args);
    if (!result.valid)
        return err(result.errorMessage);
    if (args.gene &&
        args.method !== 'search_genes' &&
        !/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(String(args.gene)))
        return err('Expected a gene symbol');
    try {
        return txt(await run(args));
    }
    catch (e) {
        if (axios.isAxiosError(e)) {
            const service = e.config?.url?.startsWith('https://api.cpicpgx.org/')
                ? 'CPIC'
                : 'ClinPGx';
            const status = e.response?.status;
            if (status === 429)
                return err(`${service} rate limit reached (HTTP 429). Retry later.`);
            return err(`${service} request failed (${status ? 'HTTP ' + status : (e.code ?? 'network error')})`);
        }
        return err(e instanceof Error ? e.message : 'Invalid response');
    }
}));
await server.connect(new StdioServerTransport());
