import {
  IDataObject,
  IExecuteFunctions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
  NodeApiError,
} from 'n8n-workflow';

const PRODUCT_MAP: Record<string, string> = {
  procurement: 'us_federal_procurement',
  sanctions: 'us_ofac_sanctions',
  drugRecall: 'us_openfda_drug_enforcement_search',
  buildingPermit: 'us_permits_nyc',
  contractAward: 'us_federal_spending_awards_search',
  company: 'us_gleif_lei',
  healthcareProvider: 'us_npi_registry_providers_search',
};

export class OpenDataBest implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'opendata.best',
    name: 'openDataBest',
    icon: 'file:openDataBest.svg',
    group: ['transform'],
    version: 1,
    subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
    description: 'Access government and business data from opendata.best',
    defaults: { name: 'opendata.best' },
    inputs: ['main'],
    outputs: ['main'],
    credentials: [
      {
        name: 'openDataBestApi',
        required: true,
      },
    ],
    properties: [
      // ─── Resource ───────────────────────────────────────────────────────
      {
        displayName: 'Resource',
        name: 'resource',
        type: 'options',
        noDataExpression: true,
        options: [
          { name: 'Federal Procurement', value: 'procurement' },
          { name: 'Sanctions', value: 'sanctions' },
          { name: 'FDA Drug Recalls', value: 'drugRecall' },
          { name: 'NYC Building Permits', value: 'buildingPermit' },
          { name: 'Federal Contract Awards', value: 'contractAward' },
          { name: 'Company (LEI)', value: 'company' },
          { name: 'Healthcare Provider (NPI)', value: 'healthcareProvider' },
        ],
        default: 'procurement',
        description: 'The data resource to access',
      },

      // ─── Operation (resources with search + getNew) ──────────────────
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        displayOptions: {
          show: {
            resource: ['procurement', 'sanctions', 'drugRecall', 'buildingPermit', 'contractAward'],
          },
        },
        options: [
          {
            name: 'Search',
            value: 'search',
            description: 'Search records by keyword',
            action: 'Search records',
          },
          {
            name: 'Get New',
            value: 'getNew',
            description: 'Get new records collected since a timestamp',
            action: 'Get new records',
          },
        ],
        default: 'search',
      },

      // ─── Operation (search-only resources) ───────────────────────────
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        displayOptions: {
          show: {
            resource: ['company', 'healthcareProvider'],
          },
        },
        options: [
          {
            name: 'Search',
            value: 'search',
            description: 'Search records by keyword',
            action: 'Search records',
          },
        ],
        default: 'search',
      },

      // ─── Common: Keyword ─────────────────────────────────────────────
      {
        displayName: 'Keyword',
        name: 'keyword',
        type: 'string',
        default: '',
        description: 'Search keywords (maps to the q parameter)',
      },

      // ─── Common: Limit ───────────────────────────────────────────────
      {
        displayName: 'Limit',
        name: 'limit',
        type: 'number',
        typeOptions: { minValue: 1, maxValue: 100 },
        default: 50,
        description: 'Max number of results to return (1–100)',
      },

      // ─── Since (getNew only) ─────────────────────────────────────────
      {
        displayName: 'Since',
        name: 'since',
        type: 'dateTime',
        default: '',
        displayOptions: {
          show: { operation: ['getNew'] },
        },
        description: 'Return only records collected after this ISO 8601 timestamp',
      },

      // ─── Procurement-specific ────────────────────────────────────────
      {
        displayName: 'NAICS Code',
        name: 'naicsCode',
        type: 'string',
        default: '',
        displayOptions: {
          show: { resource: ['procurement'] },
        },
        description: 'Filter by NAICS industry code (e.g. 541511)',
      },
      {
        displayName: 'Opportunity Type',
        name: 'opportunityType',
        type: 'options',
        options: [
          { name: '(Any)', value: '' },
          { name: 'Solicitation', value: 'Solicitation' },
          { name: 'Award Notice', value: 'Award Notice' },
          { name: 'Special Notice', value: 'Special Notice' },
        ],
        default: '',
        displayOptions: {
          show: { resource: ['procurement'] },
        },
        description: 'Filter by procurement opportunity type',
      },

      // ─── Sanctions-specific ──────────────────────────────────────────
      {
        displayName: 'Entity Type',
        name: 'entityType',
        type: 'options',
        options: [
          { name: '(Any)', value: '' },
          { name: 'Individual', value: 'Individual' },
          { name: 'Entity', value: 'Entity' },
          { name: 'Vessel', value: 'Vessel' },
          { name: 'Aircraft', value: 'Aircraft' },
        ],
        default: '',
        displayOptions: {
          show: { resource: ['sanctions'] },
        },
        description: 'Filter OFAC sanctions by entity type',
      },
      {
        displayName: 'Program',
        name: 'program',
        type: 'string',
        default: '',
        displayOptions: {
          show: { resource: ['sanctions'] },
        },
        description: 'Filter by OFAC sanctions program (e.g. IRAN)',
      },

      // ─── Company-specific ────────────────────────────────────────────
      {
        displayName: 'Company Name',
        name: 'companyName',
        type: 'string',
        default: '',
        required: true,
        displayOptions: {
          show: { resource: ['company'] },
        },
        description: 'Legal entity name to search in the GLEIF LEI registry',
      },

      // ─── Healthcare Provider-specific ────────────────────────────────
      {
        displayName: 'Provider Name',
        name: 'providerName',
        type: 'string',
        default: '',
        required: true,
        displayOptions: {
          show: { resource: ['healthcareProvider'] },
        },
        description: 'Healthcare provider name to search in the NPI registry',
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const returnData: INodeExecutionData[] = [];
    const resource = this.getNodeParameter('resource', 0) as string;
    const operation = this.getNodeParameter('operation', 0) as string;
    const credentials = await this.getCredentials('openDataBestApi');

    for (let i = 0; i < items.length; i++) {
      try {
        const productId = PRODUCT_MAP[resource];
        const keyword = this.getNodeParameter('keyword', i, '') as string;
        const limit = this.getNodeParameter('limit', i, 50) as number;

        const qs: Record<string, string | number> = { limit };
        if (keyword) qs.q = keyword;

        if (operation === 'getNew') {
          const since = this.getNodeParameter('since', i, '') as string;
          if (since) qs.since = since;
        }

        if (resource === 'procurement') {
          const naicsCode = this.getNodeParameter('naicsCode', i, '') as string;
          const opportunityType = this.getNodeParameter('opportunityType', i, '') as string;
          if (naicsCode) qs.naics_code = naicsCode;
          if (opportunityType) qs.opportunity_type = opportunityType;
        }

        if (resource === 'sanctions') {
          const entityType = this.getNodeParameter('entityType', i, '') as string;
          const program = this.getNodeParameter('program', i, '') as string;
          if (entityType) qs.entity_type = entityType;
          if (program) qs.program = program;
        }

        if (resource === 'company') {
          const companyName = this.getNodeParameter('companyName', i, '') as string;
          if (companyName) qs.q = companyName;
        }

        if (resource === 'healthcareProvider') {
          const providerName = this.getNodeParameter('providerName', i, '') as string;
          if (providerName) qs.q = providerName;
        }

        const response = await this.helpers.httpRequest({
          method: 'GET',
          url: `https://opendata.best/api/v1/data/products/${productId}/search`,
          qs,
          headers: {
            'X-API-Key': credentials.apiKey as string,
            Accept: 'application/json',
            'User-Agent': 'n8n-nodes-opendata-best/0.1.0',
          },
        });

        if (response.status === 'error') {
          const errMsg = (response.error as { message?: string } | undefined)?.message ?? 'API error';
          throw new NodeApiError(this.getNode(), { message: errMsg }, { message: errMsg });
        }

        const records: IDataObject[] = (response.data as IDataObject[] | undefined) ?? [];
        for (const record of records) {
          returnData.push({ json: record });
        }
      } catch (error) {
        if (this.continueOnFail()) {
          returnData.push({ json: { error: (error as Error).message } });
          continue;
        }
        throw error;
      }
    }

    return [returnData];
  }
}
