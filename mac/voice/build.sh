#!/bin/bash
set -euo pipefail
contents="$1"
lib="$contents/Frameworks/libvosk.dylib"
decoder="$contents/Helpers/VoiceEngine"
mkdir -p "$contents/Frameworks" "$contents/Helpers" "$contents/Resources/voice"
cp mac/voice/libvosk.dylib "$lib"
cp -R mac/voice/model mac/voice/LICENSE mac/voice/NOTICE "$contents/Resources/voice/"
/usr/bin/clang -O2 -Wall -mmacosx-version-min=13.0 mac/voice/engine.c -o "$decoder"
/usr/bin/codesign --force --sign - --timestamp=none "$lib"
/usr/bin/codesign --force --sign - --timestamp=none "$decoder"
