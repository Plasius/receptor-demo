#!/usr/bin/env bash
#
# Receptor Lejátszó — visszaadás a beszállítónak (eredeti állapot visszaállítása)
#
# Egy kölcsönkapott (demó) kijelzőt pontosan abba az állapotba hoz vissza, amelyben
# kaptuk, és ezt egy korábban készített pillanatkép (backups/<…>/) alapján ELLENŐRZI is.
#
# NEM gyári visszaállítás: a beszállító alkalmazásai a /data partíción vannak, egy reset
# törölné őket (D45). Helyette minden változtatásunkat egyenként visszacsináljuk:
#
#   1. kioszk feloldása — a rejtett indítók és a beszállító lejátszója visszakerül,
#      a korlátozások megszűnnek, a device owner jog megszűnik
#   2. az általunk hozzáadott Wi-Fi hálózatok törlése (ami a pillanatképben nem volt)
#   3. a kijelző-, energia- és tájolás-beállítások visszaírása a pillanatkép értékeire
#   4. a lejátszó eltávolítása
#   5. összevetés a pillanatképpel — csak a valódi eltérések kerülnek kiírásra
#
# Használat:
#   ./visszaallitas.sh --alapallapot backups/demo-panel-<…> [--serial <ip:5555>]
#                      [--wifi-torles "<hálózat>"]… [--probafutas]
#
#   --wifi-torles : egy hálózat, amelyet akkor is törölni kell, ha a pillanatképben szerepel
#                   (mert a mentés már a hozzáadása után készült). Többször is megadható.
#   --probafutas  : semmit nem változtat, csak megmutatja, mi térne el a pillanatképtől
#
set -euo pipefail

PACKAGE="hu.receptor.player"
SERIAL=""
ALAP=""
PROBA=0
EXTRA_WIFI=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --serial)      SERIAL="$2"; shift 2 ;;
    --alapallapot) ALAP="${2%/}"; shift 2 ;;
    --probafutas)  PROBA=1;     shift 1 ;;
    --wifi-torles) EXTRA_WIFI+=("$2"); shift 2 ;;
    *) echo "Ismeretlen kapcsoló: $1" >&2; exit 1 ;;
  esac
done

[[ -n "$ALAP" && -d "$ALAP" ]] || { echo "HIBA: --alapallapot <pillanatkép mappa> kötelező (pl. backups/demo-panel-…)" >&2; exit 1; }
for f in packages-thirdparty.txt settings-global.txt settings-system.txt settings-secure.txt wifi-networks.txt; do
  [[ -f "$ALAP/$f" ]] || { echo "HIBA: hiányzik a pillanatképből: $f" >&2; exit 1; }
done

find_adb () {
  if command -v adb >/dev/null 2>&1; then command -v adb; return; fi
  for p in "${ANDROID_HOME:-}/platform-tools/adb" "${ANDROID_SDK_ROOT:-}/platform-tools/adb" \
           "$HOME/Library/Android/sdk/platform-tools/adb" "$HOME/Android/Sdk/platform-tools/adb" \
           "/usr/local/bin/adb" "/opt/homebrew/bin/adb"; do
    [[ -x "$p" ]] && { echo "$p"; return; }
  done
  return 1
}
ADB_BIN="$(find_adb || true)"
[[ -n "$ADB_BIN" ]] || { echo "HIBA: az 'adb' nem található." >&2; exit 1; }
ADB=("$ADB_BIN"); [[ -n "$SERIAL" ]] && ADB=("$ADB_BIN" -s "$SERIAL")
# Hálózati eszköznél a kapcsolat újraindítás után megszakad — ilyenkor újra kell csatlakozni.
[[ "$SERIAL" == *:* ]] && "$ADB_BIN" connect "$SERIAL" >/dev/null 2>&1 || true

sh_ () { "${ADB[@]}" shell "$1" 2>&1 | tr -d '\r'; }
szakasz () { echo; echo "=== $1 ==="; }
csinald () { if [[ "$PROBA" -eq 1 ]]; then echo "  (próba) $*"; else "$@"; fi; }

# A pillanatképben szereplő Wi-Fi nevek ("ID: n SSID: \"név\" …" sorokból).
ssids () { grep -oE 'SSID: "[^"]*"' "$1" | sed -E 's/SSID: "(.*)"/\1/' | sort -u; }

# Csak ezeket a beállításokat írjuk vissza: ezeket érinti a kioszk és a telepítés.
# A teljes listát nem: sok érték magától változik (időbélyegek, számlálók), azok
# visszaírása többet ártana, mint használna.
VISSZAIRANDO_GLOBAL="stay_on_while_plugged_in auto_time auto_time_zone"
VISSZAIRANDO_SYSTEM="screen_off_timeout user_rotation accelerometer_rotation"

ertek () { grep -E "^$2=" "$1" | head -1 | cut -d= -f2-; }

szakasz "Eszköz"
"${ADB[@]}" wait-for-device
echo "  $(sh_ 'getprop ro.product.model') — Android $(sh_ 'getprop ro.build.version.release'), sorozatszám $(sh_ 'getprop ro.serialno')"

if [[ "$PROBA" -eq 0 ]]; then
  szakasz "1. Kioszk feloldása"
  if sh_ "pm list packages $PACKAGE" | grep -q "$PACKAGE"; then
    KI=$(sh_ "am broadcast -a hu.receptor.player.action.RELEASE_KIOSK -n $PACKAGE/.provisioning.KioskReleaseReceiver")
    echo "  $(echo "$KI" | tail -1)"
    sleep 3
  else
    echo "  a lejátszó nincs telepítve — kihagyva"
  fi

  szakasz "2. Általunk hozzáadott Wi-Fi hálózatok törlése"
  sh_ "dumpsys wifi | grep -E '^ID: [0-9]+ SSID'" > /tmp/vissza-wifi-most.txt
  UJ=$(comm -13 <(ssids "$ALAP/wifi-networks.txt") <(ssids /tmp/vissza-wifi-most.txt) || true)
  for extra in "${EXTRA_WIFI[@]+"${EXTRA_WIFI[@]}"}"; do UJ=$(printf '%s\n%s' "$UJ" "$extra"); done
  UJ=$(echo "$UJ" | grep -v '^$' | sort -u || true)
  if [[ -z "$UJ" ]]; then
    echo "  nincs új hálózat"
  else
    while IFS= read -r nev; do
      [[ -z "$nev" ]] && continue
      R=$(sh_ "am broadcast -a hu.receptor.player.action.FORGET_WIFI -n $PACKAGE/.provisioning.WifiReceiver --es ssid '$nev' --include-stopped-packages" | tail -1)
      echo "  '$nev': $R"
    done <<< "$UJ"
  fi

  szakasz "3. Beállítások visszaírása"
  for k in $VISSZAIRANDO_GLOBAL; do
    v=$(ertek "$ALAP/settings-global.txt" "$k"); [[ -n "$v" ]] && sh_ "settings put global $k $v" >/dev/null && echo "  global $k = $v"
  done
  for k in $VISSZAIRANDO_SYSTEM; do
    v=$(ertek "$ALAP/settings-system.txt" "$k"); [[ -n "$v" ]] && sh_ "settings put system $k $v" >/dev/null && echo "  system $k = $v"
  done

  szakasz "4. A lejátszó eltávolítása"
  if sh_ "pm list packages $PACKAGE" | grep -q "$PACKAGE"; then
    echo "  $(sh_ "pm uninstall $PACKAGE")"
  else
    echo "  nincs telepítve"
  fi
fi

szakasz "5. Összevetés a pillanatképpel"
ELTERES=0
jelez () { echo "  ✗ $*"; ELTERES=1; }

# -u: a rejtett alkalmazások is szerepeljenek — a rejtett nem hiányzik, csak rejtett.
sh_ "pm list packages -3 -u" | sort > /tmp/vissza-apps.txt
TOBB=$(comm -13 "$ALAP/packages-thirdparty.txt" /tmp/vissza-apps.txt | sed 's/package://' || true)
HIANY=$(comm -23 "$ALAP/packages-thirdparty.txt" /tmp/vissza-apps.txt | sed 's/package://' || true)
# A lejátszó maga a pillanatképben is szerepelhet (ha a mentés már telepítés után készült).
TOBB=$(echo "$TOBB" | grep -v "^$PACKAGE$" || true)
[[ -n "$TOBB" ]]  && jelez "nem várt alkalmazás(ok): $(echo $TOBB)"
[[ -n "$HIANY" ]] && jelez "hiányzó alkalmazás(ok): $(echo $HIANY)"
sh_ "pm list packages $PACKAGE" | grep -q "$PACKAGE" && [[ "$PROBA" -eq 0 ]] && jelez "a lejátszó még telepítve van"

# Rejtett = a teljes (-u) listában ott van, a látható listában nincs.
sh_ "pm list packages" | sort > /tmp/vissza-lathato.txt
sh_ "pm list packages -u" | sort > /tmp/vissza-mind.txt
REJTETT=$(comm -23 /tmp/vissza-mind.txt /tmp/vissza-lathato.txt | sed 's/package://' || true)
for p in $(sed 's/package://' "$ALAP/packages-thirdparty.txt") com.android.launcher3 com.android.tv.settings; do
  echo "$REJTETT" | grep -qx "$p" && jelez "$p rejtve van"
done

sh_ "dumpsys device_policy" | grep -A2 "Device Owner" | grep -q "$PACKAGE" && jelez "a lejátszó még device owner"
[[ -n "$(sh_ 'dumpsys device_policy' | grep -E 'no_adjust_volume|no_bluetooth|no_safe_boot|no_add_user|no_physical_media')" ]] && jelez "kioszk-korlátozás maradt aktív"

sh_ "dumpsys wifi | grep -E '^ID: [0-9]+ SSID'" > /tmp/vissza-wifi-most.txt
UJ=$(comm -13 <(ssids "$ALAP/wifi-networks.txt") <(ssids /tmp/vissza-wifi-most.txt) | grep -v '^$' || true)
[[ -n "$UJ" ]] && jelez "a pillanatképben nem szereplő Wi-Fi: $(echo $UJ)"
for extra in "${EXTRA_WIFI[@]+"${EXTRA_WIFI[@]}"}"; do
  ssids /tmp/vissza-wifi-most.txt | grep -qx "$extra" && jelez "a törlendő Wi-Fi még megvan: $extra"
done

for k in $VISSZAIRANDO_GLOBAL; do
  a=$(ertek "$ALAP/settings-global.txt" "$k"); m=$(sh_ "settings get global $k")
  [[ -n "$a" && "$a" != "$m" ]] && jelez "global $k: $m (eredetileg $a)"
done
for k in $VISSZAIRANDO_SYSTEM; do
  a=$(ertek "$ALAP/settings-system.txt" "$k"); m=$(sh_ "settings get system $k")
  [[ -n "$a" && "$a" != "$m" ]] && jelez "system $k: $m (eredetileg $a)"
done

if [[ "$ELTERES" -eq 0 ]]; then
  echo "  ✓ Minden ellenőrzött pont megegyezik a pillanatképpel."
else
  [[ "$PROBA" -eq 1 ]] && echo "  (próbafutás: a fenti eltérések egy valódi futás után megszűnnének)"
fi
echo
echo "Megjegyzés: a Bluetooth állapotát és a párosított eszközöket nem állítjuk vissza —"
echo "a pillanatképben nem szerepelnek megbízhatóan. Ha a beszállító bekapcsolva kérte,"
echo "a kijelző beállításaiban kapcsolja vissza."
exit "$ELTERES"
