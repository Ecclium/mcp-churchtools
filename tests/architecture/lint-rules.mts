import type { Linter } from 'eslint';

import type { Boundaries, PlaceKey } from './boundaries.mts';
import { moduleStateRule } from './module-state-rule.mts';

// ESLint rules for the code of the packages, generated from boundaries.json
// and loaded by eslint.config.mjs. dependency-cruiser sees imports; these
// rules see what code does with them: writing to stdout or stderr, using
// console, reading the environment, loading modules past the import
// checks, loading modules that make fd 1 or fd 2 non-blocking, starting
// processes, importing the MCP SDK, registering with it, compiling JSON
// schemas with it, opening network connections, listening on a port,
// keeping state at module level and using the writes of the ChurchTools
// client.
//
// Every restriction carries an id such as [arch:stdout] and its ADR in the
// message, so the tests can prove each one on its own. Several restrictions
// share an ESLint rule, and a later configuration block replaces the options
// of that rule as a whole. Each block therefore repeats every restriction it
// does not lift.
//
// The rules read code, not what it does at run time. The ADRs named in the
// messages list what they cannot see.

/** What the rules keep out of the packages, each with its own id. */
export const concernIds = [
  'console',
  'stdout',
  'stderr',
  'process',
  'environment',
  'mcp-sdk',
  'dynamic-import',
  'require',
  'vm',
  'util-module',
  'subprocess',
  'network',
  'diagnostics',
  'mcp-register',
  'mcp-json-schema',
  'module-state',
  'client-writes',
  'ingress',
  'listen',
  'oauth-keys',
  'opentelemetry',
] as const;

type Concern = (typeof concernIds)[number];

/** The ESLint rules that carry the restrictions. */
export const architectureRuleIds: readonly string[] = [
  'no-restricted-globals',
  'no-restricted-imports',
  'no-restricted-properties',
  'no-restricted-syntax',
  'ecclium-arch/no-module-state',
];

/**
 * Comments in a source file that would switch off an architecture rule: an
 * eslint-disable comment without a list of rules, one that names a rule of
 * architectureRuleIds, and an inline configuration of such a rule. ESLint
 * honours them, so a single comment would silence a whole restriction. A
 * comment that switches off another rule stays allowed.
 *
 * @param source - The text of a source file.
 * @returns The offending comments, empty when there are none.
 */
export function architectureDirectives(source: string): string[] {
  const found: string[] = [];
  const directive =
    /\/[*/]\s*(eslint(?:-disable(?:-next-line|-line)?)?)(?=[\s*]|$)([^\n]*)/g;
  for (const [whole, kind, rest = ''] of source.matchAll(directive)) {
    // The rules end at the end of a block comment or before a description
    // after two dashes.
    const text = (rest.split('*/')[0] ?? '').split('--')[0] ?? '';
    const names = text
      .split(',')
      .map((name) => name.trim().split(/[\s:]/)[0] ?? '')
      .filter((name) => name !== '');
    const blanket = kind !== 'eslint' && names.length === 0;
    if (blanket || names.some((name) => architectureRuleIds.includes(name))) {
      found.push(whole.trim());
    }
  }
  return found;
}

/** Concerns that some places may lift, and where boundaries.json lists them. */
const liftable: readonly (readonly [Concern, PlaceKey])[] = [
  ['stdout', 'stdout'],
  ['stderr', 'stderr'],
  ['mcp-sdk', 'mcpSdk'],
  ['network', 'egress'],
  ['mcp-register', 'mcpRegistration'],
  ['environment', 'environment'],
  ['util-module', 'utilModule'],
  ['client-writes', 'writeGuard'],
  ['client-writes', 'rawClient'],
  ['ingress', 'ingress'],
  // The outbound path may import every network module, node:http with
  // createServer included; only the place ingress listens on a port.
  ['listen', 'egress'],
  ['listen', 'ingress'],
];

/** The places of boundaries.json that lift a restriction. */
export const liftingPlaces: readonly PlaceKey[] = [
  ...new Set(liftable.map(([, key]) => key)),
];

const sources = '{ts,mts,cts}';

function messages(boundaries: Boundaries): Record<Concern, string> {
  const adr = (key: PlaceKey): string => `ADR ${boundaries.places[key].adr}`;
  return {
    console:
      '[arch:console] Code in the packages writes through the logger or the output module of the command line, never through console (ADR 0053).',
    stdout: `[arch:stdout] Only the output module of the command line writes to stdout. In the stdio mode stdout carries the MCP protocol (${adr('stdout')}).`,
    stderr: `[arch:stderr] Only the logger, the output module and the start notices of the command line and the start of the elicitation spike in testkit write to stderr (${adr('stderr')}).`,
    process:
      '[arch:process] Use process and globalThis only through a property such as process.exitCode, and never import node:process: its ES module makes fd 1 and fd 2 non-blocking (ADR 0054). Passed on or taken apart, they hide writes to stdout and stderr from these rules (ADR 0053).',
    environment: `[arch:environment] Only the entry of the command line reads the environment, the arguments and the options of Node.js and hands them to the core as parameters. Other code could read the token from them past the Secret, also through the diagnostic report of the process (${adr('environment')}).`,
    'mcp-sdk': `[arch:mcp-sdk] Only the mount in core, the server and the elicitation spike in testkit import the MCP SDK (${adr('mcpSdk')}).`,
    'dynamic-import':
      '[arch:dynamic-import] import() takes a fixed string, so that the architecture checks see what it loads (ADR 0022).',
    require:
      '[arch:require] Modules are loaded only with import, and no code runs from a string: never through node:module, require, process.getBuiltinModule, node:repl, eval or Function, which the architecture checks do not see (ADR 0022).',
    vm: '[arch:vm] Only the tests of the packages load node:vm, to build values of another realm. It runs code from a string, which the architecture checks do not see (ADR 0022).',
    'util-module': `[arch:util-module] Only the command of the command line, for parseArgs, the canary values of testkit and the tests of the packages load node:util. Its ES module makes fd 2 non-blocking, and the writers then lose log and audit lines. Take type checks from node:util/types (${adr('utilModule')}).`,
    subprocess:
      '[arch:subprocess] The packages start no child processes, workers or cluster members, which can share stdout with the MCP protocol (ADR 0053).',
    'mcp-register': `[arch:mcp-register] Only the mount, and in testkit the server of the elicitation spike, register tools, prompts, resources and handlers with the MCP SDK, so that every call runs through the one pipeline (${adr('mcpRegistration')}).`,
    'mcp-json-schema':
      '[arch:mcp-json-schema] Only tests use fromJsonSchema, elicitInput or the JSON Schema validators of the MCP SDK from ./validators or ./_shims. They compile schemas with the bundled Ajv, which resolves URIs with the bundled fast-uri and its known advisories (ADR 0059).',
    'module-state': `[arch:module-state] Code in the packages keeps no mutable state at module level. State that outlives a request is created in the composition root, as a named port or a named exception (${adr('moduleState')}).`,
    network: `[arch:network] Only the outbound path in core opens network connections, after it checks the host allow-list (${adr('egress')}).`,
    'client-writes': `[arch:client-writes] Only the write guard in core and the ChurchTools client itself use the writes of the client, so that nothing writes to ChurchTools past planning, confirmation and audit (${adr('writeGuard')}).`,
    ingress: `[arch:ingress] Only the place ingress of the server imports hono and the Hono adapter of the MCP SDK. It takes the requests over HTTP, with its checks of sign-in, host, origin and body before the handler of the SDK (${adr('ingress')}).`,
    listen: `[arch:listen] Besides the outbound path, which may import every network module, only the place ingress of the server listens on a port, with createServer from node:http and no other name of that module, so that no other code takes connections past its checks (${adr('ingress')}).`,
    'oauth-keys': `[arch:oauth-keys] No code uses createRemoteJWKSet or customFetch of jose or imports a subpath of jose: jose verifies only with a local set of keys, which the outbound path fetches after it checks the host allow-list, so that jose never opens a connection itself (${adr('oauth')}).`,
    opentelemetry:
      '[arch:opentelemetry] No code imports OpenTelemetry or names the option openTelemetry of the MCP SDK, which records spans and metrics with tool names, resource URIs and session ids through a global API that any code in the process can fill (ADR 0053).',
    diagnostics:
      '[arch:diagnostics] No code in the packages imports node:diagnostics_channel. undici publishes the headers of every request there, the token among them, and the answers as well, so a subscriber would read them past the Secret (ADR 0056).',
  };
}

/**
 * Built-in modules that open or resolve network connections, or listen on a
 * port like the inspector. A fixed list: another library that opens
 * connections itself is a new dependency, which the review checks. quic
 * still needs a flag of Node.js, and is listed before it needs none.
 */
const networkModules = [
  'http',
  'https',
  'http2',
  'net',
  'tls',
  'dgram',
  'dns',
  'dns/promises',
  'inspector',
  'inspector/promises',
  'quic',
  // The internal modules behind http and tls, which Node.js still lets
  // code import by name.
  '_http_agent',
  '_http_client',
  '_http_common',
  '_http_incoming',
  '_http_outgoing',
  '_http_server',
  '_tls_common',
  '_tls_wrap',
] as const;

/**
 * Methods and properties of the MCP SDK that register tools, prompts,
 * resources or handlers, remove or announce them, or swap the handler of a
 * registered resource. The rule matches them by name, so the plugin API must
 * not use these names for its own methods. Checked against version 2.6.0 of
 * the SDK (ADR 0053). Since 2.5.0 an instance also takes middleware for a
 * method with use(), and an extension gets an instance and use() in its
 * setup, and acceptResultType() changes how results are read. These names
 * are too common for a rule that matches names, so the mount keeps its
 * instances to itself and the review checks that.
 *
 * The objects that registerTool, registerPrompt and registerResource return
 * can also swap or switch off a handler: update({ callback }), remove(),
 * disable() and enabled on all of them, and the fields handler and executor,
 * which the SDK reads on every request. These names are too common for a
 * rule that matches names, so the mount keeps these objects to itself and
 * the review checks that.
 */
const registration =
  'registerTool|registerPrompt|registerResource|setRequestHandler|setNotificationHandler|fallbackRequestHandler|fallbackNotificationHandler|removeRequestHandler|removeNotificationHandler|registerCapabilities|readCallback';

/**
 * Subpaths of the server package with extensions of the SDK. Since version
 * 2.4.0, ./ext/skills hands out SkillsExtension, whose attach(mcp) registers
 * a resource template, handlers of its own and capabilities on an instance.
 * The name attach is too common for a rule that matches names, so the rule
 * forbids the import of these subpaths outside the places that may register
 * (ADR 0024, ADR 0059). Since 2.6.0 there are also ./ext/tasks, ./ext/events
 * and ./ext/events/node, whose webhook sender opens connections of its own
 * past the outbound path (ADR 0053).
 */
const extensionPaths = '^@modelcontextprotocol/server/ext(/|$)';

/**
 * The class of the SDK whose options take extensions since version 2.5.0.
 * The rule sees it only under this name, and only with the options written
 * in the call, not in a variable or spread in (ADR 0024).
 */
const serverClass = 'McpServer';

/**
 * The packages of OpenTelemetry. The MCP SDK loads its API since version
 * 2.5.0 and records only with the option openTelemetry (ADR 0053).
 */
const openTelemetryPaths = '^@opentelemetry/';

/**
 * The framework of the server over HTTP and the adapter of the SDK for it.
 * Only the place ingress imports them, so no other code takes requests
 * past its checks (ADR 0073).
 */
const ingressPaths = '^(hono|@modelcontextprotocol/hono)(/|$)';

/**
 * Names of jose that fetch a set of keys over the network with the global
 * fetch, past the outbound path: the remote set of keys and the symbols of
 * its options. No place lifts them; the place oauth builds a local set of
 * keys from what the outbound path fetched (ADR 0074). Checked against
 * version 6.2.19 of jose.
 */
const remoteKeyNames = 'createRemoteJWKSet|customFetch';

/**
 * Subpaths of jose. Its entry exports every name the place oauth uses, and a
 * subpath such as ./jwks/remote would hand out the remote set of keys past
 * the check of the names above (ADR 0074).
 */
const josePaths = '^jose/';

/**
 * Names of the MCP SDK that compile a JSON schema with the bundled Ajv, or
 * hand out Ajv itself. Ajv resolves $id and $ref with the bundled fast-uri,
 * which had known advisories up to version 3.1.8 and is checked anew with
 * every version of the SDK. fromJsonSchema compiles with a validator of its
 * own module, so the throwing validator that the mount gives every instance
 * does not cover it. Like registration, the rule matches them by name.
 * Checked against version 2.6.0 of the SDK (ADR 0059).
 */
const jsonSchemaNames =
  'fromJsonSchema|elicitInput|DefaultJsonSchemaValidator|AjvJsonSchemaValidator';

/**
 * Subpaths of the server package that hand out Ajv: ./validators/ajv,
 * ./validators/cf-worker and ./_shims, whose Node.js variant exports Ajv as
 * DefaultJsonSchemaValidator (ADR 0059).
 */
const jsonSchemaPaths =
  '^@modelcontextprotocol/server/(validators|_shims)(/|$)';

/**
 * The one name of node:http the place ingress may import: it listens on a
 * port and opens no connection (ADR 0073).
 */
const listenName = 'createServer';

/** Globals that open network connections. */
const networkGlobals = [
  'fetch',
  'WebSocket',
  'EventSource',
  'XMLHttpRequest',
] as const;

/** A module name with and without the prefix node:. */
const builtin = (...names: readonly string[]): string[] =>
  names.flatMap((name) => [`node:${name}`, name]);

/** A selector for import() or typeof import() of the given built-in modules. */
const importOf = (names: string, node = 'ImportExpression'): string =>
  `${node}[source.value=/^(node:)?(${names})$/]`;

/**
 * Selectors for a declaration of the given globals at module level. A
 * declaration for the type checker hides the global from ESLint, while the
 * code still calls the global at run time.
 */
const declarationsOf = (names: string): string[] => [
  `TSDeclareFunction[id.name=/^(${names})$/]`,
  `VariableDeclaration[declare=true] > VariableDeclarator[id.name=/^(${names})$/]`,
  `ClassDeclaration[declare=true][id.name=/^(${names})$/]`,
];

/**
 * The network modules as alternatives for a selector, which ends its regular
 * expression at the first slash.
 */
const networkNames = networkModules
  .map((name) => name.replace('/', String.raw`\x2F`))
  .join('|');

/** Rule settings for code that may do what `allowed` names, and no more. */
function restrictions(
  message: Record<Concern, string>,
  allowed: ReadonlySet<Concern>,
): Record<string, Linter.RuleEntry> {
  const forbid = (concern: Concern): boolean => !allowed.has(concern);
  // Output to a file descriptor or its device file: 1 is stdout, 2 is
  // stderr. A selector ends its regular expression at the first slash, so a
  // slash inside one is written as \x2F.
  const writesTo = (fd: 1 | 2, concern: Concern) => [
    {
      selector: `CallExpression[arguments.0.value=${String(fd)}]:matches([callee.name=/^(write|writeSync|writeFile|writeFileSync|appendFile|appendFileSync)$/], [callee.property.name=/^(write|writeSync|writeFile|writeFileSync|appendFile|appendFileSync)$/])`,
      message: message[concern],
    },
    {
      selector: `Property[key.name='fd'][value.value=${String(fd)}]`,
      message: message[concern],
    },
    {
      selector: String.raw`Literal[value=/^\x2F(dev\x2F(${fd === 1 ? 'stdout' : 'stderr'}|fd\x2F${String(fd)})|proc\x2Fself\x2Ffd\x2F${String(fd)})$/]`,
      message: message[concern],
    },
  ];
  const whole = (concern: Concern, ...names: readonly string[]) =>
    builtin(...names).map((name) => ({ name, message: message[concern] }));
  return {
    'no-restricted-globals': [
      'error',
      { name: 'console', message: message.console },
      { name: 'eval', message: message.require },
      { name: 'Function', message: message.require },
      ...(forbid('network')
        ? networkGlobals.map((name) => ({ name, message: message.network }))
        : []),
    ],
    'no-restricted-properties': [
      'error',
      ...['globalThis', 'global'].flatMap((object) => [
        { object, property: 'console', message: message.console },
        { object, property: 'process', message: message.process },
        { object, property: 'eval', message: message.require },
        { object, property: 'Function', message: message.require },
        ...(forbid('network')
          ? networkGlobals.map((property) => ({
              object,
              property,
              message: message.network,
            }))
          : []),
      ]),
      ...['getBuiltinModule', 'binding', 'dlopen'].map((property) => ({
        object: 'process',
        property,
        message: message.require,
      })),
      ...(forbid('stdout')
        ? [{ object: 'process', property: 'stdout', message: message.stdout }]
        : []),
      ...(forbid('environment')
        ? ['env', 'argv', 'execArgv', 'report'].map((property) => ({
            object: 'process',
            property,
            message: message.environment,
          }))
        : []),
      ...(forbid('stderr')
        ? ['stderr', 'emitWarning', '_rawDebug'].map((property) => ({
            object: 'process',
            property,
            message: message.stderr,
          }))
        : []),
    ],
    'no-restricted-imports': [
      'error',
      {
        paths: [
          ...whole('console', 'console'),
          // Every import of node:process, also a single name: its ES
          // module makes fd 1 and fd 2 non-blocking. One concern for all
          // names, so that an import reports once.
          ...whole('process', 'process'),
          ...whole('diagnostics', 'diagnostics_channel'),
          ...(forbid('util-module') ? whole('util-module', 'util', 'sys') : []),
          ...(forbid('stdout') ? whole('stdout', 'tty') : []),
          ...whole('require', 'module', 'repl'),
          ...(forbid('vm') ? whole('vm', 'vm') : []),
          ...whole('subprocess', 'child_process', 'worker_threads', 'cluster'),
          {
            name: 'jose',
            importNames: ['createRemoteJWKSet', 'customFetch', 'jwksCache'],
            message: message['oauth-keys'],
          },
          ...(forbid('network')
            ? [
                ...whole(
                  'network',
                  ...networkModules.filter((name) => name !== 'http'),
                ),
                // node:http: createServer is the concern listen, which
                // the place ingress lifts. Every other name, the default
                // import and import * stay the concern network. An import
                // without names is caught by no-restricted-syntax below,
                // which allowImportNames does not report.
                ...builtin('http').flatMap((name) => [
                  ...(forbid('listen')
                    ? [
                        {
                          name,
                          importNames: [listenName],
                          message: message.listen,
                        },
                      ]
                    : []),
                  {
                    name,
                    allowImportNames: [listenName],
                    message: message.network,
                  },
                ]),
              ]
            : []),
        ],
        patterns: [
          { regex: josePaths, message: message['oauth-keys'] },
          { regex: openTelemetryPaths, message: message.opentelemetry },
          ...(forbid('mcp-sdk')
            ? [
                {
                  regex: '^@modelcontextprotocol/',
                  message: message['mcp-sdk'],
                },
              ]
            : []),
          ...(forbid('mcp-json-schema')
            ? [
                {
                  regex: jsonSchemaPaths,
                  message: message['mcp-json-schema'],
                },
              ]
            : []),
          ...(forbid('mcp-register')
            ? [{ regex: extensionPaths, message: message['mcp-register'] }]
            : []),
          ...(forbid('ingress')
            ? [{ regex: ingressPaths, message: message.ingress }]
            : []),
          ...(forbid('network')
            ? [{ regex: '^undici(/|$)', message: message.network }]
            : []),
        ],
      },
    ],
    'no-restricted-syntax': [
      'error',
      { selector: importOf('console'), message: message.console },
      ...declarationsOf('console').map((selector) => ({
        selector,
        message: message.console,
      })),
      { selector: importOf('process'), message: message.process },
      {
        selector: importOf('process', 'TSImportType'),
        message: message.process,
      },
      ...(forbid('util-module')
        ? ['ImportExpression', 'TSImportType'].map((node) => ({
            selector: importOf('util|sys', node),
            message: message['util-module'],
          }))
        : []),
      ...['ImportExpression', 'TSImportType'].map((node) => ({
        selector: importOf('diagnostics_channel', node),
        message: message.diagnostics,
      })),
      { selector: importOf('module|repl'), message: message.require },
      ...(forbid('vm')
        ? [{ selector: importOf('vm'), message: message.vm }]
        : []),
      {
        selector: importOf('child_process|worker_threads|cluster'),
        message: message.subprocess,
      },
      {
        selector:
          "CallExpression[callee.type='Identifier'][callee.name='require']",
        message: message.require,
      },
      {
        // process or the global object as a value: anything but a property
        // read such as process.env or process['env'], and not a property
        // name or key that happens to read process.
        selector: [
          'Identifier[name=/^(process|globalThis|global)$/]:not(',
          'MemberExpression[computed=false] > Identifier.object, ',
          "MemberExpression[computed=true][property.type='Literal'] > Identifier.object, ",
          'MemberExpression > Identifier.property, ',
          'Property > Identifier.key, ',
          'PropertyDefinition > Identifier.key, ',
          'MethodDefinition > Identifier.key, ',
          'TSPropertySignature > Identifier.key',
          ')',
        ].join(''),
        message: message.process,
      },
      {
        selector: "ImportExpression:not([source.type='Literal'])",
        message: message['dynamic-import'],
      },
      ...(forbid('stdout')
        ? [
            ...writesTo(1, 'stdout'),
            { selector: importOf('tty'), message: message.stdout },
          ]
        : []),
      ...(forbid('stderr') ? writesTo(2, 'stderr') : []),
      ...(forbid('environment')
        ? [
            // parseArgs without args reads process.argv itself. An option
            // that happens to be named args hides the call from this rule.
            "CallExpression[callee.name='parseArgs']:not(:has(Property[key.name='args']))",
            "CallExpression[callee.property.name='parseArgs']:not(:has(Property[key.name='args']))",
          ].map((selector) => ({ selector, message: message.environment }))
        : []),
      ...(forbid('mcp-sdk')
        ? ['ImportExpression', 'TSImportType'].map((node) => ({
            selector: String.raw`${node}[source.value=/^@modelcontextprotocol\x2F/]`,
            message: message['mcp-sdk'],
          }))
        : []),
      ...(forbid('mcp-register')
        ? [
            // Any access, not only a call: a method passed on or bound
            // registers just as well, and so does an assignment to a
            // fallback handler. A key built from a variable or by
            // concatenation is not seen.
            `MemberExpression[property.name=/^(${registration})$/]`,
            `MemberExpression[property.value=/^(${registration})$/]`,
            `MemberExpression[property.type='TemplateLiteral'][property.quasis.0.value.cooked=/^(${registration})$/]`,
            `ObjectPattern > Property[key.name=/^(${registration})$/]`,
            `ObjectPattern > Property[key.value=/^(${registration})$/]`,
            // Extensions in the options of an instance: their setup gets
            // the instance and registers on it. The name extensions is too
            // common for a rule that matches it everywhere.
            `NewExpression[callee.name='${serverClass}'] > ObjectExpression > Property[key.name='extensions']`,
            `NewExpression[callee.name='${serverClass}'] > ObjectExpression > Property[key.value='extensions']`,
            ...['ImportExpression', 'TSImportType'].map(
              (node) =>
                `${node}[source.value=/${extensionPaths.replaceAll('/', String.raw`\x2F`)}/]`,
            ),
          ].map((selector) => ({ selector, message: message['mcp-register'] }))
        : []),
      ...(forbid('client-writes')
        ? [
            // Any access to a property named writes, not only a call:
            // the group of writes passed on writes just as well. The rule
            // matches the name, so no other code in the packages may read
            // a property of that name, and the name as the second argument
            // of any call, such as Reflect.get. A key built from a variable
            // or by concatenation, a spread of the client and Object.values
            // or Object.entries are not seen; the review checks those
            // (ADR 0072).
            "MemberExpression[property.name='writes']",
            "MemberExpression[property.value='writes']",
            "MemberExpression[property.type='TemplateLiteral'][property.quasis.0.value.cooked='writes']",
            "ObjectPattern > Property[key.name='writes']",
            "ObjectPattern > Property[key.value='writes']",
            "ObjectPattern > Property[key.type='TemplateLiteral'][key.quasis.0.value.cooked='writes']",
            "CallExpression[arguments.1.value='writes']",
            "CallExpression[arguments.1.type='TemplateLiteral'][arguments.1.quasis.0.value.cooked='writes']",
          ].map((selector) => ({
            selector,
            message: message['client-writes'],
          }))
        : []),
      ...(forbid('ingress')
        ? ['ImportExpression', 'TSImportType'].map((node) => ({
            selector: `${node}[source.value=/${ingressPaths.replaceAll('/', String.raw`\x2F`)}/]`,
            message: message.ingress,
          }))
        : []),
      // Any mention of a name of the remote set of keys of jose, and any
      // import of a subpath of jose, in every place (ADR 0074).
      ...[
        `Identifier[name=/^(${remoteKeyNames})$/]`,
        `MemberExpression[property.value=/^(${remoteKeyNames})$/]`,
        `MemberExpression[property.type='TemplateLiteral'][property.quasis.0.value.cooked=/^(${remoteKeyNames})$/]`,
        `ObjectPattern > Property[key.value=/^(${remoteKeyNames})$/]`,
        ...['ImportExpression', 'TSImportType'].map(
          (node) =>
            `${node}[source.value=/${josePaths.replaceAll('/', String.raw`\x2F`)}/]`,
        ),
      ].map((selector) => ({ selector, message: message['oauth-keys'] })),
      // Any mention of the option, not only in the options of a
      // constructor, and any import of OpenTelemetry, in every place (ADR
      // 0053).
      ...[
        "Property[key.name='openTelemetry']",
        "Property[key.value='openTelemetry']",
        "Property[key.type='TemplateLiteral'][key.quasis.0.value.cooked='openTelemetry']",
        "CallExpression[arguments.1.value='openTelemetry']",
        "MemberExpression[property.name='openTelemetry']",
        "MemberExpression[property.value='openTelemetry']",
        "MemberExpression[property.type='TemplateLiteral'][property.quasis.0.value.cooked='openTelemetry']",
        ...['ImportExpression', 'TSImportType'].map(
          (node) =>
            `${node}[source.value=/${openTelemetryPaths.replaceAll('/', String.raw`\x2F`)}/]`,
        ),
      ].map((selector) => ({ selector, message: message.opentelemetry })),
      ...(forbid('mcp-json-schema')
        ? [
            // Any mention of a name, not only a call: an import or export,
            // a property read, a destructured key or a type. A key built
            // from a variable or by concatenation is not seen.
            `Identifier[name=/^(${jsonSchemaNames})$/]`,
            `MemberExpression[property.value=/^(${jsonSchemaNames})$/]`,
            `MemberExpression[property.type='TemplateLiteral'][property.quasis.0.value.cooked=/^(${jsonSchemaNames})$/]`,
            `ObjectPattern > Property[key.value=/^(${jsonSchemaNames})$/]`,
            ...['ImportExpression', 'TSImportType'].map(
              (node) =>
                `${node}[source.value=/${jsonSchemaPaths.replaceAll('/', String.raw`\x2F`)}/]`,
            ),
          ].map((selector) => ({
            selector,
            message: message['mcp-json-schema'],
          }))
        : []),
      ...(forbid('network')
        ? declarationsOf(networkGlobals.join('|')).map((selector) => ({
            selector,
            message: message.network,
          }))
        : []),
      ...(forbid('network')
        ? [
            {
              // import 'node:http', import {} from 'node:http' and
              // export {} from 'node:http' load the module without a
              // name, which allowImportNames lets pass.
              selector: String.raw`:matches(ImportDeclaration, ExportNamedDeclaration)[specifiers.length=0][source.value=/^(node:)?http$/]`,
              message: message.network,
            },
            {
              // import http = require('node:http') of TypeScript, which
              // no-restricted-imports does not see, for every network
              // module.
              selector: `TSImportEqualsDeclaration > TSExternalModuleReference[expression.value=/^(node:)?(${networkNames})$/]`,
              message: message.network,
            },
          ]
        : []),
      ...(forbid('network')
        ? ['ImportExpression', 'TSImportType'].flatMap((node) => [
            {
              selector: importOf(networkNames, node),
              message: message.network,
            },
            {
              selector: String.raw`${node}[source.value=/^undici(\x2F|$)/]`,
              message: message.network,
            },
          ])
        : []),
    ],
  };
}

/**
 * Builds the configuration blocks: one for all code in the packages, then
 * one for each place that lifts a restriction. Longer paths come later, so
 * a place inside another one wins and keeps what the outer place allows.
 * The rule against state at module level has its own block, because it is
 * not one of the shared ESLint rules; tests and the files of moduleState are
 * exempt from it.
 *
 * @param boundaries - The checked content of boundaries.json.
 * @returns Flat configuration blocks for ESLint.
 */
export function architectureLintConfig(
  boundaries: Boundaries,
): Linter.Config[] {
  const message = messages(boundaries);
  const lifted = liftable.flatMap(([concern, key]) =>
    boundaries.places[key].paths.map((path) => ({ concern, path })),
  );
  const paths = [...new Set(lifted.map((entry) => entry.path))].sort(
    (a, b) => a.length - b.length,
  );
  // Tests of the packages may load node:util: some check what Node.js
  // prints with inspect. They may load node:vm to build values of another
  // realm. They may also compile JSON schemas with the Ajv
  // of the MCP SDK, to check results against the schema the mount reports
  // and to prove that elicitInput meets the throwing validator (ADR 0059).
  // The build leaves out *.test.ts only, so only that form counts as a
  // test. A later block replaces the rules as a whole, so each block has a
  // sibling for its tests that lifts both as well.
  const forTests = (allowed: ReadonlySet<Concern>): Set<Concern> =>
    new Set([...allowed, 'util-module', 'vm', 'mcp-json-schema']);
  const tests = 'packages/*/src/**/*.test.ts';
  return [
    {
      name: 'architecture: packages',
      files: [`packages/*/src/**/*.${sources}`],
      rules: restrictions(message, new Set()),
    },
    {
      name: 'architecture: packages (tests)',
      files: [tests],
      rules: restrictions(message, forTests(new Set())),
    },
    ...paths.flatMap((path) => {
      const allowed = new Set(
        lifted
          .filter((entry) => path.startsWith(entry.path))
          .map((entry) => entry.concern),
      );
      const block: Linter.Config = {
        name: `architecture: ${path}`,
        files: [path.endsWith('/') ? `${path}**/*.${sources}` : path],
        rules: restrictions(message, allowed),
      };
      return path.endsWith('/')
        ? [
            block,
            {
              name: `architecture: ${path} (tests)`,
              files: [`${path}**/*.test.ts`],
              rules: restrictions(message, forTests(allowed)),
            },
          ]
        : [block];
    }),
    {
      name: 'architecture: module state',
      files: [`packages/*/src/**/*.${sources}`],
      ignores: [
        // Only the form that Vitest runs and the build leaves out: a file
        // that ships is never treated as a test.
        'packages/*/src/**/*.test.ts',
        ...boundaries.places.moduleState.paths,
      ],
      plugins: {
        'ecclium-arch': { rules: { 'no-module-state': moduleStateRule } },
      },
      rules: {
        'ecclium-arch/no-module-state': [
          'error',
          { message: message['module-state'] },
        ],
      },
    },
  ];
}
