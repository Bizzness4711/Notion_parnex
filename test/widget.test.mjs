import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFileSync(path.join(ROOT, file), 'utf8');

const JAVA_DIR = 'android-src/app/src/main/java/com/bizzness4711/parnex';
const WIDGET_JAVA = `${JAVA_DIR}/ParnexWidget.java`;
const STORE_JAVA = `${JAVA_DIR}/QuickAddStore.java`;
const PLUGIN_JAVA = `${JAVA_DIR}/QuickAddPlugin.java`;
const LAYOUT = 'android-src/app/src/main/res/layout/parnex_widget.xml';
const INFO = 'android-src/app/src/main/res/xml/parnex_widget_info.xml';
const DRAWABLES = [
    'android-src/app/src/main/res/drawable/widget_card_bg.xml',
    'android-src/app/src/main/res/drawable/widget_key_bg.xml',
    'android-src/app/src/main/res/drawable/widget_expense_bg.xml',
    'android-src/app/src/main/res/drawable/widget_income_bg.xml'
];

test('widget kaynak dosyaları izlenen yollarda', () => {
    [WIDGET_JAVA, STORE_JAVA, LAYOUT, INFO, ...DRAWABLES].forEach(file => {
        assert.ok(existsSync(path.join(ROOT, file)), `${file} git'te izlenmeli`);
    });
});

test('sync-native manifest widget alıcısını idempotent ekler', () => {
    const script = read('tools/android/sync-native.mjs');
    assert.match(script, /\.ParnexWidget/);
    assert.match(script, /android\.appwidget\.action\.APPWIDGET_UPDATE/);
    assert.match(script, /@xml\/parnex_widget_info/);
    // İkinci çalıştırmada çift kayıt olmamalı (QuickAddReceiver ile aynı kalıp).
    assert.match(script, /if \(!manifest\.includes\('\.ParnexWidget'\)\)/);
});

test('widget yapılandırması elle güncellenen duruma uygun', () => {
    const info = read(INFO);
    assert.match(info, /android:initialLayout="@layout\/parnex_widget"/);
    // Periyodik uyanma yok: durum etkileşimde renderAll ile tazelenir (pil).
    assert.match(info, /android:updatePeriodMillis="0"/);
    assert.match(info, /android:widgetCategory="home_screen"/);
    assert.match(info, /android:resizeMode="horizontal\|vertical"/);
    assert.match(info, /android:minWidth="250dp"/);
    assert.match(info, /android:minHeight="270dp"/);
});

test('düzen yalnızca RemoteViews destekli görünümleri kullanır', () => {
    const layout = read(LAYOUT);
    const tags = [...layout.matchAll(/<([A-Z][\w.]*)/g)].map(match => match[1]);
    // RemoteViews sınırlı küme destekler; widget'a yazı girişi yoktur (EditText
    // desteklenmez) — giriş tuş takımıyla yapılır.
    const allowed = new Set([
        'LinearLayout', 'FrameLayout', 'RelativeLayout', 'GridLayout',
        'TextView', 'Button', 'ImageView', 'ProgressBar', 'Space', 'ViewStub'
    ]);
    tags.forEach(tag => assert.ok(allowed.has(tag), `RemoteViews desteklemiyor: ${tag}`));
    assert.ok(!tags.includes('EditText'), 'widget düzeninde EditText olamaz');
});

test('tuş takımı Java ile düzen arasında birebir eşleşir', () => {
    const java = read(WIDGET_JAVA);
    const layout = read(LAYOUT);

    const keysMatch = java.match(/String\[\] KEYS = \{([\s\S]*?)\};/);
    assert.ok(keysMatch, 'KEYS dizisi bulunamadı');
    const keys = [...keysMatch[1].matchAll(/"([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(keys,
        ['7', '8', '9', 'B', '4', '5', '6', 'C', '1', '2', '3', '00', '0', ',', '.'],
        'tuş kümesi: rakamlar + 00 + virgül/nokta + sil + temizle');

    const viewsMatch = java.match(/int\[\] KEY_VIEWS = \{([\s\S]*?)\};/);
    assert.ok(viewsMatch, 'KEY_VIEWS dizisi bulunamadı');
    const views = viewsMatch[1].split(',').map(part => part.trim()).filter(Boolean);
    assert.equal(views.length, keys.length, 'her tuşa bir görünüm kimliği');

    // Java'nın referans verdiği her kimlik düzenlemekte mevcut olmalı.
    const referenced = [...java.matchAll(/R\.id\.([\w]+)/g)].map(match => match[1]);
    [...new Set(referenced)].forEach(id => {
        assert.ok(layout.includes(`@+id/${id}`), `düzenle @+id/${id} yok`);
    });
});

test('widget yazımı bildirimle aynı QuickAddWriter yolunu kullanır', () => {
    const java = read(WIDGET_JAVA);
    // goAsync olmadan süreç yazım bitmeden ölür.
    assert.match(java, /goAsync\(\)/);
    assert.match(java, /pending\.finish\(\)/);
    assert.match(java, /QuickAddWriter\.write\(context, income, entry\)/);
    assert.match(java, /QuickAddNotifier\.showResult/);
    // Çift basma: yazım sürerken ikinci eylem yutulur; bayrak zaman aşımlı.
    assert.match(java, /if \(QuickAddStore\.isWidgetBusy\(context\)\) return;/);
    const store = read(STORE_JAVA);
    assert.match(store, /widgetBusyAt/);
    assert.match(store, /BUSY_TIMEOUT_MS = 60000/);
    // Süreç ölürse bayrak 60 sn sonra düşer, widget kilitlenmez.
    assert.match(store, /age < BUSY_TIMEOUT_MS/);
});

test('Firestore commit JSON, token form içerik tipiyle gider (400 regresyonu)', () => {
    const writer = read(`${JAVA_DIR}/QuickAddWriter.java`);
    // Yanlış tip tüm gövdeyi form anahtarına çevirir:
    // "Unknown name {\"writes\":...}" → 400 Invalid JSON payload.
    assert.match(writer, /JSON_CONTENT_TYPE = "application\/json; charset=utf-8"/);
    assert.match(writer, /FORM_CONTENT_TYPE = "application\/x-www-form-urlencoded; charset=utf-8"/);
    const commitCall = writer.match(/documents:commit[\s\S]{0,400}?POST", idToken, body\.toString\(\), JSON_CONTENT_TYPE\)/);
    assert.ok(commitCall, 'documents:commit JSON içerik tipiyle gönderilmeli');
    const tokenCall = writer.match(/TOKEN_ENDPOINT[\s\S]{0,400}?POST", null, body, FORM_CONTENT_TYPE\)/);
    assert.ok(tokenCall, 'token ucu form içerik tipiyle gönderilmeli');
    // open() artık içerik tipini sabit yazmamalı.
    assert.doesNotMatch(writer, /setRequestProperty\("Content-Type", "application\/x-www-form-urlencoded[^"]*"\)/);
    assert.match(writer, /setRequestProperty\("Content-Type", contentType\)/);
});

test('oturum eşitlemesi boş hesapta sessizce çıkar (Hesap seçilmedi regresyonu)', () => {
    const source = read('js/quickadd.js');
    // Hesaplar henüz yüklenirken boş varsayılan hesapla yazılan oturum iyi
    // oturumu siler ve "Hesap seçilmedi"ye yol açar.
    const guard = source.indexOf('if (!defaultAccount) return;');
    const key = source.indexOf('const key = [user.uid');
    assert.ok(guard > -1, 'defaultAccount koruması olmalı');
    assert.ok(key > -1, 'oturum anahtarı olmalı');
    assert.ok(guard < key, 'koruma, anahtar hesaplamadan önce gelmeli');
    // Widget para birimi simgesi için oturumla aktarılır.
    assert.match(source, /defaultAccountCurrency/);
});

test('oturum değişince widget hesap adını tazeler', () => {
    const plugin = read(PLUGIN_JAVA);
    // setSession, clearSession ve showQuickAdd widget'ı yeniden çizer.
    const calls = [...plugin.matchAll(/ParnexWidget\.renderAll\(/g)];
    assert.ok(calls.length >= 3, `renderAll en az 3 kez çağrılmalı, ${calls.length} kez`);
    // Para birimi oturuma yazılır (widget sembolü).
    assert.match(plugin, /defaultAccountCurrency/);
    assert.match(plugin, /String currency = call\.getString\("defaultAccountCurrency", ""\)/);
});
