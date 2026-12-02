# Parnex Mobil Uygulama

İki ayrı yol var:

| Yol | Ne zaman | Gereken |
|---|---|---|
| **PWA** (varsayılan) | Chrome / Safari'de ana ekrana eklemek yeterli | Sunucu üzerinden `https` |
| **Capacitor / Android** | Play Store ya da mağaza dışı APK | Android Studio, JDK, SDK |

PWA yolu **derleme gerektirmez**: `sw.js` uygulama kabuğunu önbelleğe alır,
çevrimdışı açılmayı sağlar, push bildirimlerini FCM ile gösterir. Ayrıntılar
için README'deki "Telefonda kullanma (PWA)" bölümüne bakın.

Aşağıdaki bölümler Capacitor (APK) yolunu anlatır. Push bildirimleri
**native FCM** ile gelir: uygulama kapalıyken bile bildirim merkezine düşer.

> Not: `capacitor.config.json` kullanılıyor (.ts değil) — TypeScript aracı gerektirmez.
> Bu proje daha önce derlendi; aşağıdaki adımlar sıfırdan kurulum içindir.

## Ön koşullar

- Node.js 18+ → https://nodejs.org
- Android Studio → https://developer.android.com/studio
  (İlk açılışta SDK'yı `%LOCALAPPDATA%\Android\Sdk` altına kurar)
- Firebase Console'da Android uygulaması eklenmiş olmalı (aşağıda)

## Bir kerelik Firebase hazırlığı

1. Firebase Console → Proje Ayarları → Genel → "Your apps" → **Android** ekle
2. Paket adı: `com.bizzness4711.parnex` (capacitor.config.json ile aynı)
3. **google-services.json** indirin → proje köküne koyun
4. `npx cap add android` sonrası dosyayı `android/app/` içine kopyalayın
   (cap add kökte bulursa kendisi kopyalar)

Gradle düzenlemesi **gerekmez**: Capacitor'un Android şablonu google-services
classpath'ini ve koşullu plugin uygulamasını zaten içerir; dosya varsa etkinleşir.

## Derleme adımları (proje kökünde)

```bash
npm install
npx cap add android                    # android/ klasörünü oluşturur (tek sefer)
node tools/android/sync-native.mjs     # android-src/ native kodunu android/ içine taşır
npx cap sync android                   # config + eklentileri native projeye yazar
```

`android/` git'te yoktur (her derlemede sıfırdan açılır). Native kod
**`android-src/`** içinde durur; `sync-native.mjs` bunları mevcut pakete kopyalar
ve `AndroidManifest.xml`'e `POST_NOTIFICATIONS` izni ile `QuickAddReceiver`'ı ve
widget alıcısı `ParnexWidget`'ı ekler.
Yeni bir native dosya eklerken `android-src/` altına koyun, başka bir şey yapmayın —
betik her çalıştırmada idempotenttir.

## Hızlı ekleme bildirimi (APK)

Bildirim merkezindeki kalıcı **"Parnex hızlı ekleme"** bildirimi, uygulamayı
açmadan masraf/gelir eklemeye yarar:

1. Bildirime dokun → tutarı yaz → **Masraf** ya da **Gelir** eylemine bas.
2. `QuickAddReceiver` arka planda `securetoken.googleapis.com` ile ID token yeniler,
   `Firestore REST documents:commit` ile işlem dokümanını oluşturur ve bakiyeyi
   `currentDocument.updateTime` ön koşuluyla günceller (eşzamanlılık çakışırsa 3 kez dener).
3. Sonuç ✓/✗ bildirimi olarak düşer; uygulama hiç açılmaz.

Sınırlar ve nedenleri:

- **Hesap seçimi yok:** bildirim varsayılan hesabı kullanır (uygulamadaki ilk hesap).
  Web tarafı `js/quickadd.js` oturumla birlikte aktarır.
- **Döviz/altın hesabı reddedilir:** maliyet tabanı/buyPrice native tarafında
  hesaplanamaz; yanlış maliyet yazmak bakiyeden kötüdür.
- **Kategori `📋 Diğer`:** hızlı ekleme form alanı yoktur.
- **Oturum gerekir:** ilk kurulumda bir kez uygulamanın açılması gerekir;
  çıkışta oturum ve bildirim temizlenir.

PWA tarafı aynı `?quick=expense|income` derin bağlantısını kullanır (manifest
kısayolları `./?quick=expense`, `./?page=budgets`, `./?page=reports`).

## Ana ekran widget'ı (APK)

Bildirime ek olarak **ana ekran widget'ı** vardır: uygulamayı hiç açmadan,
ev ekranından tutar girilip Masraf/Gelir olarak kaydedilir.

1. Ev ekranına ekle → widget'ı seç → **Parnex** (uzun bas → Widget'lar).
2. Tuş takımıyla tutarı yaz (binlik ayraç `.`, ondalık `,` — web ile aynı).
3. **Masraf** ya da **Gelir**'e dokun → `ParnexWidget` aynı `QuickAddWriter`
   yolunu kullanır (token yenileme + Firestore REST commit) ve üst satırda
   `✓ Masraf eklendi` / `✗ <neden>` gösterir; sonuç bildirimi de düşer.

Teknik notlar:

- **RemoteViews metin girişi desteklemez** — bu yüzden tuş takımı var
  (`EditText` düzen içinde bulunamaz; `test/widget.test.mjs` bunu doğrular).
- Durum `SharedPreferences`'ta (`widgetEntry`, `widgetStatusKind`, `widgetBusyAt`)
  tutulur: süreç kapansa da girilen tutar korunur. Yazım kilidi 60 sn'de
  zaman aşımına uğrar, widget kilitlenmez.
- Hedef hesap **oturumdaki ilk hesaptır** (bildirimle aynı); üst satırda
  hesap adı görünür. Oturum yoksa `Hesap yok – Parnex'i açın` yazar.
- `test/widget.test.mjs` yapısal güvenceleri verir: düzen yalnızca RemoteViews
  destekli görünümler, tuş ↔ kimlik eşleşmesi, manifest yaması, 400 regresyonu
  (commit JSON / token form içerik tipi) ve boş-hesap koruması.

### Komut satırından APK derleme (Windows)

Gradle iki şeye ihtiyaç duyar — bu makinede karşılıkları:

- **Java:** Android Studio'nun JBR'si çok yenidir (Java 25); Gradle 8.2.1 Java 21 ister.
  Uygun JDK: `C:\Users\pazar\.jdks\jbr-21.0.11`
- **SDK yolu:** `android/local.properties` → `sdk.dir=C\:\\Users\\pazar\\AppData\\Local\\Android\\Sdk`

```bat
cd android
set JAVA_HOME=C:\Users\pazar\.jdks\jbr-21.0.11
gradlew.bat assembleDebug
```

APK çıktısı: `android/app/build/outputs/apk/debug/app-debug.apk`

Android Studio ile derlemek isterseniz `npx cap open android` → **Build → Build APK(s)**
(Studio ayarlarından Gradle JDK = jbr-21.0.11 seçili olmalı).

## Telefona kurulum

`app-debug.apk`'yı telefona kopyalayın (USB, e-posta, Drive…) → dosyayı açın →
"bilinmeyen kaynaklara izin ver" → kurulum biter. İlk açılışta bildirim izni sorulur.

## Logo / uygulama ikonu

`icons/logo-512.png` kaynak: Android Studio'da `app` → `res` sağ tık →
**New → Image Asset → Launcher Icons** → Path: logo-512.png → Next → Finish →
`npx cap sync android` + yeniden derleyin.

## Sorun giderme

- **Bildirim gelmiyor:** Uygulama ayarları → Bildirimler izni açık mı? Xiaomi/Huawei:
  pil optimizasyonundan muaf tutun. GitHub'daki saatlik gönderici çalışıyor mu
  (Actions sekmesi) ve `FIREBASE_SERVICE_ACCOUNT` secret tanımlı mı?
- **`google-services.json` hatası:** Dosya `android/app/` içinde mi? Sonra `npx cap sync android`.
- **"Unsupported class file major version"** → Gradle Java 25 ile çalışmıyor;
  JAVA_HOME'u jbr-21.0.11'e çevirin.
- **"SDK location not found"** → `android/local.properties` içindeki sdk.dir yolunu düzeltin.
- **Beyaz ekran:** İnternet yok; `www/index.html` yedek sayfası görünür.
- **PWA'da push gelmiyor:** `sw.js` tek service worker'dır (push + offline
  birlikte). Ayrı bir push worker'ı eklemeyin — aynı scope'a ikinci worker
  kaydedilemez ve bildirimler sessizce bozulur.
