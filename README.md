# n8n-nodes-opendata-best

An [n8n](https://n8n.io/) community node for [OpenData Best](https://shop.opendata.best), a structured public web data API. Find a data source in the catalog, see which fields it takes, then collect rows into your workflow or give the node to an AI Agent as a tool.

The live list of sources is at https://ai.opendata.best/packs, or use the Search Sources operation.

[Installation](#installation) · [Credentials](#credentials) · [Operations](#operations) · [Billing](#billing) · [Example](#example) · [Compatibility](#compatibility)

## Installation

Follow the [community node installation guide](https://docs.n8n.io/integrations/community-nodes/installation/). In n8n, open **Settings → Community Nodes → Install** and enter:

```
n8n-nodes-opendata-best
```

## Credentials

1. Sign in or create an account on the [OpenData Best API keys page](https://shop.opendata.best/pages/account/ai).
2. Create a key. It starts with `odk_`.
3. Top up your balance on the [Balance page](https://shop.opendata.best/pages/account/balance). The same balance pays for data file orders in the shop, and every account can claim a one-time US$1 free credit there (verified email needed).
4. In n8n, create an **OpenData Best API** credential and paste the key. n8n checks the key with a free balance request when you save it.

The key is sent as `Authorization: Bearer <key>` to `https://ai.opendata.best`.

## Operations

| Operation             | Cost                   | What it does                                                                                                                                                                                        |
| --------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Search Sources**    | Free                   | Find data sources by keyword and optional category. Returns each source's id (`site`), endpoints, price per row and row limit.                                                                      |
| **Describe Source**   | Free                   | Lists a source's endpoints with their input fields and price.                                                                                                                                       |
| **Collect Rows**      | Paid per delivered row | Starts a collection job on one endpoint with your arguments (JSON) and Max Rows (1–20). Waits up to 45 seconds by default. If the job is still running, the output has `done: false` and a `jobId`. |
| **Get Job Results**   | Free to re-read        | Reads rows of an earlier job from an offset, 20 rows per call. Use it after Collect Rows returned `done: false`, or to page through results.                                                        |
| **Get Account Usage** | Free                   | Shows your OpenData balance and rows delivered in the last 24 hours.                                                                                                                                |

Collect Rows and Get Job Results can output **one item per row** (default) or **one item with the job and a rows array**. The job view includes `status`, `rowCount`, `rowsBilled`, `chargedUsd`, `hasMore` and `nextOffset`.

The node has `usableAsTool` enabled, so an AI Agent node can search the catalog, read a source's fields and collect rows on its own.

## Billing

- Each delivered row is charged to your prepaid OpenData balance at the price shown in the catalog.
- Zero-row results, input errors, source errors and timeouts are never charged. If a job stops partway, you pay only for the rows already delivered.
- One Collect Rows call returns at most 20 rows per source.
- **Every Collect Rows run starts a new collection job.** A workflow that runs Collect Rows on a schedule is charged on every run, so set Max Rows to what you need.
- Re-reading rows you already paid for with Get Job Results is free.
- When the balance is too low, the node stops with a link to the Balance page, and nothing is charged.

## Example

1. **Schedule Trigger**: once a day.
2. **OpenData Best → Collect Rows**: choose a source and endpoint, set Arguments such as `{"query": "data engineer"}`, set Max Rows to 10.
3. **Filter / Edit Fields**: keep the rows you care about.
4. **Google Sheets** or **Slack**: store or send them.

Use **Search Sources** and **Describe Source** first to find the source id, the endpoint and its input fields.

## Compatibility

- Built with `@n8n/node-cli`. Installed and run on self-hosted n8n 1.123 and 3.4 (Docker).
- No runtime dependencies. The node only makes HTTP requests through n8n's authenticated request helper.

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [OpenData Best API keys](https://shop.opendata.best/pages/account/ai)
- [OpenData Best balance and top-up](https://shop.opendata.best/pages/account/balance)
- [Live source catalog](https://ai.opendata.best/packs)

## License

[MIT](LICENSE)
