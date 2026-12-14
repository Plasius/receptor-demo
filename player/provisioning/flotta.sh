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
# Friss adb-szerver minden futáskor: ha a laptop közben Wi-Fi-t váltott (pl. helyszíni hálózat →
# hotspot), a régi szerver elavult útvonalat tart, és nyitott port mellett is „No route to host”-ot
# ad (DEMO-14-1). Az újraindítás egy másodperc, és ezt kizárja.
"$ADB_BIN" kill-server >/dev/null 2>&1 || true
"$ADB_BIN" start-server >/dev/null 2>&1 || true
if [[ -z "$SERIAL" ]]; then
  IF=$(route -n get default 2>/dev/null | awk '/interface:/{print $2}')
  SAJAT=$(ipconfig getifaddr "$IF" 2>/dev/null || true)
  [[ -n "$SAJAT" ]] || hiba "nincs hálózati kapcsolat ezen a gépen"
  ALAP="${SAJAT%.*}"
  echo "  keresés: ${ALAP}.0/24 (adb, 5555-ös port)…"
  # A legtöbb cím nem válaszol, ezért az xargs hibával tér vissza — ez itt a várt eset, nem
  # hiba (enélkül a "set -e" szó nélkül leállítaná a szkriptet). 2 mp: 1 mp-cel egyszer
  # már elmaradt egy kijelző.
  JELOLTEK=$( { seq 1 254 | xargs -P 64 -I{} sh -c "nc -z -G 2 ${ALAP}.{} 5555 >/dev/null 2>&1 && echo ${ALAP}.{}:5555" || true; } | sort -t. -k4 -n)
  # Android 11+ "vezeték nélküli hibakeresés": véletlen port, a hálózaton hirdeti magát (mDNS).
  # A szállított kijelzők (RK3566, Android 11) gyárilag így érhetők el, nem az 5555-ön.
  # Az adb saját mDNS-felderítése szeszélyes (egyszer látja, egyszer nem): többször kérdezzük,
  # és a macOS dns-sd-jét is megkérdezzük tartaléknak.
  MDNS=""
  for _ in 1 2 3 4 5; do
    MDNS=$("$ADB_BIN" mdns services 2>/dev/null | awk '/_adb-tls-connect/ {print $NF}' | grep -E '^[0-9.]+:[0-9]+$' || true)
    [[ -n "$MDNS" ]] && break; sleep 2
  done
  if [[ -z "$MDNS" ]] && command -v dns-sd >/dev/null; then
    # Minden lépés "|| true": a szkript szigorú módban fut, és egy üres keresés (grep találat
    # nélkül) különben szó nélkül leállítaná — a DEMO-02-3-nál pontosan ez történt.
    NEVEK=$( { (dns-sd -B _adb-tls-connect._tcp local. & P=$!; sleep 3; kill $P) 2>/dev/null | awk '/_adb-tls-connect/ {print $NF}' | sort -u; } || true)
    for nev in $NEVEK; do
      cim=$( { (dns-sd -L "$nev" _adb-tls-connect._tcp local. & P=$!; sleep 3; kill $P) 2>/dev/null | grep -oE 'can be reached at [^ ]+' | awk '{print $NF}' | head -1; } || true)
      host=${cim%:*}; port=${cim##*:}
      ip=$( { (dns-sd -G v4 "$host" & P=$!; sleep 2; kill $P) 2>/dev/null | grep -oE '([0-9]{1,3}\.){3}[0-9]{1,3}' | grep -v '^0\.' | tail -1; } || true)
      [[ -n "$ip" && -n "$port" ]] && MDNS=$(printf '%s\n%s:%s' "$MDNS" "$ip" "$port")
    done
  fi
  JELOLTEK=$(printf '%s\n%s\n' "$JELOLTEK" "$MDNS" | grep -v '^$' | sort -u || true)
  [[ -n "$JELOLTEK" ]] || hiba "nem található adb-t fogadó eszköz. Be van kapcsolva a hálózati / vezeték nélküli hibakeresés?"
  UJAK=()
  for cel in $JELOLTEK; do
    "$ADB_BIN" connect "$cel" >/dev/null 2>&1 || true
    modell=$("$ADB_BIN" -s "$cel" shell getprop ro.product.model 2>/dev/null | tr -d '\r' || true)
    # Nem válaszoló cél (pl. párosítást kér, vagy elavult mDNS-hirdetés): kihagyjuk, nem állunk le.
    [[ -z "$modell" ]] && { echo "  $cel  (nem válaszol — kihagyva; ha ez a kijelző: Vezeték nélküli hibakeresés → engedélyezés a képernyőn)"; continue; }
    if "$ADB_BIN" -s "$cel" shell pm list packages "$PACKAGE" 2>/dev/null | grep -q "$PACKAGE"; then
      echo "  $cel  $modell  (már telepítve)"
    else
      echo "  $cel  $modell  (ÚJ)"; UJAK+=("$cel")
    fi
  done
  case ${#UJAK[@]} in
    1) SERIAL="${UJAK[0]}" ;;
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
# Ugyanazt (vagy újabbat) nem telepítjük újra: egy azonos verzió újratelepítése a DEMO-02-2-n
# percekig látható ok nélkül elakadt. A mappa neve (dist/<versionCode>/) adja az APK verzióját.
APK_VC=$(basename "$(dirname "$APK")" | grep -E '^[0-9]+$' || echo 0)
VAN_VC=$(sh_ "dumpsys package $PACKAGE" | grep -m1 -oE 'versionCode=[0-9]+' | cut -d= -f2 || true)
if [[ -n "$VAN_VC" && "$APK_VC" -gt 0 && "$VAN_VC" -ge "$APK_VC" ]]; then
  ok "már telepítve: $VAN_VC (az APK: $APK_VC) — kihagyva"
else
  "${ADB[@]}" install -r "$APK" 2>&1 | tail -1 | sed 's/^/  /'
fi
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
# Állandó hálózati adb (5555): a vezeték nélküli hibakeresés újraindításkor kikapcsol, és
# minden bekapcsoláskor más portot kap — így újraindítás után a kijelző távolról elérhetetlen.
# A szállított firmware-en a "su" root jogot ad, ezzel a port tartós. A novemberi lezárás zárja.
if [[ "$(sh_ 'su 0 id' | grep -c 'uid=0')" == "1" ]]; then
  sh_ "su 0 setprop persist.adb.tcp.port 5555" >/dev/null
  [[ "$(sh_ 'getprop persist.adb.tcp.port')" == "5555" ]] && ok "hálózati adb tartósan az 5555-ös porton (újraindítás után is)" \
    || figy "a tartós adb port beállítása nem sikerült"
else
  figy "nincs root (su) — újraindítás után az adb csak a helyszínen kapcsolható vissza"
fi

szakasz "5. Vészhelyzeti PIN"
R=$(sh_ "am broadcast -a $PACKAGE.action.SET_ESCAPE_PIN -n $PACKAGE/.provisioning.EscapePinReceiver --es pin $PIN --include-stopped-packages" | grep -oE 'result=[0-9]+')
[[ "$R" == "result=1" ]] && ok "beállítva" || hiba "a PIN beállítása nem sikerült ($R)"

szakasz "6. Regisztráció"
frissit
if [[ "$(st registered)" == "true" ]]; then
  ok "már regisztrálva: $(st assetId)"
else
  sh_ "am broadcast -a $PACKAGE.action.PROVISION -n $PACKAGE/.provisioning.ProvisioningReceiver --es serverUrl '$SZERVER' --es token '$TOKEN' --include-stopped-packages" >/dev/null
  echo "  várakozás a regisztrációra…"
  for i in $(seq 1 30); do sleep 4; frissit; [[ "$(st registered)" == "true" ]] && break; done
  if [[ "$(st registered)" != "true" ]]; then
    if [[ "$(st provisioned)" == "true" && "$(st registration)" != "Registered" ]]; then
      hiba "nem regisztrált 2 percen belül. Ha a token már fel volt használva vagy lejárt: kérjen újat a Lejátszók oldalon, írja be a táblázatba, majd
       adb -s $SERIAL shell am broadcast -a $PACKAGE.action.RELEASE_KIOSK -n $PACKAGE/.provisioning.KioskReleaseReceiver
       adb -s $SERIAL uninstall $PACKAGE
       és futtassa újra ezt a szkriptet. (A lejátszó egy tokent csak egyszer fogad el.)"
    fi
    hiba "nem regisztrált 2 percen belül (érvényes a token? van internet?)"
  fi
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
ell "időzóna"              "$(sh_ 'getprop persist.sys.timezone')" "Europe/Budapest"
[[ "$(st secretStorage)" == "plain" ]] && echo "  azonosító tárolása: titkosítatlan (a kijelző kulcstára hibás — várt a szállított firmware-en)"
# A hangerőt a szkript nem állítja: új kijelzőn az alapérték 0% (néma), egy már beállított
# kijelzőn pedig megmarad, amit Receptorból vagy a távirányítóval beállítottak. Csak kiírja.
ok "hangerő: $(st audioPercent)% (Receptorban állítható)"
# Az eszköz saját grep-je nem mindig tiszteli a -m1-et; a szűrés itt, a gépen történik.
BT=$(sh_ "dumpsys bluetooth_manager" | grep -iE '^ *state:' | head -1 | awk '{print $2}')
ell "Bluetooth kikapcsolva" "${BT:-OFF}" "OFF"
for p in cn.huidu.lcd.player; do
  sh_ "pm list packages -u $p" | grep -q "$p" || continue
  sh_ "pm list packages $p" | grep -q "$p" && { figy "$p nincs elrejtve"; HIBAK=$((HIBAK+1)); } || ok "$p elrejtve"
done
# Jövőbeli listák (D51): egy Wi-Fi nélküli kijelző csak az előre letöltött listákra tud
# magától átváltani (pl. november 1.), ezért itt, még a hotspot alatt, meg kell lennie.
# A lejátszó maga jelenti (STATUS: upcomingLoops, upcomingReady) — nem a naplóból olvassuk,
# mert az a sok dekóder-üzenet miatt hamar kifut (DEMO-12-2-n így tévesen "nincs"-et mutatott).
# A "0" csak egy kis várakozás után hihető: frissítés után a lejátszó első lista-lekérése még
# nem futott le, és addig 0-t jelent (DEMO-02-2-nél így tévesen "nincs"-et mutatott).
for i in $(seq 1 60); do
  frissit
  [[ -z "$(st upcomingLoops)" || "$(st upcomingReady)" == "true" && "$(st upcomingLoops)" != "0" ]] && break
  [[ "$(st upcomingLoops)" == "0" && "$i" -ge 12 ]] && break
  sleep 5
done
if [[ -z "$(st upcomingLoops)" ]]; then echo "  jövőbeli listák: ez a lejátszóverzió még nem jelenti (v80 előtti)"
elif [[ "$(st upcomingLoops)" == "0" ]]; then echo "  jövőbeli lista: nincs (a Receptor most nem küld ütemezett váltást)"
elif [[ "$(st upcomingReady)" == "true" ]]; then ok "jövőbeli listák letöltve: $(st upcomingLoops) db"
else figy "jövőbeli listák kreatívjai még hiányoznak — ne hagyja el a hotspotot, futtassa újra"; HIBAK=$((HIBAK+1)); fi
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

# ---- 9. Újraindítás és ellenőrzés -----------------------------------------------------------
# Rutinszerűen: egy újraindítás után derül ki, hogy minden megmarad-e (regisztráció, kioszk,
# tartós adb port) — a helyszínen, nem napokkal később.
szakasz "9. Újraindítás és ellenőrzés"
if [[ "$HIBAK" -eq 0 ]]; then
  IP="${SERIAL%:*}"
  # `svc power reboot`, nem a puszta `reboot`: az Android rendes leállítása, így a lejátszó
  # tiszta leállást naplóz (shutdown_clean), nem áramszünetet (power_loss).
  sh_ "svc power reboot" >/dev/null 2>&1 || true
  echo "  újraindítás… (kb. 1 perc)"
  sleep 40
  UJRA=""
  for i in $(seq 1 24); do
    "$ADB_BIN" connect "$IP:5555" 2>/dev/null | grep -q "connected to" && { UJRA="$IP:5555"; break; }
    sleep 5
  done
  if [[ -z "$UJRA" && -n "${WIFI_SSID:-}" ]]; then
    # Várt eset: újraindítás után a kijelző a most elmentett helyszíni Wi-Fi-re állhat át, ahol ez a
    # gép (a hotspoton) már nem éri el. Nem hiba — a Lejátszók oldalon kell látszania online-nak.
    ok "újraindítás után a kijelző a helyszíni Wi-Fi-re ('$WIFI_SSID') váltott — innen nem érhető el; ellenőrizze a Lejátszók oldalon"
  elif [[ -z "$UJRA" ]]; then
    figy "az adb nem jött vissza az $IP:5555-ön 2 percen belül"; HIBAK=$((HIBAK+1))
  else
    ok "adb visszajött: $UJRA"
    SERIAL="$UJRA"; ADB=("$ADB_BIN" -s "$SERIAL")
    for i in $(seq 1 36); do
      frissit
      [[ "$(st heartbeatOk)" == "true" && "$(st playlistLoaded)" == "true" && "$(st lockTask)" == "LOCKED" ]] && break
      sleep 5
    done
    ell "újraindítás után: regisztrálva"      "$(st registered)"     "true"
    ell "újraindítás után: zárolt kioszk"     "$(st lockTask)"       "LOCKED"
    ell "újraindítás után: lejátszási lista"  "$(st playlistLoaded)" "true"
    ell "újraindítás után: szerverkapcsolat"  "$(st heartbeatOk)"    "true"
  fi
else
  echo "  kihagyva: előbb a fenti eltéréseket kell rendezni"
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
