# ClinPGx MCP server

Use Node.js 26 or later. Run `npm ci` and `npm test` to build and run the offline tests. Launch `node build/index.js` over stdio.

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
