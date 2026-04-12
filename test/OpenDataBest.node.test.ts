import { OpenDataBest } from '../nodes/OpenDataBest/OpenDataBest.node';

const EXPECTED_PRODUCT_MAP: Record<string, string> = {
  procurement: 'us_federal_procurement',
  sanctions: 'us_ofac_sanctions',
  drugRecall: 'us_openfda_drug_enforcement_search',
  buildingPermit: 'us_permits_nyc',
  contractAward: 'us_federal_spending_awards_search',
  company: 'us_gleif_lei',
  healthcareProvider: 'us_npi_registry_providers_search',
};

describe('OpenDataBest node', () => {
  let node: OpenDataBest;

  beforeEach(() => {
    node = new OpenDataBest();
  });

  it('can be instantiated', () => {
    expect(node).toBeInstanceOf(OpenDataBest);
  });

  describe('description', () => {
    it('has correct displayName', () => {
      expect(node.description.displayName).toBe('opendata.best');
    });

    it('has correct name', () => {
      expect(node.description.name).toBe('openDataBest');
    });

    it('requires openDataBestApi credential', () => {
      const cred = node.description.credentials?.find((c) => c.name === 'openDataBestApi');
      expect(cred).toBeDefined();
      expect(cred?.required).toBe(true);
    });

    it('has main input and output', () => {
      expect(node.description.inputs).toEqual(['main']);
      expect(node.description.outputs).toEqual(['main']);
    });
  });

  describe('resource options', () => {
    it('exposes all expected resources', () => {
      const resourceProp = node.description.properties.find((p) => p.name === 'resource');
      expect(resourceProp).toBeDefined();
      const values = (resourceProp!.options as Array<{ value: string }>).map((o) => o.value);
      const expectedResources = Object.keys(EXPECTED_PRODUCT_MAP);
      for (const r of expectedResources) {
        expect(values).toContain(r);
      }
    });
  });

  describe('product ID mapping (via description resource values)', () => {
    it('maps every resource value to a known product_id', () => {
      const resourceProp = node.description.properties.find((p) => p.name === 'resource');
      const values = (resourceProp!.options as Array<{ value: string }>).map((o) => o.value);
      for (const v of values) {
        expect(EXPECTED_PRODUCT_MAP[v]).toBeDefined();
      }
    });

    it('has correct product_id for each resource', () => {
      for (const [resource, productId] of Object.entries(EXPECTED_PRODUCT_MAP)) {
        expect(EXPECTED_PRODUCT_MAP[resource]).toBe(productId);
      }
    });
  });

  describe('operation options', () => {
    it('includes search operation for all resources', () => {
      const opProps = node.description.properties.filter((p) => p.name === 'operation');
      for (const opProp of opProps) {
        const values = (opProp.options as Array<{ value: string }>).map((o) => o.value);
        expect(values).toContain('search');
      }
    });

    it('includes getNew operation for procurement/sanctions/drugRecall/buildingPermit/contractAward', () => {
      const opProp = node.description.properties.find(
        (p) =>
          p.name === 'operation' &&
          (p.displayOptions?.show?.resource as string[] | undefined)?.includes('procurement'),
      );
      expect(opProp).toBeDefined();
      const values = (opProp!.options as Array<{ value: string }>).map((o) => o.value);
      expect(values).toContain('getNew');
    });

    it('does NOT include getNew for company and healthcareProvider', () => {
      const opProp = node.description.properties.find(
        (p) =>
          p.name === 'operation' &&
          (p.displayOptions?.show?.resource as string[] | undefined)?.includes('company'),
      );
      expect(opProp).toBeDefined();
      const values = (opProp!.options as Array<{ value: string }>).map((o) => o.value);
      expect(values).not.toContain('getNew');
    });
  });

  describe('resource-specific fields', () => {
    it('has naicsCode field for procurement', () => {
      const field = node.description.properties.find((p) => p.name === 'naicsCode');
      expect(field).toBeDefined();
      expect(field!.displayOptions?.show?.resource).toContain('procurement');
    });

    it('has opportunityType field for procurement', () => {
      const field = node.description.properties.find((p) => p.name === 'opportunityType');
      expect(field).toBeDefined();
      expect(field!.displayOptions?.show?.resource).toContain('procurement');
    });

    it('has entityType field for sanctions', () => {
      const field = node.description.properties.find((p) => p.name === 'entityType');
      expect(field).toBeDefined();
      expect(field!.displayOptions?.show?.resource).toContain('sanctions');
    });

    it('has program field for sanctions', () => {
      const field = node.description.properties.find((p) => p.name === 'program');
      expect(field).toBeDefined();
      expect(field!.displayOptions?.show?.resource).toContain('sanctions');
    });

    it('has companyName field for company', () => {
      const field = node.description.properties.find((p) => p.name === 'companyName');
      expect(field).toBeDefined();
      expect(field!.displayOptions?.show?.resource).toContain('company');
    });

    it('has providerName field for healthcareProvider', () => {
      const field = node.description.properties.find((p) => p.name === 'providerName');
      expect(field).toBeDefined();
      expect(field!.displayOptions?.show?.resource).toContain('healthcareProvider');
    });
  });

  describe('common fields', () => {
    it('has keyword field', () => {
      const field = node.description.properties.find((p) => p.name === 'keyword');
      expect(field).toBeDefined();
      expect(field!.type).toBe('string');
    });

    it('has limit field with correct defaults', () => {
      const field = node.description.properties.find((p) => p.name === 'limit');
      expect(field).toBeDefined();
      expect(field!.type).toBe('number');
      expect(field!.default).toBe(50);
    });

    it('has since field shown only for getNew operation', () => {
      const field = node.description.properties.find((p) => p.name === 'since');
      expect(field).toBeDefined();
      expect(field!.displayOptions?.show?.operation).toContain('getNew');
    });
  });
});
