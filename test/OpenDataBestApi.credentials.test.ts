import { OpenDataBestApi } from '../credentials/OpenDataBestApi.credentials';

describe('OpenDataBestApi credentials', () => {
  let credential: OpenDataBestApi;

  beforeEach(() => {
    credential = new OpenDataBestApi();
  });

  it('can be instantiated', () => {
    expect(credential).toBeInstanceOf(OpenDataBestApi);
  });

  it('has correct name', () => {
    expect(credential.name).toBe('openDataBestApi');
  });

  it('has correct displayName', () => {
    expect(credential.displayName).toBe('opendata.best API');
  });

  it('has a documentationUrl', () => {
    expect(credential.documentationUrl).toBe('https://opendata.best/docs');
  });

  it('has exactly one property: apiKey', () => {
    expect(credential.properties).toHaveLength(1);
    expect(credential.properties[0].name).toBe('apiKey');
  });

  it('apiKey field is of type string', () => {
    expect(credential.properties[0].type).toBe('string');
  });

  it('apiKey field is marked as password', () => {
    expect(credential.properties[0].typeOptions?.password).toBe(true);
  });

  it('apiKey field is required', () => {
    expect(credential.properties[0].required).toBe(true);
  });

  it('apiKey field has empty string default', () => {
    expect(credential.properties[0].default).toBe('');
  });
});
