function formatMonth(monthString) {
    if (!monthString) return '';
    const [year, month] = monthString.split('-').map(Number);
    const monthNames = ['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];
    return `${monthNames[month-1]} ${year}`;
}

// Bir tarih degerini 'YYYY-MM' anahtarina cevirir. '2026-09-15' gibi ISO
// tarihlerde ve '15.09.2026' gibi nokta formatinda calisir; okunamaz ya da
// eksik tarihlerde bos string doner (boyle kayitlar ay filtresine takilmaz,
// Transferler sayfasinda her ay gorunur kalir; silme engelinde de "tarihsiz"
// diye gosterilir).
function transferMonthKey(value) {
    const s = String(value || '').trim();
    if (/^\d{4}-\d{2}/.test(s)) return s.slice(0, 7);
    const m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
    if (m) return `${m[3]}-${m[2]}`;
    return '';
}

// Gosterim icin hesabin guncel adi. Hesap yeniden adlandirildiysa kayittaki
// eski ad degil, simadaki ad gorunur; hesap silinmisse kayit ici ad fallback
// olur. Boylece kullanici "hangi hesabin transferi bu?" diye bulabilir.
function resolveAccountName(id, storedName) {
    const account = accounts.find(item => item.id === id);
    return (account && account.name) || storedName || 'Bilinmeyen hesap';
}

// E-posta doğrulama linki ayarları:
// Firebase Console > Authentication > Settings > Authorized domains'e 'bizzness4711.github.io'
// ekli olmalı. Aşağıdaki continueUrl, link sonrası kullanıcıyı uygulamaya geri getirir.
// İsteğe bağlı: Firebase Console > Templates > Email address verification > action URL'i
// https://bizzness4711.github.io/Notion_parnex/verify.html yaparsanız link doğrudan
// verify.html'e gelir, kod orada uygulanıp uygulama ana sayfasına yönlendirilir.
const EMAIL_ACTION_URL = 'https://bizzness4711.github.io/Notion_parnex/';
const EMAIL_ACTION_SETTINGS = { url: EMAIL_ACTION_URL, handleCodeInApp: false };

// Firebase'in varsayılan dogrulama sayfası ve e-postaları Turkce gonderilsin.
try { auth.languageCode = 'tr'; } catch (e) {}

// E-posta linki dogrudan uygulamaya donerse (varsayilan handler ya da verify.html
// yonlendirmesi): ?mode=verifyEmail&oobCode=... parametrelerini burada isle.
(function handleEmailActionRedirect() {
    try {
        const params = new URLSearchParams(location.search);
        const mode = params.get('mode');
        const oobCode = params.get('oobCode');
        if (!oobCode || !mode) return;
        if (mode === 'resetPassword') {
            // Sifre sifirlama formu verify.html'de; oraya tasi.
            location.replace('verify.html' + location.search);
            return;
        }
        if (mode !== 'verifyEmail') return;
        auth.applyActionCode(oobCode)
            .then(async () => {
                showToast('E-posta doğrulandı! Hoş geldin.', 'success');
                if (auth.currentUser) {
                    try { await auth.currentUser.reload(); } catch (e) {}
                }
                // Temiz URL ile taze yükleme: gate/banner taze auth durumuna göre çözülür.
                location.replace(location.pathname);
            })
            .catch((e) => {
                console.warn('Doğrulama kodu uygulanamadı.', e);
                showToast('Doğrulama linki geçersiz veya daha önce kullanılmış.', 'error');
                params.delete('mode'); params.delete('oobCode'); params.delete('continueUrl'); params.delete('apiKey'); params.delete('lang');
                const qs = params.toString();
                history.replaceState(null, '', location.pathname + (qs ? '?' + qs : ''));
            });
    } catch (e) { console.warn('E-posta aksiyon parametreleri okunamadı.', e); }
})();

window.changeMonth = function(delta) {
    let [year, month] = currentMonth.split('-').map(Number);
    month += delta;
    if (month > 12) { month = 1; year++; }
    if (month < 1) { month = 12; year--; }
    currentMonth = `${year}-${String(month).padStart(2, '0')}`;
    const monthDisplay = document.getElementById('currentMonthDisplay');
    if (monthDisplay) monthDisplay.textContent = formatMonth(currentMonth);
    updateDashboard();
    // Transfer sayfasindaki ay filtresini de senkronize et
    const transferFilter = document.getElementById('transferFilterMonth');
    if (transferFilter && transferFilter.value) transferFilter.value = currentMonth;
    updateMonthlyTransfersUI();
    if (currentUser) saveSettings();
};

auth.onAuthStateChanged(async (user) => {
    if (user) {
        currentUser = user;

        // Sunucudaki guncel dogrulama durumunu cek (baska sekmede dogrulandiysa da dogru gorunsun).
        try { await user.reload(); } catch (e) {}
        user = auth.currentUser || user;

        // E-posta doğrulama zorunluluğu: doğrulanmamış kullanıcı uygulamaya giremez.
        const gate = document.getElementById('verifyGate');
        if (!user.emailVerified) {
            const emailEl = document.getElementById('verifyGateEmail');
            if (emailEl) emailEl.textContent = user.email || '';
            const msg = document.getElementById('verifyGateMsg');
            if (msg) msg.hidden = true;
            if (gate) gate.hidden = false;
            document.getElementById('app').style.display = 'block';
            closeModalAnimated(document.getElementById('loginModal'));
            document.getElementById('verifyGateResend').onclick = async () => {
                try {
                    await user.sendEmailVerification(EMAIL_ACTION_SETTINGS);
                    if (msg) { msg.hidden = false; msg.textContent = 'Doğrulama e-postası tekrar gönderildi. Gelen kutunu kontrol et.'; }
                } catch (e) {
                    if (msg) { msg.hidden = false; msg.textContent = 'E-posta gönderilemedi: ' + e.message; }
                }
            };
            document.getElementById('verifyGateRefresh').onclick = async () => {
                try {
                    await user.reload();
                    if (auth.currentUser && auth.currentUser.emailVerified) {
                        showToast('E-posta doğrulandı! Hoş geldin.', 'success');
                        location.reload();
                    } else if (msg) {
                        msg.hidden = false;
                        msg.textContent = 'Henüz doğrulanmamış görünüyor. Linke tıkladıktan sonra tekrar dene.';
                    }
                    return;
                } catch (e) {
                    if (msg) { msg.hidden = false; msg.textContent = 'Kontrol edilemedi: ' + e.message; }
                }
            };
            document.getElementById('verifyGateSignOut').onclick = async () => {
                await auth.signOut();
            };
            return; // Doğrulanmadan veri yükleme, arayüz açma yok
        }
        if (gate) gate.hidden = true;

        // Doğrulanmış kullanıcı: banner'ı da gösterme, kapıyı da kapat.
        const verifyBanner = document.getElementById('emailVerifyBanner');
        if (verifyBanner) verifyBanner.hidden = true;

        securityLocked = false;
        // Kilit durumunu veri yüklemeden önce uygula. Böylece önceki oturumun
        // finansal verileri kilit ekranı arkasına alınır.
        await configureSecurityUI();

        closeModalAnimated(document.getElementById('loginModal'));
        document.getElementById('app').style.display = 'block';
        const userName = user.displayName || user.email.split('@')[0];
        document.getElementById('userName').textContent = userName;
        document.getElementById('userAvatar').innerHTML = userName.charAt(0).toUpperCase();

        isHidden = true;
        totalBalanceVisible = false;
        updateAllUI();

        subscribeToPrivacyMode(user.uid);
        await fetchExchangeRates();
        await loadUserData();
        scheduleRateRefresh();
    } else {
        if (privacyModeUnsubscribe) {
            privacyModeUnsubscribe();
            privacyModeUnsubscribe = null;
        }
        currentUser = null;
        if (rateRefreshIntervalId) clearInterval(rateRefreshIntervalId);
        rateRefreshIntervalId = null;
        securityLocked = false;
        if (securityTimeoutId) clearTimeout(securityTimeoutId);
        const securityLock = document.getElementById('securityLock');
        if (securityLock) securityLock.hidden = true;
        // Çıkışta güvenli varsayılan: gizlilik AÇIK; bir sonraki giriş onSnapshot ile gerçek değeri yükler.
        setPrivacyModeUI(true);
        document.getElementById('loginModal').style.display = 'flex';
        document.getElementById('app').style.display = 'none';
    }
});

async function recoverMissingTransactionsFromSameFirebase(options = {}) {
    if (!currentUser) return { copied: 0, sourceUid: null };

    try {
        const email = String(currentUser.email || '').trim().toLowerCase();
        if (!email) return { copied: 0, sourceUid: null };

        // Öncelik aynı e-postaya ait eski UID'lerdir. Admin hesaplarında,
        // aynı e-posta bulunamazsa mevcut projedeki kullanıcılar da taranır.
        const candidateMap = new Map();
        const emailSnapshot = await db.collection('users')
            .where('email', '==', currentUser.email)
            .limit(10)
            .get();

        emailSnapshot.docs.forEach(doc => {
            if (doc.id !== currentUser.uid) {
                candidateMap.set(doc.id, { id: doc.id, data: doc.data() || {}, priority: 0 });
            }
        });

        if (isAdmin) {
            const usersSnapshot = await db.collection('users').get();
            usersSnapshot.docs.forEach(doc => {
                if (doc.id === currentUser.uid || candidateMap.has(doc.id)) return;
                const data = doc.data() || {};
                const candidateEmail = String(data.email || '').trim().toLowerCase();
                candidateMap.set(doc.id, {
                    id: doc.id,
                    data,
                    priority: candidateEmail === email ? 0 : 1
                });
            });
        }

        const candidates = [...candidateMap.values()].sort((a, b) => a.priority - b.priority);

        for (const candidate of candidates) {
            const sourceRef = db.collection('users').doc(candidate.id);
            const txSnapshot = await sourceRef.collection('transactions').get();
            const transferSnapshot = await sourceRef.collection('transfers').get();
            const recurringSnapshot = await sourceRef.collection('recurringTransactions').get();
            const goalsSnapshot = await sourceRef.collection('goals').get();
            const budgetsSnapshot = await sourceRef.collection('budgets').get();
            const accountsSnapshot = await sourceRef.collection('accounts').get();
            const categoriesSnapshot = await sourceRef.collection('categories').get();

            const totalSourceData =
                txSnapshot.size + transferSnapshot.size + recurringSnapshot.size +
                goalsSnapshot.size + budgetsSnapshot.size + accountsSnapshot.size +
                categoriesSnapshot.size;

            if (!totalSourceData) continue;

            let batch = db.batch();
            let batchCount = 0;
            const commitIfNeeded = async () => {
                if (batchCount >= 450) {
                    await batch.commit();
                    batch = db.batch();
                    batchCount = 0;
                }
            };
            const copyCollection = async (snapshot, collectionName) => {
                for (const doc of snapshot.docs) {
                    const target = db.collection('users').doc(currentUser.uid)
                        .collection(collectionName).doc(doc.id);
                    batch.set(target, doc.data(), { merge: true });
                    batchCount++;
                    await commitIfNeeded();
                }
            };

            await copyCollection(txSnapshot, 'transactions');
            await copyCollection(transferSnapshot, 'transfers');
            await copyCollection(recurringSnapshot, 'recurringTransactions');
            await copyCollection(goalsSnapshot, 'goals');
            await copyCollection(budgetsSnapshot, 'budgets');
            await copyCollection(accountsSnapshot, 'accounts');
            await copyCollection(categoriesSnapshot, 'categories');
            if (batchCount > 0) await batch.commit();

            await db.collection('users').doc(currentUser.uid).set({
                recoveredFromUid: candidate.id,
                recoveredAt: firebase.firestore.FieldValue.serverTimestamp(),
                recoverySourceEmail: candidate.data.email || currentUser.email
            }, { merge: true });

            return {
                copied: totalSourceData,
                sourceUid: candidate.id,
                transactions: txSnapshot.size,
                transfers: transferSnapshot.size,
                recurringTransactions: recurringSnapshot.size,
                goals: goalsSnapshot.size,
                budgets: budgetsSnapshot.size,
                accounts: accountsSnapshot.size,
                categories: categoriesSnapshot.size
            };
        }
    } catch (error) {
        console.warn('Aynı Firebase projesindeki eski veriler aranamadı:', error);
    }

    return { copied: 0, sourceUid: null };
}

async function loadUserData() {
    if (!currentUser) return;
    try {
        const userDoc = await db.collection('users').doc(currentUser.uid).get();
        if (!userDoc.exists) {
            // Firebase Authentication UID değişmişse (hesap yeniden oluşturma,
            // farklı giriş yöntemi vb.) aynı e-posta ile eski kullanıcı verisini
            // yeni UID'ye otomatik taşı. Böylece bildirim/auth değişiklikleri
            // finansal veriyi görünmez hale getiremez.
            const recovery = await recoverMissingTransactionsFromSameFirebase();
            isHidden = false;
            await db.collection('users').doc(currentUser.uid).set({
                name: currentUser.displayName || currentUser.email,
                email: currentUser.email,
                currency: 'TRY',
                currentMonth: currentMonth,
                selectedAccounts: [],
                themeColor: '#9C27B0',
                privacyModeEnabled: false,
                role: 'user',
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
                onboardingDone: false,
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            // Yeni kullanici: ilk giriste tanitim turunu baslat.
            setTimeout(() => startOnboardingTour(), 900);
        } else {
            const settings = userDoc.data();
            if (!settings.timeZone) {
                await db.collection('users').doc(currentUser.uid).set({
                    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
                }, { merge: true });
            }
            currentCurrency = 'TRY';
            userRole = settings.role === 'admin' ? 'admin' : 'user';
            isAdmin = userRole === 'admin';
            updateAdminVisibility();
            if (isAdmin && typeof window.loadAdminData === 'function') window.loadAdminData();
            if (settings.currentMonth) currentMonth = settings.currentMonth;
            currentThemeColor = '#9C27B0';
            applyThemeColor();
            isHidden = Boolean(settings.privacyModeEnabled);
            if (settings.selectedAccounts && settings.selectedAccounts.length > 0) {
                selectedAccounts = new Set(settings.selectedAccounts);
            } else {
                selectedAccounts = new Set();
            }
        }

        const accountsSnapshot = await db.collection('users').doc(currentUser.uid).collection('accounts').orderBy('name').get();
        accounts = [];
        accountsSnapshot.forEach(doc => accounts.push({ id: doc.id, ...doc.data() }));

        selectedAccounts = new Set([...selectedAccounts].filter(id => accounts.some(account => account.id === id && account.currency === 'TRY')));
        if (selectedAccounts.size === 0 && accounts.some(account => account.currency === 'TRY')) {
            accounts.filter(account => account.currency === 'TRY').forEach(account => selectedAccounts.add(account.id));
            await db.collection('users').doc(currentUser.uid).set({ selectedAccounts: Array.from(selectedAccounts) }, { merge: true });
        }

        await processRecurringTransactions();
        const recurringPromise = db.collection('users').doc(currentUser.uid).collection('recurringTransactions').get()
            .catch(error => {
                if (error.code === 'permission-denied') {
                    console.warn('Tekrarlayan işlemler için Firestore kuralı eksik.', error);
                    return null;
                }
                throw error;
            });
        const [txSnapshot, trSnapshot, recurringSnapshot, goalsSnapshot] = await Promise.all([
            db.collection('users').doc(currentUser.uid).collection('transactions').get(),
            db.collection('users').doc(currentUser.uid).collection('transfers').get(),
            recurringPromise,
            db.collection('users').doc(currentUser.uid).collection('goals').orderBy('createdAt', 'desc').get()
        ]);
        transactions = [];
        txSnapshot.forEach(doc => transactions.push({ id: doc.id, ...doc.data() }));
        transactions.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

        // İşlemler boşsa ve mevcut kullanıcı admin ise, aynı Firebase projesinde
        // aynı e-postaya ait eski UID altında kalmış verileri otomatik kurtar.
        if (transactions.length === 0 && isAdmin) {
            const recovery = await recoverMissingTransactionsFromSameFirebase();
            if (recovery.copied > 0) {
                showToast(
                    'Eski işlemler otomatik geri getirildi: ' +
                    recovery.transactions + ' işlem, ' +
                    recovery.transfers + ' transfer.',
                    'success'
                );
                const restoredTx = await db.collection('users').doc(currentUser.uid).collection('transactions').get();
                transactions = [];
                restoredTx.forEach(doc => transactions.push({ id: doc.id, ...doc.data() }));
                transactions.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
            }
        }

        transfers = [];
        trSnapshot.forEach(doc => transfers.push({ id: doc.id, ...doc.data() }));
        transfers.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
        recurringTransactions = [];
        recurringSnapshot?.forEach(doc => recurringTransactions.push({ id: doc.id, ...doc.data() }));
        goals = [];
        goalsSnapshot.forEach(doc => goals.push({ id: doc.id, ...doc.data() }));

        await Promise.all([loadBudgets(), loadCategories(), loadNotifications()]);
        updateAllUI();
        if (typeof refreshSprint1Dashboard === 'function') refreshSprint1Dashboard();
        checkNotifications();
        updateNotificationsUI();
        if (typeof initPush === 'function') initPush();
        // Native bildirim eyleminin arka planda yazabilmesi için oturumu köprüle.
        if (typeof syncQuickAddSession === 'function') syncQuickAddSession();
    } catch (error) {
        console.error('Veri yükleme hatası:', error);
        if (error.code === 'permission-denied') showToast('Firestore kuralları hatalı. Lütfen kuralları kontrol edin.', 'error');
        else showToast('Veriler yüklenirken hata: ' + error.message, 'error');
    }

    async function processRecurringTransactions() {
        if (recurringProcessingPromise) return recurringProcessingPromise;
        recurringProcessingPromise = processRecurringTransactionsInternal();
        try {
            await recurringProcessingPromise;
        } finally {
            recurringProcessingPromise = null;
        }
    }

    async function processRecurringTransactionsInternal() {
        let snapshot;
        try {
            snapshot = await db.collection('users').doc(currentUser.uid).collection('recurringTransactions').get();
        } catch (error) {
            if (error.code === 'permission-denied') {
                console.warn('Tekrarlayan işlemler için Firestore izni verilmemiş.', error);
                return;
            }
            throw error;
        }
        const today = new Date().toISOString().split('T')[0];
        for (const document of snapshot.docs) {
            const recurring = { id: document.id, ...document.data() };
            let nextDate = recurring.nextDate;
            let createdCount = 0;
            while (recurring.active !== false && nextDate && nextDate <= today && createdCount < 120) {
                if (recurring.endDate && nextDate > recurring.endDate) {
                    await document.ref.update({ active: false });
                    break;
                }
                const account = accounts.find(item => item.id === recurring.accountId);
                if (!account) break;
                const amount = Number(recurring.amount);
                const isInstallment = Boolean(recurring.isInstallment);
                const installmentTotal = Number(recurring.installmentTotal || amount);
                const purchaseRate = Number(recurring.purchaseRate || 0);
                const transactionRate = isInvestmentAccount(account) ? Number(exchangeRates[account.currency] || getAccountOpeningRate(account)) : 0;
                const profitLoss = isInvestmentAccount(account) && transactionRate > 0 && purchaseRate > 0
                    ? mulMoney(transactionRate - purchaseRate, amount, 'TRY')
                    : 0;
                const transactionRef = db.collection('users').doc(currentUser.uid).collection('transactions').doc(`${document.id}_${nextDate}`);
                const existingTransaction = await transactionRef.get();
                if (existingTransaction.exists) {
                    nextDate = getNextRecurringDate(nextDate, recurring.frequency);
                    createdCount++;
                    continue;
                }
                await transactionRef.set({
                    type: recurring.type, amount, category: recurring.category, description: recurring.description,
                    date: nextDate, accountId: account.id, accountName: account.name, accountCurrency: account.currency,
                    accountOpeningRate: getAccountOpeningRate(account), purchaseRate, transactionRate,
                    transactionRateDate: new Date().toISOString(), profitLoss, recurringId: document.id,
                    isInstallment,
                    installmentCount: Number(recurring.installmentCount || 1),
                    installmentInterestRate: Number(recurring.installmentInterestRate || 0),
                    installmentInterestAmount: Number(recurring.installmentInterestAmount || 0),
                    installmentTotal,
                    installmentAmount: Number(recurring.installmentAmount || amount),
                    createdAt: firebase.firestore.FieldValue.serverTimestamp()
                });
                const balanceAmount = isInstallment && recurring.type === 'expense' ? installmentTotal : amount;
                const newBalance = recurring.type === 'income'
                    ? addMoney(Number(account.balance), balanceAmount, account.currency || 'TRY')
                    : subMoney(Number(account.balance), balanceAmount, account.currency || 'TRY');
                const updates = { balance: newBalance };
                if (isInvestmentAccount(account)) {
                    updates.quantity = newBalance;
                    const oldRate = getAccountOpeningRate(account);
                    if (newBalance > 0 && purchaseRate > 0) {
                        updates.buyPrice = recurring.type === 'income'
                            ? ((Number(account.balance) * oldRate) + (amount * purchaseRate)) / newBalance
                            : ((Number(account.balance) * oldRate) - (amount * purchaseRate)) / newBalance;
                        updates.openingRate = updates.buyPrice;
                    }
                }
                await db.collection('users').doc(currentUser.uid).collection('accounts').doc(account.id).update(updates);
                Object.assign(account, updates);
                nextDate = getNextRecurringDate(nextDate, recurring.frequency);
                createdCount++;
            }
            if (nextDate) {
                await document.ref.update({ nextDate, active: recurring.active !== false && (!recurring.endDate || nextDate <= recurring.endDate) });
            }
        }
    }
}

function subscribeToPrivacyMode(userId) {
    if (privacyModeUnsubscribe) privacyModeUnsubscribe();

    privacyModeUnsubscribe = db.collection('users').doc(userId).onSnapshot((snapshot) => {
        if (!snapshot.exists || currentUser?.uid !== userId) return;
        setPrivacyModeUI(Boolean(snapshot.data().privacyModeEnabled));
    }, (error) => {
        console.error('Gizlilik modu dinleme hatası:', error);
    });
}

function setPrivacyModeUI(enabled) {
    isHidden = enabled;
    if (!enabled) totalBalanceVisible = false;

    const privacyButton = document.getElementById('privacyModeBtn');
    const balanceButton = document.getElementById('toggleBalanceBtn');
    if (privacyButton) {
        privacyButton.innerHTML = enabled ? '<i class="fas fa-eye"></i>' : '<i class="fas fa-eye-slash"></i>';
        privacyButton.setAttribute('aria-label', enabled ? 'Gizlilik modu açık — kapatmak için uzun bas' : 'Gizlilik modu kapalı');
        privacyButton.setAttribute('title', enabled ? 'Gizlilik modu açık (kapatmak için şifre gerekir)' : 'Gizlilik modu kapalı');
    }
    if (balanceButton) balanceButton.style.display = enabled ? 'block' : 'none';
    // CSS ve testler için gövde sınıfı: gizlilik açıkken body.privacy-active.
    document.body.classList.toggle('privacy-active', enabled);
    updateAllUI();
}

function updateAllUI() {
    if (typeof updateAdminVisibility === 'function') updateAdminVisibility();
    if (typeof updateAccountsUI === 'function') updateAccountsUI();
    if (typeof updateDashboard === 'function') updateDashboard();
    if (typeof updateTransactionsUI === 'function') updateTransactionsUI();
    if (typeof updateRecurringTransactionsUI === 'function') updateRecurringTransactionsUI();
    if (typeof updateGoalsUI === 'function') updateGoalsUI();
    if (typeof updateBudgetsUI === 'function') updateBudgetsUI();
    if (typeof updateMonthlyTransfersUI === 'function') updateMonthlyTransfersUI();
    if (typeof updateCategorySelect === 'function') updateCategorySelect();
    if (typeof updateNotificationsUI === 'function') updateNotificationsUI();
    if (typeof updateCharts === 'function') updateCharts();
    if (typeof updateProfitLossReport === 'function') updateProfitLossReport();
    if (typeof updateAdvancedReports === 'function') updateAdvancedReports();
    if (typeof updateBalanceForecast === 'function') updateBalanceForecast();
    if (typeof updateGoalAccountSelect === 'function') updateGoalAccountSelect();
    // Gizlilik aç/kapa'da dashboard widget'lari da tazelenmeli (sprint1.js).
    if (typeof refreshSprint1Dashboard === 'function') refreshSprint1Dashboard();
    else {
        if (typeof updateSpendingVelocity === 'function') updateSpendingVelocity();
        if (typeof updateCategoryBudgetBars === 'function') updateCategoryBudgetBars();
        if (typeof updateMonthlyComparison === 'function') updateMonthlyComparison();
        if (typeof updateSpendingRadar === 'function') updateSpendingRadar();
        if (typeof updateGoalRings === 'function') updateGoalRings();
    }
    if (typeof updateFinanceCalendar === 'function') updateFinanceCalendar();
    const monthDisplay = document.getElementById('currentMonthDisplay');
    if (monthDisplay) monthDisplay.textContent = formatMonth(currentMonth);
}

// Transfer sayfasi: filtrelenen ayin transferleri + toplam ozet
function updateMonthlyTransfersUI() {
    const list = document.getElementById('monthlyTransfersList');
    if (!list) return;
    const filterInput = document.getElementById('transferFilterMonth');
    if (filterInput && !filterInput.value) filterInput.value = currentMonth;
    const month = (filterInput && filterInput.value) ? filterInput.value : currentMonth;
    // Tarihi okunamayan/eksik transferler hicbir ayda gorunmezdi; artik hepsine
    // girerler. Digerleri yalnizca secili ayin kaydini gosterir.
    const monthTransfers = transfers
        .filter(t => {
            const key = transferMonthKey(t.date);
            return !key || key === month;
        })
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

    // Ozet kart: toplam tutar + adet
    const totalEl = document.getElementById('transferMonthlyTotal');
    const countEl = document.getElementById('transferMonthlyCount');
    const total = monthTransfers.reduce((sum, t) => sum + Number(t.amount || 0), 0);
    if (totalEl) totalEl.textContent = isHidden ? privacyAmount() : `₺${total.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (countEl) countEl.textContent = `${monthTransfers.length} transfer`;

    // Gizlilik modunda liste tamamen kaybolmasin: hesap adlari, tarih ve
    // aciklamalar gorunur kalir; yalnizca tutarlar maskelenir.
    if (!monthTransfers.length) {
        list.innerHTML = '<p class="empty-state">Bu ay transfer yapılmamış. Sağdaki + butonundan transfer ekleyebilirsiniz.</p>';
        return;
    }
    list.innerHTML = monthTransfers.map(t => `
        <div class="transaction-card-modern">
            <div class="transaction-icon-modern transfer"><i class="fas fa-exchange-alt"></i></div>
            <div class="transaction-info-modern">
                <div class="transaction-title-modern">${escapeHtml(resolveAccountName(t.fromAccountId, t.fromAccountName))} → ${escapeHtml(resolveAccountName(t.toAccountId, t.toAccountName))}</div>
                <div class="transaction-subtitle-modern">${escapeHtml(t.description || 'Hesap Transferi')} • ${escapeHtml(t.date || 'Tarih yok')}</div>
            </div>
            <div class="transaction-amount-modern transfer">↔ ${isHidden ? privacyAmount() : `₺${Number(t.amount || 0).toFixed(2)}`}</div>
            <button class="delete-btn" onclick="deleteTransfer('${t.id}')" title="Transferi sil"><i class="fas fa-trash"></i></button>
        </div>`).join('');
}

function updateAdminVisibility() {
    const link = document.getElementById('adminLink');
    if (link) link.style.display = isAdmin ? 'flex' : 'none';
    if (!isAdmin) {
        const adminPage = document.getElementById('admin');
        if (adminPage && adminPage.classList.contains('active')) {
            adminPage.classList.remove('active');
            document.getElementById('dashboard')?.classList.add('active');
        }
    }
}

function getTransactionValueTL(transaction) {
    const account = accounts.find(item => item.id === transaction.accountId);
    if (!isInvestmentAccount(account)) return roundMoney(Number(transaction.amount || 0), 'TRY');
    const rate = Number(transaction.transactionRate || exchangeRates[transaction.accountCurrency] || getAccountOpeningRate(account) || 0);
    return roundMoney(Number(transaction.amount || 0) * rate, 'TRY');
}

function updateBalanceForecast() {
    const startingEl = document.getElementById('forecastStartingBalance');
    const endingEl = document.getElementById('forecastEndingBalance');
    const balanceEl = document.getElementById('forecastBalance');
    const dateLabelEl = document.getElementById('forecastDateLabel');
    const eventsEl = document.getElementById('forecastEvents');
    if (!startingEl || !endingEl || !balanceEl || !dateLabelEl || !eventsEl) return;

    const selectedIds = new Set(accounts.filter(account => selectedAccounts.has(account.id) && account.currency === 'TRY').map(account => account.id));
    const startingBalance = accounts
        .filter(account => selectedIds.has(account.id))
        .reduce((sum, account) => sum + getAccountValueTL(account), 0);
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const endDate = new Date(today);
    endDate.setDate(endDate.getDate() + 30);
    const todayKey = today.toISOString().split('T')[0];
    const endDateKey = endDate.toISOString().split('T')[0];
    const planned = [];

    const addPlanned = (date, type, amount, title, detail) => {
        if (!date || date <= todayKey || date > endDateKey || !(amount > 0)) return;
        planned.push({ date, type, amount, title, detail });
    };

    transactions.forEach(transaction => {
        if (selectedIds.has(transaction.accountId) && transaction.date > todayKey) {
            const amount = Number(transaction.isInstallment ? transaction.installmentAmount || transaction.amount : transaction.amount) || 0;
            addPlanned(transaction.date, transaction.type, amount, transaction.description || transaction.category || 'Planlanmış işlem', transaction.category || 'İleri tarihli işlem');
        }
        if (transaction.type === 'expense' && transaction.isInstallment && selectedIds.has(transaction.accountId)) {
            const count = Math.max(2, Number(transaction.installmentCount || 1));
            for (let index = 1; index < count; index++) {
                const date = calendarDateAddMonths(transaction.date, index);
                if (date > todayKey && date <= endDateKey) {
                    addPlanned(date, 'expense', Number(transaction.installmentAmount || (transaction.installmentTotal || transaction.amount) / count), transaction.description || transaction.category || 'Kredi kartı taksiti', `Taksit ${index + 1}/${count}`);
                }
            }
        }
    });

    recurringTransactions.filter(item => item.active !== false && selectedIds.has(item.accountId)).forEach(item => {
        let date = item.nextDate;
        let guard = 0;
        while (date && date <= endDateKey && guard++ < 120) {
            const amount = Number(item.isInstallment ? item.installmentAmount || item.amount : item.amount) || 0;
            addPlanned(date, item.type, amount, item.description || item.category || 'Tekrarlayan işlem', 'Tekrarlayan işlem');
            date = getNextRecurringDate(date, item.frequency);
        }
    });

    planned.sort((a, b) => a.date.localeCompare(b.date));
    const forecastBalance = startingBalance + planned.reduce((sum, event) => sum + (event.type === 'income' ? event.amount : -event.amount), 0);
    const formatAmount = value => isHidden ? '₺••••••' : `₺${value.toFixed(2)}`;
    const formatDate = value => new Date(`${value}T12:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
    startingEl.textContent = formatAmount(startingBalance);
    endingEl.textContent = formatAmount(forecastBalance);
    balanceEl.textContent = formatAmount(forecastBalance);
    dateLabelEl.textContent = `${formatDate(endDateKey)} sonrası`;
    eventsEl.innerHTML = planned.length && !isHidden
        ? planned.map(event => `<div class="forecast-event ${event.type === 'income' ? 'income' : 'expense'}">
            <span class="forecast-event-date">${formatDate(event.date)}</span>
            <span class="forecast-event-icon"><i class="fas ${event.type === 'income' ? 'fa-arrow-down' : 'fa-arrow-up'}"></i></span>
            <span class="forecast-event-info"><strong>${escapeHtml(event.title)}</strong><small>${escapeHtml(event.detail)}</small></span>
            <b>${event.type === 'income' ? '+' : '-'}₺${event.amount.toFixed(2)}</b>
        </div>`).join('')
        : `<p class="empty-state">${isHidden ? 'Tahmin ayrıntıları gizli.' : 'Önümüzdeki 30 gün için planlanmış hareket yok.'}</p>`;
}

function signedReportValue(value) {
    const className = value >= 0 ? 'report-positive' : 'report-negative';
    return `<span class="${className}">${value >= 0 ? '+' : '-'}₺${Math.abs(value).toFixed(2)}</span>`;
}

function reportDateKey(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function getReportRanges() {
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    let start;
    let end;
    if (reportPeriod === 'month') {
        const [year, month] = currentMonth.split('-').map(Number);
        start = new Date(year, month - 1, 1, 12);
        end = new Date(year, month, 0, 12);
    } else if (reportPeriod === 'year') {
        start = new Date(today.getFullYear(), 0, 1, 12);
        end = new Date(today.getFullYear(), 11, 31, 12);
    } else if (reportPeriod === 'week') {
        start = new Date(today);
        const mondayOffset = (start.getDay() + 6) % 7;
        start.setDate(start.getDate() - mondayOffset);
        end = new Date(start);
        end.setDate(end.getDate() + 6);
    } else {
        start = new Date(today);
        end = new Date(today);
    }
    const length = Math.round((end - start) / 86400000) + 1;
    const previousEnd = new Date(start);
    previousEnd.setDate(previousEnd.getDate() - 1);
    const previousStart = new Date(previousEnd);
    previousStart.setDate(previousStart.getDate() - length + 1);
    return {
        current: { start: reportDateKey(start), end: reportDateKey(end) },
        previous: { start: reportDateKey(previousStart), end: reportDateKey(previousEnd) }
    };
}

function reportTransactions(range, type) {
    return transactions.filter(transaction => {
        if (type && transaction.type !== type) return false;
        return transaction.date >= range.start && transaction.date <= range.end;
    });
}

function reportPeriodText(range) {
    const format = value => new Date(`${value}T12:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
    return reportPeriod === 'day' ? format(range.start)
        : `${format(range.start)} – ${format(range.end)}`;
}

function updateAdvancedReports() {
    const netWorthEl = document.getElementById('advancedNetWorth');
    const cashFlowEl = document.getElementById('advancedCashFlow');
    const profitLossEl = document.getElementById('advancedProfitLoss');
    const cashBody = document.getElementById('cashFlowReportBody');
    const categoryBody = document.getElementById('categoryComparisonBody');
    const distributionEl = document.getElementById('categoryDistribution');
    const accountBody = document.getElementById('accountComparisonBody');
    if (!netWorthEl || !cashFlowEl || !profitLossEl || !cashBody || !categoryBody) return;

    const netWorthSummary = getNetWorthSummary();
    const netWorth = subMoney(netWorthSummary.assets, netWorthSummary.liabilities, 'TRY');
    const unrealizedTotal = sumMoney(
        accounts.filter(isInvestmentAccount).map(account => getInvestmentMetrics(account).profitLoss),
        'TRY'
    );
    const realizedTotal = sumMoney(
        transactions
            .filter(transaction => transaction.type === 'expense' || transaction.type === 'sell')
            .filter(transaction => isInvestmentAccount(accounts.find(account => account.id === transaction.accountId)))
            .map(transaction => Number(transaction.profitLoss || 0)),
        'TRY'
    );
    const totalProfitLoss = addMoney(unrealizedTotal, realizedTotal, 'TRY');
    const ranges = getReportRanges();
    const currentTransactions = reportTransactions(ranges.current);
    const previousTransactions = reportTransactions(ranges.previous);
    const currentCashFlow = currentTransactions.reduce((sum, transaction) => sum + (transaction.type === 'income' ? 1 : -1) * getTransactionValueTL(transaction), 0);
    const previousCashFlow = previousTransactions.reduce((sum, transaction) => sum + (transaction.type === 'income' ? 1 : -1) * getTransactionValueTL(transaction), 0);
    netWorthEl.textContent = isHidden ? '₺••••••' : `₺${netWorth.toFixed(2)}`;
    cashFlowEl.innerHTML = isHidden ? '₺••••••' : signedReportValue(currentCashFlow);
    profitLossEl.innerHTML = isHidden ? '₺••••••' : signedReportValue(totalProfitLoss);
    const breakdownEl = document.getElementById('netWorthBreakdown');
    if (breakdownEl) {
        breakdownEl.innerHTML = isHidden
            ? '<span class="net-worth-hidden">Varlık ve borç ayrıntıları gizli.</span>'
            : `<div class="net-worth-metric"><span>Toplam varlık</span><strong>₺${netWorthSummary.assets.toFixed(2)}</strong></div>
               <div class="net-worth-metric liability"><span>Toplam borç</span><strong>₺${netWorthSummary.liabilities.toFixed(2)}</strong></div>
               <div class="net-worth-metric total"><span>Net varlık</span><strong>₺${netWorth.toFixed(2)}</strong></div>`;
    }
    const currentLabel = document.getElementById('reportCurrentLabel');
    const previousLabel = document.getElementById('reportPreviousLabel');
    const periodDescription = document.getElementById('reportPeriodDescription');
    const currentNetEl = document.getElementById('reportCurrentNet');
    const previousNetEl = document.getElementById('reportPreviousNet');
    const netChangeEl = document.getElementById('reportNetChange');
    if (currentLabel) currentLabel.textContent = `Bu dönem · ${reportPeriodText(ranges.current)}`;
    if (previousLabel) previousLabel.textContent = `Önceki dönem · ${reportPeriodText(ranges.previous)}`;
    if (periodDescription) periodDescription.textContent = `${reportPeriodText(ranges.current)} hareketleri`;
    if (currentNetEl) currentNetEl.innerHTML = isHidden ? '₺••••••' : signedReportValue(currentCashFlow);
    if (previousNetEl) previousNetEl.innerHTML = isHidden ? '₺••••••' : signedReportValue(previousCashFlow);
    if (netChangeEl) {
        const change = previousCashFlow !== 0 ? ((currentCashFlow - previousCashFlow) / Math.abs(previousCashFlow)) * 100 : (currentCashFlow ? 100 : 0);
        netChangeEl.innerHTML = isHidden ? '••••' : `<span class="${change >= 0 ? 'report-positive' : 'report-negative'}">${change >= 0 ? '+' : ''}${change.toFixed(1)}%</span>`;
    }

    const monthly = {};
    transactions.forEach(transaction => {
        const month = transaction.date?.substring(0, 7);
        if (!month) return;
        if (!monthly[month]) monthly[month] = { income: 0, expense: 0 };
        monthly[month][transaction.type] += getTransactionValueTL(transaction);
    });
    const months = Object.keys(monthly).sort().slice(-6).reverse();
    const cashHiddenValue = '<span class="report-hidden-value">₺••••••</span>';
    cashBody.innerHTML = months.length ? months.map(month => {
        const data = monthly[month];
        return `<tr><td>${formatMonth(month)}</td><td>${isHidden ? cashHiddenValue : `₺${data.income.toFixed(2)}`}</td><td>${isHidden ? cashHiddenValue : `₺${data.expense.toFixed(2)}`}</td><td>${isHidden ? '••••' : signedReportValue(data.income - data.expense)}</td></tr>`;
    }).join('') : '<tr><td colspan="4" class="empty-state">Henüz nakit akışı verisi yok.</td></tr>';

    const categories = {};
    const categoryTotals = {};
    reportTransactions(ranges.current, 'expense').forEach(transaction => {
        const category = String(transaction.category || 'Diğer').replace(/^[^A-Za-zÇĞİÖŞÜçğıöşü0-9]+/u, '').trim() || 'Diğer';
        if (!categories[category]) categories[category] = { current: 0, previous: 0 };
        categories[category].current += getTransactionValueTL(transaction);
        categoryTotals[category] = (categoryTotals[category] || 0) + getTransactionValueTL(transaction);
    });
    reportTransactions(ranges.previous, 'expense').forEach(transaction => {
        const category = String(transaction.category || 'Diğer').replace(/^[^A-Za-zÇĞİÖŞÜçğıöşü0-9]+/u, '').trim() || 'Diğer';
        if (!categories[category]) categories[category] = { current: 0, previous: 0 };
        categories[category].previous += getTransactionValueTL(transaction);
    });
    const categoryRows = Object.entries(categories).sort((a, b) => b[1].current - a[1].current);
    categoryBody.innerHTML = categoryRows.length ? categoryRows.map(([category, values]) => {
        const change = values.current - values.previous;
        const hiddenValue = '<span class="report-hidden-value">₺••••••</span>';
        return `<tr><td>${escapeHtml(category)}</td><td>${isHidden ? hiddenValue : `₺${values.previous.toFixed(2)}`}</td><td>${isHidden ? hiddenValue : `₺${values.current.toFixed(2)}`}</td><td>${isHidden ? '••••' : signedReportValue(change)}</td></tr>`;
    }).join('') : '<tr><td colspan="4" class="empty-state">Karşılaştırılacak masraf verisi yok.</td></tr>';

    if (distributionEl) {
        const totalExpenses = Object.values(categoryTotals).reduce((sum, value) => sum + value, 0);
        const distributionRows = Object.entries(categoryTotals).sort((a, b) => b[1] - a[1]);
        distributionEl.innerHTML = !distributionRows.length || isHidden
            ? `<p class="empty-state">${isHidden ? 'Dağılım ayrıntıları gizli.' : 'Bu dönemde masraf verisi yok.'}</p>`
            : distributionRows.map(([category, value]) => {
                const percentage = totalExpenses ? (value / totalExpenses) * 100 : 0;
                return `<div class="distribution-row"><div><span>${escapeHtml(category)}</span><strong>₺${value.toFixed(2)}</strong></div><div class="distribution-track"><i style="width:${percentage.toFixed(1)}%"></i></div><small>%${percentage.toFixed(1)}</small></div>`;
            }).join('');
    }
    if (accountBody) {
        const rows = accounts.map(account => {
            const items = currentTransactions.filter(transaction => transaction.accountId === account.id);
            const income = items.filter(item => item.type === 'income').reduce((sum, item) => sum + getTransactionValueTL(item), 0);
            const expense = items.filter(item => item.type === 'expense').reduce((sum, item) => sum + getTransactionValueTL(item), 0);
            return { name: account.name || 'Adsız hesap', income, expense, net: income - expense };
        }).filter(row => row.income || row.expense).sort((a, b) => b.expense - a.expense);
        accountBody.innerHTML = rows.length && !isHidden
            ? rows.map(row => `<tr><td>${escapeHtml(row.name)}</td><td>₺${row.income.toFixed(2)}</td><td>₺${row.expense.toFixed(2)}</td><td>${signedReportValue(row.net)}</td></tr>`).join('')
            : `<tr><td colspan="4" class="empty-state">${isHidden ? 'Hesap ayrıntıları gizli.' : 'Bu dönemde hesap hareketi yok.'}</td></tr>`;
    }
}

function updateGoalAccountSelect() {
    const select = document.getElementById('goalAccount');
    if (!select) return;
    const currentValue = select.value;
    const tryAccounts = accounts.filter(account => account.currency === 'TRY');
    select.innerHTML = '<option value="">Hesap bağlama</option>' +
        tryAccounts.map(account => `<option value="${escapeHtml(account.id)}">${escapeHtml(account.name)} (${isHidden ? privacyAmount() : `${(Number(account.balance) || 0).toFixed(2)} ₺`})</option>`).join('');
    if (tryAccounts.some(account => account.id === currentValue)) select.value = currentValue;
}

function updateRecurringTransactionsUI() {
    const list = document.getElementById('recurringTransactionsList');
    if (!list) return;
    const active = recurringTransactions.filter(item => item.active !== false);
    list.innerHTML = active.length ? active.map(item => `<div class="recurring-item">
        <span><strong>${item.type === 'income' ? 'Gelir' : 'Masraf'}</strong> · ${escapeHtml(item.description)} · ${isHidden ? privacyAmount(item.accountCurrency) : `${Number(item.amount || 0).toFixed(2)} ${escapeHtml(item.accountCurrency)}`}</span>
        <small>Sonraki: ${escapeHtml(item.nextDate)}</small>
        <button class="delete-btn" onclick="cancelRecurringTransaction('${item.id}')"><i class="fas fa-stop"></i></button>
    </div>`).join('') : '<p class="empty-state">Aktif tekrarlayan işlem yok.</p>';
}

window.cancelRecurringTransaction = async function(id) {
    if (!currentUser || !confirm('Bu tekrarlayan işlemi durdurmak istiyor musunuz?')) return;
    await db.collection('users').doc(currentUser.uid).collection('recurringTransactions').doc(id).update({ active: false });
    showToast('Tekrarlayan işlem durduruldu.', 'success');
    await loadUserData();
};

function updateProfitLossReport() {
    const body = document.getElementById('profitLossReportBody');
    if (!body) return;
    const currencyLabels = { USD: '💵 Dolar', EUR: '💶 Euro', GRAM_ALTIN: '🪙 Gram Altın', CEYREK_ALTIN: '🪙 Çeyrek Altın' };
    const rows = investmentCurrencies.map(currency => {
        const currencyAccounts = accounts.filter(account => account.currency === currency);
        const metrics = currencyAccounts.reduce((totals, account) => {
            const value = getInvestmentMetrics(account);
            totals.quantity += value.quantity;
            totals.cost += value.cost;
            totals.currentValue += value.currentValue;
            return totals;
        }, { quantity: 0, cost: 0, currentValue: 0 });
        metrics.cost = roundMoney(metrics.cost, 'TRY');
        metrics.currentValue = roundMoney(metrics.currentValue, 'TRY');
        const realized = sumMoney(transactions
            .filter(transaction => (transaction.type === 'expense' || transaction.type === 'sell') && transaction.accountCurrency === currency)
            .map(transaction => Number(transaction.profitLoss || 0)), 'TRY');
        const unrealized = subMoney(metrics.currentValue, metrics.cost, 'TRY');
        const total = addMoney(unrealized, realized, 'TRY');
        if (!currencyAccounts.length && !realized) return '';
        if (isHidden) {
            const masked = '<span class="report-hidden-value">₺••••••</span>';
            return `<tr><td>${currencyLabels[currency]}</td><td>••••</td><td>${masked}</td><td>${masked}</td><td>${masked}</td><td>${masked}</td><td>${masked}</td></tr>`;
        }
        const format = value => `₺${Math.abs(value).toFixed(2)}`;
        const signed = value => `<span class="${value >= 0 ? 'profit-loss-positive' : 'profit-loss-negative'}">${value >= 0 ? '+' : '-'}${format(value)}</span>`;
        return `<tr><td>${currencyLabels[currency]}</td><td>${metrics.quantity.toFixed(4)}</td><td>₺${metrics.cost.toFixed(2)}</td><td>₺${metrics.currentValue.toFixed(2)}</td><td>${signed(unrealized)}</td><td>${signed(realized)}</td><td>${signed(total)}</td></tr>`;
    }).join('');
    body.innerHTML = rows || '<tr><td colspan="7" class="empty-state">Henüz döviz veya altın kâr/zarar verisi yok.</td></tr>';
}

const investmentCurrencies = ['USD', 'EUR', 'GRAM_ALTIN', 'CEYREK_ALTIN'];

function isInvestmentAccount(account) {
    return Boolean(account && investmentCurrencies.includes(account.currency));
}

function getInvestmentMetrics(account) {
    const quantity = Number(account.quantity ?? account.balance ?? 0);
    const buyPrice = getAccountOpeningRate(account);
    const currentPrice = Number(exchangeRates[account.currency] || buyPrice);
    // maliyet/güncel değer TL tutarıdır → kuruş hassasiyetine yuvarlanır; miktar ve birim fiyat ham kalır.
    const cost = roundMoney(quantity * buyPrice, 'TRY');
    const currentValue = roundMoney(quantity * currentPrice, 'TRY');
    return { quantity, buyPrice, currentPrice, cost, currentValue, profitLoss: subMoney(currentValue, cost, 'TRY') };
}

function getAccountValueTL(account) {
    if (isInvestmentAccount(account)) return getInvestmentMetrics(account).currentValue;
    const balance = Number(account.balance || 0);
    if (account.currency === 'TRY') return roundMoney(balance, 'TRY');

    // Net varlık ve hesap dağılımı tüm hesapları TL karşılığıyla toplar.
    const rate = Number(exchangeRates[account.currency] || 0);
    return rate > 0 ? roundMoney(balance * rate, 'TRY') : roundMoney(balance, 'TRY');
}

function getCreditCardMetrics(account) {
    const limit = Math.max(0, Number(account.creditLimit || 0));
    const debt = Math.max(0, Math.abs(Number(account.balance || 0)));
    return {
        limit,
        debt,
        available: Math.max(0, subMoney(limit, debt, 'TRY')),
        minimum: roundMoney(debt * (Number(account.minimumPaymentRate || 20) / 100), 'TRY')
    };
}

const liabilityAccountTypes = ['credit', 'debt'];

function getInstallmentMonthDifference(startDate, targetMonth) {
    const start = new Date(`${startDate}T12:00:00`);
    const target = new Date(`${targetMonth}-01T12:00:00`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(target.getTime())) return null;
    return (target.getFullYear() - start.getFullYear()) * 12 + target.getMonth() - start.getMonth();
}

function getCurrentCreditCardInstallments() {
    return transactions.reduce((items, transaction) => {
        if (transaction.type !== 'expense' || !transaction.isInstallment) return items;
        const account = accounts.find(item => item.id === transaction.accountId);
        if (!account || account.type !== 'credit') return items;
        const count = Math.max(2, Number(transaction.installmentCount || 1));
        const monthDifference = getInstallmentMonthDifference(transaction.date, currentMonth);
        if (monthDifference === null || monthDifference < 0 || monthDifference >= count) return items;
        items.push({
            account,
            transaction,
            number: monthDifference + 1,
            count,
            amount: Number(transaction.installmentAmount || (transaction.installmentTotal || transaction.amount) / count)
        });
        return items;
    }, []);
}

function calendarDateAddMonths(dateString, months) {
    const source = new Date(`${dateString}T12:00:00`);
    if (Number.isNaN(source.getTime())) return '';
    const day = source.getDate();
    const result = new Date(source.getFullYear(), source.getMonth() + months, 1, 12);
    const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
    result.setDate(Math.min(day, lastDay));
    return result.toISOString().split('T')[0];
}

function getCalendarEvents() {
    const [year, month] = currentMonth.split('-').map(Number);
    const monthStart = `${currentMonth}-01`;
    const monthEnd = new Date(year, month, 0, 12).toISOString().split('T')[0];
    const events = [];

    transactions.forEach(transaction => {
        if (transaction.date >= monthStart && transaction.date <= monthEnd) {
            events.push({ date: transaction.date, kind: 'current', type: transaction.type, amount: Number(transaction.amount) || 0,
                title: transaction.description || transaction.category || 'İşlem', detail: transaction.category || 'İşlem' });
        }
    });
    transfers.forEach(transfer => {
        if (transfer.date >= monthStart && transfer.date <= monthEnd) {
            events.push({ date: transfer.date, kind: 'current', type: 'transfer', amount: Number(transfer.amount) || 0,
                title: transfer.description || 'Hesaplar arası transfer', detail: 'Transfer' });
        }
    });
    recurringTransactions.filter(item => item.active !== false).forEach(item => {
        let date = item.nextDate;
        let guard = 0;
        while (date && date <= monthEnd && guard++ < 120) {
            if (date >= monthStart && (!item.endDate || date <= item.endDate)) {
                events.push({ date, kind: 'recurring', type: item.type, amount: Number(item.amount) || 0,
                    title: item.description || item.category || 'Tekrarlayan işlem', detail: 'Tekrarlayan ödeme' });
            }
            date = getNextRecurringDate(date, item.frequency);
        }
    });
    transactions.filter(item => item.type === 'expense' && item.isInstallment).forEach(transaction => {
        const count = Math.max(2, Number(transaction.installmentCount || 1));
        const start = new Date(`${transaction.date}T12:00:00`);
        for (let index = 0; index < count; index++) {
            const date = calendarDateAddMonths(transaction.date, index);
            if (date >= monthStart && date <= monthEnd) {
                events.push({ date, kind: 'installment', type: 'expense',
                    amount: Number(transaction.installmentAmount || (transaction.installmentTotal || transaction.amount) / count) || 0,
                    title: transaction.description || transaction.category || 'Kredi kartı taksiti',
                    detail: `Taksit ${index + 1}/${count}` });
            }
        }
    });
    return events;
}

function updateFinanceCalendar(selectedDate) {
    const calendar = document.getElementById('financeCalendar');
    const detail = document.getElementById('calendarDayItems');
    const selectedTitle = document.getElementById('calendarSelectedDate');
    if (!calendar || !detail || !selectedTitle) return;
    const [year, month] = currentMonth.split('-').map(Number);
    const firstDay = new Date(year, month - 1, 1).getDay();
    const offset = (firstDay + 6) % 7;
    const daysInMonth = new Date(year, month, 0).getDate();
    const events = getCalendarEvents();
    const grouped = events.reduce((result, event) => {
        (result[event.date] ||= []).push(event);
        return result;
    }, {});
    const weekdays = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
    let html = weekdays.map(day => `<div class="calendar-weekday" role="columnheader">${day}</div>`).join('');
    for (let index = 0; index < offset; index++) html += '<div class="calendar-cell is-empty" aria-hidden="true"></div>';
    for (let day = 1; day <= daysInMonth; day++) {
        const date = `${currentMonth}-${String(day).padStart(2, '0')}`;
        const dayEvents = grouped[date] || [];
        const classes = [...new Set(dayEvents.map(event => event.kind))].join(' ');
        html += `<button type="button" class="calendar-cell ${classes} ${date === selectedDate ? 'selected' : ''}" data-calendar-date="${date}" role="gridcell" aria-label="${escapeHtml(date)} günü, ${dayEvents.length} kayıt">
            <strong>${day}</strong><span class="calendar-event-count">${dayEvents.length ? `${dayEvents.length} kayıt` : ''}</span>
            <span class="calendar-event-dots">${dayEvents.slice(0, 4).map(event => `<i class="calendar-dot ${event.kind}" title="${escapeHtml(event.detail)}"></i>`).join('')}</span>
        </button>`;
    }
    calendar.innerHTML = html;
    const today = new Date().toISOString().split('T')[0];
    if (!selectedDate || !selectedDate.startsWith(currentMonth)) selectedDate = today.startsWith(currentMonth) ? today : `${currentMonth}-01`;
    calendar.querySelectorAll('[data-calendar-date]').forEach(button => {
        button.classList.toggle('selected', button.dataset.calendarDate === selectedDate);
        button.addEventListener('click', () => updateFinanceCalendar(button.dataset.calendarDate));
    });
    selectedTitle.textContent = new Date(`${selectedDate}T12:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
    const selectedEvents = grouped[selectedDate] || [];
    detail.innerHTML = selectedEvents.length ? selectedEvents.map(event => {
        const sign = event.type === 'income' ? '+' : event.type === 'expense' ? '-' : '↔';
        const amount = isHidden ? '₺••••••' : `${sign}₺${event.amount.toFixed(2)}`;
        return `<div class="calendar-detail-item ${escapeHtml(event.kind)}"><i class="calendar-dot ${escapeHtml(event.kind)}"></i><span><strong>${escapeHtml(event.title)}</strong><small>${escapeHtml(event.detail)}</small></span><b>${amount}</b></div>`;
    }).join('') : '<p class="empty-state">Bu güne ait kayıt bulunmuyor.</p>';
}

function showInstallmentSummary() {
    const modal = document.getElementById('installmentSummaryModal');
    const list = document.getElementById('installmentSummaryList');
    if (!modal || !list) return;
    if (isHidden) {
        showToast('Taksit ayrıntılarını görmek için önce gizlilik modunu kapatın.', 'error');
        return;
    }
    const installments = getCurrentCreditCardInstallments();
    const grouped = installments.reduce((groups, item) => {
        if (!groups[item.account.id]) groups[item.account.id] = { account: item.account, items: [] };
        groups[item.account.id].items.push(item);
        return groups;
    }, {});
    list.innerHTML = Object.values(grouped).length
        ? Object.values(grouped).map(group => {
            const total = group.items.reduce((sum, item) => sum + item.amount, 0);
            return `<section class="installment-summary-account">
                <div class="installment-summary-account-header"><strong>💳 ${escapeHtml(group.account.name)}</strong><strong>₺${total.toFixed(2)}</strong></div>
                ${group.items.map(item => `<div class="installment-summary-item"><span>${escapeHtml(item.transaction.description || item.transaction.category)} · ${item.number}/${item.count}</span><strong>₺${item.amount.toFixed(2)}</strong></div>`).join('')}
            </section>`;
        }).join('')
        : '<p class="empty-state">Bu ay kredi kartlarına ait gelecek taksit bulunmuyor.</p>';
    modal.style.display = 'flex';
}

function getNetWorthSummary() {
    const summary = accounts.reduce((totals, account) => {
        const value = getAccountValueTL(account);
        if (liabilityAccountTypes.includes(account.type)) {
            // Eski kredi kartı kayıtları borcu negatif saklar; pozitif girilmiş
            // yeni kayıtları da net varlıktan borç olarak düşür.
            totals.liabilities += Math.abs(value);
        } else {
            totals.assets += value;
        }
        return totals;
    }, { assets: 0, liabilities: 0 });
    summary.assets = roundMoney(summary.assets, 'TRY');
    summary.liabilities = roundMoney(summary.liabilities, 'TRY');
    return summary;
}

function updateEditAccountFields() {
    const currency = document.getElementById('editAccountCurrency').value;
    const isInvestment = investmentCurrencies.includes(currency);
    const typeSelect = document.getElementById('editAccountType');
    const balanceGroup = document.getElementById('editAccountBalanceGroup');
    const quantityInput = document.getElementById('editAccountQuantity');
    const buyPriceInput = document.getElementById('editAccountBuyPrice');
    const creditDetails = document.getElementById('editCreditCardDetails');
    const isCredit = document.getElementById('editAccountType').value === 'credit';

    document.getElementById('editInvestmentDetails').style.display = isInvestment ? 'block' : 'none';
    balanceGroup.style.display = isInvestment ? 'none' : 'block';
    if (creditDetails) {
        creditDetails.hidden = !isCredit;
        creditDetails.querySelectorAll('input').forEach(input => { input.required = isCredit; });
    }
    quantityInput.required = isInvestment;
    buyPriceInput.required = isInvestment;
    typeSelect.disabled = isInvestment;
    if (isInvestment) typeSelect.value = 'investment';
    else if (typeSelect.value === 'investment') typeSelect.value = 'bank';
}



/**
 * Eski Parnex Firebase projesindeki verileri mevcut projeye güvenli şekilde kopyalar.
 * Eski proje: bizzness-in-muhasebesi
 * Yeni proje: parnex-97d1b
 *
 * Eski hesabın e-posta/parolası gerekir. Eski veriler silinmez.
 */
window.migrateLegacyFirebaseData = async function migrateLegacyFirebaseData() {
    if (!currentUser) {
        showToast('Önce giriş yapmalısınız.', 'error');
        return;
    }

    const email = prompt('Eski Parnex hesabınızın e-posta adresi:', currentUser.email || '');
    if (!email) return;

    const password = prompt('Eski Parnex hesabınızın şifresi:');
    if (!password) return;

    const oldConfig = {
        apiKey: 'AIzaSyCmBhsXLkFjQnTdNYXH2IEOAUxAllKOXyA',
        authDomain: 'bizzness-in-muhasebesi.firebaseapp.com',
        projectId: 'bizzness-in-muhasebesi',
        storageBucket: 'bizzness-in-muhasebesi.firebasestorage.app',
        messagingSenderId: '140794309361',
        appId: '1:140794309361:web:bd6fa42aa10f0e971e9750',
        measurementId: 'G-E5XMM1PBVC'
    };

    let legacyApp;
    try {
        legacyApp = firebase.app('legacyMigration');
    } catch (_) {
        legacyApp = firebase.initializeApp(oldConfig, 'legacyMigration');
    }

    const legacyAuth = legacyApp.auth();
    const legacyDb = legacyApp.firestore();

    try {
        showToast('Eski Firebase hesabına bağlanılıyor...', 'info');
        const credential = await legacyAuth.signInWithEmailAndPassword(email.trim(), password);
        const legacyUid = credential.user.uid;
        const legacyUserRef = legacyDb.collection('users').doc(legacyUid);
        const legacyUserSnap = await legacyUserRef.get();

        if (!legacyUserSnap.exists) {
            throw new Error('Eski Firebase hesabında kullanıcı verisi bulunamadı.');
        }

        const collections = [
            'accounts',
            'transactions',
            'transfers',
            'recurringTransactions',
            'goals',
            'budgets'
        ];

        let total = 0;
        const copied = {};
        const skippedExisting = {};

        for (const collectionName of collections) {
            const snapshot = await legacyUserRef.collection(collectionName).get();

            // Aynı ID'li mevcut hedef belgeleri ASLA ezme: yeniden çalıştırmada
            // ve kullanıcının mevcut kayıtlarında veri korunur (salt-okunur atlama).
            const targetRef = db.collection('users').doc(currentUser.uid).collection(collectionName);
            const existingSnap = await targetRef.get();
            const existingIds = new Set(existingSnap.docs.map(d => d.id));

            let count = 0;
            let skipped = 0;

            // Firestore batch limiti nedeniyle 450'lik parçalar halinde yaz.
            let batch = db.batch();
            let batchCount = 0;

            for (const document of snapshot.docs) {
                if (existingIds.has(document.id)) {
                    skipped++;
                    continue;
                }
                const target = targetRef.doc(document.id);
                batch.set(target, document.data(), { merge: true });
                batchCount++;
                count++;
                total++;

                if (batchCount >= 450) {
                    await batch.commit();
                    batch = db.batch();
                    batchCount = 0;
                }
            }

            if (batchCount > 0) await batch.commit();
            copied[collectionName] = count;
            skippedExisting[collectionName] = skipped;
        }

        // Eski kullanıcı ayarlarından yalnızca uygulamanın güvenli/işlevsel alanlarını taşı;
        // hedefte zaten değer olan alanlar boşluk doldurma ile doldurulur, ezilmez.
        const oldSettings = legacyUserSnap.data() || {};
        const targetUserSnap = await db.collection('users').doc(currentUser.uid).get();
        const targetSettings = targetUserSnap && targetUserSnap.exists ? (targetUserSnap.data() || {}) : {};
        const settingsToCopy = {};
        for (const key of ['currency', 'currentMonth', 'themeColor', 'privacyModeEnabled', 'timeZone']) {
            if (oldSettings[key] !== undefined && targetSettings[key] === undefined) settingsToCopy[key] = oldSettings[key];
        }
        if (Object.keys(settingsToCopy).length) {
            await db.collection('users').doc(currentUser.uid).set(settingsToCopy, { merge: true });
        }

        await legacyAuth.signOut();
        await loadUserData();

        const summary = Object.entries(copied)
            .filter(([, count]) => count > 0)
            .map(([name, count]) => name + ': ' + count)
            .join(', ');
        const skippedTotal = Object.values(skippedExisting).reduce((sum, count) => sum + count, 0);

        showToast(
            total
                ? 'Eski veriler geri aktarıldı: ' + summary + (skippedTotal ? ' (' + skippedTotal + ' mevcut kayıt korundu)' : '')
                : 'Eski hesapta aktarılacak işlem/veri bulunamadı.',
            total ? 'success' : 'info'
        );
    } catch (error) {
        try { await legacyAuth.signOut(); } catch (_) {}
        console.error('Eski Firebase veri aktarımı başarısız:', error);
        showToast('Eski veriler aktarılmadı: ' + (error.message || error), 'error');
    }
};
