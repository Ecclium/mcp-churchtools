/**
 * Sends one request of the ChurchTools client in a fixed order (ADR 0057):
 * the check of the tenant, a place of the throttle, the transport, then
 * reading the answer. It writes the fixed events of the operation and
 * passes every error of the transport on unchanged. A write goes the same
 * way, under the same throttle (ADR 0072).
 *
 * @packageDocumentation
 */
import {
  EccliumError,
  type ErrorCode,
  type TenantContext,
} from '@ecclium/mcp-churchtools-plugin-api';

import {
  HttpTransportError,
  type HttpResponse,
  type HttpTransport,
} from '../http/index.js';
import type {
  ChurchToolsMissingEvent,
  ChurchToolsRefusedEvent,
  ChurchToolsStatusEvent,
} from '../logger/index.js';
import type { RequestThrottle } from '../throttle/index.js';
import { readAnswer, statusFailure } from './answer.js';

/** What a request goes through. */
export interface RequestPath {
  /** The origin of the client, which `ctx.instance` must match. */
  readonly origin: string;
  readonly transport: HttpTransport;
  readonly throttle: RequestThrottle;
  /**
   * The calls that took the place of their one write before it was sent,
   * so that the write itself takes none (ADR 0029).
   */
  readonly reserved: WeakSet<TenantContext>;
}

/**
 * A write that failed before the transport was called: another tenant, no
 * place in the own throttle or a call already stopped. Nothing left the
 * process, so the write guard reports it as not sent (ADR 0072).
 *
 * @example
 * ```ts
 * throw new NotSentError('rate_limited', waitMessage('Ecclium', 4));
 * ```
 */
export class NotSentError extends EccliumError {}

/**
 * Tells whether a failed write certainly never left the process: it failed
 * before the transport, or the transport refused its target before any
 * socket (ADR 0072).
 *
 * @param error - What the write threw.
 * @returns Whether nothing was sent.
 * @example
 * ```ts
 * if (sentNothing(error)) report('not sent');
 * ```
 */
export const sentNothing = (error: unknown): boolean =>
  error instanceof NotSentError ||
  (error instanceof HttpTransportError && error.category === 'refused');

/** The limits of one operation. */
export interface OperationLimits {
  /** The most bytes of an answer. */
  readonly maxResponseBytes: number;
  /** The most opening brackets and commas of an answer. */
  readonly maxElements: number;
}

/**
 * The fixed events of one operation, each a name of the catalog of the
 * logger, so that the type check refuses a name without an entry
 * (ADR 0054).
 */
export interface OperationEvents {
  /** An answer with a status other than 200. */
  readonly status: ChurchToolsStatusEvent;
  /** An answer with status 200 that is not read. */
  readonly refused: ChurchToolsRefusedEvent;
  /**
   * An answer with status 404 of an operation that reads one object by its
   * ID: it then ends with `not_found`. Left out, a 404 is `upstream`,
   * because the path of every other operation is fixed and exists.
   */
  readonly missing?: ChurchToolsMissingEvent;
}

/**
 * The message of a rate limit with a wait, in English for the model.
 *
 * @param who - Whose limit it is.
 * @param seconds - The wait in whole seconds.
 * @returns One line.
 */
const waitMessage = (
  who: 'ChurchTools' | 'Ecclium',
  seconds: number,
): string =>
  who === 'ChurchTools'
    ? `ChurchTools limits the number of requests. Wait ${String(seconds)} seconds, then try again.`
    : `Ecclium limits its own requests to ChurchTools. Wait ${String(seconds)} seconds, then try again.`;

// The checks every request passes before the transport: the tenant of
// the call must be the instance of the client, and the throttle must give
// a place (ADR 0057). A write also stops on a call already stopped, uses
// the place it reserved, and fails as not sent (ADR 0072).
const enter = (ctx: TenantContext, path: RequestPath, write = false): void => {
  const Failure = write ? NotSentError : EccliumError;
  if (ctx.instance !== path.origin) {
    ctx.log.error('churchtools_context_mismatch', { code: 'internal' });
    throw new Failure('internal');
  }
  if (write && ctx.signal.aborted) throw new Failure('network');
  if (write && path.reserved.delete(ctx)) return;
  const place = path.throttle.take();
  if (!place.ok) {
    ctx.log.warn('churchtools_throttled', { code: 'rate_limited' });
    throw new Failure(
      'rate_limited',
      waitMessage('Ecclium', place.waitSeconds),
    );
  }
};

/**
 * Takes the place of the one write of a call in the throttle before the
 * write guard uses up its confirmation, so that a full throttle stops the
 * write before anything is counted or kept (ADR 0029). The next write of
 * the call uses it; a call that sends none leaves it taken.
 *
 * @param ctx - The context of the call.
 * @param path - Origin, transport and throttle of the client.
 * @throws {NotSentError} For another tenant and a full throttle.
 * @example
 * ```ts
 * reserveWrite(ctx, path);
 * ```
 */
export function reserveWrite(ctx: TenantContext, path: RequestPath): void {
  if (path.reserved.has(ctx)) return;
  enter(ctx, path, true);
  path.reserved.add(ctx);
}

/** A read answer: its root object and the `date` header, if it came. */
export interface ReadAnswer {
  /** The parsed root object of the answer. */
  readonly root: Readonly<Record<string, unknown>>;
  /** The `date` header as ChurchTools sent it, unchecked. */
  readonly date: string | undefined;
}

/** What a 400 means for a write that knows its cause (ADR 0072). */
export interface BadRequest {
  /** The stable code of the error. */
  readonly code: ErrorCode;
  /** The sentence for the model, in English. */
  readonly message: string;
}

// Logs and throws for an answer whose status is not the one of success.
// Its body is never read, so no value ChurchTools echoes in an error leaves
// the client (ADR 0057).
const failStatus = (
  ctx: TenantContext,
  response: HttpResponse,
  events: Pick<OperationEvents, 'status' | 'missing'>,
  known?: Pick<WriteCall, 'badRequest' | 'unprocessable'>,
): never => {
  if (response.status === 404 && events.missing !== undefined) {
    ctx.log.warn(events.missing, { status: 404, code: 'not_found' });
    throw new EccliumError('not_found');
  }
  const cause =
    response.status === 400
      ? known?.badRequest
      : response.status === 422
        ? known?.unprocessable
        : undefined;
  if (cause !== undefined) {
    ctx.log.warn(events.status, {
      status: response.status,
      code: cause.code,
    });
    throw new EccliumError(cause.code, cause.message);
  }
  const failure = statusFailure(response);
  ctx.log.warn(events.status, {
    status: response.status,
    code: failure.code,
  });
  throw new EccliumError(
    failure.code,
    failure.waitSeconds === undefined
      ? undefined
      : waitMessage('ChurchTools', failure.waitSeconds),
  );
};

/**
 * Sends a GET and reads its answer, keeping the `date` header for a plan,
 * which compares it with the own clock before it writes (ADR 0029).
 *
 * @param ctx - The context of the call.
 * @param path - Origin, transport and throttle of the client.
 * @param url - The target, built by the operation.
 * @param limits - The limits of the operation.
 * @param events - The events of the operation.
 * @returns The parsed root object of an answer with status 200 and its
 *   `date` header.
 * @throws {EccliumError} For another tenant, a full throttle, every status
 *   but 200 and every answer that is not read; errors of the transport as
 *   they are.
 * @example
 * ```ts
 * const { root, date } = await fetchRead(ctx, path, url, limits, events);
 * ```
 */
export async function fetchRead(
  ctx: TenantContext,
  path: RequestPath,
  url: URL,
  limits: OperationLimits,
  events: OperationEvents,
): Promise<ReadAnswer> {
  enter(ctx, path);
  const response = await path.transport.get(url, {
    signal: ctx.signal,
    maxResponseBytes: limits.maxResponseBytes,
  });
  const read = readAnswer(response, { maxElements: limits.maxElements });
  if (read.ok) {
    return Object.freeze({
      __proto__: null,
      root: read.root,
      date: response.headers.date,
    });
  }
  if (read.reason === 'status') return failStatus(ctx, response, events);
  ctx.log.warn(events.refused, { code: read.code });
  throw new EccliumError(read.code);
}

/**
 * Sends a GET and reads its answer.
 *
 * @param ctx - The context of the call.
 * @param path - Origin, transport and throttle of the client.
 * @param url - The target, built by the operation.
 * @param limits - The limits of the operation.
 * @param events - The events of the operation.
 * @returns The parsed root object of an answer with status 200.
 * @throws {EccliumError} For another tenant, a full throttle, every status
 *   but 200 and every answer that is not read; errors of the transport as
 *   they are.
 * @example
 * ```ts
 * const root = await fetchAnswer(ctx, path, url, limits, events);
 * ```
 */
export async function fetchAnswer(
  ctx: TenantContext,
  path: RequestPath,
  url: URL,
  limits: OperationLimits,
  events: OperationEvents,
): Promise<Readonly<Record<string, unknown>>> {
  return (await fetchRead(ctx, path, url, limits, events)).root;
}

/** One write of the client and what it expects back (ADR 0072). */
export interface WriteCall {
  /** POST creates an object, PATCH changes a field of one, PUT replaces one. */
  readonly method: 'POST' | 'PUT' | 'PATCH';
  /** The target, built by the operation, without a query. */
  readonly url: URL;
  /** The body, JSON in UTF-8. */
  readonly body: Uint8Array;
  /** The status of success: 201 for POST, 200 for PATCH. */
  readonly success: 200 | 201;
  /**
   * The event for an answer of success whose body the client does not
   * take. Given, the body of the answer of success is read as JSON; left
   * out, it is not read at all, because its form is not shown and the read
   * after the write shows what changed.
   */
  readonly refused?: ChurchToolsRefusedEvent;
  /**
   * What a 400 means for this operation, when ChurchTools is known to send
   * it for a state of its own rather than for a mistake of the client, such
   * as a title that a page of the category already has (F12, «Titel einer
   * Seite»). Without it, a 400 is internal as for a read.
   */
  readonly badRequest?: BadRequest;
  /**
   * What a 422 means for this operation, when the OpenAPI document names
   * its cause, such as a resource that ChurchTools books only with an
   * appointment. Without it, a 422 is upstream as for a read.
   */
  readonly unprocessable?: BadRequest;
}

/**
 * Sends a write and, when asked, reads its answer of success. The tenant,
 * the throttle and the transport come in the order of a read. ChurchTools
 * may have written whenever this throws after the transport was called,
 * so the caller reads again before deciding (ADR 0072).
 *
 * @param ctx - The context of the call.
 * @param path - Origin, transport and throttle of the client.
 * @param call - Method, target, body and what the write expects back.
 * @param limits - The limits of the answer.
 * @param events - The events of an answer with another status.
 * @returns The parsed root object of the answer of success, or undefined
 *   when its body is not read.
 * @throws {NotSentError} For another tenant, a full throttle and a call
 *   already stopped, before the transport.
 * @throws {EccliumError} For every other status and an answer of success
 *   that is not taken; errors of the transport as they are.
 * @example
 * ```ts
 * await sendWrite(ctx, path, { method: 'PATCH', url, body, success: 200 }, limits, events);
 * ```
 */
export async function sendWrite(
  ctx: TenantContext,
  path: RequestPath,
  call: WriteCall,
  limits: OperationLimits,
  events: Pick<OperationEvents, 'status' | 'missing'>,
): Promise<Readonly<Record<string, unknown>> | undefined> {
  enter(ctx, path, true);
  const options = {
    signal: ctx.signal,
    maxResponseBytes: limits.maxResponseBytes,
    body: call.body,
  };
  const response =
    call.method === 'POST'
      ? await path.transport.post(call.url, options)
      : call.method === 'PUT'
        ? await path.transport.put(call.url, options)
        : await path.transport.patch(call.url, options);
  if (response.status !== call.success) {
    return failStatus(ctx, response, events, call);
  }
  if (call.refused === undefined) return undefined;
  const read = readAnswer(response, {
    maxElements: limits.maxElements,
    status: call.success,
  });
  if (read.ok) return read.root;
  ctx.log.warn(call.refused, { code: read.code });
  throw new EccliumError(read.code);
}

/**
 * Sends a DELETE, which the transport lets reach only one appointment or
 * one booking (ADR 0072), and expects 204 without reading a body. Only the
 * write guard calls it, to take back what Ecclium created (ADR 0029). As
 * for every write, ChurchTools may have deleted whenever this throws after
 * the transport was called, so the caller reads again before deciding.
 *
 * @param ctx - The context of the call.
 * @param path - Origin, transport and throttle of the client.
 * @param url - The target, built by the operation, without a query.
 * @param events - The events of an answer with another status.
 * @returns Nothing once ChurchTools answered 204.
 * @throws {NotSentError} For another tenant, a full throttle and a call
 *   already stopped, before the transport.
 * @throws {EccliumError} For every other status; errors of the transport
 *   as they are.
 * @example
 * ```ts
 * await sendDelete(ctx, path, url, events);
 * ```
 */
export async function sendDelete(
  ctx: TenantContext,
  path: RequestPath,
  url: URL,
  events: Pick<OperationEvents, 'status' | 'missing'>,
): Promise<void> {
  enter(ctx, path, true);
  const response = await path.transport.delete(url, {
    signal: ctx.signal,
    // An answer 204 has no body; the limit only bounds an error.
    maxResponseBytes: 64 * 1024,
  });
  if (response.status !== 204) failStatus(ctx, response, events);
}
