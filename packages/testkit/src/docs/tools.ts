/**
 * Renders `docs/tools.md`, the reference of the tools of the core, from the
 * catalog the registry builds. The page is German for operators, the
 * descriptions stay English and unchanged, because they are the text the
 * model reads (ADR 0024). A test compares the page with the file, so a
 * changed tool without a new page turns CI red.
 *
 * @packageDocumentation
 */
import {
  type CatalogEntry,
  createToolCatalog,
  rightsPerOperation,
  type ShapeNode,
  toolsetNames,
  toolsetOf,
} from '@ecclium/mcp-churchtools-core';
import type { DataClass } from '@ecclium/mcp-churchtools-plugin-api';
import { createCorePlugin } from '@ecclium/mcp-churchtools-tools';

import { syntheticDocsIndex } from '../fixtures/docs-facts.js';

/** One leaf of an output, with the path an operator reads. */
interface LeafRow {
  readonly path: string;
  readonly types: readonly string[];
  readonly dataClass: DataClass | undefined;
  readonly optional: boolean;
  readonly nullable: boolean;
}

const sensitivityLabels = Object.freeze({
  none: 'keine',
  personal: 'personenbezogen',
  special: 'besonders schützenswert',
});

const unattendedLabels = Object.freeze({
  never: 'nie',
  policy: 'nach Richtlinie',
});

// How a write can be taken back and what keeps it from taking effect
// twice, for the tools that write (ADR 0029, ADR 0031).
const reversibleLabels = Object.freeze({
  yes: 'ja',
  no: 'nein',
  snapshot: 'über den Snapshot, mit `ecclium undo`',
});

const replayGuardLabels = Object.freeze({
  baseVersion: 'Basisversion: eine Version wird nur einmal geändert',
  marker:
    'Kennzeichnung: Einen Abschnitt gleichen Inhalts am selben Tag überspringt der Kern, eine Seite, deren Titel die Kategorie schon hat, endet vor der Rückfrage: mit gleichem Text als übersprungen, sonst als Konflikt',
  nonce: 'Nonce: jede Bestätigung gilt einmal',
});

// A fence longer than any run of backticks in the text, so that no
// description can end its block early.
const fenceFor = (text: string): string => {
  let longest = 0;
  for (const run of text.match(/`+/gu) ?? []) {
    longest = Math.max(longest, run.length);
  }
  return '`'.repeat(Math.max(3, longest + 1));
};

const yesNo = (value: boolean): string => (value ? 'ja' : 'nein');

const code = (text: string): string => `\`${text}\``;

const containerTypes = Object.freeze({
  object: 'Objekt',
  array: 'Liste',
  tuple: 'Tupel',
});

// The leaves of an output in the order of the schema: fields of an object
// by their keys, elements of an array with [], items of a tuple by index.
// A container below the root that may be missing or null gets a row of its
// own, because its leaves then are missing too, which their rows do not
// show.
const leavesOf = (node: ShapeNode, path: string, rows: LeafRow[]): void => {
  if (node.kind !== 'leaf' && path !== '' && (node.optional || node.nullable)) {
    rows.push({
      path,
      types: [containerTypes[node.kind]],
      dataClass: undefined,
      optional: node.optional,
      nullable: node.nullable,
    });
  }
  if (node.kind === 'object') {
    for (const [key, child] of Object.entries(node.fields)) {
      leavesOf(child, path === '' ? key : `${path}.${key}`, rows);
    }
    return;
  }
  if (node.kind === 'array') {
    leavesOf(node.element, `${path}[]`, rows);
    return;
  }
  if (node.kind === 'tuple') {
    node.items.forEach((item, index) => {
      leavesOf(item, `${path}[${String(index)}]`, rows);
    });
    return;
  }
  rows.push({
    path,
    types: node.types,
    dataClass: node.dataClass,
    optional: node.optional,
    nullable: node.nullable || node.types.includes('null'),
  });
};

const leaves = (entry: CatalogEntry): readonly LeafRow[] => {
  const rows: LeafRow[] = [];
  leavesOf(entry.shape.root, '', rows);
  return rows;
};

// The same rule as the description of the tool: the escape hatch needs the
// rights of the operation it reads (ADR 0067).
const rightsOf = (entry: CatalogEntry): string =>
  rightsPerOperation(entry.meta)
    ? `die der gelesenen Operation, wie ${code('ct_api_search_actions')} sie nennt`
    : entry.meta.requiredRights.length === 0
      ? 'keine'
      : entry.meta.requiredRights
          .map(({ module, right }) => `${code(right)} in ${code(module)}`)
          .join(', ');

// The settings without which the server does not offer a tool: its
// toolset (ADR 0062), the folder of the audit file over stdio for special
// data and names of persons (ADR 0028, ADR 0064), and, for a tool that
// writes, ECCLIUM_READ_ONLY=false.
const offeredLabel = (entry: CatalogEntry): string => {
  const { domain, capability } = entry.meta;
  const toolset = toolsetOf(domain);
  // The catalog of the page offers no tool of an area without a toolset.
  if (toolset === undefined) throw new TypeError(`no toolset for ${domain}`);
  const needs = [
    ...(toolset === 'base'
      ? []
      : [`${code(toolset)} in ${code('ECCLIUM_TOOLSETS')}`]),
    ...(entry.asSpecial ? [code('ECCLIUM_STATE_DIR')] : []),
    ...(capability === 'write' ? [code('ECCLIUM_READ_ONLY=false')] : []),
    // The echo, only where the operator allows it; over stdio that is the
    // default (ADR 0029).
    ...(entry.name === 'ct_write_confirm'
      ? [code('ECCLIUM_WRITE_CONFIRMATION=echo-allowed')]
      : []),
  ];
  return needs.length === 0 ? 'immer' : needs.join(', mit ');
};

const toolSection = (entry: CatalogEntry): string[] => {
  const { meta } = entry;
  const lines = [
    `## ${code(entry.name)}`,
    '',
    `- Bereich: ${code(meta.domain)}`,
    `- Sensibilität: ${sensitivityLabels[meta.sensitivity]}`,
    `- Unbeaufsichtigt: ${unattendedLabels[meta.unattended]}`,
    `- Für Routinen stabil: ${yesNo(meta.routineStable)}`,
    `- Lesebudget: ${yesNo(entry.asSpecial)}`,
    `- Angeboten: ${offeredLabel(entry)}`,
    `- Rechte in ChurchTools: ${rightsOf(entry)}`,
    ...(meta.capability === 'write'
      ? [
          `- Rücknahme: ${reversibleLabels[meta.reversible]}`,
          `- Schutz vor Wiederholung: ${replayGuardLabels[meta.replayGuard]}`,
        ]
      : []),
    '',
    '### Beschreibung',
    '',
    `${fenceFor(entry.description)}text`,
    entry.description,
    fenceFor(entry.description),
    '',
    '### Ausgabe',
    '',
    '| Feld | Typ | Datenklasse | Kann fehlen | Kann null sein |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const row of leaves(entry)) {
    const dataClass = row.dataClass === undefined ? '' : code(row.dataClass);
    lines.push(
      `| ${code(row.path)} | ${row.types.join(' oder ')} | ${dataClass} | ${yesNo(row.optional)} | ${yesNo(row.nullable)} |`,
    );
  }
  return lines;
};

/**
 * Renders the reference of the tools of the core, with every tool the core
 * can offer, also those that write, sorted by name, and notes the toolset
 * and the other settings each one needs.
 *
 * @returns The Markdown of `docs/tools.md`, ending with a line break.
 * @example
 * ```ts
 * renderToolsReference().startsWith('# Tools\n'); // true
 * ```
 */
export function renderToolsReference(): string {
  const entries = createToolCatalog({
    core: createCorePlugin({ docs: syntheticDocsIndex() }),
    plugins: [],
    readOnly: false,
    toolsets: new Set(toolsetNames),
    echo: true,
  }).list();
  const lines = [
    '# Tools',
    '',
    '<!-- Erzeugt mit `pnpm docs:generate` aus dem Katalog des Kerns. Nicht von Hand ändern. -->',
    '',
    'Diese Seite entsteht mit `pnpm docs:generate` aus dem Katalog der Tools des Kerns. Ein Test vergleicht sie mit dem Code. Ändern Sie sie deshalb nicht von Hand.',
    '',
    'Die Beschreibungen der Tools sind englisch und stehen hier genau so, wie das Modell eines MCP-Clients sie liest, mit den Rechten und den Sätzen zum Datenumschlag, die der Kern selbst dazusetzt. Was jede Stufe der Maskierung mit einer Datenklasse tut, steht in [ADR 0026](adr/0026-klassifizierte-ausgabeschemas.md), welche Rechte das Dienstkonto braucht, in [`betrieb/dienstkonto.md`](betrieb/dienstkonto.md).',
    '',
    '## Übersicht',
    '',
    '| Tool | Bereich | Sensibilität | Unbeaufsichtigt | Für Routinen stabil | Lesebudget | Angeboten |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ];
  const legend = [
    '',
    '«Unbeaufsichtigt» sagt, ob eine Routine das Tool ohne Aufsicht aufrufen darf: nie oder nur so, wie die Richtlinie des Betreibers es erlaubt. «Für Routinen stabil» heisst, dass Routinen sich auf Name und Eingabe des Tools verlassen dürfen, eine inkompatible Änderung daran ist eine neue Hauptversion. «Lesebudget» sagt, ob jeder Aufruf mit gültiger Eingabe gegen das gemeinsame Lesebudget je Akteur und UTC-Tag zählt und das Tool sein Ergebnis erst herausgibt, wenn seine Zeile in der Audit-Datei steht. Das gilt für jedes Tool mit besonders schützenswerten Daten und für jedes andere, das Namen oder Kennungen anderer Personen ausgibt. «Angeboten» nennt die Einstellungen, ohne die der Server das Tool nicht anbietet. Statt des Namens eines Toolsets genügt `all` in `ECCLIUM_TOOLSETS`, ausser für `api`, das nur `all,api` oder der eigene Name einschaltet.',
  ];
  // Said only while it holds, so that the first tool that writes changes
  // the page instead of leaving a false sentence on it.
  if (entries.every((entry) => entry.meta.capability === 'read')) {
    legend.push('', 'Alle Tools dieser Seite lesen nur.');
  } else {
    legend.push(
      '',
      'Die Tools, die schreiben, bietet der Server nur mit `ECCLIUM_READ_ONLY=false` an. Sie planen nur: Den Schreibvorgang führt der Kern nach einer Bestätigung oder mit einer Dauerfreigabe der [Richtlinie](policy.md) aus, und ihr Ergebnis baut er selbst ([ADR 0029](adr/0029-write-guard.md)). «Rücknahme» und «Schutz vor Wiederholung» stehen bei jedem von ihnen.',
    );
  }
  for (const entry of entries) {
    const { meta } = entry;
    lines.push(
      `| ${code(entry.name)} | ${code(meta.domain)} | ${sensitivityLabels[meta.sensitivity]} | ${unattendedLabels[meta.unattended]} | ${yesNo(meta.routineStable)} | ${yesNo(entry.asSpecial)} | ${offeredLabel(entry)} |`,
    );
  }
  lines.push(...legend);
  for (const entry of entries) {
    lines.push('', ...toolSection(entry));
  }
  lines.push(
    '',
    '## Freitextfelder',
    '',
    'Diese Felder tragen die Datenklasse `untrusted`. Ihr Text kommt aus ChurchTools, und die Pipeline setzt ihn in einen Datenumschlag mit zufälliger Grenze, damit das Modell ihn als Daten erkennt. Namen von Personen mit den Datenklassen `name.first` und `name.last` stehen bewusst ausserhalb des Umschlags, damit die Maskierung `strict` Nachnamen kürzen kann. Auch sie hat jemand in der Gemeinde geschrieben ([ADR 0026](adr/0026-klassifizierte-ausgabeschemas.md)).',
    '',
    '| Tool | Feld |',
    '| --- | --- |',
  );
  for (const entry of entries) {
    for (const row of leaves(entry)) {
      if (row.dataClass === 'untrusted') {
        lines.push(`| ${code(entry.name)} | ${code(row.path)} |`);
      }
    }
  }
  return `${lines.join('\n')}\n`;
}
