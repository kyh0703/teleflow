set -euo pipefail

binary=$1
output=$2
version=$3
repo=$(cd -- "$(dirname -- "$0")/../../../../.." && pwd -P)
config="$repo/apps/app/desktop/build/config.yml"
identifier=$(awk -F '"' '$1 ~ /^[[:space:]]*productIdentifier:[[:space:]]*$/ { print $2; exit }' "$config")
if [[ ! $identifier =~ ^[A-Za-z0-9.-]+$ ]]; then
  printf 'Invalid productIdentifier in %s\n' "$config" >&2
  exit 1
fi
minimum_macos=$(xcrun vtool -show-build "$binary" | awk '$1 == "minos" { print $2; exit }')
if [[ ! $minimum_macos =~ ^[0-9]+\.[0-9]+(\.[0-9]+)?$ ]]; then
  printf 'Cannot read the minimum macOS version from %s\n' "$binary" >&2
  exit 1
fi

test -f "$repo/third_party/diago/LICENSE.txt"
test -f "$repo/third_party/diago/go.mod"
outdir=$(cd -- "$(dirname -- "$output")" && pwd -P)
stage=$(mktemp -d "$outdir/.teleflow-pkg.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
app="$stage/payload/TeleFlow.app"
contents="$app/Contents"
resources="$contents/Resources"
licenses="$resources/ThirdParty"
mkdir -p "$contents/MacOS" "$licenses/source"
install -m 0755 "$binary" "$contents/MacOS/TeleFlow"
install -m 0644 "$repo/tools/releasebundle/THIRD-PARTY-NOTICES.txt" "$licenses/THIRD-PARTY-NOTICES.txt"
ditto --norsrc --noextattr "$repo/third_party/diago" "$licenses/source/diago"

go -C "$repo" run github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0 generate icons \
  -input "$repo/apps/app/desktop/build/appicon.png" -macfilename "$resources/TeleFlow.icns" -windowsfilename=

plist="$contents/Info.plist"
plutil -create xml1 "$plist"
plutil -insert CFBundlePackageType -string APPL "$plist"
plutil -insert CFBundleIdentifier -string "$identifier" "$plist"
plutil -insert CFBundleExecutable -string TeleFlow "$plist"
plutil -insert CFBundleName -string TeleFlow "$plist"
plutil -insert CFBundleDisplayName -string TeleFlow "$plist"
plutil -insert CFBundleVersion -string "$version" "$plist"
plutil -insert CFBundleShortVersionString -string "$version" "$plist"
plutil -insert CFBundleIconFile -string TeleFlow.icns "$plist"
plutil -insert LSMinimumSystemVersion -string "$minimum_macos" "$plist"
plutil -insert NSHighResolutionCapable -bool YES "$plist"
plutil -insert NSMicrophoneUsageDescription -string "TeleFlow uses the microphone to send your voice when you enable it in a softphone call." "$plist"
plutil -lint "$plist"

codesign --force --sign - --entitlements "$repo/apps/app/desktop/build/darwin/entitlements.plist" "$app"
codesign --verify --deep --strict "$app"

components="$stage/components.plist"
pkgbuild --analyze --root "$stage/payload" "$components"
plutil -replace 0.BundleIsRelocatable -bool NO "$components"
pkgbuild --root "$stage/payload" --component-plist "$components" --install-location /Applications \
  --identifier "$identifier" --version "$version" "$stage/TeleFlow.pkg"
mv -f -- "$stage/TeleFlow.pkg" "$output"
if [[ ${4:-} != "" ]]; then
  go -C "$repo" run ./tools/updaterbundle "$4" "$app" "TeleFlow.app"
fi
printf '%s\n' "$output"
