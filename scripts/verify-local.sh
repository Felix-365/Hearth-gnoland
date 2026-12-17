#!/usr/bin/env sh
set -eu

export PATH="$HOME/.gno/bin:$PATH"

gno version
gnokey version
gnodev --help >/dev/null
gnoweb --help >/dev/null
