#!/bin/sh
# Capture timing on this host (spec 040 FR-744): the viewer before (base) and after (after), in the order base, after,
# after, base so a slow minute on the host hits both. Maps: the three committed ones, plus every package mounted under
# /maps (the imported ones, e.g. world-1815). Results go to the logs; the container then stays up.
cd /app || exit 1
nproc
grep -m1 'model name' /proc/cpuinfo
cat /proc/loadavg
EXTRA=""
for dir in /maps/*/; do
  [ -f "${dir}map.json" ] && EXTRA="${EXTRA:+$EXTRA,}$(basename "$dir" | sed 's/-[0-9]*$//')=${dir%/}"
done
export MBRG_PERF_MAPS="$EXTRA"
echo "maps: dev, world-countries${EXTRA:+, $EXTRA}"
for step in base-1 after-1 after-2 base-2; do
  echo "=== viewer ${step%-*} (pass ${step#*-}) $(date -u +%H:%M:%S)"
  MBRG_VIEWER_DIST="/opt/viewer-${step%-*}" npx tsx apps/bot/test/real/capture-perf.ts "/tmp/perf-$step"
done
echo "=== done $(date -u +%H:%M:%S)"
sleep infinity
