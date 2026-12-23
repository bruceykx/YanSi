#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
version=45.8.1
zip="electron-v${version}-darwin-arm64.zip"
base="https://github.com/electron/electron/releases/download/v${version}"
mkdir -p build/stage dist
# Rebuild browser runtime from the lockfile on the ARM runner.
npm ci --no-audit --no-fund
printf '%s  %s\n' '781056046c9ed77a15c94681605db6a0f62317c2e9cce6931c71da2478d4bc30' reader/vendor/ocr/det.tar 'f7e792bc836f36e7ef895ad47c426d75b0b75b1650caa6d63fe9418441ffba8c' reader/vendor/ocr/rec.tar | shasum -a 256 -c -
node prepare-reader.mjs
curl --fail --location --retry 3 "$base/$zip" -o "build/$zip"
curl --fail --location --retry 3 "$base/SHASUMS256.txt" -o build/SHASUMS256.txt
(cd build && awk -v name="$zip" '{sub(/\r$/, "", $2)} $2 == name || $2 == "*" name {print $1 "  " name; found=1} END {if (!found) exit 1}' SHASUMS256.txt | shasum -a 256 -c -)
ditto -x -k "build/$zip" build/electron
mv build/electron/Electron.app build/stage/YanSi.app
bundle=build/stage/YanSi.app/Contents
rm -f "$bundle/Resources/default_app.asar"
mkdir -p "$bundle/Resources/app"
cp app/{index.html,papers.html,package.json,preload.cjs,main.cjs,papers.cjs,portable-papers.cjs,smoke.cjs,smoke-scan.pdf,smoke-draft.docx,publication-template.xlsx} "$bundle/Resources/app/"
cp -R reader "$bundle/Resources/app/reader"
(cd "$bundle/Resources/app" && npm install --omit=dev --ignore-scripts --no-audit --no-fund)
plist="$bundle/Info.plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleName YanSi' "$plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleDisplayName YanSi' "$plist" || /usr/libexec/PlistBuddy -c 'Add :CFBundleDisplayName string YanSi' "$plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleIdentifier io.github.bruceykx.yansi' "$plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleShortVersionString 2.1.0' "$plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleVersion 2.1.0' "$plist"
mkdir -p build/yansi.iconset
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" icon.png --out "build/yansi.iconset/icon_${size}x${size}.png" >/dev/null
  double=$((size*2))
  sips -z "$double" "$double" icon.png --out "build/yansi.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns build/yansi.iconset -o "$bundle/Resources/yansi.icns"
/usr/libexec/PlistBuddy -c 'Set :CFBundleIconFile yansi.icns' "$plist" || /usr/libexec/PlistBuddy -c 'Add :CFBundleIconFile string yansi.icns' "$plist"
codesign --force --deep --sign - build/stage/YanSi.app
codesign --verify --deep --strict build/stage/YanSi.app
file "$bundle/MacOS/Electron" | grep 'arm64'
"$bundle/MacOS/Electron" --yansi-smoke
ln -s /Applications build/stage/Applications
hdiutil create -volname '研思 2.1' -srcfolder build/stage -ov -format UDZO dist/YanSi-2.1-mac-arm64.dmg
shasum -a 256 dist/YanSi-2.1-mac-arm64.dmg > dist/YanSi-2.1-mac-arm64.dmg.sha256
