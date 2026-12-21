// fix-perms of the bundle for self-hosting (ADR 0078, ADR 0036): hands
// config/, secrets/server/, secrets/runner/ and the four volumes to the
// user of the images, UID 65532, so that the strict check of owner and
// mode in core accepts them.
//
//   docker compose --profile setup run --rm fix-perms
//
// It runs as root in the image of the runner, without network and with
// only the capabilities CHOWN and FOWNER. Without DAC_OVERRIDE and
// DAC_READ_SEARCH root cannot enter a folder of another user with 700, so
// every folder is opened first, then its entries change hands, and then it
// closes, from the bottom up. A second run finds everything handed over
// and leaves it so; it counts only what it changes, so that it says so.
//
// - Volumes: the folder itself with 700, its content is Ecclium's.
// - secrets/server and secrets/runner: folders 700, files 400. The folder
//   secrets itself stays with the operator, with 700.
// - config: folders 755, files 644, so that the operator keeps reading
//   them, except config/stop, which stays the operator's: only the write
//   bits of group and others go, as the start of the runner demands.
//
// A link, a file with a second name, or anything that is neither file nor
// folder is refused and left as it is: chown would change the target of a
// link, or a file elsewhere under a second name. Messages name the path in
// the bundle, never one in the container.
import { chmodSync, chownSync, lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

const user = 65532;
const mounts = '/v';
const volumes = ['server-state', 'server-keys', 'runner-state', 'runner-keys'];
const secretFolders = ['server', 'runner'];

const refused = [];
const counted = { files: 0, folders: 0, volumes: 0 };

const shown = (path) => path.slice(mounts.length + 1);

const say = (line) => {
  process.stdout.write(`${line}\n`);
};

// Whether an entry may change hands; a refusal is noted.
const acceptable = (path, stats) => {
  if (stats.isSymbolicLink()) {
    refused.push(
      `${shown(path)} ist ein Link. Legen Sie dort die Datei oder den Ordner selbst ab: Ecclium nimmt keine Links an.`,
    );
    return false;
  }
  if (stats.isDirectory()) return true;
  if (!stats.isFile()) {
    refused.push(`${shown(path)} ist weder eine Datei noch ein Ordner.`);
    return false;
  }
  if (stats.nlink !== 1) {
    refused.push(
      `${shown(path)} hat einen zweiten Namen, einen harten Link. Legen Sie eine eigene Kopie ab.`,
    );
    return false;
  }
  return true;
};

// Whether an entry, as it was before this run, differs from what it gets.
const differs = (stats, mode) =>
  stats.uid !== user || stats.gid !== user || (stats.mode & 0o7777) !== mode;

// Hands an entry over; gives whether that changed it. The stats are those
// before this run opened it.
const handOver = (path, mode, stats) => {
  chownSync(path, user, user);
  chmodSync(path, mode);
  return differs(stats, mode);
};

// A folder and everything below it, files with fileMode, folders with
// folderMode. Opened for root first, closed after its entries.
const handOverTree = (folder, fileMode, folderMode, folderStats) => {
  chmodSync(folder, 0o755);
  for (const name of readdirSync(folder).sort()) {
    const path = join(folder, name);
    const stats = lstatSync(path);
    if (!acceptable(path, stats)) continue;
    if (stats.isDirectory()) {
      handOverTree(path, fileMode, folderMode, stats);
    } else if (handOver(path, fileMode, stats)) {
      counted.files += 1;
    }
  }
  if (handOver(folder, folderMode, folderStats)) counted.folders += 1;
};

// The stats of a folder that may be handed over, or undefined after a
// refusal.
const folderAt = (path, missing) => {
  let stats;
  try {
    stats = lstatSync(path);
  } catch {
    refused.push(missing);
    return undefined;
  }
  if (!acceptable(path, stats)) return undefined;
  if (!stats.isDirectory()) {
    refused.push(`${shown(path)} ist kein Ordner.`);
    return undefined;
  }
  return stats;
};

if (process.getuid?.() !== 0) {
  say(
    'fix-perms läuft nur als root, über «docker compose --profile setup run --rm fix-perms».',
  );
  process.exit(77);
}

try {
  for (const volume of volumes) {
    const path = join(mounts, volume);
    const stats = folderAt(path, `Das Volume ${volume} ist nicht eingebunden.`);
    if (stats === undefined) continue;
    if (handOver(path, 0o700, stats)) counted.volumes += 1;
  }

  const secrets = join(mounts, 'secrets');
  if (folderAt(secrets, 'Der Ordner secrets fehlt neben docker-compose.yml.')) {
    // Only searched, never listed: the names below are known.
    chmodSync(secrets, 0o711);
    for (const name of secretFolders) {
      const path = join(secrets, name);
      const stats = folderAt(path, `Der Ordner secrets/${name} fehlt.`);
      if (stats !== undefined) handOverTree(path, 0o400, 0o700, stats);
    }
    chmodSync(secrets, 0o700);
  }

  const config = join(mounts, 'config');
  const configStats = folderAt(
    config,
    'Der Ordner config fehlt neben docker-compose.yml.',
  );
  if (configStats !== undefined) {
    chmodSync(config, 0o755);
    for (const name of readdirSync(config).sort()) {
      const path = join(config, name);
      const stats = lstatSync(path);
      if (!acceptable(path, stats)) continue;
      if (name === 'stop') {
        // The kill switches stay the operator's (ADR 0036).
        if (stats.isDirectory()) chmodSync(path, stats.mode & 0o755);
        else refused.push('config/stop ist kein Ordner.');
      } else if (stats.isDirectory()) {
        handOverTree(path, 0o644, 0o755, stats);
      } else if (handOver(path, 0o644, stats)) {
        counted.files += 1;
      }
    }
    if (handOver(config, 0o755, configStats)) counted.folders += 1;
  }
} catch (error) {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : 'unbekannt';
  say(
    `fix-perms brach ab (${code}). Bereits übergebene Dateien bleiben übergeben; ein neuer Lauf setzt fort.`,
  );
  process.exit(70);
}

for (const line of refused) say(line);
say(
  refused.length === 0 &&
    counted.files + counted.folders + counted.volumes === 0
    ? 'fix-perms: Alles war schon übergeben, nichts geändert.'
    : `fix-perms: ${String(counted.files)} Dateien und ${String(counted.folders)} Ordner übergeben, dazu ${String(counted.volumes)} Volumes.`,
);
process.exit(refused.length === 0 ? 0 : 78);
