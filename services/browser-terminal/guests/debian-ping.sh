#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Add the base initramfs's ping applet to the minimal browser Debian image.
set -eu
src=${1:?input Debian EROFS}
dst=${2:?new output Debian EROFS}
[ ! -e "$dst" ] || { echo "Output already exists" >&2; exit 1; }
stage=$(mktemp -d "$(dirname "$dst")/.debian-ping.XXXXXX")
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/root/usr/bin"
ln -s /run/kw-lower/bin/busybox "$stage/root/usr/bin/ping"
cp "$src" "$stage/debian.erofs"
chmod u+w "$stage/debian.erofs"
mkfs.erofs --incremental=data -T0 -L kwroot "$stage/debian.erofs" "$stage/root"
mv "$stage/debian.erofs" "$dst"
