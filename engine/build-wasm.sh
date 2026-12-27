#!/bin/sh
# Builds build/wasm/acs-engine.wasm, a standalone module with no generated JavaScript.
# Needs Emscripten's em++ on the PATH. Tested with 3.1.6.
set -eu
cd "$(dirname "$0")"
out=../build/wasm
mkdir -p "$out"
em++ -std=c++17 -O3 -fno-exceptions -fno-rtti -Wall -Wextra -Iinclude \
  src/sparse_lu.cpp src/circuit.cpp src/wasm_api.cpp \
  -sSTANDALONE_WASM=1 --no-entry -sALLOW_MEMORY_GROWTH=1 -sFILESYSTEM=0 -sEXPORTED_FUNCTIONS=_malloc,_free \
  -o "$out/acs-engine.wasm"
