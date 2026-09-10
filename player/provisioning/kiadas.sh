#!/usr/bin/env bash
# Frissítés kiadása a lejátszókra — önfrissítés (docs/decisions.md, D40; docs/self-update.md).
#
# Lefordítja az alkalmazást, és elkészíti a kiadást: az APK-t és a hozzá tartozó manifest.json-t.
# Mindkét fájlt az --alap-url alá kell feltölteni, egymás mellé. A lejátszók az
# <alap-url>/manifest.json címet figyelik — ez a cím bele van fordítva az APK-ba, ezért
# minden kiadást UGYANAZZAL az --alap-url-lel kell készíteni.
#
# Használat:
#   ./kiadas.sh --alap-url https://frissites.example.hu/lejatszo [--kanari TESZT-01,TOTEM-07]
#               [--szazalek 10] [--azonnal] [--debug] [--verzio 123]
#
#   --kanari    csak a felsorolt eszközök (asset id) kapják meg — ez az első lépés
#   --szazalek  a flotta ennyi százaléka kapja meg (a kanári lista nélkül); alapértelmezés 100
#   --azonnal   nem várja meg az éjszakai telepítési ablakot (03:00–05:00) — csak javításhoz
#   --debug     debug build (műhelyi teszthez; http is engedélyezett)
#   --verzio    versionCode kézi megadása (alapértelmezés: a git commitok száma)
#
# Kimenet: dist/<versionCode>/manifest.json és dist/<versionCode>/player-<versionCode>.apk
set -euo pipefail

cd "$(dirname "$0")/.."

ALAP_URL=""
KANARI=""
SZAZALEK=100
AZONNAL=false
VARIANS=release
VERZIO=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --alap-url) ALAP_URL="${2%/}"; shift 2 ;;
    --kanari)   KANARI="$2";       shift 2 ;;
    --szazalek) SZAZALEK="$2";     shift 2 ;;
    --azonnal)  AZONNAL=true;      shift 1 ;;
    --debug)    VARIANS=debug;     shift 1 ;;
    --verzio)   VERZIO="$2";       shift 2 ;;
    *) echo "Ismeretlen kapcsoló: $1" >&2; exit 1 ;;
  esac
done

[[ -n "$ALAP_URL" ]] || { echo "HIBA: --alap-url kötelező" >&2; exit 1; }
if [[ "$VARIANS" == release && "$ALAP_URL" != https://* ]]; then
  echo "HIBA: éles kiadás csak https címről frissülhet: $ALAP_URL" >&2; exit 1
fi

GRADLE_ARGS=("-Preceptor.updateManifestUrl=$ALAP_URL/manifest.json")
[[ -n "$VERZIO" ]] && GRADLE_ARGS+=("-PversionCode=$VERZIO")
FELADAT="assemble$(tr '[:lower:]' '[:upper:]' <<< "${VARIANS:0:1}")${VARIANS:1}"

echo "=== Fordítás ($VARIANS)"
./gradlew -q ":app:$FELADAT" "${GRADLE_ARGS[@]}"

KIMENET_DIR="app/build/outputs/apk/$VARIANS"
if ls "$KIMENET_DIR"/*-unsigned.apk >/dev/null 2>&1; then
  echo "HIBA: az APK aláíratlan. Állítsa be a receptor.signing.* tulajdonságokat" >&2
  echo "      a ~/.gradle/gradle.properties fájlban (lásd docs/self-update.md)." >&2
  exit 1
fi

read -r VC VN APK_NEV < <(python3 - "$KIMENET_DIR/output-metadata.json" <<'PY'
import json, sys
e = json.load(open(sys.argv[1]))["elements"][0]
print(e["versionCode"], e["versionName"], e["outputFile"])
PY
)

CEL="dist/$VC"
mkdir -p "$CEL"
cp "$KIMENET_DIR/$APK_NEV" "$CEL/player-$VC.apk"
HASH=$(shasum -a 256 "$CEL/player-$VC.apk" | cut -d' ' -f1)
MERET=$(wc -c < "$CEL/player-$VC.apk" | tr -d ' ')

python3 - "$CEL/manifest.json" "$VC" "$VN" "$HASH" "$MERET" "$KANARI" "$SZAZALEK" "$AZONNAL" <<'PY'
import json, sys
out, vc, vn, sha, size, canary, percent, now = sys.argv[1:]
rollout = {"assetIds": [a.strip() for a in canary.split(",") if a.strip()]} if canary else {"percent": int(percent)}
manifest = {
    "versionCode": int(vc),
    "versionName": vn,
    "apkUrl": f"player-{vc}.apk",
    "sha256": sha,
    "sizeBytes": int(size),
    "rollout": rollout,
    "installNow": now == "true",
}
json.dump(manifest, open(out, "w"), indent=2)
PY

echo "=== Kész: $CEL"
cat "$CEL/manifest.json"; echo
echo
echo "Töltse fel mindkét fájlt ide: $ALAP_URL/"
echo "  $CEL/player-$VC.apk  →  $ALAP_URL/player-$VC.apk"
echo "  $CEL/manifest.json   →  $ALAP_URL/manifest.json   (ezt töltse fel UTOLJÁRA)"
