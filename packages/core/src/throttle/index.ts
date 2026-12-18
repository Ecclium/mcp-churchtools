/**
 * The throttle of requests to ChurchTools (ADR 0057). The ChurchTools
 * client imports it; the composition root gets it through the subpath
 * `./composition` only to share one throttle across the runs of the runner
 * (ADR 0034).
 *
 * @packageDocumentation
 */
export {
  createRequestThrottle,
  type RequestThrottle,
  type TakeResult,
  type ThrottleOptions,
} from './token-bucket.js';
