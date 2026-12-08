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
export const BALANCE_URL = 'https://shop.opendata.best/pages/account/balance';
export const MAX_ROWS_PER_CALL = 20;
export const DEFAULT_ROWS = 5;

// Every route the node calls is listed here, so the API surface lives in one place.
export const routes = {
	catalog: () => '/packs',
	sources: () => '/v1/sources',
	source: (site: string) => `/v1/sources/${encodeURIComponent(site)}`,
	usage: () => '/v1/account/usage',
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
	notFoundMessage?: string,
): NodeApiError => {
	const status = statusOf(error);
	const err = errorBodyOf(error);
	const serverMessage = typeof err.message === 'string' ? err.message : undefined;
	let message: string;
	if (status === 401) {
		message = `OpenData Shop rejected the API key. Check it or create a new one at ${KEYS_URL}.`;
	} else if (status === 402) {
		const topUp = typeof err.topUpUrl === 'string' ? err.topUpUrl : BALANCE_URL;
		message = serverMessage ?? 'Not enough OpenData balance for this job.';
		// The service's own message may already carry the top-up link and the no-charge note.
		if (!message.includes(topUp)) message += ` Top up at ${topUp}.`;
		if (!/nothing was charged/i.test(message)) message += ' Nothing was charged.';
	} else if (status === 404) {
		message =
			notFoundMessage ?? serverMessage ?? 'Not found. Check the data source, endpoint or Job ID.';
	} else if (status === 429) {
		message = `${serverMessage ?? 'Too many requests.'} Wait a moment and try again.`;
	} else if (status !== undefined && status >= 500) {
		message = `${serverMessage ?? `The data source could not complete this request (HTTP ${status}).`} ${BILLING_NOTE} Try again later.`;
	} else {
		message = serverMessage ?? error.message ?? 'The request to OpenData Shop failed.';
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
	options: {
		body?: IDataObject;
		qs?: IDataObject;
		itemIndex?: number;
		auth?: boolean;
		notFoundMessage?: string;
	} = {},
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
		throw toApiError(this, error as HttpErrorLike, options.itemIndex, options.notFoundMessage);
	}
}

export interface CatalogEntry {
	site: string;
	category: string;
}

export const MAX_SEARCH_RESULTS = 50;

// The public catalog lists every source id by category in one response, so the dropdowns use it; it needs no key.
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

const usd = (micro: unknown): number | null => (typeof micro === 'number' ? micro / 1e6 : null);

// Searches slug, title, category and description; a valid key also returns account-only sources.
export async function searchSources(
	this: Context,
	query: string,
	category: string,
	limit: number,
	itemIndex?: number,
): Promise<IDataObject[]> {
	const qs: IDataObject = {
		limit: Math.min(Math.max(1, Math.trunc(limit) || 1), MAX_SEARCH_RESULTS),
	};
	if (query.trim()) qs.query = query.trim();
	if (category.trim()) qs.category = category.trim();
	const body = await apiRequest.call(this, 'GET', routes.sources(), { qs, itemIndex });
	return ((body.matches as IDataObject[] | undefined) ?? []).map((m) => ({
		...m,
		unitPriceUsd: m.unitPriceUsd ?? usd(m.unitPriceMicrousd),
	}));
}

export async function describeSource(
	this: Context,
	site: string,
	itemIndex?: number,
): Promise<IDataObject> {
	return await apiRequest.call(this, 'GET', routes.source(site), {
		itemIndex,
		notFoundMessage: `Unknown data source "${site}". Use Search Sources to find data source IDs.`,
	});
}

// Describe returns endpoints keyed by name with their input schema; a plain list of names also works.
export const endpointOptions = (source: IDataObject): Array<{ name: string; summary: string }> => {
	const endpoints = source.endpoints;
	if (Array.isArray(endpoints)) return endpoints.map((e) => ({ name: String(e), summary: '' }));
	if (endpoints && typeof endpoints === 'object') {
		return Object.entries(endpoints as IDataObject)
			.map(([name, ep]) => ({
				name,
				summary: String(((ep as IDataObject | null) ?? {}).summary ?? ''),
			}))
			.sort((a, b) => a.name.localeCompare(b.name));
	}
	return [];
};

export async function getAccountUsage(this: Context, itemIndex?: number): Promise<IDataObject> {
	const body = await apiRequest.call(this, 'GET', routes.usage(), { itemIndex });
	return {
		...body,
		balanceUsd: usd(body.balanceMicrousd),
		heldUsd: usd(body.heldMicrousd),
	};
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
