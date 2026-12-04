/**
 * The OAuth mode of the server over HTTP (ADR 0074): the check of a JWT
 * access token of the sign-in service of the operator against a local set
 * of its keys. The only place that imports jose.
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
