#!/bin/bash
# Run after the Vite production build. Builds for the current Mac's architecture.
set -euo pipefail
cd "$(dirname "$0")/.."
for input in dist/index.html dist/pwa-512x512.png server/{main,mac,assistant,point-intent}.mjs; do
  if [[ ! -f "$input" ]]; then
    echo "Missing $input. Check the source files and run npm run build first." >&2
    exit 1
  fi
done

mkdir -p build
stage=$(mktemp -d "$PWD/build/.skydive-build.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
app="$stage/Skydive Local.app"
resources="$app/Contents/Resources"
icons="$stage/Skydive.iconset"
mkdir -p "$icons" "$resources/server" "$app/Contents/MacOS"
export COPYFILE_DISABLE=1
bash mac/voice/build.sh "$app/Contents"
cp mac/Info.plist "$app/Contents/"
cp server/{main,mac,assistant,point-intent}.mjs "$resources/server/"
/usr/bin/ditto --norsrc --noextattr dist "$resources/dist"
for size in 16 32 128 256 512; do
  for scale in 1 2; do
    pixels=$((size * scale))
    suffix=""
    if [[ "$scale" = 2 ]]; then suffix="@2x"; fi
    /usr/bin/sips -z "$pixels" "$pixels" dist/pwa-512x512.png \
      --out "$icons/icon_${size}x${size}${suffix}.png" >/dev/null
  done
done
/usr/bin/iconutil -c icns "$icons" -o "$resources/Skydive.icns"
bash mac/compiler.sh \
  -framework AppKit -framework WebKit -framework Vision mac/main.swift mac/Dictation.swift mac/LiveScreen.swift mac/Guide.swift mac/VoiceStream.swift mac/Pointer.swift mac/LocalGrounding.swift mac/AccessibleGrounding.swift -o "$app/Contents/MacOS/SkydiveLocal"
/usr/bin/codesign --force --sign - --options runtime --entitlements mac/permissions.plist --timestamp=none "$app"
/usr/bin/codesign --verify --strict "$app"
destination="$PWD/build/Skydive Local.app"
if [[ -e "$destination" ]]; then mv "$destination" "$stage/previous.app"; fi
if ! mv "$app" "$destination"; then
  if [[ -e "$stage/previous.app" ]]; then mv "$stage/previous.app" "$destination"; fi
  exit 1
fi
echo "$destination"
