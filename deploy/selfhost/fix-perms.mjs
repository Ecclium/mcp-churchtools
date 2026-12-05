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
// and leaves it so.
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

const handOver = (path, mode) => {
  chownSync(path, user, user);
  chmodSync(path, mode);
};

// A folder and everything below it, files with fileMode, folders with
// folderMode. Opened for root first, closed after its entries.
const handOverTree = (folder, fileMode, folderMode) => {
  chmodSync(folder, 0o755);
  for (const name of readdirSync(folder).sort()) {
    const path = join(folder, name);
    const stats = lstatSync(path);
    if (!acceptable(path, stats)) continue;
    if (stats.isDirectory()) {
      handOverTree(path, fileMode, folderMode);
    } else {
      handOver(path, fileMode);
      counted.files += 1;
    }
  }
  handOver(folder, folderMode);
  counted.folders += 1;
};

const folderAt = (path, missing) => {
  let stats;
  try {
    stats = lstatSync(path);
  } catch {
    refused.push(missing);
    return false;
  }
  if (!acceptable(path, stats)) return false;
  if (!stats.isDirectory()) {
    refused.push(`${shown(path)} ist kein Ordner.`);
    return false;
  }
  return true;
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
    if (!folderAt(path, `Das Volume ${volume} ist nicht eingebunden.`)) {
      continue;
    }
    chmodSync(path, 0o700);
    chownSync(path, user, user);
    counted.volumes += 1;
  }

  const secrets = join(mounts, 'secrets');
  if (folderAt(secrets, 'Der Ordner secrets fehlt neben docker-compose.yml.')) {
    // Only searched, never listed: the names below are known.
    chmodSync(secrets, 0o711);
    for (const name of secretFolders) {
      const path = join(secrets, name);
      if (folderAt(path, `Der Ordner secrets/${name} fehlt.`)) {
        handOverTree(path, 0o400, 0o700);
      }
    }
    chmodSync(secrets, 0o700);
  }

  const config = join(mounts, 'config');
  if (folderAt(config, 'Der Ordner config fehlt neben docker-compose.yml.')) {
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
        handOverTree(path, 0o644, 0o755);
      } else {
        handOver(path, 0o644);
        counted.files += 1;
      }
    }
    handOver(config, 0o755);
    counted.folders += 1;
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
  `fix-perms: ${String(counted.files)} Dateien und ${String(counted.folders)} Ordner übergeben, dazu ${String(counted.volumes)} Volumes.`,
);
process.exit(refused.length === 0 ? 0 : 78);
