# Changelog

## 1.0.0 (2026-12)

Complete rewrite. Version 0.1.0 was an earlier node for a different API and is not compatible.

- One **OpenData Best** node with five operations: Search Sources, Describe Source, Collect Rows, Get Job Results and Get Account Usage.
- **OpenData Best API** credential (`odk_` key, Bearer header) with a built-in free test request.
- Search Sources, Describe Source and Get Account Usage use the free REST catalog and account routes (`/v1/sources`, `/v1/sources/{site}`, `/v1/account/usage`); the credential test is the same free usage request.
- Usable as an AI Agent tool.
- Collect Rows: dropdowns for source and endpoint, JSON arguments, Max Rows 1–20, a configurable wait, and one item per row or a single job item.
- Clear errors for an invalid key (401), a low wallet balance (402, with the top-up link) and source failures (5xx, with the billing rule).
- No runtime dependencies. Published from GitHub Actions with npm provenance.
