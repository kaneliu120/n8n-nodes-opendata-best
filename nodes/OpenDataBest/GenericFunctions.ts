import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

export const BASE_URL = 'https://ai.opendata.best';
export const KEYS_URL = 'https://shop.opendata.best/pages/account/ai';
export const MAX_ROWS_PER_CALL = 20;
export const DEFAULT_ROWS = 5;

// Every route the node calls is listed here, so the API surface lives in one place.
export const routes = {
	catalog: () => '/packs',
	sourceSpec: (site: string) => `/s/${site}/openapi.json`,
	collect: (site: string, endpoint: string) => `/s/${site}/v1/${endpoint}`,
	jobResults: (site: string, jobId: string) =>
		`/s/${site}/v1/jobs/${encodeURIComponent(jobId)}/results`,
};

const SLUG_RE = /^[a-z0-9][a-z0-9.-]{0,99}$/;
const ENDPOINT_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const JOB_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

type Context = IExecuteFunctions | ILoadOptionsFunctions;

const BILLING_NOTE =
	'Source errors and timeouts are never charged; if the job stopped partway, you pay only for the rows already delivered.';

interface HttpErrorLike {
	httpCode?: string | number;
	statusCode?: number;
	response?: { status?: number; body?: unknown; data?: unknown };
	cause?: { response?: { status?: number; data?: unknown } };
	description?: string;
	message?: string;
}

const statusOf = (error: HttpErrorLike): number | undefined => {
	const raw =
		error.response?.status ?? error.cause?.response?.status ?? error.statusCode ?? error.httpCode;
	const n = Number(raw);
	return Number.isFinite(n) && n > 0 ? n : undefined;
};

const errorBodyOf = (error: HttpErrorLike): IDataObject => {
	const raw = error.response?.body ?? error.response?.data ?? error.cause?.response?.data;
	let body: unknown = raw;
	if (typeof raw === 'string') {
		try {
			body = JSON.parse(raw);
		} catch {
			body = undefined;
		}
	}
	if (body && typeof body === 'object' && 'error' in body) {
		const inner = (body as IDataObject).error;
		if (inner && typeof inner === 'object') return inner as IDataObject;
	}
	return {};
};

// Turns HTTP failures into messages that say what to do and whether anything was charged.
export const toApiError = (
	ctx: Context,
	error: HttpErrorLike,
	itemIndex?: number,
): NodeApiError => {
	const status = statusOf(error);
	const err = errorBodyOf(error);
	const serverMessage = typeof err.message === 'string' ? err.message : undefined;
	let message: string;
	if (status === 401) {
		message = `OpenData Best rejected the API key. Check it or create a new one at ${KEYS_URL}.`;
	} else if (status === 402) {
		const topUp = typeof err.topUpUrl === 'string' ? err.topUpUrl : KEYS_URL;
		message = `${serverMessage ?? 'Your AI wallet balance is too low.'} Top up at ${topUp}. Nothing was charged.`;
	} else if (status === 404) {
		message = serverMessage ?? 'Not found. Check the data source, endpoint or Job ID.';
	} else if (status === 429) {
		message = `${serverMessage ?? 'Too many requests.'} Wait a moment and try again.`;
	} else if (status !== undefined && status >= 500) {
		message = `${serverMessage ?? `The data source could not complete this request (HTTP ${status}).`} ${BILLING_NOTE} Try again later.`;
	} else {
		message = serverMessage ?? error.message ?? 'The request to OpenData Best failed.';
	}
	return new NodeApiError(ctx.getNode(), error as JsonObject, {
		message,
		description: typeof err.code === 'string' ? `Error code: ${err.code}` : undefined,
		httpCode: status !== undefined ? String(status) : undefined,
		itemIndex,
	});
};

export async function apiRequest(
	this: Context,
	method: IHttpRequestMethods,
	path: string,
	options: { body?: IDataObject; qs?: IDataObject; itemIndex?: number; auth?: boolean } = {},
): Promise<IDataObject> {
	const request: IHttpRequestOptions = {
		method,
		url: `${BASE_URL}${path}`,
		qs: options.qs,
		body: options.body,
		json: true,
	};
	try {
		if (options.auth === false) {
			return (await this.helpers.httpRequest(request)) as IDataObject;
		}
		return (await this.helpers.httpRequestWithAuthentication.call(
			this,
			'openDataBestApi',
			request,
		)) as IDataObject;
	} catch (error) {
		throw toApiError(this, error as HttpErrorLike, options.itemIndex);
	}
}

export interface CatalogEntry {
	site: string;
	category: string;
}

// The public catalog groups source ids by category; it needs no key.
export async function loadCatalog(this: Context, itemIndex?: number): Promise<CatalogEntry[]> {
	const body = await apiRequest.call(this, 'GET', routes.catalog(), { auth: false, itemIndex });
	const seen = new Set<string>();
	const entries: CatalogEntry[] = [];
	for (const pack of (body.packs as IDataObject[] | undefined) ?? []) {
		const category = String(pack.vertical ?? '');
		for (const site of (pack.sites as string[] | undefined) ?? []) {
			if (seen.has(site)) continue;
			seen.add(site);
			entries.push({ site, category });
		}
	}
	return entries.sort((a, b) => a.site.localeCompare(b.site));
}

const words = (value: string): string[] =>
	value
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter(Boolean);

// Every query word must appear in the source id or its category.
export const filterCatalog = (
	entries: CatalogEntry[],
	query: string,
	category: string,
	limit: number,
): CatalogEntry[] => {
	const wanted = words(query);
	const cat = category.trim().toLowerCase();
	return entries
		.filter((e) => !cat || e.category.toLowerCase() === cat)
		.filter((e) => {
			const haystack = `${e.site} ${e.category}`.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
			return wanted.every((w) => haystack.includes(w));
		})
		.slice(0, limit);
};

const INPUT_KEYS = [
	'type',
	'description',
	'default',
	'enum',
	'minimum',
	'maximum',
	'pattern',
	'format',
];

const describeInput = (schema: IDataObject): IDataObject => {
	const out: IDataObject = {};
	for (const key of INPUT_KEYS) if (schema[key] !== undefined) out[key] = schema[key];
	const items = schema.items as IDataObject | undefined;
	if (items?.type) out.itemsType = items.type;
	return out;
};

// Reduces a source's OpenAPI document to what a workflow or an agent needs to call it.
export const summarizeSpec = (site: string, spec: IDataObject): IDataObject => {
	const info = (spec.info as IDataObject | undefined) ?? {};
	const paths = (spec.paths as IDataObject | undefined) ?? {};
	const pathRe = new RegExp(`^/s/${site.replace(/[.]/g, '\\.')}/v1/([A-Za-z0-9_-]+)$`);
	const endpoints: IDataObject[] = [];
	let category: unknown;
	for (const [path, item] of Object.entries(paths)) {
		const m = pathRe.exec(path);
		const post = (item as IDataObject).post as IDataObject | undefined;
		if (!m || !post) continue;
		const tags = (post.tags as string[] | undefined) ?? [];
		category ??= tags[1];
		const content =
			((post.requestBody as IDataObject | undefined)?.content as IDataObject | undefined) ?? {};
		const schema =
			((content['application/json'] as IDataObject | undefined)?.schema as
				| IDataObject
				| undefined) ?? {};
		const props = (schema.properties as IDataObject | undefined) ?? {};
		const inputs: IDataObject = {};
		for (const [name, prop] of Object.entries(props)) {
			if (name === 'maxResults' || name === 'requestId') continue;
			inputs[name] = describeInput(prop as IDataObject);
		}
		endpoints.push({
			endpoint: m[1],
			summary: post.summary ?? '',
			description: post.description ?? '',
			inputs,
			required: ((schema.required as string[] | undefined) ?? []).filter((n) => n !== 'maxResults'),
		});
	}
	endpoints.sort((a, b) => String(a.endpoint).localeCompare(String(b.endpoint)));
	return {
		site,
		title: String(info.title ?? site).replace(/\s*\(API-key[^)]*\)\s*$/, ''),
		category: category ?? null,
		maxRowsPerCall: MAX_ROWS_PER_CALL,
		endpoints,
	};
};

export async function describeSource(
	this: Context,
	site: string,
	itemIndex?: number,
): Promise<IDataObject> {
	let spec: IDataObject;
	try {
		spec = await apiRequest.call(this, 'GET', routes.sourceSpec(site), { auth: false, itemIndex });
	} catch (error) {
		if ((error as NodeApiError).httpCode === '404') {
			throw new NodeOperationError(
				this.getNode(),
				`Unknown data source "${site}". Use Search Sources to find data source IDs.`,
				{ itemIndex },
			);
		}
		throw toApiError(this, error as HttpErrorLike, itemIndex);
	}
	return summarizeSpec(site, spec);
}

export const requireSlug = (ctx: Context, value: unknown, itemIndex: number): string => {
	const site = String(value ?? '')
		.trim()
		.toLowerCase();
	if (!SLUG_RE.test(site)) {
		throw new NodeOperationError(
			ctx.getNode(),
			'Choose a data source (the "site" value returned by Search Sources).',
			{ itemIndex },
		);
	}
	return site;
};

export const requireEndpoint = (ctx: Context, value: unknown, itemIndex: number): string => {
	const endpoint = String(value ?? '').trim();
	if (!ENDPOINT_RE.test(endpoint)) {
		throw new NodeOperationError(
			ctx.getNode(),
			'Choose an endpoint of the data source (listed by Describe Source).',
			{ itemIndex },
		);
	}
	return endpoint;
};

export const requireJobId = (ctx: Context, value: unknown, itemIndex: number): string => {
	const jobId = String(value ?? '').trim();
	if (!JOB_ID_RE.test(jobId)) {
		throw new NodeOperationError(ctx.getNode(), 'Enter the Job ID returned by Collect Rows.', {
			itemIndex,
		});
	}
	return jobId;
};

export const clampRows = (value: unknown): number => {
	const n = Math.trunc(Number(value));
	if (!Number.isFinite(n) || n < 1) return DEFAULT_ROWS;
	return Math.min(n, MAX_ROWS_PER_CALL);
};

const ARGUMENTS_HINT = 'Arguments must be a JSON object, for example {"query": "coffee"}.';

export const parseArguments = (ctx: Context, value: unknown, itemIndex: number): IDataObject => {
	if (value && typeof value === 'object' && !Array.isArray(value)) return value as IDataObject;
	const raw = String(value ?? '').trim();
	if (!raw) return {};
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		parsed = undefined;
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new NodeOperationError(ctx.getNode(), ARGUMENTS_HINT, { itemIndex });
	}
	return parsed as IDataObject;
};

export const jobOutput = (body: IDataObject, site: string): IDataObject => {
	const rows = Array.isArray(body.rows) ? (body.rows as IDataObject[]) : [];
	const meta = (body.meta as IDataObject | undefined) ?? {};
	const billing = (meta.billing as IDataObject | undefined) ?? {};
	const done = Boolean(body.done);
	return {
		jobId: body.jobId ?? null,
		site,
		status: body.status ?? (done ? 'succeeded' : 'running'),
		done,
		rowCount: typeof body.rowCount === 'number' ? body.rowCount : rows.length,
		rowsBilled: typeof body.rowsBilled === 'number' ? body.rowsBilled : 0,
		chargedUsd: typeof billing.chargedMicrousd === 'number' ? billing.chargedMicrousd / 1e6 : null,
		hasMore: Boolean(body.hasMore),
		nextOffset: typeof body.nextOffset === 'number' ? body.nextOffset : (body.rowsDelivered ?? 0),
		resultsUrl: body.resultsUrl ?? null,
		rows,
	};
};
