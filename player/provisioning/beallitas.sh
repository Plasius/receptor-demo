#!/usr/bin/env bash
#
# Receptor Lejátszó — eszköz üzembe helyezése (device owner provisioning)
#
# Egy gyári visszaállítás utáni, MÉG FIÓK NÉLKÜLI készüléken futtatandó.
# A `dpm set-device-owner` csak akkor sikerül, ha semmilyen fiók nincs a gépen —
# ez az egyetlen visszafordíthatatlan előfeltétel.
#
# Használat:
#   ./beallitas.sh --token <regisztracios-token> --url <szerver-url> [--serial <adb-serial>] [--force]
#
# Újra-üzembe helyezés (--force):
#   Egy már beállított eszköz nem fogad el új tokent — ez szándékos védelem.
#   A device owner alkalmazás ráadásul sem el nem távolítható (DELETE_FAILED_APP_PINNED),
#   sem `pm clear`-rel nem üríthető, a `dpm remove-active-admin` pedig csak testOnly
#   alkalmazásra működik.
#
#   Ezért a --force egy CSAK DEBUG BUILDBEN létező fogadót hív, amely törli a tárolt
#   tokent és a szerver címét. Műhelyben tesztelt eszközhöz való.
#   ÉLES (release) BUILDNÉL A --force NEM MŰKÖDIK: ott csak gyári visszaállítás segít.
#
# Példa:
#   ./beallitas.sh --token u3Xn... --url https://receptor.example.hu --serial 1234abcd
#
set -euo pipefail

PACKAGE="hu.receptor.player"
ADMIN="${PACKAGE}/.admin.PlayerDeviceAdminReceiver"
APK_DEFAULT="$(dirname "$0")/../app/build/outputs/apk/debug/app-debug.apk"

TOKEN=""
SERVER_URL=""
SERIAL=""
APK="${APK_DEFAULT}"
NTP_SERVER="pool.ntp.org"
FORCE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --token)  TOKEN="$2";      shift 2 ;;
    --url)    SERVER_URL="$2"; shift 2 ;;
    --serial) SERIAL="$2";     shift 2 ;;
    --apk)    APK="$2";        shift 2 ;;
    --ntp)    NTP_SERVER="$2"; shift 2 ;;
    --force)  FORCE=1;         shift 1 ;;
    *) echo "Ismeretlen kapcsoló: $1" >&2; exit 1 ;;
  esac
done

[[ -n "$TOKEN" ]]      || { echo "HIBA: --token kötelező" >&2; exit 1; }
[[ -n "$SERVER_URL" ]] || { echo "HIBA: --url kötelező" >&2; exit 1; }
[[ -f "$APK" ]]        || { echo "HIBA: APK nem található: $APK" >&2; exit 1; }

ADB=(adb)
[[ -n "$SERIAL" ]] && ADB=(adb -s "$SERIAL")

szakasz () { echo; echo "=== $1 ==="; }

szakasz "Eszköz ellenőrzése"
"${ADB[@]}" wait-for-device
MODELL=$("${ADB[@]}" shell getprop ro.product.model | tr -d '\r')
ANDROID=$("${ADB[@]}" shell getprop ro.build.version.release | tr -d '\r')
echo "Modell: ${MODELL} / Android ${ANDROID}"

# A set-device-owner meghiúsul, ha bármilyen fiók van a készüléken. Előre szólunk,
# mert a hibaüzenet önmagában félrevezető.
FIOKOK=$("${ADB[@]}" shell dumpsys account | grep -c "Account {" || true)
if [[ "$FIOKOK" -gt 0 ]]; then
  echo "HIBA: ${FIOKOK} fiók található a készüléken." >&2
  echo "      A device owner beállítása előtt gyári visszaállítás szükséges." >&2
  exit 1
fi

szakasz "Alkalmazás telepítése"
"${ADB[@]}" install -r -g "$APK"

if [[ "$FORCE" -eq 1 ]]; then
  szakasz "Korábbi beállítás törlése (--force)"
  # A telepítés UTÁN kell futnia: a törlő fogadó magában az új APK-ban van, a régiben
  # még nem létezik.
  #
  # FIGYELEM: device owner alkalmazást NEM lehet eltávolítani (DELETE_FAILED_APP_PINNED)
  # és `pm clear` sem működik rajta, ezért nincs más út. A fogadó csak debug buildben
  # létezik — éles buildnél kizárólag gyári visszaállítás segít.
  RESET_KIMENET=$("${ADB[@]}" shell am broadcast \
      -a hu.receptor.player.action.DEV_RESET \
      -n "${PACKAGE}/hu.receptor.player.devtools.DevResetReceiver" 2>&1 || true)
  if echo "$RESET_KIMENET" | grep -q "result=0"; then
    echo "Korábbi beállítás törölve."
  else
    echo "FIGYELEM: a törlés nem sikerült (éles build?). Gyári visszaállítás szükséges." >&2
  fi
  sleep 1
fi

szakasz "Device owner beállítása"
DO_KIMENET=$("${ADB[@]}" shell dpm set-device-owner "$ADMIN" 2>&1 || true)
echo "$DO_KIMENET" | head -3
if ! echo "$DO_KIMENET" | grep -qi "Success"; then
  # Idempotencia: ha már be van állítva, az nem hiba.
  if "${ADB[@]}" shell dumpsys device_policy | grep -q "$PACKAGE"; then
    echo "(A device owner már be volt állítva — folytatjuk.)"
  else
    echo "HIBA: a device owner beállítása nem sikerült." >&2
    echo "      Leggyakoribb ok: fiók van a készüléken, vagy már történt üzembe helyezés." >&2
    exit 1
  fi
fi

szakasz "Regisztrációs token és szerver átadása"
# Broadcast formájában adjuk át, így a totemen semmit nem kell begépelni — 43 karaktert
# billentyűzet nélkül bevinni reménytelen volna. A fogadó egyszer használatos: már
# beállított eszközön nem lép működésbe, elfogadás után pedig kikapcsolja önmagát.
"${ADB[@]}" shell am broadcast \
    -a hu.receptor.player.action.PROVISION \
    -n "${PACKAGE}/.provisioning.ProvisioningReceiver" \
    --es serverUrl "$SERVER_URL" \
    --es token "$TOKEN" > /dev/null

szakasz "Rendszerbeállítások rögzítése"
# Óra: a lejátszási napló bizonyító ereje ezen múlik (FMEA FM-30).
"${ADB[@]}" shell settings put global auto_time 1
"${ADB[@]}" shell settings put global auto_time_zone 1
"${ADB[@]}" shell settings put global ntp_server "$NTP_SERVER"
# Képernyő: soha ne aludjon el.
"${ADB[@]}" shell settings put global stay_on_while_plugged_in 7
"${ADB[@]}" shell settings put system screen_off_timeout 2147483647
# Tájolás: mind a 25 kijelző álló helyzetben van felszerelve.
"${ADB[@]}" shell settings put system accelerometer_rotation 0
"${ADB[@]}" shell settings put system user_rotation 0
# Akkumulátor-optimalizálás kikapcsolása (24/7 üzem, hálózatról).
"${ADB[@]}" shell dumpsys deviceidle whitelist "+${PACKAGE}" || true

szakasz "Gyári signage alkalmazás eltávolítása"
# Ha ott marad, versenyzik az előtérért. A hiba nem végzetes: nem minden gépen létezik.
for CSOMAG in $("${ADB[@]}" shell pm list packages | grep -iE "signage|adplayer" | sed 's/package://' | tr -d '\r'); do
  echo "Eltávolítás: ${CSOMAG}"
  "${ADB[@]}" shell pm uninstall --user 0 "$CSOMAG" || true
done

szakasz "Indítás"
"${ADB[@]}" shell am start -n "${PACKAGE}/.kiosk.KioskActivity"

szakasz "Ellenőrzés"
"${ADB[@]}" shell dumpsys device_policy | grep -i "Device Owner" || \
  echo "FIGYELEM: a device owner nem erősíthető meg" >&2

echo
echo "Kész. A készülék újraindítás után automatikusan a lejátszóba indul."
echo "Ellenőrzés a Receptor felületén: /lejatszok — az eszköznek online kell lennie 60 másodpercen belül."
