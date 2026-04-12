import { ICredentialType, INodeProperties } from 'n8n-workflow';

export class OpenDataBestApi implements ICredentialType {
  name = 'openDataBestApi';
  displayName = 'opendata.best API';
  documentationUrl = 'https://opendata.best/docs';
  properties: INodeProperties[] = [
    {
      displayName: 'API Key',
      name: 'apiKey',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'Your opendata.best API key',
    },
  ];
}
