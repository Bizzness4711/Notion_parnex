package com.bizzness4711.parnex;

import android.content.Context;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Random;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Bildirim eylemini Firestore REST API ile yazar.
 *
 * Web tarafındaki (js/main.js) kaydetme akışının native karşılığı:
 *  1) refresh_token ile Firebase ID token al
 *  2) varsayılan hesabı oku (balance + updateTime)
 *  3) yetersiz bakiye / yatırım hesabı kontrolü
 *  4) işlem dokümanı oluştur + bakiyeyi currentDocument.updateTime ön koşuluyla güncelle
 *  5) ön koşul çakışırsa (bakiye bu arada değişti) başa dön, en fazla 3 deneme
 *
 * Uygulama süreci açık olmak zorunda değil; yalnızca ağ erişimi yeterli.
 */
final class QuickAddWriter {

    static final class Result {
        final boolean ok;
        final String title;
        final String body;

        Result(boolean ok, String title, String body) {
            this.ok = ok;
            this.title = title;
            this.body = body;
        }
    }

    private static final class Account {
        String name = "Hesap";
        String currency = "TRY";
        String type = "";
        double balance;
        String updateTime;
    }

    private static final class CommitOutcome {
        boolean written;
        boolean retry;
        String message = "Kaydedilemedi.";
    }

    private static final String FIRESTORE = "https://firestore.googleapis.com/v1";
    private static final String TOKEN_ENDPOINT = "https://securetoken.googleapis.com/v1/token";
    private static final String DEFAULT_CATEGORY = "📋 Diğer";
    private static final String INVESTMENT_CURRENCIES = ",USD,EUR,GRAM_ALTIN,CEYREK_ALTIN,YARIM_ALTIN,TAM_ALTIN,";
    private static final String ID_ALPHABET = "-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz";
    private static final int MAX_ATTEMPTS = 3;
    private static final int TIMEOUT_MS = 15000;
    private static final double MONEY_MAX = 1e12;
    // Token ucu form, Firestore commit JSON ister. Yanlış tip tüm gövdeyi
    // form anahtarına çevirir: "Unknown name {\"writes\":..." hatası (400).
    private static final String FORM_CONTENT_TYPE = "application/x-www-form-urlencoded; charset=utf-8";
    private static final String JSON_CONTENT_TYPE = "application/json; charset=utf-8";

    private QuickAddWriter() {
    }

    static Result write(Context context, boolean income, String rawAmount) {
        QuickAddStore.Session session = QuickAddStore.load(context);
        if (session == null) {
            return new Result(false, "Oturum yok", "Hızlı ekleme için Parnex'i bir kez açın.");
        }
        if (session.defaultAccountId == null || session.defaultAccountId.trim().isEmpty()) {
            return new Result(false, "Hesap seçilmedi", "Uygulamada bir hesap oluşturup tekrar deneyin.");
        }

        Double amount = parseAmount(rawAmount);
        if (amount == null || amount <= 0) {
            String typed = rawAmount == null ? "" : rawAmount.trim();
            return new Result(false, "Geçersiz tutar", "'" + typed + "' okunamadı. Örn: 45,50");
        }

        try {
            String idToken = refreshToken(session);
            for (int attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
                Account account = fetchAccount(session, idToken);
                if (account == null) {
                    return new Result(false, "Hesap bulunamadı",
                            "Varsayılan hesap silinmiş olabilir; uygulamayı açıp tekrar deneyin.");
                }
                String problem = validate(account, income, amount);
                if (problem != null) {
                    return new Result(false, "Başarısız", problem);
                }
                CommitOutcome outcome = commit(session, idToken, account, income, amount);
                if (outcome.retry) continue;
                if (!outcome.written) {
                    return new Result(false, "Başarısız", outcome.message);
                }
                String verb = income ? "Gelir" : "Masraf";
                return new Result(true, verb + " eklendi",
                        formatAmount(amount, account.currency) + " — " + account.name);
            }
            return new Result(false, "Başarısız", "Bakiye çok hızlı değişiyor, biraz sonra tekrar deneyin.");
        } catch (Exception e) {
            return new Result(false, "Başarısız", describe(e));
        }
    }

    // --- doğrulama ---

    private static String validate(Account account, boolean income, double amount) {
        if (isInvestment(account.currency)) {
            return "Döviz/altın hesabına hızlı ekleme yapılamaz; işlemi uygulamadan ekleyin.";
        }
        if (!income && !isCredit(account) && account.balance < amount) {
            return "Yetersiz bakiye: " + account.name + " hesabında "
                    + formatAmount(account.balance, account.currency) + " var.";
        }
        return null;
    }

    private static boolean isInvestment(String currency) {
        return currency != null && INVESTMENT_CURRENCIES.contains("," + currency + ",");
    }

    private static boolean isCredit(Account account) {
        return "credit".equals(account.type)
                || (account.name != null && account.name.toLowerCase(Locale.ROOT).contains("kredi"));
    }

    // --- Firestore REST ---

    private static String refreshToken(QuickAddStore.Session session) throws Exception {
        String body = "grant_type=refresh_token&refresh_token="
                + URLEncoder.encode(session.refreshToken, "UTF-8");
        HttpURLConnection connection = open(
                TOKEN_ENDPOINT + "?key=" + URLEncoder.encode(session.apiKey, "UTF-8"),
                "POST", null, body, FORM_CONTENT_TYPE);
        int code;
        String text;
        try {
            code = connection.getResponseCode();
            text = read(connection, code);
        } finally {
            connection.disconnect();
        }
        if (code < 200 || code >= 300) {
            throw new Exception("Oturum yenilenemedi (" + code + "); Parnex'i açıp tekrar deneyin.");
        }
        String idToken = new JSONObject(text).optString("id_token", null);
        if (idToken == null || idToken.trim().isEmpty()) {
            throw new Exception("Oturum yenilenemedi; Parnex'i açıp tekrar deneyin.");
        }
        return idToken;
    }

    private static Account fetchAccount(QuickAddStore.Session session, String idToken) throws Exception {
        HttpURLConnection connection = open(
                userPath(session) + "/accounts/" + segment(session.defaultAccountId),
                "GET", idToken, null, null);
        int code;
        String text;
        try {
            code = connection.getResponseCode();
            text = read(connection, code);
        } finally {
            connection.disconnect();
        }
        if (code == 404) return null;
        if (code < 200 || code >= 300) throw new Exception(httpError(code, text));

        JSONObject document = new JSONObject(text);
        JSONObject fields = document.optJSONObject("fields");
        if (fields == null) return null;

        Account account = new Account();
        account.name = stringField(fields, "name", "Hesap");
        account.currency = stringField(fields, "currency", "TRY");
        account.type = stringField(fields, "type", "");
        account.balance = numberField(fields, "balance");
        account.updateTime = document.optString("updateTime", null);
        if (account.updateTime == null || account.updateTime.isEmpty()) {
            throw new Exception("Hesap sürümü alınamadı; tekrar deneyin.");
        }
        return account;
    }

    private static CommitOutcome commit(QuickAddStore.Session session, String idToken,
                                        Account account, boolean income, double amount) throws Exception {
        String currency = account.currency;
        double rounded = roundMoney(amount, currency);
        double newBalance = income
                ? addMoney(account.balance, rounded, currency)
                : subMoney(account.balance, rounded, currency);

        String accountPath = userPath(session) + "/accounts/" + segment(session.defaultAccountId);
        String transactionPath = userPath(session) + "/transactions/" + newDocumentId();

        JSONObject accountFields = new JSONObject();
        accountFields.put("balance", number(newBalance));

        JSONObject accountUpdate = new JSONObject();
        accountUpdate.put("name", accountPath);
        accountUpdate.put("fields", accountFields);
        // updateMask yoksa update tüm dokümanı siler; yalnızca balance yamalanır.
        JSONObject accountMask = new JSONObject();
        accountMask.put("fieldPaths", new JSONArray().put("balance"));
        JSONObject accountWrite = new JSONObject();
        accountWrite.put("update", accountUpdate);
        accountWrite.put("updateMask", accountMask);
        // Aynı anda iki işlem bakiyeyi kaybetmesin: sürüm değiştiyse commit düşer ve yeniden denenir.
        accountWrite.put("currentDocument", new JSONObject().put("updateTime", account.updateTime));

        JSONObject transactionUpdate = new JSONObject();
        transactionUpdate.put("name", transactionPath);
        transactionUpdate.put("fields",
                transactionFields(session, account, income, rounded, currency));
        JSONObject transactionWrite = new JSONObject();
        transactionWrite.put("update", transactionUpdate);
        transactionWrite.put("currentDocument", new JSONObject().put("exists", false));

        JSONObject body = new JSONObject();
        body.put("writes", new JSONArray().put(accountWrite).put(transactionWrite));

        HttpURLConnection connection = open(
                FIRESTORE + "/projects/" + segment(session.projectId) + "/databases/(default)/documents:commit",
                "POST", idToken, body.toString(), JSON_CONTENT_TYPE);
        int code;
        String text;
        try {
            code = connection.getResponseCode();
            text = read(connection, code);
        } finally {
            connection.disconnect();
        }

        CommitOutcome outcome = new CommitOutcome();
        if (code >= 200 && code < 300) {
            outcome.written = true;
            return outcome;
        }
        if (isPreconditionFailure(code, text)) {
            outcome.retry = true;
            return outcome;
        }
        outcome.message = httpError(code, text);
        return outcome;
    }

    private static JSONObject transactionFields(QuickAddStore.Session session, Account account,
                                                boolean income, double rounded,
                                                String currency) throws Exception {
        JSONObject fields = new JSONObject();
        fields.put("type", string(income ? "income" : "expense"));
        fields.put("amount", number(rounded));
        fields.put("category", string(DEFAULT_CATEGORY));
        fields.put("description", string(income ? "Hızlı gelir" : "Hızlı masraf"));
        fields.put("date", string(today()));
        fields.put("accountId", string(session.defaultAccountId));
        fields.put("accountName", string(account.name));
        fields.put("accountCurrency", string(currency));
        fields.put("accountOpeningRate", number(0));
        fields.put("accountOpeningRateDate", nullValue());
        fields.put("purchaseRate", number(0));
        fields.put("transactionRate", number(0));
        fields.put("transactionRateDate", string(nowIso()));
        fields.put("profitLoss", number(0));
        fields.put("isInstallment", bool(false));
        fields.put("installmentCount", integer(1));
        fields.put("installmentInterestRate", number(0));
        fields.put("installmentInterestAmount", number(0));
        fields.put("installmentTotal", number(rounded));
        fields.put("installmentAmount", number(rounded));
        fields.put("createdAt", timestamp(nowIso()));
        fields.put("userId", string(session.uid));
        fields.put("isRecurringSource", bool(false));
        return fields;
    }

    private static String userPath(QuickAddStore.Session session) {
        return FIRESTORE + "/projects/" + segment(session.projectId)
                + "/databases/(default)/documents/users/" + segment(session.uid);
    }

    // --- HTTP yardımcıları ---

    private static HttpURLConnection open(String url, String method, String bearer, String body,
                                          String contentType) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(TIMEOUT_MS);
        connection.setReadTimeout(TIMEOUT_MS);
        connection.setRequestMethod(method);
        if (bearer != null) {
            connection.setRequestProperty("Authorization", "Bearer " + bearer);
        }
        if (body != null) {
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", contentType);
            byte[] payload = body.getBytes(StandardCharsets.UTF_8);
            OutputStream out = connection.getOutputStream();
            try {
                out.write(payload);
            } finally {
                out.close();
            }
        }
        return connection;
    }

    private static String read(HttpURLConnection connection, int code) throws Exception {
        InputStream stream = code >= 400 ? connection.getErrorStream() : connection.getInputStream();
        if (stream == null) return "";
        StringBuilder text = new StringBuilder();
        BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8));
        try {
            String line;
            while ((line = reader.readLine()) != null) text.append(line);
        } finally {
            reader.close();
        }
        return text.toString();
    }

    private static String httpError(int code, String body) {
        String detail = "";
        try {
            JSONObject error = new JSONObject(body).optJSONObject("error");
            if (error != null) detail = error.optString("message", "");
        } catch (Exception ignored) {
            // gövde JSON değil
        }
        if (detail.isEmpty()) return "Sunucu hatası (" + code + ").";
        if (detail.length() > 160) detail = detail.substring(0, 160);
        return "Sunucu hatası (" + code + "): " + detail;
    }

    private static boolean isPreconditionFailure(int code, String body) {
        if (code != 409 && code != 412) return false;
        try {
            JSONObject error = new JSONObject(body).optJSONObject("error");
            if (error == null) return true;
            String status = error.optString("status", "");
            return status.isEmpty() || status.contains("PRECONDITION") || status.contains("CONFLICT");
        } catch (Exception e) {
            return true;
        }
    }

    // --- JSON alan yardımcıları ---

    private static JSONObject string(String value) throws Exception {
        return new JSONObject().put("stringValue", value == null ? "" : value);
    }

    private static JSONObject number(double value) throws Exception {
        if (!Double.isFinite(value)) value = 0;
        return new JSONObject().put("doubleValue", value);
    }

    private static JSONObject integer(long value) throws Exception {
        return new JSONObject().put("integerValue", String.valueOf(value));
    }

    private static JSONObject bool(boolean value) throws Exception {
        return new JSONObject().put("booleanValue", value);
    }

    private static JSONObject nullValue() throws Exception {
        return new JSONObject().put("nullValue", JSONObject.NULL);
    }

    private static JSONObject timestamp(String iso) throws Exception {
        return new JSONObject().put("timestampValue", iso);
    }

    private static String stringField(JSONObject fields, String name, String fallback) {
        JSONObject field = fields.optJSONObject(name);
        if (field == null) return fallback;
        String value = field.optString("stringValue", null);
        return value == null || value.isEmpty() ? fallback : value;
    }

    private static double numberField(JSONObject fields, String name) {
        JSONObject field = fields.optJSONObject(name);
        if (field == null) return 0;
        if (field.has("doubleValue")) return field.optDouble("doubleValue", 0);
        if (field.has("integerValue")) {
            try {
                return Double.parseDouble(field.optString("integerValue", "0"));
            } catch (NumberFormatException e) {
                return 0;
            }
        }
        return 0;
    }

    // --- para hesabı (js/utils.js ile aynı kural) ---

    static Double parseAmount(String raw) {
        if (raw == null) return null;
        String text = raw.replaceAll("\\s", "").replace("₺", "").replace("$", "").replace("€", "");
        if (text.isEmpty()) return null;

        int commas = count(text, ',');
        int dots = count(text, '.');
        if (commas > 0 && dots > 0) {
            boolean commaIsDecimal = text.lastIndexOf(',') > text.lastIndexOf('.');
            String decimalSep = commaIsDecimal ? "," : ".";
            String groupingSep = commaIsDecimal ? "." : ",";
            text = text.replace(groupingSep, "").replace(decimalSep, ".");
        } else if (commas > 1) {
            text = text.replace(",", "");
        } else if (commas == 1) {
            text = text.replace(",", ".");
        } else if (dots > 1) {
            text = text.replace(".", "");
        }

        double value;
        try {
            value = Double.parseDouble(text);
        } catch (NumberFormatException e) {
            return null;
        }
        if (!Double.isFinite(value) || Math.abs(value) > MONEY_MAX || value <= 0) return null;
        return value;
    }

    private static int count(String text, char character) {
        int total = 0;
        for (int i = 0; i < text.length(); i++) {
            if (text.charAt(i) == character) total++;
        }
        return total;
    }

    private static int currencyDecimals(String currency) {
        if ("GRAM_ALTIN".equals(currency) || "CEYREK_ALTIN".equals(currency)
                || "YARIM_ALTIN".equals(currency) || "TAM_ALTIN".equals(currency)) {
            return 4;
        }
        return 2;
    }

    private static double roundToDecimals(double value, int decimals) {
        if (!Double.isFinite(value)) return 0;
        double scale = Math.pow(10, decimals);
        double sign = value < 0 ? -1 : 1;
        return Math.round(Math.abs(value) * scale + 1e-9) * sign / scale;
    }

    private static double roundMoney(double value, String currency) {
        return roundToDecimals(value, currencyDecimals(currency));
    }

    private static long toMinor(double value, String currency) {
        if (!Double.isFinite(value)) return 0;
        double scale = Math.pow(10, currencyDecimals(currency));
        long units = Math.round(Math.abs(value) * scale + 1e-9);
        return value < 0 ? -units : units;
    }

    private static double fromMinor(long minor, String currency) {
        return minor / Math.pow(10, currencyDecimals(currency));
    }

    private static double addMoney(double a, double b, String currency) {
        return fromMinor(toMinor(a, currency) + toMinor(b, currency), currency);
    }

    private static double subMoney(double a, double b, String currency) {
        return fromMinor(toMinor(a, currency) - toMinor(b, currency), currency);
    }

    private static String formatAmount(double value, String currency) {
        String symbol;
        if ("TRY".equals(currency)) symbol = "₺";
        else if ("USD".equals(currency)) symbol = "$";
        else if ("EUR".equals(currency)) symbol = "€";
        else symbol = "";
        return String.format(Locale.US, "%s%.2f", symbol, value);
    }

    // --- zaman ve kimlik ---

    private static String today() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    private static String nowIso() {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format.format(new Date());
    }

    /** Firestore SDK'sının oluşturduğu 20 karakterlik kimliklerle aynı biçim. */
    private static String newDocumentId() {
        Random random = new Random();
        StringBuilder id = new StringBuilder(20);
        for (int i = 0; i < 20; i++) {
            id.append(ID_ALPHABET.charAt(random.nextInt(ID_ALPHABET.length())));
        }
        return id.toString();
    }

    /** URL yol parçası olarak güvenli olmayan karakterleri ayıklar. */
    private static String segment(String value) {
        return value == null ? "" : value.replace("/", "").trim();
    }

    private static String describe(Throwable error) {
        String message = error.getMessage();
        return (message == null || message.trim().isEmpty()) ? error.getClass().getSimpleName() : message;
    }
}
