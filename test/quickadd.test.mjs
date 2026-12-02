import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAppScripts, APP_SCRIPTS, evalInContext } from '../test-helpers/app-context.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFileSync(path.join(ROOT, file), 'utf8');

function readPrecache() {
    const source = read('sw.js');
    const match = source.match(/const PRECACHE = \[([\s\S]*?)\];/);
    assert.ok(match, 'sw.js içinde PRECACHE dizisi bulunamadı');
    return [...match[1].matchAll(/^\s*'([^']+)',?\s*$/gm)].map(entry => entry[1]);
}

const NATIVE_FILES = [
    'android-src/app/src/main/java/com/bizzness4711/parnex/MainActivity.java',
    'android-src/app/src/main/java/com/bizzness4711/parnex/QuickAddPlugin.java',
    'android-src/app/src/main/java/com/bizzness4711/parnex/QuickAddStore.java',
    'android-src/app/src/main/java/com/bizzness4711/parnex/QuickAddNotifier.java',
    'android-src/app/src/main/java/com/bizzness4711/parnex/QuickAddReceiver.java',
    'android-src/app/src/main/java/com/bizzness4711/parnex/QuickAddWriter.java',
    'android-src/app/src/main/java/com/bizzness4711/parnex/ParnexWidget.java',
    'android-src/app/src/main/res/drawable/ic_stat_parnex.xml',
    'android-src/app/src/main/res/layout/parnex_widget.xml',
    'android-src/app/src/main/res/xml/parnex_widget_info.xml',
    'tools/android/sync-native.mjs'
];

test('js/quickadd.js index.html içinde ve SW önbelleğinde', () => {
    assert.match(read('index.html'), /<script src="js\/quickadd\.js"><\/script>/);
    assert.ok(readPrecache().includes('./js/quickadd.js'), 'PRECACHE ./js/quickadd.js içermeli');
});

test('js/quickadd.js sayfa yüklenince ve auth olduktan sonra derin bağlantıyı uygular', () => {
    const source = read('js/quickadd.js');
    // Modal auth + hesap yüklenmeden açılamaz; 15 saniyelik bekleme zorunlu.
    assert.match(source, /quickAddWaitFor\(/
        , 'auth/hesap yüklenmesini bekleyen bir çağrı olmalı');
    assert.match(source, /document\.readyState === 'loading'/);
    assert.match(source, /addEventListener\('hashchange'/);
});

test('js/quickadd.js yalnızca geçerli ?quick tiplerini kabul eder', () => {
    const source = read('js/quickadd.js');
    assert.match(source, /const QUICK_ADD_TYPES = \['expense', 'income'\]/);
    assert.match(source, /if \(type && QUICK_ADD_TYPES\.includes\(type\)\)/);
    // Parametre adressede kalırsa yenilemede modal ikinci kez açılır.
    assert.match(source, /stripQuickAddParam\('quick'\)/);
});

test('js/quickadd.js ?page ve #hash ile sayfa değişimini destekler', () => {
    const source = read('js/quickadd.js');
    assert.match(source, /QUICK_ADD_PAGES = \['dashboard', 'accounts', 'transfer', 'transactions', 'goals', 'budgets', 'reports', 'settings'\]/);
    assert.match(source, /showPageFromDeepLink/);
    assert.match(source, /\.sidebar-link\[data-page="\$\{page\}"\]/);
    // main.js sayfa değişimini sidebar linkine tıklayarak yapar; başka yol yok.
    assert.match(source, /link\.click\(\)/);
});

test('js/quickadd.js native oturuma uid, yenileme anahtarı, proje ve varsayılan hesabı aktarır', () => {
    const source = read('js/quickadd.js');
    ['uid', 'refreshToken', 'apiKey', 'projectId', 'defaultAccountId'].forEach(key => {
        assert.ok(source.includes(key), `setSession çağrısında ${key} olmalı`);
    });
    // Oturum anahtarı değişmeden tekrar yazılmamalı (her loadUserData'da tetiklenir);
    // aynı kaldığında ise izin istemeden yalnızca bildirim tazelenir.
    assert.match(source, /if \(key === quickAddSessionSyncKey\) \{\s*\n\s*\/\/[^\n]*\n\s*if \(typeof plugin\.showQuickAdd === 'function'\) await plugin\.showQuickAdd\(\);/);
    // Çıkışta native taraf da temizlenmeli; aksi halde başka hesabın verisine yazar.
    assert.match(source, /plugin\.clearSession/);
});

test('quickadd.js betiği test bağlamında hatasız yüklenir', () => {
    const context = loadAppScripts([...APP_SCRIPTS, 'js/quickadd.js']);
    ['isQuickAddNative', 'getQuickAddNativePlugin', 'openQuickAddModal',
        'showPageFromDeepLink', 'applyQuickAddDeepLinks', 'syncQuickAddSession',
        'initQuickAddDeepLinks'].forEach(name => {
        assert.equal(typeof context[name], 'function', `${name} tanımlı olmalı`);
    });
    // vm başka bir realm'de; dizi kimliği farklıdır, bu yüzden içerik karşılaştırılır.
    assert.equal(
        JSON.stringify(evalInContext(context, 'QUICK_ADD_TYPES.slice()')),
        JSON.stringify(['expense', 'income'])
    );
    // Native olmayan ortamda oturum senkronizasyonu sessizce no-op olmalı.
    return context.syncQuickAddSession().then(() => {
        assert.equal(evalInContext(context, 'quickAddSessionSyncKey'), '');
    });
});

test('manifest kısayolları çalışan derin bağlantılara bakıyor', () => {
    const manifest = JSON.parse(read('manifest.webmanifest'));
    const urls = manifest.shortcuts.map(shortcut => shortcut.url);
    // Eski kısayollar #dashboard/#budgets idi; uygulamada hashchange yoktu, yani ölüydü.
    urls.forEach(url => assert.ok(!url.includes('#'), `kısayol hash kullanamaz: ${url}`));
    assert.ok(urls.includes('./?quick=expense'), 'masraf kısayolu ?quick=expense olmalı');
    assert.ok(urls.includes('./?page=budgets'), 'bütçe kısayolu ?page=budgets olmalı');
    assert.ok(urls.includes('./?page=reports'), 'rapor kısayolu ?page=reports olmalı');
});

test('android-src ve sync betiği izlenen dosyaları içerir', () => {
    NATIVE_FILES.forEach(file => {
        assert.ok(existsSync(path.join(ROOT, file)), `${file} git'te izlenmeli`);
    });
});

test('sync-native.kod AndroidManifest.xml\'e izni ve alıcıyı ekler', () => {
    const script = read('tools/android/sync-native.mjs');
    assert.match(script, /android\.permission\.POST_NOTIFICATIONS/);
    assert.match(script, /\.QuickAddReceiver/);
    assert.match(script, /android:exported="false"/);
    // İkinci çalıştırmada çift kayıt olmamalı.
    assert.match(script, /if \(!manifest\.includes\('android\.permission\.POST_NOTIFICATIONS'\)\)/);
    assert.match(script, /if \(!manifest\.includes\('\.QuickAddReceiver'\)\)/);
});

test('sync-native paketi mevcut MainActivity\'den türetir', () => {
    // cap add android paketi appId ile yeniden adlandırır; sabit paket yazmak derlemeyi kırar.
    const script = read('tools/android/sync-native.mjs');
    assert.match(script, /findFile\(javaRoot, 'MainActivity\.java'\)/);
    assert.ok(script.includes('package\\s+([\\w.]+)\\s*;'), 'paket MainActivity\'den okunmalı');
    assert.match(script, /package \$\{packageName\};/);
    // android-src altında dosyalar com/bizzness4711/parnex/ altındadır; düz tarama bulamaz.
    assert.match(script, /function findFiles\(dir, extension\)/);
    assert.match(script, /findFiles\(sourceJavaRoot, '\.java'\)/);
    // android/ yokken anlaşılır hata vermeli.
    assert.match(script, /npx cap add android/);
});

test('CI iş akışı native kaynağı cap add sonrasında senkronize eder', () => {
    const workflow = read('.github/workflows/android-apk.yml');
    const addIndex = workflow.indexOf('npx cap add android');
    const syncIndex = workflow.indexOf('tools/android/sync-native.mjs');
    const capSyncIndex = workflow.indexOf('npx cap sync android');
    assert.ok(addIndex > -1, 'cap add adımı olmalı');
    assert.ok(syncIndex > addIndex, "sync-native, cap add'dan sonra çalışmalı");
    assert.ok(syncIndex < capSyncIndex, 'sync-native cap sync\'ten önce olmalı');
});

test('QuickAddReceiver yazmayı goAsync ile tamamlar', () => {
    const source = read('android-src/app/src/main/java/com/bizzness4711/parnex/QuickAddReceiver.java');
    // goAsync olmadan BroadcastReceiver biter ve süreç öldürülür; yazma yarım kalır.
    assert.match(source, /goAsync\(\)/);
    assert.match(source, /pending\.finish\(\)/);
    assert.match(source, /RemoteInput\.getResultsFromIntent/);
    assert.match(source, /QuickAddNotifier\.ACTION_EXPENSE/);
    assert.match(source, /QuickAddNotifier\.ACTION_INCOME/);
});

test('QuickAddNotifier RemoteInput eylemlerini mutable PendingIntent ile kurar', () => {
    const source = read('android-src/app/src/main/java/com/bizzness4711/parnex/QuickAddNotifier.java');
    // Android 12+ RemoteInput yalnızca MUTABLE PendingIntent ile doldurulabilir.
    assert.match(source, /PendingIntent\.FLAG_MUTABLE/);
    assert.match(source, /addRemoteInput\(remoteInput\)/);
    // Sonuç bildirimi ayrı kimlikte; aksi halde eylem bildiriminin üzerine yazar.
    assert.match(source, /QUICK_ADD_ID = 7101/);
    assert.match(source, /RESULT_ID = 7102/);
    assert.match(source, /areNotificationsEnabled\(\)/);
    // Kullanıcı kaydırarak silerse hızlı ekleme yoluna erişim kalmaz.
    assert.match(source, /\.setOngoing\(true\)/);
});

test('QuickAddWriter bakiyeyi updateTime ön koşuluyla günceller', () => {
    const source = read('android-src/app/src/main/java/com/bizzness4711/parnex/QuickAddWriter.java');
    // Maske yoksa update tüm hesap dokümanını siler.
    assert.match(source, /updateMask/);
    // Önsüz yazma kayıp güncelleme (lost update) demektir.
    assert.match(source, /currentDocument.*updateTime/s);
    assert.match(source, /currentDocument.*exists.*false/s);
    assert.match(source, /MAX_ATTEMPTS = 3/);
    // Yatırım hesabında maliyet tabanı native tarafında hesaplanamaz; reddedilmeli.
    assert.match(source, /isInvestment/);
    assert.match(source, /Yetersiz bakiye/);
    assert.match(source, /securetoken\.googleapis\.com\/v1\/token/);
    assert.match(source, /documents:commit/);
});

test('QuickAddWriter para hesabını js/utils.js kurallarıyla aynı tutar', () => {
    const writer = read('android-src/app/src/main/java/com/bizzness4711/parnex/QuickAddWriter.java');
    const utils = read('js/utils.js');
    // Depolama biçimi değişmez: tam sayı ara birim (kuruş) üzerinden toplama çıkarma.
    assert.match(utils, /function toMinor\(value, currency = 'TRY'\)/);
    assert.match(writer, /private static long toMinor\(double value, String currency\)/);
    assert.match(writer, /Math\.round\(Math\.abs\(value\) \* scale \+ 1e-9\)/);
    // Altın 4, diğer para birimleri 2 ondalık.
    assert.match(writer, /GRAM_ALTIN.*CEYREK_ALTIN.*YARIM_ALTIN.*TAM_ALTIN/s);
    // Türkçe ondalık virgül: "45,50" → 45.5
    assert.match(writer, /text\.replace\(",", "\."\)/);
});

test('QuickAddPlugin POST_NOTIFICATIONS iznini yalnızca API 33+ ister', () => {
    const source = read('android-src/app/src/main/java/com/bizzness4711/parnex/QuickAddPlugin.java');
    assert.match(source, /@CapacitorPlugin/);
    assert.match(source, /alias = QuickAddPlugin\.POST_NOTIFICATIONS/);
    assert.match(source, /Build\.VERSION\.SDK_INT < 33/);
    assert.match(source, /@PermissionCallback/);
    // Callback izin sonunda çağrılır ve çağrıyı çözmek zorundadır.
    assert.match(source, /requestPermissionForAlias\(POST_NOTIFICATIONS, call, "quickAddPermissionCallback"\)/);
    // Her açılıştaki showQuickAdd izin istememeli; istek yalnızca oturum ilk kurulurken sorulur.
    assert.match(source, /private void promptAndShow\(PluginCall call\)/);
    const showBody = source.slice(source.indexOf('public void showQuickAdd'));
    assert.doesNotMatch(showBody.slice(0, showBody.indexOf('\n    }')), /requestPermissionForAlias/);
});
