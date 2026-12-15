# CX as Code Export Builder

**Live app:** [https://cxascode.github.io/exportbuilder/](https://cxascode.github.io/exportbuilder/)

Create exports without hand-maintaining dependency wiring.

Export Builder is a small React app built on **Genesys Spark** (`gux-*` components) that produces `genesyscloud_tf_export` blocks for CX as Code pipelines. It seeds `include_filter_resources`, suggests `replace_with_datasource` patterns from the Genesys Cloud dependency tree, and sets the cxascode-friendly defaults (`enable_dependency_resolution`, HCL export, and related settings). You tailor the rest — named regex filters, org-specific replace patterns, and anything beyond the starter.

## Why Export Builder?

Writing a correct `genesyscloud_tf_export` block by hand means juggling three things at once:

- Which resource types to **include** as export seeds
- Which related types should become **data sources** instead of managed resources
- Which provider settings the cxascode pipeline expects

Export Builder handles the boilerplate so you can focus on the org-specific parts.

## Modes

### Catalog

Pick resource types from the live Genesys Cloud dependency catalog (with a bundled fallback for offline use). Export Builder:

- Seeds `include_filter_resources` with the resource types you select
- Derives first-level dependencies and suggests `replace_with_datasource` entries as `type::.*` for those dependencies
- Sets `use_legacy_architect_flow_exporter` to `false` for export mode and `true` for exportstate mode (matching [CX as Code Explorer](https://cxascode.github.io/) templates)
- Sets `export_omit_unresolved_refs` to `true` when the selected provider catalog version is **1.84.0** or newer (omitted for older versions in the dropdown)

Catalog mode also tracks which types are assigned across exports so you do not double-assign the same resource type. Non-exportable types are hidden from the catalog picker; deprecated types remain selectable and show an amber badge.

### Paste

Paste whole resource types, one per line. Export Builder normalizes each line to a bare type for `include_filter_resources` and builds replace suggestions from first-level dependencies. Paste mode is for when you already know the include list and do not need the catalog picker.

## Example output

```hcl
resource "genesyscloud_tf_export" "tf_export" {
  directory                          = "./genesyscloud"
  enable_dependency_resolution       = true
  export_format                      = "hcl"
  export_omit_unresolved_refs        = true
  exclude_attributes                 = []
  include_state_file                 = false
  include_filter_resources           = [
    "genesyscloud_queue",
    "genesyscloud_routing_queue"
  ]
  log_permission_errors              = true
  replace_with_datasource            = [
    "genesyscloud_division::.*",
    "genesyscloud_user::.*"
  ]
  split_files_by_resource            = true
  use_legacy_architect_flow_exporter = false
}
```

Copy the generated block from the app, drop it into your cxascode repo, and adjust from there.

### Generated role (least privilege)

Under **Generated export**, **Generated role** builds scoped `genesyscloud_auth_role` Terraform and Stagehand CSV files for the **selected export**:

- **Managed** resource types (your `include_filter_resources` seeds) get the provider’s full permission set for that type.
- **First-level dependencies** (the same types suggested for `replace_with_datasource`) get **view/search** only.

Mapping comes from the CX as Code site’s `resource-permissions-json` for the provider version you selected, including `overrides.json` additions. Download `.tf` / `.csv` or copy to clipboard; import CSVs with [Stagehand](https://cxascode.github.io/stagehand).

## Workspace files

Export and import `exportbuilder-workspace.json` to save exports, switch between catalog versions, and share work with others before committing Terraform.

## Run locally

```bash
npm install
npm run dev
```

Open the URL Vite prints (typically `http://localhost:5173`).

## Build

```bash
npm run build
npm run preview
```

`npm run build` syncs `src/data/resources.json` and `src/data/hiddenResourceTypes.js` from cxascode.github.io before compiling. Run `npm run verify-public-data` to check the live public JSON contract without building.

### Public data contract

Export Builder reads versioned JSON published by [cxascode.github.io](https://cxascode.github.io/):

| Endpoint | Purpose |
|----------|---------|
| `dependency-tree-merged-json/{latest\|version}.json` | Resource catalog and dependencies |
| `resource-classification/{latest\|version}.json` | Deprecated, non-exportable, and cannot-be-destroyed types |
| `overrides.json` → `hiddenResourceTypes` | Meta export types hidden from the picker |

Classification fetch failures degrade gracefully — the catalog still loads, but non-exportable filtering may be omitted until the next successful fetch.

## Deploy with GitHub Pages

This repo includes `.github/workflows/pages.yml`.

1. Push to GitHub.
2. Go to **Settings → Pages**.
3. Set **Build and deployment → Source** to **GitHub Actions**.
4. Push to `main`, or run the workflow manually from **Actions**.

### Base path

For a project site at `https://<org>.github.io/<repo>/`, the workflow derives the Vite base path from `GITHUB_REPOSITORY`.

For a custom domain or root deployment:

```bash
VITE_BASE_PATH=/
```

## Related tools

- **Splitter** — models OrgSync split jobs (CSV excludes, multiple export templates)
- **Export Builder** — models cxascode pipeline exports (TF export block only, dependency-aware include/replace)

## License

No open-source license is granted for this repository.

The source is publicly visible for reference and personal use only. Commercial redistribution, resale, and distribution of modified versions are not permitted without written permission.
