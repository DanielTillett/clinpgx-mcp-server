# ClinPGx MCP server

Find gene, chemical, guideline and annotation records from ClinPGx.

Allele lookups also send the public gene symbol to CPIC. Check the source and evidence level of each annotation.

## Connect a client

Use Node.js 26 or later. Run these commands in the repository directory.

```sh
npm ci
npm test
```

Replace `/absolute/path/to` with the directory that contains your checkout. Add this entry to your client’s Model Context Protocol (MCP) configuration. The client starts the server over standard input and output.

```json
{
  "mcpServers": {
    "clinpgx": {
      "command": "node",
      "args": [
        "/absolute/path/to/clinpgx-mcp-server/build/index.js"
      ]
    }
  }
}
```

## Try a request

Select `clinpgx_data` in your MCP client. Pass this JSON as the tool arguments.

```json
{
  "method": "get_gene",
  "gene": "CYP2D6"
}
```

## Use with BioClaw

Set `CLINPGX_MCP_SERVER_PATH` in BioClaw’s `.env` to the absolute path of this checkout. Run `npm run test:pharmacogenomics` from BioClaw to check the [whole suite](https://github.com/DanielTillett/bioclaw/blob/main/docs/servers.md). Prepare the other servers in the suite first.

## Operation reference

The server exposes 1 tool and 9 operations.

### `clinpgx_data`

Pass one of these values in `method`. Use `tools/list` to check the input schema. Each row shows the other fields in one example request. A dash means the example used only `method`.

| Method | Example fields |
| --- | --- |
| `get_gene` | `gene` |
| `search_genes` | `gene`, `limit` |
| `get_chemical` | `drug` |
| `get_gene_drug_pairs` | `drug`, `gene` |
| `get_guidelines` | `gene`, `source` |
| `get_alleles` | `gene`, `limit` |
| `get_clinical_annotations` | `rsid`, `limit` |
| `get_drug_labels` | `drug`, `gene` |
| `search_variants` | `rsid` |

## Parameters

Use `clinpgx_data` with a `method` from the table. Each method also accepts `limit` (1–100, default 25) and `offset` (zero-based, default 0). Additional arguments are rejected.

| Method | Parameters | Result |
| --- | --- | --- |
| `get_gene` | `gene` | Gene record by symbol |
| `search_genes` | `gene` | Exact symbol or full gene name |
| `get_chemical` | `drug` | Chemical record by exact name |
| `get_gene_drug_pairs` | At least one of `gene` and `drug` | Guideline annotations matching all filters across sources |
| `get_guidelines` | `source` (CPIC or DPWG), optional `gene` and `drug` | Guideline annotation metadata for one source |
| `get_alleles` | `gene` | CPIC allele records for a ClinPGx gene |
| `get_clinical_annotations` | At least one of `gene`, `drug` or `rsid` | Summary annotation metadata and evidence level |
| `get_drug_labels` | At least one of `gene` and `drug` | Label annotations with source and testing metadata |
| `search_variants` | `rsid` | Variant reference record by dbSNP identifier |

## Reading results

Responses contain `total`, `showing`, `offset`, `has_more` and `results` (`alleles` for `get_alleles`). Advance the offset by `showing` while `has_more` is true. Use the exact ClinPGx name including case for full gene names and mixed-case chemicals. Filters are combined and checked against structured fields. A multi-gene guideline counts as one annotation. Its contents do not imply that every combination of the listed genes and chemicals has a recommendation.

Annotation methods exclude records marked retired before counting or paging. `excluded_retired` counts matching retired records separately. An unresolved gene or drug filter returns an error. A valid filter can return zero active annotations. Follow `record_url` to the ClinPGx API record and `literature` for source documents when available.

This server now uses the [ClinPGx API](https://api.clinpgx.org/swagger/) for reference data and annotations. The [CPIC API](https://api.cpicpgx.org/) supplies the allele table after gene resolution. That call sends the public gene symbol to CPIC. CPIC coverage varies by gene. Missing records and null activity values do not establish normal function. An unknown gene for the two-stage allele lookup returns an error.

Use the original guideline or regulatory document for clinical interpretation. The tool provides record metadata and does not infer patient-specific doses. Send public identifiers only. Follow the [ClinPGx data usage policy](https://www.clinpgx.org/page/dataUsagePolicy). Each server process spaces ClinPGx requests to respect its [two-request-per-second limit](https://api.clinpgx.org/). Independent processes do not share that queue.
