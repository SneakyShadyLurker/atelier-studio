#!/usr/bin/env bash
# Rebuilds every grain artwork and texture from web/art (needs ImageMagick).
set -euo pipefail
cd "$(dirname "$0")/.."
out=src/assets/grain

art() { bun scripts/build-grain-art.ts "art/$1.webp" "$out/$1.bin" "$2" "$3"; }

# name, grains, side the loose grain drifts to in degrees (or none)
art hummingbird 5200 170
art owl 4600 20
art dormouse 4800 200
art bee 4800 175
art swallows 5000 none
art chameleon 5000 180
art octopus 5200 270
art macaw 5000 160
art hedgehog 5200 200
art beetle 4800 none
art ladybird 3000 none
art tortoise 4600 190
bun scripts/build-grain-textures.ts "$out"
