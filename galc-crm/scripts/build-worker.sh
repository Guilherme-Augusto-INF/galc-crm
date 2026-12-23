#!/bin/sh
# Regenera o _worker.js (bundle único do backend) a partir de functions/.
# Rode depois de qualquer mudança em functions/ ou scripts/worker-entry.js.
set -e
cd "$(dirname "$0")/.."
bun build scripts/worker-entry.js --outfile _worker.js --format=esm --target=browser
echo "_worker.js regenerado: $(wc -c < _worker.js) bytes"
