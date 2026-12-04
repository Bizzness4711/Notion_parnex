// Widget Sync Module
// Calculates widget summary from Firestore/local data and updates the Android widget
//
// Supported widget variants:
// - 2x2: "Hızlı İşleme" + bakiye + % ilerleme
// - 4x2: "GÜNLÜK ÖZET" + "Kalan: ₺X,XX" + % ilerleme  
// - 4x4: "SON İŞLEMLER" + transaction list + kasa durumu

// Uses global Firebase references (same pattern as main.js)
// Global: db, firebase.firestore.FieldValue, currentUser, accounts, transactions

/**
 * Widget data structure for all variants
 */
export interface WidgetData {
  // Quick-add current balance
  balance: string;
  // Daily remaining budget
  remainingBudget: string;
  // Progress percentage
  percentage: string;
  // Cash status
  cashStatus: string;
  // Recent transactions (4x4 variant)
  recentTransactions: any[];
  // Variant type
  variant: "2x2" | "4x2" | "4x4";
  // Last updated timestamp
  lastUpdated: number;
}

/**
 * Updates the Android widget with calculated data
 * 
 * Sends widget data via the QuickAdd plugin mechanism,
 * which updates SharedPreferences and triggers the widget refresh.
 */
export async function updateWidget(variant: "2x2" | "4x2" | "4x4" = "2x2"): Promise<boolean> {
  try {
    // Get today's date for calculations
    const now = new Date();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    // Use global Firestore (same as main.js)
    const collectionRef = db.collection("transactions");
    const q = db.query(collectionRef, db.orderBy("timestamp", "desc"), db.limit(50));
    const snapshot = await getDocs(q);
    
    const transactions: any[] = [];
    let totalSpent = 0;
    let totalIncome = 0;
    
    snapshot.forEach((doc) => {
      const data = doc.data();
      const tx: any = {
        id: doc.id,
        type: data.type || "expense",
        title: data.title || "Bilinmeyen işlem",
        amount: data.amount || "0",
        category: data.category || "genel",
        timestamp: data.timestamp || now
      };
      transactions.push(tx);
      
      const amountVal = parseFloat(data.amount || "0");
      if (data.type === "income" || data.type === "Income") {
        totalIncome += amountVal;
      } else {
        totalSpent += amountVal;
      }
    });
    
    // Calculate daily spent (today only)
    const dailySpent = transactions
      .filter((t: any) => new Date(t.timestamp) >= today)
      .reduce((sum: number, tx: any) => sum + parseFloat(tx.amount || 0), 0);
    
    // Daily budget (default 4000₺, configurable via settings)
    const DAILY_BUDGET = 4000;
    const remaining = DAILY_BUDGET - dailySpent;
    const percentage = Math.round((dailySpent / DAILY_BUDGET) * 100);
    
    // Format currency (Turkish format)
    const formatCurrency = (amount: number): string => {
      return "₺" + amount.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    };
    
    // Cash status based on remaining budget
    let cashStatus: string;
    if (remaining > 1000) {
      cashStatus = "Kasa: Açık";
    } else if (remaining > 0) {
      cashStatus = "Kasa: Dikkatli";
    } else {
      cashStatus = "Kasa: Sıfır";
    }
    
    // Recent transactions (last 3 for 4x4 variant)
    const recent = variant === "4x4" 
      ? transactions.slice(0, 3) 
      : [];
    
    const widgetData: WidgetData = {
      balance: formatCurrency(totalIncome),
      remainingBudget: formatCurrency(remaining),
      percentage: percentage + "%",
      cashStatus: cashStatus,
      recentTransactions: recent,
      variant: variant,
      lastUpdated: now.getTime()
    };
    
    // Send widget data via QuickAdd plugin
    // The plugin writes to SharedPreferences which triggers widget refresh
    const plugin = (window as any).getPlugin("QuickAddPlugin");
    
    if (plugin) {
      const options: any = {
        variant: variant,
        balance: widgetData.balance,
        remainingBudget: widgetData.remainingBudget,
        percentage: widgetData.percentage,
        cashStatus: widgetData.cashStatus,
        lastUpdated: widgetData.lastUpdated,
        fromWidget: true
      };
      
      // Add recent transactions for 4x4 variant
      if (variant === "4x4" && widgetData.recentTransactions.length > 0) {
        options.recentTransactions = widgetData.recentTransactions;
      }
      
      await plugin.execute("updateWidgetData", options, null);
      return true;
    }
    
    // Fallback: if no plugin, log the data and try alternative approach
    console.log("Widget data calculated, but no QuickAddPlugin found:", widgetData);
    
    // Alternative: try to write directly to SharedPreferences via Firebase
    // This is a fallback approach
    try {
      if (currentUser) {
        const widgetRef = db.collection("users").doc(currentUser.uid).collection("widgetData");
        await widgetRef.doc(variant).set({
          ...widgetData,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      }
    } catch (e) {
      console.error("Fallback widget update failed:", e);
    }
    
    return false;
    
  } catch (error) {
    console.error("Widget sync error:", error);
    return false;
  }
}

/**
 * Manual widget trigger - called from UI or timer
 * Updates the widget with current data
 */
export function manualTrigger(): void {
  // Can be called from button click or timer
  // In a real implementation, this would call updateWidget()
  console.log("Manual widget trigger requested");
}

/**
 * Initialize widget sync on module load
 * Auto-update widget on page load (for admin/dashboards)
 */
(async () => {
  // Auto-update widget on page load (for admin/dashboards)
  // In production, this would be triggered by a service worker or cron
  // console.log("Widget sync module loaded");
})();