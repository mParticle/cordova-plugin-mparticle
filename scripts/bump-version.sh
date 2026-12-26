#!/bin/sh
# Writes a release version into every file that carries it. Run from the repository root:
#
#   scripts/bump-version.sh <version> [patch|minor|major]
#
# The release automation runs it before updating CHANGELOG.md and opening the release pull request. The bump type is
# accepted for a common interface and not needed here. Works with GNU and BSD sed, without Node.
set -eu

usage() {
  echo "usage: $0 <version> [patch|minor|major], where <version> is like 1.2.3" >&2
  exit 2
}

fail() {
  echo "$0: $1" >&2
  exit 1
}

[ "$#" -le 2 ] || usage

VERSION="${1-}"
# Anything but digits and dots (a newline included) is refused before any file is touched.
case "$VERSION" in
  "" | *[!0-9.]*) usage ;;
esac
# X.Y.Z, each part a number with no leading zero.
printf '%s' "$VERSION" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' || usage

case "${2-}" in
  "" | patch | minor | major) ;;
  *) usage ;;
esac

VERSION_RE=$(printf '%s' "$VERSION" | sed 's/\./\\./g')

for required in \
  VERSION \
  plugin/package.json \
  plugin/package-lock.json \
  plugin/plugin.xml \
  plugin/src/ios/CDVMParticle.m \
  plugin/src/android/src/main/java/com/mparticle/cordova/MParticleCordovaPlugin.java \
  Kits/Rokt/package.json \
  Kits/Rokt/plugin.xml \
  Kits/RoktPaymentExtension/package.json \
  Kits/RoktPaymentExtension/plugin.xml \
  example/package-lock.json; do
  [ -f "$required" ] || fail "run from the repository root ($required is missing)"
done

# Stage every rewrite in an exclusive temp file before moving any target into place, so a failure or signal
# never leaves a partial bump or a stale temp file behind.
staged=""
cleanup() {
  for pair in $staged; do
    t="${pair#*:}"
    rm -f "$t"
  done
  staged=""
}
trap cleanup EXIT
trap 'cleanup; exit 129' HUP
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

stage_tmp() {
  file="$1"
  tmp=$(mktemp "${file}.bump.XXXXXX")
  staged="${staged} ${file}:${tmp}"
  if [ -x "$file" ]; then
    chmod +x "$tmp"
  fi
}

commit_all() {
  for pair in $staged; do
    file="${pair%%:*}"
    tmp="${pair#*:}"
    mv "$tmp" "$file"
  done
  staged=""
}

verify_block_version() {
  file="$1"
  start_re="$2"
  label="$3"
  sed -n "/${start_re}/,/^    }/p" "$file" | grep -Eq "^      \"version\": \"${VERSION_RE}\",\$" \
    || fail "could not set ${label} version in ${file%.bump.*}"
}

for pkg in plugin/package.json Kits/Rokt/package.json Kits/RoktPaymentExtension/package.json; do
  stage_tmp "$pkg"
  sed -e "s/^  \"version\": \"[^\"]*\",$/  \"version\": \"${VERSION}\",/" "$pkg" > "$tmp"
  grep -Eq "^  \"version\": \"${VERSION_RE}\",\$" "$tmp" || fail "could not set version in $pkg"
done

# plugin/package-lock.json carries the package version at the top level and in packages[""]; dependencies keep theirs.
stage_tmp plugin/package-lock.json
sed \
  -e "s/^  \"version\": \"[^\"]*\",$/  \"version\": \"${VERSION}\",/" \
  -e "/^    \"\": {\$/,/^    }/s/^      \"version\": \"[^\"]*\",$/      \"version\": \"${VERSION}\",/" \
  plugin/package-lock.json > "$tmp"
grep -Eq "^  \"version\": \"${VERSION_RE}\",\$" "$tmp" || fail "could not set top-level version in plugin/package-lock.json"
verify_block_version "$tmp" '^    "": {$' 'root package'

# example/package-lock.json records the three linked local packages; third-party dependencies keep theirs.
stage_tmp example/package-lock.json
sed \
  -e '/^    "\.\.\/Kits\/Rokt": {$/,/^    }/s/^      "version": "[^"]*",$/      "version": "'"${VERSION}"'",/' \
  -e '/^    "\.\.\/Kits\/RoktPaymentExtension": {$/,/^    }/s/^      "version": "[^"]*",$/      "version": "'"${VERSION}"'",/' \
  -e '/^    "\.\.\/plugin": {$/,/^    }/s/^      "version": "[^"]*",$/      "version": "'"${VERSION}"'",/' \
  example/package-lock.json > "$tmp"
verify_block_version "$tmp" '^    "\.\.\/Kits\/Rokt": {$' '../Kits/Rokt'
verify_block_version "$tmp" '^    "\.\.\/Kits\/RoktPaymentExtension": {$' '../Kits/RoktPaymentExtension'
verify_block_version "$tmp" '^    "\.\.\/plugin": {$' '../plugin'

for xml in plugin/plugin.xml Kits/Rokt/plugin.xml Kits/RoktPaymentExtension/plugin.xml; do
  stage_tmp "$xml"
  sed -e "s/^\([[:space:]]*version=\"\)[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\">\$/\1${VERSION}\">/" "$xml" > "$tmp"
  grep -Eq "^[[:space:]]*version=\"${VERSION_RE}\">\$" "$tmp" || fail "could not set version in $xml"
done

IOS_PLUGIN=plugin/src/ios/CDVMParticle.m
stage_tmp "$IOS_PLUGIN"
sed -e "s/^\([[:space:]]*\[MParticle _setWrapperSdk_internal:MPWrapperSdkCordova version:@\"\)[0-9][0-9.]*\"\];/\1${VERSION}\"];/" "$IOS_PLUGIN" > "$tmp"
grep -Eq "^[[:space:]]*\[MParticle _setWrapperSdk_internal:MPWrapperSdkCordova version:@\"${VERSION_RE}\"\];" "$tmp" \
  || fail "could not set wrapper SDK version in $IOS_PLUGIN"

ANDROID_PLUGIN=plugin/src/android/src/main/java/com/mparticle/cordova/MParticleCordovaPlugin.java
stage_tmp "$ANDROID_PLUGIN"
sed -e "s/^\([[:space:]]*static final String WRAPPER_SDK_VERSION = \"\)[0-9][0-9.]*\";/\1${VERSION}\";/" "$ANDROID_PLUGIN" > "$tmp"
grep -Eq "^[[:space:]]*static final String WRAPPER_SDK_VERSION = \"${VERSION_RE}\";" "$tmp" \
  || fail "could not set WRAPPER_SDK_VERSION in $ANDROID_PLUGIN"

# VERSION last in the move order: it is the file that starts a release.
stage_tmp VERSION
printf '%s\n' "$VERSION" > "$tmp"

commit_all
