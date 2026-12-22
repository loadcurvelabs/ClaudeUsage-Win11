import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { azureSigningArgs } from '../scripts/azure-signing-args.mjs';

const env = {
  AZURE_TENANT_ID: 'tenant',
  AZURE_SIGNING_ENDPOINT: 'https://weu.codesigning.azure.net/',
  AZURE_SIGNING_ACCOUNT: 'account',
  AZURE_SIGNING_PROFILE: 'profile',
};

describe('azureSigningArgs', () => {
  it('returns no arguments when signing is not configured', () => {
    expect(azureSigningArgs({ ...env, AZURE_SIGNING_PROFILE: '' })).toEqual([]);
  });

  it('passes a publisher name with special characters through to the child process unchanged', () => {
    const publisher = 'A "B" & C $HOME %PATH% Ltd';
    const args = azureSigningArgs({ ...env, AZURE_SIGNING_PUBLISHER: publisher });
    const out = execFileSync(process.execPath, [
      '-e',
      'console.log(JSON.stringify(process.argv.slice(1)))',
      '--',
      ...args,
    ]);
    expect(JSON.parse(out.toString())).toEqual([
      `-c.win.azureSignOptions.publisherName=${publisher}`,
      '-c.win.azureSignOptions.endpoint=https://weu.codesigning.azure.net/',
      '-c.win.azureSignOptions.codeSigningAccountName=account',
      '-c.win.azureSignOptions.certificateProfileName=profile',
    ]);
  });
});
