# Proof Graphify

[![Version v3.5.6](https://img.shields.io/badge/version-v3.5.6-6366f1)](SKILL.md)

**Explore a paper's main results, important prerequisites, and connections in the style of [Archify](https://github.com/tt-a1i/archify).**

The skill selects the results that explain the paper's central contributions, records faithful summaries, proof ideas, and sourced connections in a local SQLite database, and generates an interactive HTML graph. Expanded cards distinguish statements from the reasoning that connects their prerequisites. Follow the argument and inspect source passages without reconstructing individual proof steps. The selected scope is visible; unselected declarations do not require exhaustive bookkeeping.

The records remain reusable: [revise the overview](references/revisions.md) as the manuscript changes. A new proofcheck audit starts independently from the manuscript in its own folder and database. Source comparison checks the overview against the paper; it does not certify proof validity. Existing detailed databases retain their content and history through the [compatibility and maintenance guidance](references/audit-database.md).

[![Proof map of Green’s argument for Theorem 1.1](https://raw.githubusercontent.com/rqzhu-aide/proof-graphify/main/examples/landau-siegel/overview.png)](https://github.com/rqzhu-aide/proof-graphify/tree/main/examples/landau-siegel)

Download the [interactive Landau–Siegel graph](https://github.com/rqzhu-aide/proof-graphify/blob/main/examples/landau-siegel/overview.html) to explore Theorem 1.1 and its prerequisites in [Ben Green’s paper](https://hexagonmath.org/2610.00311v1).

## Use

Install this `proof-graphify/` directory as `proof-graphify` in your user-wide skill directory, then ask:

```text
Use proof-graphify to map this paper's main results and the important prerequisites that explain them, including relevant appendix results.
```

Requires shared Python 3.12+, Node.js, and `latex2mathml`; PDF input also uses `pypdf`. No separate Archify installation is needed. See [SKILL.md](SKILL.md) for the workflow.

## Output

```text
proof-graphify-<paper-name>/
  overview.html
  data/paper-records.sqlite
```

**Share the HTML alone. Keep the database for future revisions.** See the [database guide](references/database.md) for focused initialization, editing, and export, and [SKILL.md](SKILL.md) for the current skill version.

Version 3.5.6 bundles paper core 3.5.6. When a source-qualified search finds a proof passage belonging to the result, the reader can open its card from the search results.

Version 3.5.2 bundles paper core 3.3.23. When a theorem statement and its proof give materially different formulas or conditions, the overview preserves the printed claim and identifies what the proof uses.

Version 3.5.1 makes clicks select the closest visible dependency arrow and supports theorem searches qualified by supplement. The authoring guidance clarifies how to describe scaling and limiting variance.

Version 3.5.0 puts the statement, proof idea, and prerequisites together in each result card. New overviews use the paper's notation for mathematical claims and decisive proof steps. This release bundles paper core 3.3.22.

Version 3.4.19 bundles paper core 3.3.22. Search distinguishes main and supplementary results that share a number and opens their recorded aliases.

Version 3.4.18 bundles paper core 3.3.21. Named search results open at their headings, and statements and connections have distinct controls. Search recognizes saved supplementary result names.

Version 3.4.17 bundles paper core 3.3.20, improves named-result search and math operators, and removes exact repeated comparison prose from the initial card view while retaining full connection evidence. No source comparison or review work is added.

Version 3.4.16 refreshes the shared bundle alongside Proof Check. Graphify retains its existing authoring, source-comparison and delivery workflow; the paper core version remains 3.3.18.

Version 3.4.15 bundles paper core 3.3.18 and generates factual delivery messages from saved scope, comparison status, material limits and final artifact paths. It adds no source comparison or review step.

Version 3.4.14 bundles paper core 3.3.17, including Proof Check's correction-reconciliation guidance. Graphify's overview workflow and rendering are unchanged; no authoring or review step is added.

Version 3.4.13 bundles paper core 3.3.16 and renders tightly spaced products after ordinary closing parentheses without falling back to raw LaTeX. Original mathematical text and unsupported-expression diagnostics are preserved. No authoring or review work is added.

Version 3.4.12 keeps report checks headless and isolated by default, requires explicit requests for desktop interaction, and reuses existing render evidence when browser access is unavailable. It adds no scientific review or check stage; paper core remains 3.3.15.

Version 3.4.11 retains paper core version 3.3.15 and clarifies mathematical text and JSON writing with a multiline example. The selective workflow and source-comparison effort remain unchanged.

Version 3.4.10 bundles paper core 3.3.15 and keeps final delivery to saved scope, counts, labels and limitations. Scientific explanations remain in the HTML; no source comparison or review pass is added.

Version 3.4.9 retains paper core 3.3.14 and clarifies formula structure and inherited setup with concrete examples in the existing source comparison. No comparison or review pass is added.

Version 3.4.8 bundles paper core 3.3.14 with shared math-display improvements and clearer JSON file-writing guidance. It adds no source comparison or review pass.

Version 3.4.7 bundles paper core 3.3.13 and fixes integral-spacing and explicitly sized floor-bracket display while preserving the original mathematical expressions. It adds no source comparison or review pass.

Version 3.4.6 bundles paper core 3.3.12 and renders bounded triple-bar norm spacing while preserving the original mathematical expression. It adds no source comparison or review pass.

Version 3.4.5 bundles paper core 3.3.11, places source prerequisites immediately before their earliest consumers, and fixes bounded mathematical-spacing display. The selected source-comparison workflow is unchanged; no reading or review pass is added.

Version 3.4.4 bundles paper core 3.3.10 and includes existing source-comparison and browser-inspection status in the delivery brief. The shared recovery and summary fixes add no source-reading or review pass.

Version 3.4.3 bundles paper core 3.3.9, including the shared recovery and audit-summary fixes. Graphify retains its selected source overview workflow without additional comparison or review work.

Version 3.4.2 records the evidence basis for source comparisons, distinguishes completed comparisons with unresolved limits, and supplies delivery facts from saved data. It bundles paper core 3.3.8 and retains the selected scope without adding a review pass.

Version 3.4.1 bundles paper core 3.3.7 with targeted Proof Check support fixes. Graphify retains its selective source-comparison workflow and presentation behavior; no comparison or review pass is added.

Version 3.4.0 aligns the skill release with Proof Check while retaining paper core 3.3.6 and the existing selective source-comparison workflow. No source-comparison or review pass is added.

Version 3.3.7 bundles paper core 3.3.6, including the shared review-handoff guidance update. Graphify retains its existing selected scope and source-comparison workflow. No source-comparison or review pass is added.

Version 3.3.6 bundles paper core 3.3.5, fixes bounded multiline math conversion, and reduces repeated source excerpts in the HTML search payload while preserving search results and navigation. It clarifies handling of appendices and supplements already inside the supplied PDF within the existing selected scope. No source-comparison or review pass is added.

Version 3.3.5 bundles paper core 3.3.4, including the shared reader layout correction. The source-comparison scope is unchanged.

Version 3.3.4 retains paper core 3.3.3, removes duplicated formula text from search previews, and clarifies how to report conflicting source formulations and unreadable mathematical notation within the existing source comparison.

Version 3.3.2 bundles paper core 3.3.2 and presents compact prerequisites with exact-connection links and searchable Used by details. Saved proof ideas remain optional. The reader reuses existing records and adds no source-comparison pass or review work.

Version 3.3.1 bundles paper core 3.3.1, corrects sized norm bars, and prioritizes exact result labels and aliases in search. These renderer changes add no source-comparison or review work.

Version 3.3.0 bundles paper core 3.3.0 and the latest shared reader fixes for navigation, graph framing and mathematical display. Graphify retains its selective source-comparison workflow. The shared core also displays recorded Proof Check hypotheses without adding scientific review work.

Version 3.2.9 bundles paper core 3.2.8, which corrects audit-edit recovery guidance and clarifies returned response fields. Graphify retains its existing selective source-comparison workflow and adds no proof-review stage.

Version 3.2.6 updated the shared reader to Archify 3.0.1, corrected theme exports, direct detail links and shared-owner assessments, and reused search and route preparation. That release bundled paper core 3.2.6. These presentation changes add no scientific review passes or routine checks. The source-comparison, receipt-recovery, source-capture and mathematical-display corrections from previous releases are retained. Both independently installable skills are maintained in the [same repository](https://github.com/rqzhu-aide/proof-graphify/blob/main/README.md). Graphify keeps its selected source overview workflow; it does not verify proofs. Existing overviews retain their identities and source history, and native conversion remains an explicit backed-up maintenance operation. The [architecture notes](https://github.com/rqzhu-aide/proof-graphify/blob/main/architecture/proof-graphify/README.md) describe the common implementation and separate workflow depth.

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
