/**
 * The OAuth mode of the server over HTTP (ADR 0074): the check of a JWT
 * access token of the sign-in service of the operator against a local set
 * of its keys, the metadata of the service that name the address of its
 * keys, and the cache of the keys, which reads them through the outbound
 * path. The only place that imports jose.
 *
 * @packageDocumentation
 */
export {
  createJwtCheck,
  isOAuthScopeName,
  isOAuthSubject,
  type JwtCheck,
  type JwtCheckOptions,
  jwtClockToleranceSeconds,
  maxJwtLength,
  maxOAuthSubjectLength,
  type OAuthScopeNames,
} from './check.js';
export {
  createOAuthKeyCache,
  type OAuthKeyCache,
  type OAuthKeyCacheOptions,
  type OAuthKeysFetchOutcome,
  type OAuthKeysLoad,
  oauthKeysMaxAgeMs,
  type OAuthKeysProblem,
  type OAuthKeysRead,
  oauthKeysRefetchMs,
  oauthKeysRetryMs,
} from './key-cache.js';
export {
  type OAuthClientDocuments,
  oauthMetadataPaths,
  type OAuthMetadataOptions,
  type OAuthMetadataProblem,
  type OAuthMetadataResult,
  type OAuthRead,
  readOAuthMetadata,
} from './metadata.js';
export {
  createOAuthKeySet,
  createStaticOAuthKeySource,
  defaultOAuthAlgorithms,
  isOAuthAlgorithm,
  maxOAuthKeyIdLength,
  maxOAuthKeys,
  type OAuthAlgorithm,
  oauthAlgorithms,
  type OAuthKeySet,
  type OAuthKeySetProblem,
  type OAuthKeySetResult,
  type OAuthKeysFor,
  type OAuthKeySource,
} from './keys.js';
