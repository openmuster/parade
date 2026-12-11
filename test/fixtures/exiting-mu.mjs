#!/usr/bin/env node
// A stand-in for a `mu serve` that dies on its own right after printing its token, as a crashed mu would.
// Only for that failure mode of startServe: what stop() does once the server is gone.
const port = Number(process.argv[process.argv.indexOf('--port') + 1])
process.stdout.write(`    export MUSTER_URL=http://127.0.0.1:${port}/api/board\n    export MUSTER_TOKEN=mu1.exiting\n`, () => process.exit(0))
