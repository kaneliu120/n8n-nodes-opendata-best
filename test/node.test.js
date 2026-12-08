'use strict';
// Mock tests: the node runs against a fake n8n context whose HTTP helpers return canned responses.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { OpenDataBest } = require('../dist/nodes/OpenDataBest/OpenDataBest.node.js');
const { OpenDataBestApi } = require('../dist/credentials/OpenDataBestApi.credentials.js');

function makeContext(params, responder, { continueOnFail = false, items = [{ json: {} }] } = {}) {
	const calls = [];
	return {
		calls,
		getInputData: () => items,
		getNodeParameter: (name, i, fallback) => {
			const p = typeof params === 'function' ? params(i) : params;
			return name in p ? p[name] : fallback;
		},
		getCurrentNodeParameter: (name) => params[name],
		getNode: () => ({
			name: 'OpenData Shop',
			type: 'n8n-nodes-opendata-best.openDataBest',
			typeVersion: 1,
			parameters: {},
		}),
		getExecutionId: () => 'exec1',
		continueOnFail: () => continueOnFail,
		helpers: {
			httpRequestWithAuthentication: async function (credName, opts) {
				calls.push({ credName, ...opts });
				return responder(opts, calls.length);
			},
			httpRequest: async function (opts) {
				calls.push({ credName: null, ...opts });
				return responder(opts, calls.length);
			},
		},
	};
}

const httpError = (status, body) =>
	Object.assign(new Error(`Request failed with status code ${status}`), {
		httpCode: String(status),
		response: { status, body },
	});
const run = (ctx) => new OpenDataBest().execute.call(ctx);

const CATALOG = {
	count: 3,
	packs: [
		{ vertical: 'jobs', sites: ['jobs-one', 'real-estate-jobs'] },
		{ vertical: 'real-estate', sites: ['homes-two', 'real-estate-jobs'] },
		{ vertical: 'finance', sites: ['filings-three'] },
	],
};

const SOURCES = {
	matches: [
		{
			site: 'filings-three',
			title: 'Filings Data',
			category: 'Finance',
			vertical: 'finance',
			unitPriceMicrousd: 5000,
			maxRows: 20,
			endpoints: ['filings', 'financials'],
		},
	],
	count: 1,
};

const SOURCE = {
	site: 'filings-three',
	title: 'Filings Data',
	category: 'Finance',
	unitPriceMicrousd: 5000,
	unitPriceUsd: 0.005,
	maxRows: 20,
	endpoints: {
		financials: { summary: 'XBRL financial facts', inputSchema: { type: 'object' } },
		filings: {
			summary: 'Company filings',
			unitPriceMicrousd: 5000,
			inputSchema: {
				type: 'object',
				properties: { companies: { type: 'array', items: { type: 'string' } } },
			},
		},
	},
};
test('node is usable as an AI tool and exposes the REST operations', () => {
	const d = new OpenDataBest().description;
	assert.equal(d.usableAsTool, true);
	const op = d.properties.find((p) => p.name === 'operation');
	assert.deepEqual(op.options.map((o) => o.value).sort(), [
		'collectRows',
		'describeSource',
		'getAccountUsage',
		'getJobResults',
		'searchSources',
	]);
	assert.deepEqual(d.credentials, [{ name: 'openDataBestApi', required: true }]);
	assert.deepEqual(d.icon, { light: 'file:openDataBest.svg', dark: 'file:openDataBest.dark.svg' });
});

test('credential sends the key as a Bearer token and tests it with a free authenticated REST call', () => {
	const c = new OpenDataBestApi();
	assert.equal(c.authenticate.properties.headers.Authorization, '=Bearer {{$credentials.apiKey}}');
	assert.equal(c.test.request.method, 'GET');
	assert.equal(
		c.test.request.baseURL + c.test.request.url,
		'https://ai.opendata.best/v1/account/usage',
	);
	assert.equal(c.test.rules[0].properties.value, 401);
	assert.equal(c.properties[0].typeOptions.password, true);
});

test('no request goes to the MCP endpoint', async () => {
	const ctx = makeContext({ operation: 'searchSources', query: 'jobs' }, () => SOURCES);
	await run(ctx);
	assert.ok(ctx.calls.every((c) => !String(c.url).includes('/mcp')));
});

test('Search Sources calls GET /v1/sources with the key and returns one item per source', async () => {
	const ctx = makeContext(
		{ operation: 'searchSources', query: ' sec filings ', category: '', limit: 50 },
		() => SOURCES,
	);
	const [out] = await run(ctx);
	assert.equal(ctx.calls[0].method, 'GET');
	assert.equal(ctx.calls[0].url, 'https://ai.opendata.best/v1/sources');
	assert.equal(ctx.calls[0].credName, 'openDataBestApi');
	assert.deepEqual(ctx.calls[0].qs, { query: 'sec filings', limit: 50 });
	assert.equal(out.length, 1);
	assert.equal(out[0].json.site, 'filings-three');
	assert.equal(out[0].json.unitPriceUsd, 0.005);
	assert.deepEqual(out[0].json.endpoints, ['filings', 'financials']);
});

test('Search Sources passes the category, caps the limit at 50 and handles no matches', async () => {
	let ctx = makeContext(
		{ operation: 'searchSources', query: '', category: 'jobs', limit: 500 },
		() => SOURCES,
	);
	await run(ctx);
	assert.deepEqual(ctx.calls[0].qs, { category: 'jobs', limit: 50 });
	ctx = makeContext({ operation: 'searchSources', query: 'nothing', limit: 5 }, () => ({
		matches: [],
		count: 0,
	}));
	const [out] = await run(ctx);
	assert.equal(out.length, 0);
});

test('Describe Source returns the source description from GET /v1/sources/{site}', async () => {
	const ctx = makeContext({ operation: 'describeSource', site: 'Filings-Three' }, () => SOURCE);
	const [out] = await run(ctx);
	assert.equal(ctx.calls[0].url, 'https://ai.opendata.best/v1/sources/filings-three');
	assert.equal(ctx.calls[0].method, 'GET');
	assert.equal(ctx.calls[0].credName, 'openDataBestApi');
	assert.deepEqual(out[0].json, SOURCE);
});

test('Get Account Usage reads the balance and adds dollar amounts', async () => {
	const ctx = makeContext({ operation: 'getAccountUsage' }, () => ({
		rowsDelivered24h: 3,
		rowsReserved24h: 0,
		tier: 'AI_WALLET',
		balanceMicrousd: 125000,
		heldMicrousd: null,
	}));
	const [out] = await run(ctx);
	assert.equal(ctx.calls.length, 1);
	assert.equal(ctx.calls[0].method, 'GET');
	assert.equal(ctx.calls[0].url, 'https://ai.opendata.best/v1/account/usage');
	assert.equal(ctx.calls[0].credName, 'openDataBestApi');
	assert.equal(out[0].json.balanceUsd, 0.125);
	assert.equal(out[0].json.heldUsd, null);
	assert.equal(out[0].json.rowsDelivered24h, 3);
});
test('Collect Rows posts to REST with a capped maxResults, a fresh requestId and one item per row', async () => {
	const ctx = makeContext(
		{
			operation: 'collectRows',
			site: 'jobs-one',
			endpoint: 'search',
			arguments: '{"query":"barista"}',
			maxRows: 500,
			waitSeconds: 45,
			output: 'rows',
		},
		() => ({
			jobId: 'job_1',
			status: 'succeeded',
			done: true,
			rows: [{ id: 'a' }, { id: 'b' }],
			rowCount: 2,
			rowsBilled: 2,
			meta: { billing: { chargedMicrousd: 10000 } },
		}),
	);
	const [out] = await run(ctx);
	assert.deepEqual(
		out.map((o) => o.json),
		[{ id: 'a' }, { id: 'b' }],
	);
	const call = ctx.calls[0];
	assert.equal(call.credName, 'openDataBestApi');
	assert.equal(call.method, 'POST');
	assert.equal(call.url, 'https://ai.opendata.best/s/jobs-one/v1/search');
	assert.deepEqual(call.qs, { wait: 45 });
	assert.equal(call.body.query, 'barista');
	assert.equal(call.body.maxResults, 20);
	assert.match(call.body.requestId, /^n8n-exec1-0-/);
});

test('Collect Rows gives each run its own requestId', async () => {
	const params = {
		operation: 'collectRows',
		site: 'jobs-one',
		endpoint: 'search',
		arguments: {},
		maxRows: 1,
		output: 'job',
	};
	const reply = () => ({ jobId: 'j', done: true, rows: [] });
	const a = makeContext(params, reply);
	const b = makeContext(params, reply);
	await run(a);
	await new Promise((r) => setTimeout(r, 2));
	await run(b);
	assert.notEqual(a.calls[0].body.requestId, b.calls[0].body.requestId);
});

test('Collect Rows returns job status when the job is still running, and the job view on request', async () => {
	let ctx = makeContext(
		{
			operation: 'collectRows',
			site: 'jobs-one',
			endpoint: 'search',
			arguments: '{}',
			output: 'rows',
		},
		() => ({ jobId: 'job_2', status: 'running', done: false, rows: [], rowsDelivered: 0 }),
	);
	let [out] = await run(ctx);
	assert.equal(out.length, 1);
	assert.equal(out[0].json.jobId, 'job_2');
	assert.equal(out[0].json.done, false);
	assert.equal(ctx.calls[0].body.maxResults, 5);
	ctx = makeContext(
		{
			operation: 'collectRows',
			site: 'jobs-one',
			endpoint: 'search',
			arguments: '{}',
			output: 'job',
		},
		() => ({
			jobId: 'job_3',
			status: 'succeeded',
			done: true,
			rows: [{ id: 1 }],
			rowsBilled: 1,
			meta: { billing: { chargedMicrousd: 5000 } },
		}),
	);
	[out] = await run(ctx);
	assert.equal(out[0].json.chargedUsd, 0.005);
	assert.deepEqual(out[0].json.rows, [{ id: 1 }]);
});

test('Get Job Results reads from the offset with the 20-row page size', async () => {
	const ctx = makeContext(
		{ operation: 'getJobResults', site: 'jobs-one', jobId: 'job_9', offset: 20, output: 'job' },
		() => ({ jobId: 'job_9', done: true, rows: [{ id: 21 }], hasMore: false, nextOffset: 21 }),
	);
	const [out] = await run(ctx);
	assert.equal(ctx.calls[0].method, 'GET');
	assert.equal(ctx.calls[0].url, 'https://ai.opendata.best/s/jobs-one/v1/jobs/job_9/results');
	assert.deepEqual(ctx.calls[0].qs, { offset: 20, limit: 20, wait: 20 });
	assert.equal(out[0].json.nextOffset, 21);
});

test('invalid input is an input error and makes no request', async () => {
	let ctx = makeContext(
		{ operation: 'collectRows', site: 'jobs-one', endpoint: 'search', arguments: '{oops' },
		() => ({}),
	);
	await assert.rejects(run(ctx), /Arguments must be a JSON object/);
	assert.equal(ctx.calls.length, 0);
	ctx = makeContext(
		{ operation: 'collectRows', site: 'jobs-one', endpoint: 'search', arguments: '[1]' },
		() => ({}),
	);
	await assert.rejects(run(ctx), /Arguments must be a JSON object/);
	ctx = makeContext({ operation: 'describeSource', site: '../x' }, () => ({}));
	await assert.rejects(run(ctx), /Choose a data source/);
	ctx = makeContext({ operation: 'getJobResults', site: 'jobs-one', jobId: '' }, () => ({}));
	await assert.rejects(run(ctx), /Enter the Job ID/);
	assert.equal(ctx.calls.length, 0);
});

test('402 points to the Balance page and says nothing was charged', async () => {
	const ctx = makeContext(
		{ operation: 'collectRows', site: 'jobs-one', endpoint: 'search', arguments: '{}' },
		() => {
			throw httpError(402, {
				error: {
					code: 'insufficient_balance',
					message: 'Balance too low.',
					topUpUrl: 'https://shop.opendata.best/pages/account/balance',
				},
			});
		},
	);
	await assert.rejects(run(ctx), (e) => {
		assert.equal(e.constructor.name, 'NodeApiError');
		assert.match(
			e.message,
			/Balance too low\. Top up at https:\/\/shop\.opendata\.best\/pages\/account\/balance\. Nothing was charged\./,
		);
		return true;
	});
});

test('402 keeps the service message when it already has the link and the no-charge note', async () => {
	const live =
		'Not enough OpenData balance for this job. Nothing was charged. Top up at https://shop.opendata.best/pages/account/balance or ask for fewer rows (a smaller maxResults).';
	const ctx = makeContext(
		{ operation: 'collectRows', site: 'jobs-one', endpoint: 'search', arguments: '{}' },
		() => {
			throw httpError(402, {
				error: {
					code: 'insufficient_balance',
					message: live,
					topUpUrl: 'https://shop.opendata.best/pages/account/balance',
				},
			});
		},
	);
	await assert.rejects(run(ctx), (e) => {
		assert.equal(e.message, live);
		return true;
	});
	const bare = makeContext(
		{ operation: 'collectRows', site: 'jobs-one', endpoint: 'search', arguments: '{}' },
		() => {
			throw httpError(402, '');
		},
	);
	await assert.rejects(run(bare), (e) => {
		assert.equal(
			e.message,
			'Not enough OpenData balance for this job. Top up at https://shop.opendata.best/pages/account/balance. Nothing was charged.',
		);
		return true;
	});
});
test('401 asks for a valid key; 5xx explains source billing; 404 keeps the server message', async () => {
	let ctx = makeContext(
		{ operation: 'collectRows', site: 'jobs-one', endpoint: 'search', arguments: '{}' },
		() => {
			throw httpError(401, '');
		},
	);
	await assert.rejects(run(ctx), /rejected the API key/);
	ctx = makeContext(
		{ operation: 'collectRows', site: 'jobs-one', endpoint: 'search', arguments: '{}' },
		() => {
			throw httpError(502, 'Bad Gateway');
		},
	);
	await assert.rejects(
		run(ctx),
		/could not complete this request \(HTTP 502\)\. Source errors and timeouts are never charged/,
	);
	ctx = makeContext({ operation: 'getJobResults', site: 'jobs-one', jobId: 'job_x' }, () => {
		throw httpError(
			404,
			JSON.stringify({ error: { code: 'job_not_found', message: 'No such job.' } }),
		);
	});
	await assert.rejects(run(ctx), /No such job\./);
	ctx = makeContext({ operation: 'describeSource', site: 'nope' }, () => {
		throw httpError(404, { error: { message: 'No such endpoint.' } });
	});
	await assert.rejects(run(ctx), /Unknown data source "nope"\. Use Search Sources/);
});

test('continueOnFail keeps going and pairs each error with its item', async () => {
	const ctx = makeContext(
		{ operation: 'describeSource', site: 'nope' },
		() => {
			throw httpError(404, { error: { message: 'Unknown data source.' } });
		},
		{ continueOnFail: true, items: [{ json: {} }, { json: {} }] },
	);
	const [out] = await run(ctx);
	assert.equal(out.length, 2);
	assert.match(out[0].json.error, /Unknown data source/);
	assert.deepEqual(out[1].pairedItem, { item: 1 });
});

test('unknown operation throws a NodeOperationError', async () => {
	await assert.rejects(
		run(makeContext({ operation: 'nope' }, () => ({}))),
		(e) => e.constructor.name === 'NodeOperationError',
	);
});

test('dropdowns: categories and sites from the public catalog, endpoints from Describe Source', async () => {
	const node = new OpenDataBest();
	let ctx = makeContext({}, () => CATALOG);
	const sites = await node.methods.loadOptions.getSites.call(ctx);
	assert.deepEqual(
		sites.map((s) => s.value),
		['filings-three', 'homes-two', 'jobs-one', 'real-estate-jobs'],
	);
	assert.equal(ctx.calls[0].credName, null);
	const cats = await node.methods.loadOptions.getCategories.call(makeContext({}, () => CATALOG));
	assert.deepEqual(
		cats.map((c) => c.value),
		['', 'finance', 'jobs', 'real-estate'],
	);
	ctx = makeContext({ site: 'filings-three' }, () => SOURCE);
	const eps = await node.methods.loadOptions.getEndpoints.call(ctx);
	assert.equal(ctx.calls[0].url, 'https://ai.opendata.best/v1/sources/filings-three');
	assert.deepEqual(eps, [
		{ name: 'filings', value: 'filings', description: 'Company filings' },
		{ name: 'financials', value: 'financials', description: 'XBRL financial facts' },
	]);
});
