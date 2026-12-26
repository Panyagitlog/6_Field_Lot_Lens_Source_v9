#!/bin/sh
# Install only for this account. Existing launchers and images are left untouched.
set -eu
[ "$#" -eq 1 ] && [ -f "$1" ] || { echo "Supply the path to the Lot Lens AppImage." >&2; exit 2; }
root=$(CDPATH= cd "$(dirname "$0")/.." && pwd)
data=${XDG_DATA_HOME:-"$HOME/.local/share"}
base="$data/lotlens-8.2.1"
entry="$data/applications/lotlens-portable.desktop"
case "$data" in *'"'*|*'%'*|*'\'*|*'$'*|*'`'*|*'
'*) echo "Choose a standard XDG data path." >&2; exit 2;; esac
[ ! -e "$entry" ] && [ ! -L "$entry" ] || { echo "The portable launcher already exists." >&2; exit 1; }
mkdir -p "$data/applications"
mkdir -m 700 "$base"
install -m 700 "$1" "$base/lotlens.AppImage"
install -m 600 "$root/build/icon.png" "$base/lotlens.png"
set -C
cat > "$entry" <<END
[Desktop Entry]
Type=Application
Name=6 Field Lot Lens
Exec="$base/lotlens.AppImage" --enable-sandbox
Icon=$base/lotlens.png
Terminal=false
Categories=Office;
StartupWMClass=lotlens
END
printf '%s\n' "$entry" "$base"

