#!/usr/bin/env bash
#
# Receptor Lejátszó — kilépés a kioszk módból (device owner feloldása)
#
# Visszaadja a készüléket: a lejátszó megszűnik device owner lenni, a korlátozások
# feloldódnak, és utána az alkalmazás normálisan eltávolítható.
#
# Mikor kell:
#   - visszahozott vagy leszerelt eszköz újrahasznosítása
#   - műhelyben tesztelt eszköz visszaállítása
#
# Használat:
#   ./kilepes.sh [--serial <adb-serial>] [--torles]
#
#   --torles : a feloldás után az alkalmazást is eltávolítja
#
set -euo pipefail

PACKAGE="hu.receptor.player"
SERIAL=""
TORLES=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --serial) SERIAL="$2"; shift 2 ;;
    --torles) TORLES=1;    shift 1 ;;
    *) echo "Ismeretlen kapcsoló: $1" >&2; exit 1 ;;
  esac
done

# Az adb megkeresése. Nem feltételezzük, hogy a PATH-ban van: friss macOS gépen az
# Android SDK telepítése után jellemzően nincs, és a szkriptet üzembe helyezéskor
# gyakran olyan gépről futtatják, ahol soha nem állították be.
find_adb () {
  if command -v adb >/dev/null 2>&1; then command -v adb; return; fi
  for p in \
    "${ANDROID_HOME:-}/platform-tools/adb" \
    "${ANDROID_SDK_ROOT:-}/platform-tools/adb" \
    "$HOME/Library/Android/sdk/platform-tools/adb" \
    "$HOME/Android/Sdk/platform-tools/adb" \
    "/usr/local/bin/adb" \
    "/opt/homebrew/bin/adb" ; do
    [[ -x "$p" ]] && { echo "$p"; return; }
  done
  return 1
}

ADB_BIN="$(find_adb || true)"
if [[ -z "$ADB_BIN" ]]; then
  echo "HIBA: az 'adb' nem található." >&2
  echo "      Telepítse az Android platform-tools csomagot, vagy állítsa be az" >&2
  echo "      ANDROID_HOME környezeti változót." >&2
  exit 1
fi

ADB=("$ADB_BIN")
[[ -n "$SERIAL" ]] && ADB=("$ADB_BIN" -s "$SERIAL")

szakasz () { echo; echo "=== $1 ==="; }

szakasz "Eszköz ellenőrzése"
"${ADB[@]}" wait-for-device
if ! "${ADB[@]}" shell pm list packages | grep -q "$PACKAGE"; then
  echo "A lejátszó nincs telepítve ezen az eszközön — nincs teendő."
  exit 0
fi
"${ADB[@]}" shell dumpsys device_policy | grep -i "Device Owner" -A2 | head -3 || true

szakasz "Kioszk mód feloldása"
# A fogadó eredménykódja mondja meg, sikerült-e — nem feltételezzük.
KIMENET=$("${ADB[@]}" shell am broadcast \
    -a hu.receptor.player.action.RELEASE_KIOSK \
    -n "${PACKAGE}/.provisioning.KioskReleaseReceiver" 2>&1 || true)
echo "$KIMENET" | tail -1

if echo "$KIMENET" | grep -q "result=1"; then
  echo "A device owner jogosultság feloldva."
elif echo "$KIMENET" | grep -q "result=2"; then
  echo "FIGYELEM: az alkalmazás nem volt device owner (talán már fel lett oldva)."
else
  echo "FIGYELEM: a feloldás eredménye bizonytalan — ellenőrizze alább." >&2
fi
szakasz "Ellenőrzés"
# A rendszernek pár másodperc kell, amíg a device owner állapot átáll. Egyszeri
# ellenőrzés téves riasztást adott: azt jelentette, hogy gyári visszaállítás kell,
# holott a feloldás sikerült — ez feleslegesen leszereltetne egy totemet a falról.
FELOLDVA=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  # Kifejezetten a "Device Owner" szakaszt nézzük, nem a csomagnév bármely előfordulását:
  # a dumpsys más szakaszokban is megemlítheti az alkalmazást.
  if ! "${ADB[@]}" shell dumpsys device_policy \
        | awk '/Device Owner:/{f=1} f&&/receptor/{print; exit}' | grep -q .; then
    FELOLDVA=1
    break
  fi
  sleep 1
done

if [[ "$FELOLDVA" -eq 1 ]]; then
  echo "Az eszköz már nem device owner. Az alkalmazás normálisan eltávolítható."
else
  echo "FIGYELEM: az eszköz még mindig device ownernek látja az alkalmazást." >&2
  echo "          Végső megoldás: gyári visszaállítás helyreállítási módban" >&2
  echo "          (kikapcsolás, majd bekapcsológomb + hangerő fel)." >&2
fi

if [[ "$TORLES" -eq 1 ]]; then
  szakasz "Alkalmazás eltávolítása"
  "${ADB[@]}" uninstall "$PACKAGE" || {
    echo "Az eltávolítás nem sikerült. Ha a feloldás nem futott le, gyári visszaállítás kell." >&2
    exit 1
  }
fi

szakasz "Rendszerbeállítások visszaállítása"
# Ezeket a telepítő szkript (ma flotta.sh, korábban beallitas.sh) közvetlenül állította, nem a device owner, ezért itt kell visszavenni.
"${ADB[@]}" shell settings put system accelerometer_rotation 1 || true
"${ADB[@]}" shell settings put global stay_on_while_plugged_in 0 || true
"${ADB[@]}" shell settings put system screen_off_timeout 120000 || true

echo
echo "Kész. A készülék normálisan használható."
