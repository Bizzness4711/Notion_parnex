#!/usr/bin/env node
// android-src/ (git'te izlenen) → android/ (npx cap add android tarafından üretilen) kopyalama.
//
// Neden: android/ klasörü git'te yok; her derleme sıfırdan `npx cap add android`
// ile açılıyor. Native kodun kalıcı olması için izlenen bir klasörde durması ve
// derleme başında buraya taşınması gerekir.
//
// Betik şunları yapar, hepsi idempotent:
//  1) Mevcut MainActivity'in paketini bulur (cap add paketi appId ile yeniden adlandırır)
//     ve android-src/*.java dosyalarını o pakete düzleştirerek yazar.
//  2) android-src/app/src/main/res → android/app/src/main/res (birleştir).
//  3) AndroidManifest.xml'e POST_NOTIFICATIONS iznini, QuickAddReceiver'ı ve
//     ana ekran widget'ı alıcısını (ParnexWidget) ekler.
//
// Kullanım: npx cap add android  →  node tools/android/sync-native.mjs  →  npx cap sync android
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE = path.join(ROOT, 'android-src');
const TARGET = path.join(ROOT, 'android');
const MAIN_SOURCE = path.join(SOURCE, 'app', 'src', 'main');

function fail(message) {
    console.error(`[sync-native] ${message}`);
    process.exit(1);
}

if (!existsSync(path.join(TARGET, 'app', 'src', 'main'))) {
    fail('android/ platformu hazır değil. Önce `npx cap add android` çalıştırın.');
}
if (!existsSync(MAIN_SOURCE)) {
    fail('android-src/app/src/main bulunamadı.');
}

// --- 1) Java kaynaklarını mevcut pakete kopyala ---

function findFile(dir, name) {
    for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) {
            const hit = findFile(full, name);
            if (hit) return hit;
        } else if (entry === name) {
            return full;
        }
    }
    return null;
}

const javaRoot = path.join(TARGET, 'app', 'src', 'main', 'java');
const mainActivity = existsSync(javaRoot) ? findFile(javaRoot, 'MainActivity.java') : null;
if (!mainActivity) fail('android/ içinde MainActivity.java bulunamadı.');

const mainSource = readFileSync(mainActivity, 'utf8');
const packageMatch = mainSource.match(/^\s*package\s+([\w.]+)\s*;/m);
if (!packageMatch) fail('Mevcut MainActivity.java içinde package bildirimi yok.');
const packageName = packageMatch[1];
const packageDir = path.dirname(mainActivity);

const sourceJavaRoot = path.join(MAIN_SOURCE, 'java');
if (!existsSync(sourceJavaRoot)) fail('android-src/app/src/main/java bulunamadı.');

function findFiles(dir, extension) {
    const found = [];
    for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) {
            found.push(...findFiles(full, extension));
        } else if (entry.endsWith(extension)) {
            found.push(full);
        }
    }
    return found;
}

// Paket klasörleri (com/bizzness4711/parnex) android-src içinde de aynıdır; hepsi tek pakete düzleştirilir.
const javaFiles = findFiles(sourceJavaRoot, '.java');
if (javaFiles.length === 0) fail('android-src altında .java dosyası yok.');

mkdirSync(packageDir, { recursive: true });
for (const file of javaFiles) {
    const source = readFileSync(file, 'utf8')
        .replace(/^\s*package\s+[\w.]+\s*;/m, `package ${packageName};`);
    writeFileSync(path.join(packageDir, path.basename(file)), source);
}
console.log(`[sync-native] ${javaFiles.length} Java dosyası → ${packageName}`);

// --- 2) Kaynakları birleştir ---

const sourceRes = path.join(MAIN_SOURCE, 'res');
const targetRes = path.join(TARGET, 'app', 'src', 'main', 'res');
if (existsSync(sourceRes)) {
    cpSync(sourceRes, targetRes, { recursive: true });
    console.log('[sync-native] res/ birleştirildi');
}

// --- 3) AndroidManifest.xml yaması ---

const manifestPath = path.join(TARGET, 'app', 'src', 'main', 'AndroidManifest.xml');
let manifest = readFileSync(manifestPath, 'utf8');

if (!manifest.includes('android.permission.POST_NOTIFICATIONS')) {
    if (!/<application[\s>]/.test(manifest)) fail('Manifest içinde <application> bulunamadı.');
    manifest = manifest.replace(
        /<application[\s>]/,
        '    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\n\n$&'
    );
}

if (!manifest.includes('.QuickAddReceiver')) {
    if (!manifest.includes('</application>')) fail('Manifest içinde </application> bulunamadı.');
    manifest = manifest.replace(
        '</application>',
        '\n        <receiver\n            android:name=".QuickAddReceiver"\n            android:exported="false" />\n\n    </application>'
    );
}

// Widget alıcısı: APPWIDGET_UPDATE bildirimini ve provider meta-verisini alır.
if (!manifest.includes('.ParnexWidget')) {
    if (!manifest.includes('</application>')) fail('Manifest içinde </application> bulunamadı.');
    manifest = manifest.replace(
        '</application>',
        '\n        <receiver\n' +
        '            android:name=".ParnexWidget"\n' +
        '            android:exported="false">\n' +
        '            <intent-filter>\n' +
        '                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />\n' +
        '            </intent-filter>\n' +
        '            <meta-data\n' +
        '                android:name="android.appwidget.provider"\n' +
        '                android:resource="@xml/parnex_widget_info" />\n' +
        '        </receiver>\n\n    </application>'
    );
}

// parnex:// derin bağlantıları: widget düğmeleri ve harici bağlantılar MainActivity'ye gelsin.
if (!manifest.includes('android:scheme="parnex"')) {
    const launcherFilter = /(<intent-filter>\s*<action android:name="android\.intent\.action\.MAIN" \/>\s*<category android:name="android\.intent\.category\.LAUNCHER" \/>\s*<\/intent-filter>)/;
    if (!launcherFilter.test(manifest)) {
        fail('Manifest içinde MainActivity launcher intent-filter bulunamadı.');
    }
    manifest = manifest.replace(launcherFilter, match =>
        match + '\n\n            <intent-filter>\n' +
        '                <action android:name="android.intent.action.VIEW" />\n' +
        '                <category android:name="android.intent.category.DEFAULT" />\n' +
        '                <category android:name="android.intent.category.BROWSABLE" />\n' +
        '                <data android:scheme="parnex" />\n' +
        '            </intent-filter>'
    );
}

writeFileSync(manifestPath, manifest);
console.log('[sync-native] AndroidManifest.xml güncellendi (POST_NOTIFICATIONS + QuickAddReceiver + ParnexWidget + parnex://)');
console.log('[sync-native] tamam');
