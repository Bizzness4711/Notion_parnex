// Hızlı ekleme: derin bağlantılar + Android bildirim eylemi için native oturum köprüsü.
//
// Üç sorumluluk:
//  1) ?quick=expense|income → Quick-Add modalını doğru işlem tipiyle açar.
//  2) ?page=<id> ve #<id>  → ilgili sayfaya gider (manifest kısayolları buraya bakar).
//  3) Capacitor native modda Firebase oturum yenileme anahtarını android-src/
//     QuickAddStore'a aktarır. Bildirimdeki "+ Gider"/"+ Gelir" eylemi bu oturumla
//     Firestore'a doğrudan yazar ve sonucu ✓/✗ bildirimi olarak geri gönderir;
//     uygulama hiç açılmaz.
//
// Not: ES import yok — sayfa uzak URL'den yükleniyor (aynı sebep: js/push.js).

const QUICK_ADD_TYPES = ['expense', 'income'];
const QUICK_ADD_PAGES = ['dashboard', 'accounts', 'transfer', 'transactions', 'goals', 'budgets', 'reports', 'settings'];
const QUICK_ADD_READY_TIMEOUT_MS = 15000;
const QUICK_ADD_READY_POLL_MS = 250;
let quickAddSessionSyncKey = '';

function isQuickAddNative() {
    try {
        return Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    } catch (e) { return false; }
}

function getQuickAddNativePlugin() {
    try {
        const plugins = window.Capacitor && window.Capacitor.Plugins;
        return (plugins && plugins.QuickAdd) || null;
    } catch (e) { return null; }
}

// Auth ve veri yükleme tamamlanana kadar bekler; süre dolarsa false döner.
function quickAddWaitFor(predicate, timeoutMs = QUICK_ADD_READY_TIMEOUT_MS) {
    return new Promise(resolve => {
        const startedAt = Date.now();
        const tick = () => {
            let ok = false;
            try { ok = Boolean(predicate()); } catch (e) { ok = false; }
            if (ok) return resolve(true);
            if (Date.now() - startedAt >= timeoutMs) return resolve(false);
            setTimeout(tick, QUICK_ADD_READY_POLL_MS);
        };
        tick();
    });
}

// Sorgudaki bir parametreyi adres çubuğundan siler (yenilemede tekrar tetiklenmesin).
function stripQuickAddParam(name) {
    try {
        if (!window.history || !window.history.replaceState) return;
        const params = new URLSearchParams(window.location.search);
        if (!params.has(name)) return;
        params.delete(name);
        const query = params.toString();
        window.history.replaceState(
            null,
            '',
            window.location.pathname + (query ? '?' + query : '') + window.location.hash
        );
    } catch (e) { /* adres çubuğu güncellenemese de akış bozulmaz */ }
}

// Sidebar linkine programatik basar: main.js'in tek sayfa geçiş yolu budur.
function showPageFromDeepLink(page) {
    if (!QUICK_ADD_PAGES.includes(page)) return false;
    try {
        const link = document.querySelector(`.sidebar-link[data-page="${page}"]`);
        if (!link) return false;
        link.click();
        return true;
    } catch (e) { return false; }
}

function openQuickAddModal(type) {
    if (!QUICK_ADD_TYPES.includes(type)) return false;
    try {
        const modal = document.getElementById('quickAddModal');
        if (!modal) return false;
        const dateInput = document.getElementById('quickAddDate');
        if (dateInput && !dateInput.value) dateInput.value = formatLocalDate(new Date());
        modal.style.display = 'flex';
        // Tip butonuna basmak kategori ve hesap listelerini doldurur (js/sprint1.js).
        const typeButton = modal.querySelector(`.type-btn[data-type="${type}"]`);
        if (typeButton) typeButton.click();
        const amountInput = document.getElementById('quickAddAmount');
        if (amountInput) amountInput.focus();
        return true;
    } catch (e) { return false; }
}

async function openQuickAddWhenReady(type) {
    const ready = await quickAddWaitFor(() => {
        const user = typeof currentUser !== 'undefined' ? currentUser : null;
        const list = typeof accounts !== 'undefined' && Array.isArray(accounts) ? accounts : null;
        return Boolean(user && list && list.length > 0);
    });
    if (ready) { openQuickAddModal(type); return; }

    // Hesap yoksa önce hesap oluştur (main.js openTransactionModal ile aynı akış).
    const user = typeof currentUser !== 'undefined' ? currentUser : null;
    const list = typeof accounts !== 'undefined' && Array.isArray(accounts) ? accounts : [];
    if (!user || list.length !== 0) return;
    try {
        const accountModal = document.getElementById('addAccountModal');
        if (accountModal) accountModal.style.display = 'flex';
        if (typeof showToast === 'function') showToast('İlk işlemini eklemek için önce bir hesap oluşturalım.', 'info');
    } catch (e) { /* yoksay */ }
}

// Widget'ın parnex://add-expense / parnex://add-income bağlantısını tüketir.
// Uygulama sıcakken onNewIntent gelir; JS tarafı kısa aralıkla yoklar.
async function consumeNativeQuickAdd() {
    if (!isQuickAddNative()) return;
    const plugin = getQuickAddNativePlugin();
    if (!plugin || typeof plugin.consumePendingQuickAdd !== 'function') return;
    try {
        const result = await plugin.consumePendingQuickAdd();
        const type = result && result.type;
        if (QUICK_ADD_TYPES.includes(type)) openQuickAddWhenReady(type);
    } catch (e) { /* yoksay */ }
}

function applyQuickAddHashPage() {
    try {
        const page = String(window.location.hash || '').replace(/^#/, '');
        if (page && QUICK_ADD_PAGES.includes(page)) showPageFromDeepLink(page);
    } catch (e) { /* yoksay */ }
}

function applyQuickAddDeepLinks() {
    try {
        const params = new URLSearchParams(window.location.search);
        const type = params.get('quick');
        if (type && QUICK_ADD_TYPES.includes(type)) {
            stripQuickAddParam('quick');
            openQuickAddWhenReady(type);
        }
        const page = params.get('page');
        if (page && QUICK_ADD_PAGES.includes(page)) {
            stripQuickAddParam('page');
            quickAddWaitFor(() => typeof currentUser !== 'undefined' && Boolean(currentUser))
                .then(ok => { if (ok) showPageFromDeepLink(page); });
        }
    } catch (e) { /* geçersiz sorgu dizesi */ }
    applyQuickAddHashPage();
}

// Native tarafın yazabilmesi için uid + yenileme anahtarı + varsayılan hesap gerekir.
// js/accounts.js loadUserData sonunda çağırır.
async function syncQuickAddSession() {
    if (!isQuickAddNative()) return;
    const plugin = getQuickAddNativePlugin();
    if (!plugin || typeof plugin.setSession !== 'function') return;
    try {
        const user = typeof currentUser !== 'undefined' ? currentUser : null;
        if (!user) {
            if (typeof plugin.clearSession === 'function') await plugin.clearSession();
            quickAddSessionSyncKey = '';
            return;
        }
        let apiKey = '';
        let projectId = '';
        try {
            const options = firebase.apps && firebase.apps[0] && firebase.apps[0].options;
            apiKey = (options && options.apiKey) || '';
            projectId = (options && options.projectId) || '';
        } catch (e) { /* yapılandırma yok */ }
        if (!user.refreshToken || !apiKey || !projectId) return;

        const list = typeof accounts !== 'undefined' && Array.isArray(accounts) ? accounts : [];
        const defaultAccount = list.find(account => account && account.id) || null;
        // Hesaplar henüz yüklenmediyse oturumu bozma: boş varsayılan hesapla
        // yazılan oturum bildirimi "Hesap seçilmedi"ye çevirir ve iyi oturumu siler.
        if (!defaultAccount) return;
        const defaultAccountId = defaultAccount.id;
        const key = [user.uid, user.refreshToken, projectId, defaultAccountId].join('|');
        if (key === quickAddSessionSyncKey) {
            // Oturum aynı: izin istemeden yalnızca bildirimi tazele (kullanıcı silmişse geri gelsin).
            if (typeof plugin.showQuickAdd === 'function') await plugin.showQuickAdd();
            return;
        }

        await plugin.setSession({
            uid: user.uid,
            refreshToken: user.refreshToken,
            apiKey,
            projectId,
            defaultAccountId,
            defaultAccountName: defaultAccount ? (defaultAccount.name || '') : '',
            defaultAccountCurrency: defaultAccount ? (defaultAccount.currency || '') : ''
        });
        quickAddSessionSyncKey = key;
        // Firestore özetini widget'a aktar (js/widget-sync.js).
        if (typeof window.parnexUpdateWidgetData === 'function') {
            window.parnexUpdateWidgetData();
        }
    } catch (e) {
        console.warn('QuickAdd native oturumu aktarılamadı.', e);
    }
}

function initQuickAddDeepLinks() {
    applyQuickAddDeepLinks();
    try { window.addEventListener('hashchange', applyQuickAddHashPage); } catch (e) { /* yoksay */ }
    consumeNativeQuickAdd();
    try { window.setInterval(consumeNativeQuickAdd, 1500); } catch (e) { /* yoksay */ }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initQuickAddDeepLinks);
} else {
    initQuickAddDeepLinks();
}
