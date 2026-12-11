#!/usr/bin/env node
// A stand-in for `mu serve` that won't stop on SIGTERM, as a wrapper that doesn't exec, or a stuck mu, would.
// It holds the port it was given and prints the lines startServe reads. Only for that failure mode of startServe.
import { createServer } from 'node:net'
const port = Number(process.argv[process.argv.indexOf('--port') + 1])
process.on('SIGTERM', () => {})
createServer().listen(port, '127.0.0.1', () => {
  process.stdout.write(`url    http://127.0.0.1:${port}/api/board\n\n    export MUSTER_URL=http://127.0.0.1:${port}/api/board\n    export MUSTER_TOKEN=mu1.stubborn\n`)
})
