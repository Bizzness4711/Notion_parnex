// Widget Sync Module
// Firestore'daki hesapları ve son işlemleri özetleyip Android widget'ına aktarır.
//
// Varyantlar:
// - 2x2: "Hızlı İşleme" + hesap bakiyesi + % ilerleme
// - 4x2: "Günlük Özet" + kalan bütçe + % ilerleme
// - 4x4: "Son İşlemler" + son üç işlem + kasa durumu
//
// Not: ES import yok — sayfa uzak URL'den yükleniyor (js/quickadd.js ile aynı
// sebep). Global `accounts`, `transactions`, `currentUser` ve `db` nesnelerini
// kullanır. Native köprü: QuickAdd.updateWidgetData → QuickAddStore → widget.

(function () {
    'use strict';

    const DAILY_BUDGET = 4000;
    const TX_COUNT = 3;

    function isNative() {
        try {
            return Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
        } catch (e) {
            return false;
        }
    }

    function nativePlugin() {
        if (!isNative()) return null;
        try {
            const plugins = window.Capacitor && window.Capacitor.Plugins;
            return (plugins && plugins.QuickAdd) || null;
        } catch (e) {
            return null;
        }
    }

    function accountCurrency(account) {
        return (account && account.currency) || 'TRY';
    }

    function formatValue(value, currency) {
        if (typeof formatMoney === 'function') return formatMoney(value, currency);
        return String(value);
    }

    function amountOf(tx) {
        if (typeof parseAmount === 'function') {
            const currency = (tx && tx.accountCurrency) || 'TRY';
            const parsed = parseAmount(tx && tx.amount, { allowNegative: false, currency });
            if (parsed !== null) return parsed;
        }
        const numeric = Number(tx && tx.amount);
        return Number.isFinite(numeric) ? numeric : 0;
    }

    function timeOf(tx) {
        const raw = tx && (tx.createdAt || tx.date);
        if (!raw) return 0;
        if (typeof raw.toDate === 'function') {
            try {
                const date = raw.toDate();
                return date instanceof Date ? date.getTime() : 0;
            } catch (e) {
                return 0;
            }
        }
        if (raw instanceof Date) return raw.getTime();
        const parsed = Date.parse(raw);
        return Number.isFinite(parsed) ? parsed : 0;
    }

    function kindOf(tx) {
        const type = String((tx && tx.type) || '').toLowerCase();
        return type === 'income' ? 'income' : 'expense';
    }

    async function updateWidgetData() {
        const plugin = nativePlugin();
        if (!plugin || typeof plugin.updateWidgetData !== 'function') return false;
        if (typeof currentUser === 'undefined' || !currentUser) return false;

        try {
            const accountList = (typeof accounts !== 'undefined' && Array.isArray(accounts)) ? accounts : [];
            const account = accountList.find(item => item && item.id) || null;
            const currency = accountCurrency(account);

            const list = (typeof transactions !== 'undefined' && Array.isArray(transactions))
                ? transactions.slice()
                : [];
            list.sort((a, b) => timeOf(b) - timeOf(a));

            const startOfDay = new Date();
            startOfDay.setHours(0, 0, 0, 0);
            let dailySpent = 0;
            for (const tx of list) {
                if (kindOf(tx) !== 'expense') continue;
                if (timeOf(tx) < startOfDay.getTime()) continue;
                dailySpent += amountOf(tx);
            }

            const balance = account
                ? Number(account.balance || 0)
                : list.reduce((sum, tx) => sum + (kindOf(tx) === 'income' ? amountOf(tx) : -amountOf(tx)), 0);
            const remaining = Math.max(0, DAILY_BUDGET - dailySpent);
            const percentage = Math.max(0, Math.round((dailySpent / DAILY_BUDGET) * 100));

            const txTitles = [];
            const txAmounts = [];
            const txKinds = [];
            for (let i = 0; i < TX_COUNT; i++) {
                const tx = list[i];
                if (!tx) {
                    txTitles.push('');
                    txAmounts.push('');
                    txKinds.push('');
                    continue;
                }
                const kind = kindOf(tx);
                const title = (tx.description && tx.description !== 'Açıklama yok')
                    ? tx.description
                    : (tx.category || 'İşlem');
                txTitles.push(title);
                txAmounts.push((kind === 'income' ? '+' : '-') + formatValue(amountOf(tx), currency));
                txKinds.push(kind);
            }

            await plugin.updateWidgetData({
                balance: formatValue(balance, currency),
                remainingBudget: formatValue(remaining, currency),
                percentage: percentage + '%',
                cashStatus: formatValue(balance, currency),
                txTitles: txTitles,
                txAmounts: txAmounts,
                txKinds: txKinds
            });
            return true;
        } catch (error) {
            console.warn('Widget verisi güncellenemedi:', error);
            return false;
        }
    }

    window.parnexUpdateWidgetData = updateWidgetData;

    function schedule() {
        if (!isNative()) return;
        // Auth + hesap/işlem yüklemesi bitmeden önce denememek için kısa gecikme.
        setTimeout(updateWidgetData, 2500);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') updateWidgetData();
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', schedule);
    } else {
        schedule();
    }
})();
