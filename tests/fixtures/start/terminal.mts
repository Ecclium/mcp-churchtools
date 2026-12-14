// Preload for the child processes of tests/scripts/smoke-write.test.mts.
// `ecclium queue approve` writes only when stdin is a terminal (ADR 0029),
// and the real smoke test hands its own terminal on to the command. A test
// has none, so this preload makes stdin of the child say it is one. The
// check itself is tested in packages/cli/src/queue/queue.test.ts.
import process from 'node:process';

Object.defineProperty(process.stdin, 'isTTY', { value: true });
