// Anthropic's native API uses x-api-key. Some local gateways expose the same
// Messages API behind a standard Bearer token, so profiles can choose either.
export function anthropicAuthHeaders(apiKey, authMode = 'api-key') {
  const key = String(apiKey || '');
  return authMode === 'bearer'
    ? { authorization: 'Bearer ' + key }
    : { 'x-api-key': key };
}
