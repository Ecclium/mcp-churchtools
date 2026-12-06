import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  type BundleFileSystem,
  type BundleSecrets,
  type BundleValues,
  bundleFilePaths,
  bundleFilesOf,
  bundleFolders,
  existingFilesOf,
  policyText,
  providersText,
  serverEnvText,
  writeBundle,
} from './files.js';

// The files of `ecclium init`: their texts and rights, and how they are
// written into a real temporary folder or through file functions that
// fail where a test wants. All values are made up.

const values: BundleValues = Object.freeze({
  churchtoolsUrl: 'https://example.church.tools',
  timeZone: 'Europe/Zurich',
  toolsets: 'wiki',
  oauthIssuer: undefined,
  oauthResource: undefined,
  inquiriesTo: 'Sekretariat der Gemeinde',
  provider: Object.freeze({
    vendor: 'example',
    model: 'model-1',
    hostingCountry: 'CH',
    endpoint: 'https://api.example.org/v1/chat/completions',
    structuredOutput: false,
    transferBasis: undefined,
  }),
});

const secrets: BundleSecrets = Object.freeze({
  serverToken: 'server-token',
  runnerToken: 'runner-token',
  modelKey: 'model-key',
  serverMacKey: 'a'.repeat(64),
  runnerMacKey: 'b'.repeat(64),
  pseudonymKey: 'c'.repeat(64),
  httpTokens: 'version: 1\ntokens: []\n',
  egressAcl: 'example.church.tools\n',
});

const bundle = bundleFilesOf(values, secrets);

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});
const folder = (): string => {
  const made = mkdtempSync(join(tmpdir(), 'ecclium-init-files-'));
  folders.push(made);
  return made;
};

/** Every path below a folder, folders with a slash at the end. */
const treeOf = (root: string): string[] =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .map((entry) => {
      const path = join(entry.parentPath, entry.name).slice(root.length + 1);
      return entry.isDirectory() ? `${path}/` : path;
    })
    .sort();

describe('bundleFilesOf', () => {
  it('gives every file once, in order, secrets only for the owner', () => {
    expect(bundle.map((file) => file.path)).toEqual(bundleFilePaths);
    for (const file of bundle) {
      expect(file.mode, file.path).toBe(
        file.path.startsWith('secrets/') ? 0o600 : 0o644,
      );
      expect(file.text.endsWith('\n'), file.path).toBe(true);
    }
    const text = (path: string): string =>
      bundle.find((file) => file.path === path)?.text ?? '';
    expect(text('secrets/server/ct_token_server')).toBe('server-token\n');
    expect(text('secrets/runner/ct_token_runner')).toBe('runner-token\n');
    expect(text('secrets/runner/model_api_key')).toBe('model-key\n');
    expect(text('secrets/server/http-tokens.yaml')).toBe(secrets.httpTokens);
    expect(text('egress/targets.conf')).toBe(secrets.egressAcl);
  });

  it('keeps tokens and keys out of the files that are not secret', () => {
    for (const file of bundle.filter(
      (entry) => !entry.path.startsWith('secrets/'),
    )) {
      for (const secret of [
        secrets.serverToken,
        secrets.runnerToken,
        secrets.modelKey,
        secrets.serverMacKey,
        secrets.runnerMacKey,
        secrets.pseudonymKey,
      ]) {
        expect(file.text, file.path).not.toContain(secret);
      }
    }
  });

  it('switches the OAuth mode on only with issuer and resource', () => {
    expect(serverEnvText(values)).not.toContain('ECCLIUM_OAUTH_');
    const oauth = serverEnvText({
      ...values,
      oauthIssuer: 'https://login.example.org/realms/demo-tenant',
      oauthResource: 'https://mcp.example.org/mcp',
    });
    expect(oauth).toContain(
      'ECCLIUM_OAUTH_ISSUER=https://login.example.org/realms/demo-tenant\n',
    );
    expect(oauth).toContain(
      'ECCLIUM_OAUTH_RESOURCE=https://mcp.example.org/mcp\n',
    );
  });

  it('quotes the answers in YAML, so that none can add a key', () => {
    const policy = policyText({ inquiriesTo: 'A: "b"\nunattended: x' });
    expect(policy).toContain(
      String.raw`  inquiriesTo: "A: \"b\"\nunattended: x"`,
    );
    expect(policy.match(/^unattended:/gm)).toEqual(['unattended:']);
    expect(providersText(values)).not.toContain('transferBasis');
    expect(
      providersText({
        provider: { ...values.provider, transferBasis: 'adequacy_decision' },
      }),
    ).toContain('    transferBasis: "adequacy_decision"\n');
  });
});

describe('existingFilesOf', () => {
  it('names the files of the bundle that are there, a link too', () => {
    const root = folder();
    expect(existingFilesOf(root)).toEqual([]);
    mkdirSync(join(root, 'secrets/runner'), { recursive: true });
    writeFileSync(join(root, 'secrets/runner/model_api_key'), 'x\n');
    writeFileSync(join(root, 'server.env'), '');
    // A link that leads nowhere counts: writing would follow it.
    symlinkSync(join(root, 'nowhere'), join(root, 'runner.env'));
    expect(existingFilesOf(root)).toEqual([
      'server.env',
      'runner.env',
      'secrets/runner/model_api_key',
    ]);
  });
});

describe('writeBundle', () => {
  it('writes every file with its rights and the missing folders', () => {
    const root = folder();
    mkdirSync(join(root, 'config'), { mode: 0o750 });
    expect(writeBundle(root, bundle)).toEqual({ ok: true });
    for (const file of bundle) {
      const path = join(root, file.path);
      expect(readFileSync(path, 'utf8'), file.path).toBe(file.text);
      expect(lstatSync(path).mode & 0o777, file.path).toBe(file.mode);
    }
    for (const made of bundleFolders.filter(
      (entry) => entry.path !== 'config',
    )) {
      expect(lstatSync(join(root, made.path)).mode & 0o777, made.path).toBe(
        made.mode,
      );
    }
    // A folder that was there keeps its rights.
    expect(lstatSync(join(root, 'config')).mode & 0o777).toBe(0o750);
  });

  it('never overwrites a file that appeared and removes what it wrote', () => {
    const root = folder();
    mkdirSync(join(root, 'secrets/runner'), { recursive: true, mode: 0o700 });
    writeFileSync(join(root, 'secrets/runner/model_api_key'), 'mine\n');
    const before = treeOf(root);
    expect(writeBundle(root, bundle)).toEqual({ ok: false, code: 'exists' });
    expect(treeOf(root)).toEqual(before);
    expect(
      readFileSync(join(root, 'secrets/runner/model_api_key'), 'utf8'),
    ).toBe('mine\n');
  });

  /** File functions in memory that fail where the test says. */
  const memory = (fail: {
    readonly create?: string;
    readonly code?: string;
    readonly unlink?: boolean;
  }) => {
    const present = new Set<string>();
    const files: BundleFileSystem = {
      lstat: (path) => {
        if (!present.has(path)) throw new Error('missing');
        return {};
      },
      mkdir: (path) => present.add(path),
      rmdir: (path) => present.delete(path),
      create: (path) => {
        if (path.endsWith(fail.create ?? '\0')) {
          throw Object.assign(new Error('fails'), { code: fail.code });
        }
        present.add(path);
      },
      unlink: (path) => {
        if (fail.unlink === true) throw new Error('stays');
        present.delete(path);
      },
    };
    return { files, present };
  };

  it('tells a failed write from one that left files behind', () => {
    const failed = memory({ create: 'runner_mac_key', code: 'ENOSPC' });
    expect(writeBundle('/bundle', bundle, failed.files)).toEqual({
      ok: false,
      code: 'failed',
    });
    expect(failed.present.size).toBe(0);

    const left = memory({
      create: 'runner_mac_key',
      code: 'ENOSPC',
      unlink: true,
    });
    expect(writeBundle('/bundle', bundle, left.files)).toEqual({
      ok: false,
      code: 'left',
    });
    expect(left.present.size).toBeGreaterThan(0);
  });
});
