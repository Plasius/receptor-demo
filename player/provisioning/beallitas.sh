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
PIN=""
SERVER_URL=""
SERIAL=""
APK="${APK_DEFAULT}"
NTP_SERVER="pool.ntp.org"
FORCE=0
NINCS_KIOSZK=0
WIFI_SSID=""
WIFI_JELSZO=""
WIFI_FAJL=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --token)  TOKEN="$2";      shift 2 ;;
    --url)    SERVER_URL="$2"; shift 2 ;;
    --serial) SERIAL="$2";     shift 2 ;;
    --apk)    APK="$2";        shift 2 ;;
    --ntp)    NTP_SERVER="$2"; shift 2 ;;
    --pin)    PIN="$2";        shift 2 ;;
    --force)  FORCE=1;         shift 1 ;;
    # Telepítés kioszk mód nélkül: olyan eszközhöz, amelyen fiók van, ezért device
    # owner nem állítható be (pl. teszttelefon). Minden más működik — regisztráció,
    # letöltés, lejátszás, naplózás —, csak a lezárás marad el.
    --no-kiosk) NINCS_KIOSZK=1; shift 1 ;;
    # Wi-Fi beállítása üzembe helyezéskor. Kioszk módban a Beállítások nem érhető el,
    # ezért a hálózatot itt kell megadni — különben a lezárt eszköz nem tud felcsatlakozni.
    --wifi)      WIFI_SSID="$2";  shift 2 ;;
    --wifi-jelszo) WIFI_JELSZO="$2"; shift 2 ;;
    # Ajánlott: a jelszó ne a parancssorban szerepeljen (előzmények, process-lista),
    # hanem egy fájlban, egyetlen sorban: SSID<tab>jelszó
    --wifi-fajl) WIFI_FAJL="$2";  shift 2 ;;
    *) echo "Ismeretlen kapcsoló: $1" >&2; exit 1 ;;
  esac
done

[[ -n "$TOKEN" ]]      || { echo "HIBA: --token kötelező" >&2; exit 1; }

# Kioszk-feloldó PIN (D42). Enélkül egy olyan egység, amely elveszíti az adb-engedélyét,
# csak gyári visszaállítással nyitható — ezért ha nincs megadva, generálunk egyet.
if [[ -z "$PIN" ]]; then
  PIN=$(python3 -c 'import secrets; print(f"{secrets.randbelow(900000)+100000}")')
  PIN_GENERALT=1
fi
if ! [[ "$PIN" =~ ^[0-9]{4,12}$ ]]; then
  echo "HIBA: a --pin 4-12 számjegy legyen" >&2; exit 1
fi
[[ -n "$SERVER_URL" ]] || { echo "HIBA: --url kötelező" >&2; exit 1; }
[[ -f "$APK" ]]        || { echo "HIBA: APK nem található: $APK" >&2; exit 1; }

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
MODELL=$("${ADB[@]}" shell getprop ro.product.model | tr -d '\r')
ANDROID=$("${ADB[@]}" shell getprop ro.build.version.release | tr -d '\r')
echo "Modell: ${MODELL} / Android ${ANDROID}"

# A set-device-owner meghiúsul, ha bármilyen fiók van a készüléken. Előre szólunk,
# mert a hibaüzenet önmagában félrevezető.
FIOKOK=$("${ADB[@]}" shell dumpsys account | grep -c "Account {" || true)
if [[ "$FIOKOK" -gt 0 && "$NINCS_KIOSZK" -eq 0 ]]; then
  echo "HIBA: ${FIOKOK} fiók található a készüléken." >&2
  echo "      A device owner beállítása előtt gyári visszaállítás szükséges," >&2
  echo "      vagy használja a --no-kiosk kapcsolót kioszk mód nélküli telepítéshez." >&2
  exit 1
fi
if [[ "$NINCS_KIOSZK" -eq 1 ]]; then
  echo "FIGYELEM: kioszk mód nélküli telepítés (--no-kiosk)."
  echo "          A lejátszó működik, de az eszköz nem lesz lezárva."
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

if [[ "$NINCS_KIOSZK" -eq 0 ]]; then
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
fi

szakasz "Regisztrációs token és szerver átadása"
# Broadcast formájában adjuk át, így a totemen semmit nem kell begépelni — 43 karaktert
# billentyűzet nélkül bevinni reménytelen volna. A fogadó egyszer használatos: már
# beállított eszközön nem lép működésbe, elfogadás után pedig kikapcsolja önmagát.
# --include-stopped-packages KÖTELEZŐ: az `install -r` leállítja a folyamatot, és a
# csomag "stopped" állapotba kerül. Ilyenkor a broadcast alapértelmezés szerint NEM
# kerül kézbesítésre — emulátoron véletlenül működött, egy Android 14-es vivo
# készüléken viszont csendben elmaradt, és az eszköz beállítatlan maradt.
BROADCAST_ARGS=(
    --include-stopped-packages
    -a hu.receptor.player.action.PROVISION
    -n "${PACKAGE}/.provisioning.ProvisioningReceiver"
    --es serverUrl "$SERVER_URL"
    --es token "$TOKEN" \
    --es escapePin "$PIN"
)
[[ -n "$WIFI_SSID" ]]   && BROADCAST_ARGS+=(--es wifiSsid "$WIFI_SSID")
[[ -n "$WIFI_JELSZO" ]] && BROADCAST_ARGS+=(--es wifiPassword "$WIFI_JELSZO")

"${ADB[@]}" shell am broadcast "${BROADCAST_ARGS[@]}" > /dev/null

# Ellenőrizzük, hogy tényleg megérkezett-e, ne csak feltételezzük.
sleep 3
# Az alkalmazás eszközvédett tárolót használ (直接 boot), ezért ott kell keresni:
# a /data/data/ útvonal a hitelesítéssel titkosított tároló, ahol már nincs semmi.
if "${ADB[@]}" shell run-as "$PACKAGE" cat \
      "/data/user_de/0/${PACKAGE}/shared_prefs/player_config.xml" 2>/dev/null | grep -q "serverUrl"; then
  echo "A beállítás megérkezett."
else
  echo "FIGYELEM: a beállítás nem érkezett meg — az eszköz regisztrálatlan marad." >&2
fi

if [[ -n "$WIFI_FAJL" ]]; then
  if [[ ! -f "$WIFI_FAJL" ]]; then
    echo "HIBA: a megadott wifi-fájl nem található: $WIFI_FAJL" >&2
    exit 1
  fi
  # Egyetlen sor: SSID<tab>jelszó
  WIFI_SSID=$(head -1 "$WIFI_FAJL" | cut -f1)
  WIFI_JELSZO=$(head -1 "$WIFI_FAJL" | cut -f2)
fi

if [[ -n "$WIFI_SSID" ]]; then
  szakasz "Wi-Fi beállítása"
  # Kioszk módban a Beállítások nem nyitható meg, ezért a hálózatot itt kell megadni.
  # Ha egy helyszínen később jelszót cserélnek, az eszközt előbb fel kell oldani
  # (kilepes.sh), vagy adb-vel újra be kell állítani a hálózatot.
  # A hálózatot maga az alkalmazás állítja be, nem a shell: a `cmd wifi connect-network`
  # nem érhető el minden gyártói buildben (vivo: "Uid 2000 does not have access"), a
  # device owner viszont jogosult rá.
  "${ADB[@]}" shell svc wifi enable >/dev/null 2>&1 || true

  # Nem feltételezzük, hogy sikerült — megvárjuk, amíg tényleg van hálózat.
  HALOZAT=0
  for _ in $(seq 1 20); do
    if "${ADB[@]}" shell ping -c 1 -W 2 8.8.8.8 >/dev/null 2>&1; then HALOZAT=1; break; fi
    sleep 2
  done
  if [[ "$HALOZAT" -eq 1 ]]; then
    echo "Hálózat elérhető."
  else
    echo "FIGYELEM: a Wi-Fi kapcsolat nem jött létre — az eszköz nem fog regisztrálni." >&2
  fi
fi

szakasz "Rendszerbeállítások rögzítése"
# Kioszk mód nélkül ezek nagy része jogosultság hiányában elutasításra kerül — ez
# várható, és nem hiba: a lejátszás nem függ tőlük.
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

szakasz "Kioszk-feloldó PIN"
echo "  PIN: $PIN"
if [[ "${PIN_GENERALT:-0}" == "1" ]]; then
  echo "  (automatikusan generált — ÍRJA FEL a telepítési dokumentációba)"
fi
echo "  Ezzel oldható fel a kioszk a képernyő elől: csatlakoztasson egy USB-billentyűzetet,"
echo "  vagy érintőképernyős egységnél tartsa nyomva a bal felső sarkot 5 másodpercig."
