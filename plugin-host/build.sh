#!/bin/sh
set -eu
cd "$(dirname "$0")"
[ "$(uname -sm)" = 'Darwin arm64' ] || { echo "Requires Apple Silicon macOS" >&2; exit 1; }
sdk=.cache/sdk
mkdir -p .cache
if [ ! -d "$sdk" ]; then
  git clone --depth 1 --branch v3.8.1_build_84 https://github.com/steinbergmedia/vst3sdk.git "$sdk"
fi
test "$(git -C "$sdk" rev-parse HEAD)" = 3cdf9ca5d1f5b1b21e0a86832aa4abe55607bd96
git -C "$sdk" submodule update --init --depth 1 pluginterfaces
test "$(git -C "$sdk/pluginterfaces" rev-parse HEAD)" = 4f547e8e102b47de4a8b8aaf343c73b700786372
git -C "$sdk/pluginterfaces" diff --quiet HEAD
python3.11 -m venv .cache/venv
.cache/venv/bin/python -m pip install --disable-pip-version-check websockets==16.1.1
xcrun clang -arch arm64 -Wall -dynamiclib local.c -o .cache/local.dylib
xcrun clang++ -arch arm64 -std=c++17 -fobjc-arc -Wall -I"$sdk" renderer.mm -framework Foundation -o .cache/renderer
xcrun clang++ -arch arm64 -std=c++17 -fobjc-arc -Wall -I"$sdk" scanner.mm -framework Foundation -o .cache/scanner
