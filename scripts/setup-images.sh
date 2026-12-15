#!/usr/bin/env bash
# Converts every PNG under assets/images to a same-name .webp beside it, keeping
# the originals. PNGs under pfp/ also get a 32x32 circular favicon.png derived
# next to them. Safe to re-run: up-to-date outputs are skipped.
#
# Needs cwebp (WebP encode) and ffmpeg (favicon resize).
set -euo pipefail

cd "$(dirname "$0")/../assets/images"

convert_image() {
    cwebp -quiet -q 85 "$1" -o "$2"
}

make_favicon() {
    # Circular mask: center (15.5,15.5), radius 16, alpha feathered over the outermost pixel
    ffmpeg -loglevel error -y -i "$1" \
        -vf "scale=32:32:flags=lanczos,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='clip(255*(16-hypot(X-15.5,Y-15.5)),0,255)'" \
        "$2"
}

total_before=0
total_after=0

while IFS= read -r -d '' src; do
    out="${src%.png}.webp"
    dir=$(dirname "$src")
    fav="$dir/favicon.png"

    # Re-convert only when the PNG is newer than its outputs
    if [ ! -f "$out" ] || [ "$src" -nt "$out" ]; then
        convert_image "$src" "$out"
    fi

    if [[ "$src" == ./pfp/* ]] && { [ ! -f "$fav" ] || [ "$src" -nt "$fav" ]; }; then
        make_favicon "$src" "$fav"
    fi

    before=$(wc -c < "$src")
    after=$(wc -c < "$out")
    total_before=$((total_before + before))
    total_after=$((total_after + after))
done < <(find . -type f -name '*.png' ! -name 'favicon.png' -print0)

awk "BEGIN {
    if ($total_before == 0) { print \"done: no PNG sources found\"; exit 0 }
    printf \"done: %.1f KiB -> %.1f KiB (%.0f%% smaller)\n\", $total_before / 1024, $total_after / 1024, (1 - $total_after / $total_before) * 100
}"
