#!/bin/bash
set -eu
mkdir -p build
# Older Command Line Tools can leave two declarations for SwiftBridging.
# Mask just the duplicate in this build process, leaving system headers intact.
headers=/Library/Developer/CommandLineTools/usr/include/swift
extra=()
if grep -q 'module SwiftBridging' "$headers/module.modulemap" 2>/dev/null && grep -q 'module SwiftBridging' "$headers/bridging.modulemap" 2>/dev/null; then
  : > build/empty.modulemap
  printf '{"version":0,"roots":[{"type":"file","name":"%s/module.modulemap","external-contents":"%s/build/empty.modulemap"}]}' "$headers" "$PWD" > build/overlay.json
  extra=(-vfsoverlay "$PWD/build/overlay.json")
fi
exec /usr/bin/swiftc -whole-module-optimization -swift-version 5 -target "$(uname -m)-apple-macosx13.0" ${extra[@]+"${extra[@]}"} "$@"
