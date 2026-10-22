#!/usr/bin/env bash
#
# Receptor Lejátszó — flotta-telepítés, egységenként (D48)
#
# Egy új kijelzőt a helyszínen, a technikus hotspotján keresztül állít üzembe, és minden
# lépést ellenőriz. A sorrend:
#
#   1. a kijelző megkeresése a hálózaton (nem kell IP-címet gépelni)
#   2. azonosítás + pillanatkép a mostani állapotról (egy későbbi visszaadáshoz)
#   3. telepítés → device owner (a kioszk azonnal bezár) → PIN → regisztráció
#   4. ellenőrzés az alkalmazás saját állapotjelentéséből (STATUS) + képernyőkép
#   5. a helyszín Wi-Fi-je UTOLSÓ lépésként, átkapcsolás NÉLKÜL: a kapcsolat végig
#      megmarad, és amikor a hotspotot kikapcsolja, a kijelző magától átvált
#   6. nyugta: egy sor a provisioning/nyugtak.tsv fájlba + mappa a részletekkel
#
# Minden lépés előbb megnézi, kell-e — újrafuttatható. Egy már beállított kijelzőn csak
# ellenőriz, így a rutin a demó kijelzőn is próbálható új token nélkül.
#
# Bemenet: egy tabulátorral tagolt táblázat (nem kerül gitbe — tokenek és jelszavak
# vannak benne), egy sor egy kijelző:
#
#   asset_id  token  wifi_ssid  wifi_jelszo  pin
#
# Minta: provisioning/flotta.example.tsv
#
# Használat:
#   ./flotta.sh --sor TOTEM-07 [--tabla provisioning/flotta.tsv] [--serial 172.20.10.5:5555]
#               [--apk <útvonal>] [--szerver https://receptor.example.com]
#
set -euo pipefail
cd "$(dirname "$0")/.."

PACKAGE="hu.receptor.player"
ADMIN="${PACKAGE}/.admin.PlayerDeviceAdminReceiver"
TABLA="provisioning/flotta.tsv"
SOR=""
SERIAL=""
APK=""
SZERVER="https://receptor.example.com"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --sor)     SOR="$2";     shift 2 ;;
    --tabla)   TABLA="$2";   shift 2 ;;
    --serial)  SERIAL="$2";  shift 2 ;;
    --apk)     APK="$2";     shift 2 ;;
    --szerver) SZERVER="${2%/}"; shift 2 ;;
    *) echo "Ismeretlen kapcsoló: $1" >&2; exit 1 ;;
  esac
done

hiba () { echo "HIBA: $*" >&2; exit 1; }
szakasz () { echo; echo "=== $1 ==="; }
ok () { echo "  ✓ $*"; }
figy () { echo "  ! $*"; }

[[ -n "$SOR" ]] || hiba "--sor <asset_id> kötelező"
[[ -f "$TABLA" ]] || hiba "nincs ilyen táblázat: $TABLA (minta: provisioning/flotta.example.tsv)"

# A sor beolvasása. Tabulátor: a Wi-Fi jelszóban lehet vessző vagy pontosvessző.
# A tabulátor "üres karakter" a bash számára, így két egymás utáni tabulátort egynek venne, és
# egy üres Wi-Fi oszlop után a PIN elcsúszna. Ezért egy nem-üres elválasztóra (US, 0x1f) váltunk.
IFS=$'\x1f' read -r ASSET TOKEN WIFI_SSID WIFI_JELSZO PIN < <(awk -F'\t' -v OFS=$'\x1f' -v a="$SOR" 'NR>1 && $1==a {$1=$1; print; exit}' "$TABLA") || true
[[ "${ASSET:-}" == "$SOR" ]] || hiba "a(z) '$SOR' sor nem található ebben: $TABLA"
[[ -n "${TOKEN:-}" ]] || hiba "hiányzó token ennél: $SOR"
[[ "${PIN:-}" =~ ^[0-9]{4,12}$ ]] || hiba "a PIN 4-12 számjegy legyen ennél: $SOR"

if [[ -z "$APK" ]]; then
  APK=$(ls -t dist/*/player-*.apk 2>/dev/null | head -1 || true)
  [[ -n "$APK" ]] || hiba "nincs APK — adja meg: --apk <útvonal>"
fi
[[ -f "$APK" ]] || hiba "az APK nem található: $APK"

find_adb () {
  if command -v adb >/dev/null 2>&1; then command -v adb; return; fi
  for p in "${ANDROID_HOME:-}/platform-tools/adb" "$HOME/Library/Android/sdk/platform-tools/adb" \
           "/usr/local/bin/adb" "/opt/homebrew/bin/adb"; do [[ -x "$p" ]] && { echo "$p"; return; }; done
  return 1
}
ADB_BIN="$(find_adb || true)"; [[ -n "$ADB_BIN" ]] || hiba "az 'adb' nem található"

# ---- 1. Megkeresés -----------------------------------------------------------------------
szakasz "1. A kijelző megkeresése"
if [[ -z "$SERIAL" ]]; then
  IF=$(route -n get default 2>/dev/null | awk '/interface:/{print $2}')
  SAJAT=$(ipconfig getifaddr "$IF" 2>/dev/null || true)
  [[ -n "$SAJAT" ]] || hiba "nincs hálózati kapcsolat ezen a gépen"
  ALAP="${SAJAT%.*}"
  echo "  keresés: ${ALAP}.0/24 (adb, 5555-ös port)…"
  # A legtöbb cím nem válaszol, ezért az xargs hibával tér vissza — ez itt a várt eset, nem
  # hiba (enélkül a "set -e" szó nélkül leállítaná a szkriptet). 2 mp: 1 mp-cel egyszer
  # már elmaradt egy kijelző.
  JELOLTEK=$( { seq 1 254 | xargs -P 64 -I{} sh -c "nc -z -G 2 ${ALAP}.{} 5555 >/dev/null 2>&1 && echo ${ALAP}.{}" || true; } | sort -t. -k4 -n)
  [[ -n "$JELOLTEK" ]] || hiba "nem található adb-t fogadó eszköz. Be van kapcsolva a hálózati hibakeresés?"
  UJAK=()
  for ip in $JELOLTEK; do
    "$ADB_BIN" connect "$ip:5555" >/dev/null 2>&1 || true
    modell=$("$ADB_BIN" -s "$ip:5555" shell getprop ro.product.model 2>/dev/null | tr -d '\r')
    if "$ADB_BIN" -s "$ip:5555" shell pm list packages "$PACKAGE" 2>/dev/null | grep -q "$PACKAGE"; then
      echo "  $ip  $modell  (már telepítve)"
    else
      echo "  $ip  $modell  (ÚJ)"; UJAK+=("$ip")
    fi
  done
  case ${#UJAK[@]} in
    1) SERIAL="${UJAK[0]}:5555" ;;
    0) hiba "nincs ÚJ kijelző a hálózaton. Egy már beállított kijelző ellenőrzéséhez adja meg: --serial <ip>:5555" ;;
    *) hiba "${#UJAK[@]} új kijelző is látszik — adja meg, melyiket: --serial <ip>:5555" ;;
  esac
fi
[[ "$SERIAL" == *:* ]] && "$ADB_BIN" connect "$SERIAL" >/dev/null 2>&1 || true
ADB=("$ADB_BIN" -s "$SERIAL")
sh_ () { "${ADB[@]}" shell "$1" 2>&1 | tr -d '\r'; }
"${ADB[@]}" get-state >/dev/null 2>&1 || hiba "nem érhető el: $SERIAL"
ok "$SERIAL"

# Az alkalmazás saját állapotjelentése (STATUS): "kulcs=érték" sorok a broadcast eredményében.
frissit () {
  STATUSZ=$(sh_ "am broadcast -a $PACKAGE.action.STATUS -n $PACKAGE/.provisioning.StatusReceiver --include-stopped-packages" \
    | sed -n '/data="/,$p' | sed 's/^.*data="//; s/"$//')
}
st () { echo "$STATUSZ" | grep -m1 "^$1=" | cut -d= -f2-; }

# ---- 2. Azonosítás és pillanatkép -----------------------------------------------------------
szakasz "2. Azonosítás"
SORSZAM=$(sh_ "getprop ro.serialno")
MODELL=$(sh_ "getprop ro.product.model"); ANDROID=$(sh_ "getprop ro.build.version.release")
echo "  $MODELL — Android $ANDROID, sorozatszám $SORSZAM, kijelző $(sh_ 'wm size' | grep -oE '[0-9]+x[0-9]+' | head -1)"
ADBSEC=$(sh_ "getprop ro.adb.secure")
[[ "$ADBSEC" == "1" ]] && ok "adb engedélyezés kötelező (ro.adb.secure=1)" \
  || figy "hálózati adb engedélyezés NÉLKÜL — bárki csatlakozhat a hálózatról (novemberi lezárás)"

MAPPA="backups/${ASSET}-${SORSZAM}-$(date +%Y%m%d-%H%M)"
mkdir -p "$MAPPA"
{ echo "asset=$ASSET"; echo "serial=$SORSZAM"; echo "ip=$SERIAL"; echo "model=$MODELL"; echo "android=$ANDROID"; echo "adb.secure=$ADBSEC"; } > "$MAPPA/azonositas.txt"
sh_ "getprop" > "$MAPPA/getprop.txt"
sh_ "pm list packages -3" | sort > "$MAPPA/packages-thirdparty.txt"
for ns in system global secure; do sh_ "settings list $ns" | sort > "$MAPPA/settings-$ns.txt"; done
sh_ "dumpsys wifi | grep -E '^ID: [0-9]+ SSID'" > "$MAPPA/wifi-networks.txt"
ok "pillanatkép: $MAPPA (a visszaallitas.sh ezzel tud visszaállítani)"

FIOKOK=$(sh_ "dumpsys account | grep -m1 'Accounts:'" | grep -oE '[0-9]+' || echo 0)

# ---- 3. Telepítés, device owner, PIN, regisztráció -----------------------------------------
szakasz "3. Telepítés"
echo "  $(basename "$APK")"
"${ADB[@]}" install -r "$APK" 2>&1 | tail -1 | sed 's/^/  /'
sh_ "pm list packages $PACKAGE" | grep -q "$PACKAGE" || hiba "a telepítés nem sikerült"

szakasz "4. Device owner (kioszk)"
if sh_ "dumpsys device_policy" | grep -A2 "Device Owner" | grep -q "$PACKAGE"; then
  ok "már device owner"
else
  [[ "$FIOKOK" == "0" ]] || hiba "$FIOKOK fiók van a kijelzőn — device owner csak fiók nélkül állítható be. Távolítsa el őket a Beállításokban."
  sh_ "dpm set-device-owner $ADMIN" | head -1 | sed 's/^/  /'
fi
# A többi rendszerbeállítást (ébren maradás, óra, képernyő-időkorlát) device ownerként maga az
# alkalmazás rögzíti. Ezt a kettőt csak a shell teheti meg:
#  - a forgatásérzékelő kikapcsolása (a tájolás maradjon, ahogy a beszállító beállította —
#    a demó kijelző álló képéhez pl. user_rotation=3 kell, ezért azt NEM írjuk felül);
#  - a lejátszó kivétele az akkumulátor-optimalizálás alól (24/7 üzem, hálózatról).
sh_ "settings put system accelerometer_rotation 0" >/dev/null
sh_ "dumpsys deviceidle whitelist +$PACKAGE" >/dev/null

szakasz "5. Vészhelyzeti PIN"
R=$(sh_ "am broadcast -a $PACKAGE.action.SET_ESCAPE_PIN -n $PACKAGE/.provisioning.EscapePinReceiver --es pin $PIN --include-stopped-packages" | grep -oE 'result=[0-9]+')
[[ "$R" == "result=1" ]] && ok "beállítva" || hiba "a PIN beállítása nem sikerült ($R)"

# Hang: teljes hangerő minden kijelzőn (D46, 2026-10-22). Az alapérték is 100, de
# kifejezetten beállítjuk, hogy egy korábban elnémított egység is egyforma legyen.
R=$(sh_ "am broadcast -a $PACKAGE.action.SET_AUDIO -n $PACKAGE/.provisioning.AudioReceiver --ei volume 100 --include-stopped-packages" | grep -oE 'result=[0-9]+')
[[ "$R" == "result=1" ]] && ok "hang: 100%" || figy "a hangerő beállítása nem sikerült ($R)"

szakasz "6. Regisztráció"
frissit
if [[ "$(st registered)" == "true" ]]; then
  ok "már regisztrálva: $(st assetId)"
else
  sh_ "am broadcast -a $PACKAGE.action.PROVISION -n $PACKAGE/.provisioning.ProvisioningReceiver --es serverUrl '$SZERVER' --es token '$TOKEN' --include-stopped-packages" >/dev/null
  echo "  várakozás a regisztrációra…"
  for i in $(seq 1 30); do sleep 4; frissit; [[ "$(st registered)" == "true" ]] && break; done
  [[ "$(st registered)" == "true" ]] || hiba "nem regisztrált 2 percen belül (érvényes a token? van internet?)"
  ok "regisztrálva: $(st assetId)"
fi
[[ "$(st assetId)" == "$ASSET" ]] || figy "a Receptor szerint ez a kijelző '$(st assetId)', a táblázat szerint '$ASSET'"

# ---- 4. Ellenőrzés ----------------------------------------------------------------------------
szakasz "7. Ellenőrzés"
echo "  várakozás a lejátszási listára és a szerverkapcsolatra (az első letöltés a kreatívok méretétől függ)…"
# A telepítés újraindítja az alkalmazást: az első életjel (heartbeat) néhány másodpercet
# késik. Egyszeri mintavétel tévesen "nincs kapcsolat"-ot mutatna.
for i in $(seq 1 60); do
  frissit
  [[ "$(st playlistLoaded)" == "true" && "$(st heartbeatOk)" == "true" ]] && break
  sleep 5
done
HIBAK=0
ell () { if [[ "$2" == "$3" ]]; then ok "$1"; else figy "$1: $2 (várt: $3)"; HIBAK=$((HIBAK+1)); fi; }
ell "zárolt kioszk"        "$(st lockTask)"      "LOCKED"
ell "device owner"         "$(st deviceOwner)"   "true"
ell "lejátszási lista"     "$(st playlistLoaded)" "true"
ell "szerverkapcsolat"     "$(st heartbeatOk)"   "true"
ell "PIN"                  "$(st pinSet)"        "true"
ell "hang (100%)"          "$(st audioPercent)"  "100"
# Az eszköz saját grep-je nem mindig tiszteli a -m1-et; a szűrés itt, a gépen történik.
BT=$(sh_ "dumpsys bluetooth_manager" | grep -iE '^ *state:' | head -1 | awk '{print $2}')
ell "Bluetooth kikapcsolva" "${BT:-OFF}" "OFF"
for p in cn.huidu.lcd.player; do
  sh_ "pm list packages -u $p" | grep -q "$p" || continue
  sh_ "pm list packages $p" | grep -q "$p" && { figy "$p nincs elrejtve"; HIBAK=$((HIBAK+1)); } || ok "$p elrejtve"
done
[[ -n "$(st lastPlaybackError)" ]] && figy "utolsó lejátszási hiba: $(st lastPlaybackError)"
echo "  dekóder: $(st decoder)"
"${ADB[@]}" exec-out screencap -p > "$MAPPA/kepernyo.png" 2>/dev/null && ok "képernyőkép: $MAPPA/kepernyo.png"
echo "$STATUSZ" > "$MAPPA/statusz.txt"

# ---- 5. Helyszíni Wi-Fi ----------------------------------------------------------------------
szakasz "8. Helyszíni Wi-Fi"
if [[ -n "${WIFI_SSID:-}" ]]; then
  R=$(sh_ "am broadcast -a $PACKAGE.action.SET_WIFI -n $PACKAGE/.provisioning.WifiReceiver --es ssid '$WIFI_SSID' --es password '$WIFI_JELSZO' --ez connect false --include-stopped-packages" | grep -oE 'result=[0-9]+')
  [[ "$R" == "result=1" ]] && ok "'$WIFI_SSID' elmentve — a hotspot kikapcsolásakor erre vált" \
    || { figy "a Wi-Fi mentése nem sikerült ($R)"; HIBAK=$((HIBAK+1)); }
else
  figy "nincs megadva helyszíni Wi-Fi — a kijelző a mostani hálózaton marad"
fi

# ---- 6. Nyugta ----------------------------------------------------------------------------------
NYUGTA="provisioning/nyugtak.tsv"
[[ -f "$NYUGTA" ]] || printf 'idopont\tasset\tsorozatszam\tip\tmodell\tandroid\tverzio\teredmeny\n' > "$NYUGTA"
EREDMENY=$([[ "$HIBAK" -eq 0 ]] && echo "RENDBEN" || echo "ELTÉRÉS:$HIBAK")
printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$(date '+%Y-%m-%d %H:%M')" "$ASSET" "$SORSZAM" "$SERIAL" "$MODELL" "$ANDROID" "$(st version)" "$EREDMENY" >> "$NYUGTA"

szakasz "Kész: $EREDMENY"
echo "  Következő lépés: kapcsolja ki a hotspotot, és a Lejátszók oldalon ellenőrizze,"
echo "  hogy a(z) $ASSET online és 'lejátszási lista naprakész' állapotú."
echo "  PIN (írja fel): $PIN"
exit "$HIBAK"
