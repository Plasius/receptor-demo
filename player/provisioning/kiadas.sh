#!/usr/bin/env bash
# Frissítés kiadása a lejátszókra — önfrissítés (docs/decisions.md, D40; docs/self-update.md).
#
# Elkészíti a kiadást — az APK-t és a hozzá tartozó manifest.json-t —, és kérésre feltölti a
# Receptor szerverre. Az éles lejátszók a
#     https://receptor.example.com/player-updates/manifest.json
# címet figyelik; ez a cím bele van fordítva az APK-ba (app/build.gradle.kts).
#
# Használat:
#   Új kiadás a kanári eszközökre:
#     ./kiadas.sh --kanari TESZT-01 --feltoltes debian@receptor.example.com:/srv/player-updates
#   Ugyanennek a kiadásnak a kiterjesztése (NEM fordít újra — pontosan ugyanaz az APK megy ki,
#   amit a kanári eszközök már kipróbáltak):
#     ./kiadas.sh --meglevo 123 --szazalek 20 --feltoltes ...
#     ./kiadas.sh --meglevo 123 --feltoltes ...                 (mindenki)
#   Műhelyi teszt laptopról (lásd docs/self-update.md):
#     ./kiadas.sh --debug --alap-url http://localhost:8765 --azonnal --verzio 200
#
# Kapcsolók:
#   --kanari    csak a felsorolt eszközök (asset id) kapják meg
#   --szazalek  a flotta ennyi százaléka kapja meg (kanári lista nélkül); alapértelmezés 100
#   --azonnal   nem várja meg az éjszakai telepítési ablakot (03:00–05:00) — csak javításhoz
#   --meglevo   egy korábbi kiadás (dist/<versionCode>) APK-ját használja újrafordítás helyett
#   --feltoltes ssh cél (felhasználó@gép:/könyvtár), ahová a fájlok kerülnek; utána a script
#               a nyilvános címen ellenőrzi, hogy a szerver pontosan ezt szolgálja ki.
#               SSH kulcs: $KIADAS_SSH_KULCS, alapértelmezés ~/.ssh/server_ed25519
#   --verzio    versionCode kézi megadása (alapértelmezés: a git commitok száma)
#   --debug     debug build műhelyi teszthez — ilyenkor az --alap-url kötelező
#   --alap-url  csak --debug mellett
set -euo pipefail

cd "$(dirname "$0")/.."

ELES_ALAP_URL="https://receptor.example.com/player-updates"
ALAP_URL=""
KANARI=""
SZAZALEK=100
AZONNAL=false
VARIANS=release
VERZIO=""
MEGLEVO=""
FELTOLTES=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --alap-url)  ALAP_URL="${2%/}";  shift 2 ;;
    --kanari)    KANARI="$2";        shift 2 ;;
    --szazalek)  SZAZALEK="$2";      shift 2 ;;
    --azonnal)   AZONNAL=true;       shift 1 ;;
    --debug)     VARIANS=debug;      shift 1 ;;
    --verzio)    VERZIO="$2";        shift 2 ;;
    --meglevo)   MEGLEVO="$2";       shift 2 ;;
    --feltoltes) FELTOLTES="${2%/}"; shift 2 ;;
    *) echo "Ismeretlen kapcsoló: $1" >&2; exit 1 ;;
  esac
done

if [[ "$VARIANS" == debug ]]; then
  # Debug build éles címmel az éles (release-aláírású) kiadásokat látná, és háromszor
  # hiába próbálná telepíteni őket. Műhelyi teszthez mindig kifejezett cím kell.
  [[ -n "$ALAP_URL" ]] || { echo "HIBA: --debug mellé kötelező az --alap-url" >&2; exit 1; }
else
  if [[ -n "$ALAP_URL" && "$ALAP_URL" != "$ELES_ALAP_URL" ]]; then
    # Az éles lejátszók csak a beléjük fordított címet nézik: máshová tett kiadást soha nem látnak.
    echo "HIBA: éles kiadás csak ide mehet: $ELES_ALAP_URL (kapott: $ALAP_URL)" >&2; exit 1
  fi
  ALAP_URL="$ELES_ALAP_URL"
fi

if [[ -n "$MEGLEVO" ]]; then
  VC="$MEGLEVO"
  CEL="dist/$VC"
  [[ -f "$CEL/player-$VC.apk" && -f "$CEL/manifest.json" ]] \
    || { echo "HIBA: nincs ilyen korábbi kiadás: $CEL" >&2; exit 1; }
  VN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["versionName"])' "$CEL/manifest.json")
  echo "=== Meglévő kiadás: $VN ($VC) — nincs újrafordítás"
else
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
fi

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

echo "=== Kiadás: $CEL"
cat "$CEL/manifest.json"; echo

if [[ -z "$FELTOLTES" ]]; then
  echo
  echo "Töltse fel mindkét fájlt ide: $ALAP_URL/ — előbb az APK-t, a manifestet UTOLJÁRA:"
  echo "  $CEL/player-$VC.apk  →  $ALAP_URL/player-$VC.apk"
  echo "  $CEL/manifest.json   →  $ALAP_URL/manifest.json"
  exit 0
fi

echo "=== Feltöltés: $FELTOLTES"
SSH_KULCS="${KIADAS_SSH_KULCS:-$HOME/.ssh/server_ed25519}"
# accept-new: az első kapcsolódáskor megjegyzi a szerver kulcsát; egy MEGVÁLTOZOTT kulcsot
# továbbra is elutasít.
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=20 -o StrictHostKeyChecking=accept-new)
[[ -f "$SSH_KULCS" ]] && SSH_OPTS+=(-i "$SSH_KULCS" -o IdentitiesOnly=yes)
TAVOLI_GEP="${FELTOLTES%%:*}"
TAVOLI_DIR="${FELTOLTES#*:}"
# Előbb az APK, utoljára a manifest: a manifest soha nem mutathat még hiányzó APK-ra. A manifest
# ideiglenes néven érkezik, és egyetlen átnevezéssel kerül a helyére — így a lejátszó félkész
# manifestet sem láthat. (A szerveren nincs rsync; scp + mv ugyanezt adja.)
scp -q "${SSH_OPTS[@]}" "$CEL/player-$VC.apk" "$FELTOLTES/player-$VC.apk"
scp -q "${SSH_OPTS[@]}" "$CEL/manifest.json" "$FELTOLTES/.manifest.json.uj"
ssh "${SSH_OPTS[@]}" "$TAVOLI_GEP" \
  "chmod 644 '$TAVOLI_DIR/player-$VC.apk' '$TAVOLI_DIR/.manifest.json.uj' && mv '$TAVOLI_DIR/.manifest.json.uj' '$TAVOLI_DIR/manifest.json'"

echo "=== Ellenőrzés a lejátszók szemszögéből: $ALAP_URL"
TAVOLI=$(curl -fsS -H "Cache-Control: no-cache" "$ALAP_URL/manifest.json" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["sha256"])') \
  || { echo "HIBA: a manifest nem érhető el: $ALAP_URL/manifest.json" >&2; exit 1; }
[[ "$TAVOLI" == "$HASH" ]] \
  || { echo "HIBA: a szerver más manifestet szolgál ki (sha256 $TAVOLI)" >&2; exit 1; }
APK_HASH=$(curl -fsS "$ALAP_URL/player-$VC.apk" | shasum -a 256 | cut -d' ' -f1)
[[ "$APK_HASH" == "$HASH" ]] \
  || { echo "HIBA: a szerverről letöltött APK hash-e eltér: $APK_HASH" >&2; exit 1; }
echo "Rendben: a szerver a most kiadott $VN ($VC) verziót szolgálja ki, az APK ép."
