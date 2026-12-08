import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class OpenDataBestApi implements ICredentialType {
	name = 'openDataBestApi';

	displayName = 'OpenData Shop API';

	icon: Icon = {
		light: 'file:../nodes/OpenDataBest/openDataBest.svg',
		dark: 'file:../nodes/OpenDataBest/openDataBest.dark.svg',
	};

	documentationUrl =
		'https://github.com/kaneliu120/n8n-nodes-opendata-best?tab=readme-ov-file#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			placeholder: 'odk_...',
			description:
				'Create a key (it starts with odk_) on the OpenData Shop API keys page: https://shop.opendata.best/pages/account/ai. Rows you collect are charged to your prepaid OpenData balance.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	// Free balance request: 200 only for a valid key, 401 otherwise, and it never starts a collection.
	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://ai.opendata.best',
			url: '/v1/account/usage',
			method: 'GET',
		},
		rules: [
			{
				type: 'responseCode',
				properties: {
					value: 401,
					message:
						'OpenData Shop rejected the API key. Create a new one at https://shop.opendata.best/pages/account/ai.',
				},
			},
		],
	};
}
