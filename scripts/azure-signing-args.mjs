/**
 * electron-builder arguments for Azure Artifact Signing (formerly Trusted Signing).
 * Empty unless every signing account detail is present, so unsigned builds keep working.
 * Authentication uses AZURE_TENANT_ID / AZURE_CLIENT_ID / AZURE_CLIENT_SECRET.
 */
export function azureSigningArgs(env) {
  const { AZURE_SIGNING_ENDPOINT, AZURE_SIGNING_ACCOUNT, AZURE_SIGNING_PROFILE, AZURE_TENANT_ID } = env;
  if (!AZURE_SIGNING_ENDPOINT || !AZURE_SIGNING_ACCOUNT || !AZURE_SIGNING_PROFILE || !AZURE_TENANT_ID) {
    console.log('Azure Artifact Signing not configured; building unsigned (or with CSC_LINK if set).');
    return [];
  }
  const publisher = env.AZURE_SIGNING_PUBLISHER || 'Intelliwan Ltd';
  console.log(`Signing with Azure Artifact Signing as "${publisher}".`);
  return [
    `-c.win.azureSignOptions.publisherName=${publisher}`,
    `-c.win.azureSignOptions.endpoint=${AZURE_SIGNING_ENDPOINT}`,
    `-c.win.azureSignOptions.codeSigningAccountName=${AZURE_SIGNING_ACCOUNT}`,
    `-c.win.azureSignOptions.certificateProfileName=${AZURE_SIGNING_PROFILE}`,
  ];
}
