#!/usr/bin/env bash
set -euo pipefail

image="${1:-}"
platform="${2:-}"

if [ -z "$image" ]; then
  echo "Usage: $0 <image> [platform]" >&2
  exit 1
fi

if [ -z "$platform" ]; then
  case "$(uname -m)" in
    x86_64 | amd64) platform="linux/amd64" ;;
    arm64 | aarch64) platform="linux/arm64" ;;
    *)
      echo "Unsupported host architecture: $(uname -m)" >&2
      exit 1
      ;;
  esac
fi

case "$platform" in
  linux/amd64) expected_arch="x64" ;;
  linux/arm64) expected_arch="arm64" ;;
  *)
    echo "Unsupported platform: $platform" >&2
    exit 1
    ;;
esac

echo "Smoke testing $image on $platform (expected Node arch: $expected_arch)"

actual_arch="$(
  docker run --rm --platform "$platform" --entrypoint node "$image" \
    -p process.arch
)"
if [ "$actual_arch" != "$expected_arch" ]; then
  echo "Expected process.arch=$expected_arch, got $actual_arch" >&2
  exit 1
fi

scrape_result="$(
  docker run --rm --platform "$platform" "$image" https://example.com \
    --scrape '{"title":{"css":"title","type":"value","value":"text"}}'
)"

echo "$scrape_result"
if ! grep -q '"title": "Example Domain"' <<<"$scrape_result"; then
  echo "Scrape smoke test did not return the expected title" >&2
  exit 1
fi

echo "Smoke test passed on $platform"
