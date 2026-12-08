import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	apiRequest,
	clampRows,
	DEFAULT_ROWS,
	describeSource,
	endpointOptions,
	getAccountUsage,
	jobOutput,
	loadCatalog,
	MAX_ROWS_PER_CALL,
	MAX_SEARCH_RESULTS,
	parseArguments,
	requireEndpoint,
	requireJobId,
	requireSlug,
	routes,
	searchSources,
} from './GenericFunctions';

const show = (operation: string[]) => ({ displayOptions: { show: { operation } } });

export class OpenDataBest implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'OpenData Shop',
		name: 'openDataBest',
		icon: { light: 'file:openDataBest.svg', dark: 'file:openDataBest.dark.svg' },
		group: ['transform'],
		version: [1],
		subtitle: '={{$parameter["operation"]}}',
		description:
			'Find public web data sources and collect structured rows, billed per delivered row',
		defaults: {
			name: 'OpenData Shop',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'openDataBestApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Collect Rows',
						value: 'collectRows',
						description: 'Start a collection job and return its rows (paid per delivered row)',
						action: 'Collect rows from a data source',
					},
					{
						name: 'Describe Source',
						value: 'describeSource',
						description: 'Get the endpoints, input fields and price of one data source (free)',
						action: 'Describe a data source',
					},
					{
						name: 'Get Account Usage',
						value: 'getAccountUsage',
						description:
							'Get your OpenData balance and the rows delivered in the last 24 hours (free)',
						action: 'Get account usage',
					},
					{
						name: 'Get Job Results',
						value: 'getJobResults',
						description:
							'Read more rows of an earlier collection job (rows already paid for are free to read again)',
						action: 'Get job results',
					},
					{
						name: 'Search Sources',
						value: 'searchSources',
						description:
							'Find data sources in the public web data catalog by keyword or category (free)',
						action: 'Search data sources',
					},
				],
				default: 'searchSources',
			},

			// Search Sources
			{
				displayName: 'Query',
				name: 'query',
				type: 'string',
				default: '',
				placeholder: 'e.g. jobs',
				description:
					'Words that must all appear in the data source ID, title, category or description, for example "jobs", "hotel" or "real estate". Leave empty to list sources without a keyword filter.',
				...show(['searchSources']),
			},
			{
				displayName: 'Category Name or ID',
				name: 'category',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getCategories' },
				default: '',
				description:
					'Only return sources of this category. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				...show(['searchSources']),
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: MAX_SEARCH_RESULTS },
				default: 50,
				description: 'Max number of results to return',
				...show(['searchSources']),
			},

			// Describe Source, Collect Rows, Get Job Results
			{
				displayName: 'Data Source Name or ID',
				name: 'site',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getSites' },
				required: true,
				default: '',
				description:
					'The data source to use, as returned by Search Sources. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				...show(['describeSource', 'collectRows', 'getJobResults']),
			},

			// Collect Rows
			{
				displayName: 'Endpoint Name or ID',
				name: 'endpoint',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getEndpoints', loadOptionsDependsOn: ['site'] },
				required: true,
				default: '',
				description:
					'What to collect from the data source. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				...show(['collectRows']),
			},
			{
				displayName: 'Arguments (JSON)',
				name: 'arguments',
				type: 'json',
				required: true,
				default: '{}',
				description:
					'Input fields for the endpoint as a JSON object, for example {"query": "coffee"}. Describe Source lists the fields of each endpoint.',
				...show(['collectRows']),
			},
			{
				displayName: 'Max Rows',
				name: 'maxRows',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: MAX_ROWS_PER_CALL },
				default: DEFAULT_ROWS,
				description:
					'Most rows to collect in this run, 1 to 20. Each delivered row is charged to your OpenData balance at the source price, and every run starts a new collection job, so a scheduled workflow is charged on every run. Zero-row results, input errors, source errors and timeouts are never charged. If a job stops partway, you pay only for the rows already delivered.',
				...show(['collectRows']),
			},
			{
				displayName: 'Wait Seconds',
				name: 'waitSeconds',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 55 },
				default: 45,
				description:
					'How long to wait for the job to finish. If it is still running, the output has done=false and a Job ID to use with Get Job Results.',
				...show(['collectRows']),
			},

			// Get Job Results
			{
				displayName: 'Job ID',
				name: 'jobId',
				type: 'string',
				required: true,
				default: '',
				description: 'The Job ID returned by Collect Rows',
				...show(['getJobResults']),
			},
			{
				displayName: 'Offset',
				name: 'offset',
				type: 'number',
				typeOptions: { minValue: 0 },
				default: 0,
				description: 'Row position to start from. Use nextOffset from the previous output.',
				...show(['getJobResults']),
			},

			// Collect Rows, Get Job Results
			{
				displayName: 'Output',
				name: 'output',
				type: 'options',
				options: [
					{
						name: 'One Item per Row',
						value: 'rows',
						description:
							'Each row becomes an n8n item. A job that delivered no rows yet returns its status instead.',
					},
					{
						name: 'One Item with Job and Rows',
						value: 'job',
						description: 'A single item with the job status, billing and a rows array',
					},
				],
				default: 'rows',
				...show(['collectRows', 'getJobResults']),
			},
		],
	};

	methods = {
		loadOptions: {
			async getCategories(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const categories = new Set((await loadCatalog.call(this)).map((e) => e.category));
				return [
					{ name: 'All Categories', value: '' },
					...[...categories].sort().map((c) => ({ name: c, value: c })),
				];
			},

			async getSites(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return (await loadCatalog.call(this)).map((e) => ({
					name: e.site,
					value: e.site,
					description: e.category,
				}));
			},

			async getEndpoints(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const site = String(this.getCurrentNodeParameter('site') ?? '').trim();
				if (!site) return [];
				const source = await describeSource.call(this, site);
				return endpointOptions(source).map((ep) => ({
					name: ep.name,
					value: ep.name,
					description: ep.summary,
				}));
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i) as string;
				let results: IDataObject[];

				if (operation === 'searchSources') {
					const query = this.getNodeParameter('query', i, '') as string;
					const category = this.getNodeParameter('category', i, '') as string;
					const limit = Math.max(
						1,
						Math.trunc(Number(this.getNodeParameter('limit', i, 50))) || 50,
					);
					results = await searchSources.call(this, query, category, limit, i);
				} else if (operation === 'describeSource') {
					const site = requireSlug(this, this.getNodeParameter('site', i), i);
					results = [await describeSource.call(this, site, i)];
				} else if (operation === 'getAccountUsage') {
					results = [await getAccountUsage.call(this, i)];
				} else if (operation === 'collectRows') {
					const site = requireSlug(this, this.getNodeParameter('site', i), i);
					const endpoint = requireEndpoint(this, this.getNodeParameter('endpoint', i), i);
					const args = parseArguments(this, this.getNodeParameter('arguments', i, '{}'), i);
					const wait = Math.max(
						0,
						Math.min(55, Math.trunc(Number(this.getNodeParameter('waitSeconds', i, 45))) || 0),
					);
					// A fresh requestId per item and run: the service dedupes a requestId only while its job is running.
					const requestId = `n8n-${this.getExecutionId() ?? 'manual'}-${i}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
					const body = await apiRequest.call(this, 'POST', routes.collect(site, endpoint), {
						qs: { wait },
						body: {
							...args,
							maxResults: clampRows(this.getNodeParameter('maxRows', i, DEFAULT_ROWS)),
							requestId,
						},
						itemIndex: i,
					});
					results = shape(
						jobOutput(body, site),
						this.getNodeParameter('output', i, 'rows') as string,
					);
				} else if (operation === 'getJobResults') {
					const site = requireSlug(this, this.getNodeParameter('site', i), i);
					const jobId = requireJobId(this, this.getNodeParameter('jobId', i), i);
					const offset = Math.max(
						0,
						Math.trunc(Number(this.getNodeParameter('offset', i, 0))) || 0,
					);
					const body = await apiRequest.call(this, 'GET', routes.jobResults(site, jobId), {
						qs: { offset, limit: MAX_ROWS_PER_CALL, wait: 20 },
						itemIndex: i,
					});
					results = shape(
						jobOutput(body, site),
						this.getNodeParameter('output', i, 'rows') as string,
					);
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown operation: ${operation}`, {
						itemIndex: i,
					});
				}

				for (const json of results) returnData.push({ json, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				const nodeError =
					error instanceof NodeApiError || error instanceof NodeOperationError
						? error
						: new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
				throw nodeError;
			}
		}

		return [returnData];
	}
}

function shape(job: IDataObject, output: string): IDataObject[] {
	const rows = job.rows as IDataObject[];
	if (output === 'job' || rows.length === 0) return [job];
	return rows;
}
