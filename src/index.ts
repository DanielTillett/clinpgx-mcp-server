#!/usr/bin/env node

/**
 * ClinPGx (PharmGKB) MCP Server
 * Single-tool server providing access to pharmacogenomics data:
 * gene-drug interactions, clinical annotations, guidelines, alleles,
 * drug labels, and variant information.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import axios, { AxiosInstance, AxiosError } from 'axios';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function txt(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

function err(msg: string) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify({ error: msg }) }],
    isError: true as const,
  };
}

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------

const BASE_URL = 'https://api.pharmgkb.org/v1';

const api: AxiosInstance = axios.create({
  baseURL: BASE_URL,
  timeout: 30000,
  headers: {
    Accept: 'application/json',
    'User-Agent': 'ClinPGx-MCP-Server/1.0.0',
  },
});

// ---------------------------------------------------------------------------
// Method handlers
// ---------------------------------------------------------------------------

async function getGene(args: Record<string, unknown>) {
  const symbol = args.gene as string | undefined;
  if (!symbol) return err('gene is required');

  const res = await api.get('/data/gene', { params: { symbol } });
  const data = res.data.data;

  return txt({
    total: Array.isArray(data) ? data.length : 1,
    results: data,
  });
}

async function searchGenes(args: Record<string, unknown>) {
  const query = args.gene as string | undefined;
  if (!query) return err('gene is required (search query)');

  const limit = (args.limit as number) || 25;
  const res = await api.get('/data/gene', {
    params: { view: 'max', name: query },
  });
  const data = Array.isArray(res.data.data) ? res.data.data : [res.data.data];

  return txt({
    total: data.length,
    showing: Math.min(limit, data.length),
    results: data.slice(0, limit),
  });
}

async function getChemical(args: Record<string, unknown>) {
  const name = args.drug as string | undefined;
  if (!name) return err('drug is required');

  const res = await api.get('/data/chemical', { params: { name } });
  const data = res.data.data;

  return txt({
    total: Array.isArray(data) ? data.length : 1,
    results: data,
  });
}

async function getGeneDrugPairs(args: Record<string, unknown>) {
  const limit = (args.limit as number) || 25;
  const res = await api.get('/data/guideline', { params: { view: 'min' } });
  let data = Array.isArray(res.data.data) ? res.data.data : [res.data.data];

  // Filter by gene if provided
  const gene = args.gene as string | undefined;
  if (gene) {
    data = data.filter((d: any) =>
      d.genes?.some((g: any) =>
        g.symbol?.toLowerCase() === gene.toLowerCase() ||
        g.name?.toLowerCase().includes(gene.toLowerCase())
      )
    );
  }

  // Filter by drug if provided
  const drug = args.drug as string | undefined;
  if (drug) {
    data = data.filter((d: any) =>
      d.chemicals?.some((c: any) =>
        c.name?.toLowerCase().includes(drug.toLowerCase())
      )
    );
  }

  return txt({
    total: data.length,
    showing: Math.min(limit, data.length),
    results: data.slice(0, limit),
  });
}

async function getGuidelines(args: Record<string, unknown>) {
  const source = args.source as string | undefined;
  if (!source) return err('source is required ("CPIC" or "DPWG")');

  const limit = (args.limit as number) || 25;
  const res = await api.get('/data/guideline', {
    params: { source, view: 'min' },
  });
  let data = Array.isArray(res.data.data) ? res.data.data : [res.data.data];

  // Filter by gene if provided
  const gene = args.gene as string | undefined;
  if (gene) {
    data = data.filter((d: any) =>
      d.genes?.some((g: any) =>
        g.symbol?.toLowerCase() === gene.toLowerCase() ||
        g.name?.toLowerCase().includes(gene.toLowerCase())
      )
    );
  }

  // Filter by drug if provided
  const drug = args.drug as string | undefined;
  if (drug) {
    data = data.filter((d: any) =>
      d.chemicals?.some((c: any) =>
        c.name?.toLowerCase().includes(drug.toLowerCase())
      )
    );
  }

  return txt({
    total: data.length,
    showing: Math.min(limit, data.length),
    results: data.slice(0, limit),
  });
}

async function getAlleles(args: Record<string, unknown>) {
  const symbol = args.gene as string | undefined;
  if (!symbol) return err('gene is required');

  // Step 1: resolve gene symbol to PharmGKB ID
  const geneRes = await api.get('/data/gene', { params: { symbol } });
  const geneData = geneRes.data.data;
  const geneRecord = Array.isArray(geneData) ? geneData[0] : geneData;

  if (!geneRecord || !geneRecord.id) {
    return err(`Gene "${symbol}" not found in PharmGKB`);
  }

  const pharmgkbId = geneRecord.id;

  // Step 2: fetch alleles using PharmGKB ID
  const res = await api.get(`/data/gene/${pharmgkbId}/alleles`);
  const data = res.data.data;

  const limit = (args.limit as number) || 25;
  const alleles = Array.isArray(data) ? data : [data];

  return txt({
    gene: symbol,
    pharmgkb_id: pharmgkbId,
    total: alleles.length,
    showing: Math.min(limit, alleles.length),
    alleles: alleles.slice(0, limit),
  });
}

async function getClinicalAnnotations(args: Record<string, unknown>) {
  const limit = (args.limit as number) || 25;
  const res = await api.get('/data/clinicalAnnotation', {
    params: { view: 'min' },
  });
  let data = Array.isArray(res.data.data) ? res.data.data : [res.data.data];

  // Filter by gene if provided
  const gene = args.gene as string | undefined;
  if (gene) {
    data = data.filter((d: any) =>
      d.genes?.some((g: any) =>
        g.symbol?.toLowerCase() === gene.toLowerCase() ||
        g.name?.toLowerCase().includes(gene.toLowerCase())
      ) ||
      JSON.stringify(d).toLowerCase().includes(gene.toLowerCase())
    );
  }

  // Filter by drug if provided
  const drug = args.drug as string | undefined;
  if (drug) {
    data = data.filter((d: any) =>
      d.chemicals?.some((c: any) =>
        c.name?.toLowerCase().includes(drug.toLowerCase())
      ) ||
      JSON.stringify(d).toLowerCase().includes(drug.toLowerCase())
    );
  }

  return txt({
    total: data.length,
    showing: Math.min(limit, data.length),
    results: data.slice(0, limit),
  });
}

async function getDrugLabels(args: Record<string, unknown>) {
  const limit = (args.limit as number) || 25;
  const res = await api.get('/data/drugLabel', {
    params: { view: 'min' },
  });
  let data = Array.isArray(res.data.data) ? res.data.data : [res.data.data];

  // Filter by gene if provided
  const gene = args.gene as string | undefined;
  if (gene) {
    data = data.filter((d: any) =>
      d.genes?.some((g: any) =>
        g.symbol?.toLowerCase() === gene.toLowerCase() ||
        g.name?.toLowerCase().includes(gene.toLowerCase())
      ) ||
      JSON.stringify(d).toLowerCase().includes(gene.toLowerCase())
    );
  }

  // Filter by drug if provided
  const drug = args.drug as string | undefined;
  if (drug) {
    data = data.filter((d: any) =>
      d.chemicals?.some((c: any) =>
        c.name?.toLowerCase().includes(drug.toLowerCase())
      ) ||
      d.name?.toLowerCase().includes(drug.toLowerCase())
    );
  }

  return txt({
    total: data.length,
    showing: Math.min(limit, data.length),
    results: data.slice(0, limit),
  });
}

async function searchVariants(args: Record<string, unknown>) {
  const rsid = args.rsid as string | undefined;
  if (!rsid) return err('rsid is required (e.g., "rs4244285")');

  const res = await api.get('/data/variant', { params: { symbol: rsid } });
  const data = res.data.data;

  return txt({
    total: Array.isArray(data) ? data.length : 1,
    results: data,
  });
}

// ---------------------------------------------------------------------------
// Server setup
// ---------------------------------------------------------------------------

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
] as const;

const server = new Server(
  { name: 'clinpgx-server', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'clinpgx_data',
      description:
        'Query the ClinPGx / PharmGKB pharmacogenomics database for gene-drug interactions, clinical annotations, CPIC/DPWG guidelines, alleles, drug labels, and variant information. Choose a method and supply its parameters.',
      inputSchema: {
        type: 'object' as const,
        properties: {
          method: {
            type: 'string',
            enum: METHODS as unknown as string[],
            description: [
              'get_gene - Get gene info by symbol (e.g., CYP2D6) including pharmacogenomic annotations',
              'search_genes - Search genes by name/keyword',
              'get_chemical - Get drug/chemical info by name (e.g., warfarin)',
              'get_gene_drug_pairs - Get gene-drug pair guidelines, optionally filtered by gene or drug',
              'get_guidelines - Get CPIC or DPWG guidelines (source required)',
              'get_alleles - Get alleles for a gene (resolves symbol to PharmGKB ID automatically)',
              'get_clinical_annotations - Get clinical annotations, optionally filtered by gene or drug',
              'get_drug_labels - Get pharmacogenomic drug labels from FDA/EMA',
              'search_variants - Search variant by rsID (e.g., rs4244285)',
            ].join('\n'),
          },
          gene: {
            type: 'string',
            description:
              'Gene symbol (e.g., CYP2D6, CYP2C19, VKORC1). Used by get_gene, search_genes, get_alleles, and as filter for guidelines/annotations/labels.',
          },
          drug: {
            type: 'string',
            description:
              'Drug name (e.g., warfarin, codeine, tamoxifen). Used by get_chemical and as filter for guidelines/annotations/labels.',
          },
          rsid: {
            type: 'string',
            description: 'Variant rsID (e.g., rs4244285). Used by search_variants.',
          },
          source: {
            type: 'string',
            enum: ['CPIC', 'DPWG'],
            description: 'Guideline source for get_guidelines: "CPIC" or "DPWG".',
          },
          limit: {
            type: 'integer',
            description: 'Max results to return (default: 25).',
          },
        },
        required: ['method'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (request.params.name !== 'clinpgx_data') {
    return err(`Unknown tool: ${request.params.name}`);
  }

  const args = (request.params.arguments ?? {}) as Record<string, unknown>;
  const method = args.method as string;

  try {
    switch (method) {
      case 'get_gene':
        return await getGene(args);
      case 'search_genes':
        return await searchGenes(args);
      case 'get_chemical':
        return await getChemical(args);
      case 'get_gene_drug_pairs':
        return await getGeneDrugPairs(args);
      case 'get_guidelines':
        return await getGuidelines(args);
      case 'get_alleles':
        return await getAlleles(args);
      case 'get_clinical_annotations':
        return await getClinicalAnnotations(args);
      case 'get_drug_labels':
        return await getDrugLabels(args);
      case 'search_variants':
        return await searchVariants(args);
      default:
        return err(`Unknown method: ${method}. Valid: ${METHODS.join(', ')}`);
    }
  } catch (e: unknown) {
    const axErr = e as AxiosError;
    if (axErr.response) {
      return err(`PharmGKB API ${axErr.response.status}: ${axErr.response.statusText}`);
    }
    return err(e instanceof Error ? e.message : String(e));
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('ClinPGx MCP Server running on stdio');
}

main().catch((e) => {
  console.error('Server error:', e);
  process.exit(1);
});
