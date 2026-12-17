set -euo pipefail
umask 022

if [[ $# != 2 ]]; then
  printf '%s\n' 'Usage: stage-evaluation.sh <TeleFlow release ZIP> <new output directory>' >&2
  exit 2
fi
archive=$1
output=$2
name=$(basename -- "$archive")
if [[ ! $name =~ ^TeleFlow-[0-9]+\.[0-9]+\.[0-9]+-(darwin|linux|windows)-(amd64|arm64)\.zip$ || ! -f $archive ]]; then
  printf '%s\n' 'Provide a local ZIP created by task release:package.' >&2
  exit 2
fi
if [[ -e $output || -L $output || ! -d $(dirname -- "$output") ]]; then
  printf '%s\n' 'The output directory must not exist and its parent must exist.' >&2
  exit 2
fi
source_dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
entry=cli/teleflow
if [[ $name == *-windows-* ]]; then entry+=.exe; fi
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/site"
unzip -p "$archive" "$entry" > "$work/teleflow${entry#cli/teleflow}"
chmod u+x "$work/teleflow${entry#cli/teleflow}"
"$work/teleflow${entry#cli/teleflow}" check --output-dir "$work/site/reports"
unzip -p "$archive" SIP-TEST-QUICKSTART.md > "$work/site/SIP-TEST-QUICKSTART.md"
cp -- "$source_dir/index.html" "$source_dir/evaluation.css" "$work/site/"
cp -- "$archive" "$work/site/TeleFlow-evaluation.zip"
(
  cd "$work/site"
  printf 'Original release: %s\n\nSHA-256:\n' "$name"
  if command -v sha256sum >/dev/null; then
    sha256sum TeleFlow-evaluation.zip
  else
    shasum -a 256 TeleFlow-evaluation.zip
  fi
) > "$work/site/release.txt"
mkdir -- "$output"
cp -R -- "$work/site/." "$output/"
