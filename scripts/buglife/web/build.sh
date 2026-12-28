#!/bin/bash
# build.sh <capture_dir> <dist_dir> [sid,...]   pack captured shots and bundle the browser player
# needs, in web/: npm install three@0.188 esbuild gltfpack
set -e; here=$(cd "$(dirname "$0")" && pwd); cap=$1; out=$2; cd "$here"; mkdir -p "$out/js" "$out/assets"
python pack.py "$cap" "$out/assets" node_modules/gltfpack/cli.js ${3:-}
for f in film characters; do node_modules/.bin/esbuild src/$f.js --bundle --format=esm --minify --alias:three=$here/node_modules/three --outfile="$out/js/$f.js" --log-level=warning; done
node_modules/.bin/esbuild src/decode.js --format=esm --minify --outfile="$out/js/decode.js" --log-level=warning
cp src/index.html src/characters.html "$out/"; cp ../film/font/Cinzel.ttf "$out/assets/"; find "$out/assets" -name '*.sig' -delete
