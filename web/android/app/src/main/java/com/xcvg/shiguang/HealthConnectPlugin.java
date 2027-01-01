package com.xcvg.shiguang;

import android.content.Intent;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.contract.ActivityResultContract;
import androidx.health.connect.client.HealthConnectClient;
import androidx.health.connect.client.PermissionController;
import androidx.health.connect.client.aggregate.AggregateMetric;
import androidx.health.connect.client.aggregate.AggregationResultGroupedByPeriod;
import androidx.health.connect.client.permission.HealthPermission;
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord;
import androidx.health.connect.client.records.BasalMetabolicRateRecord;
import androidx.health.connect.client.records.BloodPressureRecord;
import androidx.health.connect.client.records.BodyFatRecord;
import androidx.health.connect.client.records.BodyTemperatureRecord;
import androidx.health.connect.client.records.BodyWaterMassRecord;
import androidx.health.connect.client.records.BoneMassRecord;
import androidx.health.connect.client.records.DistanceRecord;
import androidx.health.connect.client.records.ExerciseSessionRecord;
import androidx.health.connect.client.records.FloorsClimbedRecord;
import androidx.health.connect.client.records.HeartRateRecord;
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord;
import androidx.health.connect.client.records.HeightRecord;
import androidx.health.connect.client.records.LeanBodyMassRecord;
import androidx.health.connect.client.records.OxygenSaturationRecord;
import androidx.health.connect.client.records.Record;
import androidx.health.connect.client.records.RespiratoryRateRecord;
import androidx.health.connect.client.records.RestingHeartRateRecord;
import androidx.health.connect.client.records.SkinTemperatureRecord;
import androidx.health.connect.client.records.SleepSessionRecord;
import androidx.health.connect.client.records.StepsRecord;
import androidx.health.connect.client.records.TotalCaloriesBurnedRecord;
import androidx.health.connect.client.records.Vo2MaxRecord;
import androidx.health.connect.client.records.WeightRecord;
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest;
import androidx.health.connect.client.request.ReadRecordsRequest;
import androidx.health.connect.client.response.ReadRecordsResponse;
import androidx.health.connect.client.time.TimeRangeFilter;
import androidx.health.connect.client.units.Energy;
import androidx.health.connect.client.units.Length;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.Period;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import kotlin.jvm.JvmClassMappingKt;
import kotlin.coroutines.EmptyCoroutineContext;
import kotlinx.coroutines.BuildersKt;
import org.json.JSONObject;

/**
 * 食光 Health Connect 插件（只读）：
 * 体重/体脂/身体成分、身高、睡眠分期、心率/静息心率/HRV、血氧/呼吸率/体温/皮肤温度、
 * 血压、基础代谢、步数/活动消耗/总消耗/距离/楼层、VO2Max、运动记录；
 * 支持取消全部授权、跳转系统权限管理页。
 */
@CapacitorPlugin(name = "HealthConnect")
public class HealthConnectPlugin extends Plugin {
    private static final String PROVIDER = "com.google.android.apps.healthdata";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    // metric 名 -> 所需读取权限（从 HealthPermission 取标准字符串，避免手写错误）
    private static final Map<String, String> METRIC_PERM = new LinkedHashMap<>();
    static {
        METRIC_PERM.put("weight", perm(WeightRecord.class));
        METRIC_PERM.put("body_fat", perm(BodyFatRecord.class));
        METRIC_PERM.put("lean_mass", perm(LeanBodyMassRecord.class));
        METRIC_PERM.put("bone_mass", perm(BoneMassRecord.class));
        METRIC_PERM.put("body_water", perm(BodyWaterMassRecord.class));
        METRIC_PERM.put("height", perm(HeightRecord.class));
        METRIC_PERM.put("bmr", perm(BasalMetabolicRateRecord.class));
        METRIC_PERM.put("steps", perm(StepsRecord.class));
        METRIC_PERM.put("active_kcal", perm(ActiveCaloriesBurnedRecord.class));
        METRIC_PERM.put("total_kcal", perm(TotalCaloriesBurnedRecord.class));
        METRIC_PERM.put("distance_km", perm(DistanceRecord.class));
        METRIC_PERM.put("floors", perm(FloorsClimbedRecord.class));
        METRIC_PERM.put("sleep_min", perm(SleepSessionRecord.class));
        METRIC_PERM.put("resting_hr", perm(RestingHeartRateRecord.class));
        METRIC_PERM.put("hr", perm(HeartRateRecord.class));
        METRIC_PERM.put("hrv", perm(HeartRateVariabilityRmssdRecord.class));
        METRIC_PERM.put("spo2", perm(OxygenSaturationRecord.class));
        METRIC_PERM.put("resp_rate", perm(RespiratoryRateRecord.class));
        METRIC_PERM.put("temp", perm(BodyTemperatureRecord.class));
        METRIC_PERM.put("skin_temp", perm(SkinTemperatureRecord.class));
        METRIC_PERM.put("bp_sys", perm(BloodPressureRecord.class));
        METRIC_PERM.put("bp_dia", perm(BloodPressureRecord.class));
        METRIC_PERM.put("vo2max", perm(Vo2MaxRecord.class));
        METRIC_PERM.put("exercise_min", perm(ExerciseSessionRecord.class));
    }

    private static String perm(Class<? extends Record> cls) {
        return HealthPermission.getReadPermission(JvmClassMappingKt.getKotlinClass(cls));
    }

    private static Set<String> allPerms() {
        return new HashSet<>(METRIC_PERM.values());
    }

    private String sdkStatus() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return "unsupported";
        int s = HealthConnectClient.Companion.getSdkStatus(getContext(), PROVIDER);
        if (s == HealthConnectClient.SDK_AVAILABLE) return "available";
        if (s == HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) return "update";
        return Build.VERSION.SDK_INT >= 34 ? "unsupported" : "missing";
    }

    private HealthConnectClient client() {
        return HealthConnectClient.Companion.getOrCreate(getContext(), PROVIDER);
    }

    @SuppressWarnings("unchecked")
    private Set<String> granted() throws InterruptedException {
        PermissionController pc = client().getPermissionController();
        return (Set<String>) BuildersKt.runBlocking(EmptyCoroutineContext.INSTANCE, (scope, cont) -> pc.getGrantedPermissions(cont));
    }

    private JSObject statusObj(String st, Set<String> got) {
        JSObject o = new JSObject();
        o.put("status", st);
        o.put("grantedCount", got == null ? 0 : got.size());
        o.put("totalCount", allPerms().size());
        o.put("granted", got != null && got.containsAll(allPerms()));
        JSObject m = new JSObject();
        for (Map.Entry<String, String> e : METRIC_PERM.entrySet()) {
            m.put(e.getKey(), got != null && got.contains(e.getValue()));
        }
        o.put("perms", m);
        return o;
    }

    @PluginMethod
    public void status(PluginCall call) {
        String st = sdkStatus();
        if (!"available".equals(st)) {
            call.resolve(statusObj(st, null));
            return;
        }
        worker.execute(() -> {
            try {
                call.resolve(statusObj(st, granted()));
            } catch (Throwable e) {
                call.reject(String.valueOf(e.getMessage()), "failed");
            }
        });
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (!"available".equals(sdkStatus())) {
            call.reject("Health Connect 不可用", "unavailable");
            return;
        }
        try {
            ActivityResultContract<Set<String>, Set<String>> contract =
                    PermissionController.createRequestPermissionResultContract(PROVIDER);
            Intent intent = contract.createIntent(getContext(), allPerms());
            startActivityForResult(call, intent, "permissionsResult");
        } catch (Throwable e) {
            call.reject(String.valueOf(e.getMessage()), "failed");
        }
    }

    @ActivityCallback
    private void permissionsResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        worker.execute(() -> {
            try {
                call.resolve(statusObj(sdkStatus(), granted()));
            } catch (Throwable e) {
                call.reject(String.valueOf(e.getMessage()), "failed");
            }
        });
    }

    @PluginMethod
    public void revokeAll(PluginCall call) {
        if (!"available".equals(sdkStatus())) {
            call.reject("Health Connect 不可用", "unavailable");
            return;
        }
        worker.execute(() -> {
            try {
                PermissionController pc = client().getPermissionController();
                BuildersKt.runBlocking(EmptyCoroutineContext.INSTANCE, (scope, cont) -> pc.revokeAllPermissions(cont));
                call.resolve(statusObj(sdkStatus(), granted()));
            } catch (Throwable e) {
                call.reject(String.valueOf(e.getMessage()), "failed");
            }
        });
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        if (!"available".equals(sdkStatus())) {
            call.reject("Health Connect 不可用", "unavailable");
            return;
        }
        try {
            Intent intent = HealthConnectClient.Companion.getHealthConnectManageDataIntent(getContext(), PROVIDER);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    // ---------------- 数据读取 ----------------

    private static final class Acc {
        double sum = 0;
        int n = 0;
        double min = Double.MAX_VALUE, max = -Double.MAX_VALUE;
        void add(double v) { sum += v; n++; if (v < min) min = v; if (v > max) max = v; }
        double avg() { return n == 0 ? 0 : sum / n; }
    }

    @PluginMethod
    public void readAll(PluginCall call) {
        if (!"available".equals(sdkStatus())) {
            call.reject("Health Connect 不可用", "unavailable");
            return;
        }
        Object sv = call.getData().opt("since");
        final long since = sv instanceof Number ? ((Number) sv).longValue() : System.currentTimeMillis() - 90L * 86400000L;
        worker.execute(() -> {
            try {
                Set<String> got = granted();
                ZoneId zone = ZoneId.systemDefault();
                LocalDate startDay = Instant.ofEpochMilli(since).atZone(zone).toLocalDate();
                TimeRangeFilter range = TimeRangeFilter.after(startDay.atStartOfDay(zone).toInstant());
                JSArray items = new JSArray();

                for (Map.Entry<String, String> e : METRIC_PERM.entrySet()) {
                    String metric = e.getKey();
                    if (!got.contains(e.getValue())) continue;
                    try {
                        items = appendMetric(items, metric, range, zone);
                    } catch (Throwable t) {
                        android.util.Log.w("ShiguangHC", metric + " read error: " + t.getMessage());
                    }
                }

                JSObject out = new JSObject();
                out.put("items", items);
                call.resolve(out);
            } catch (Throwable e) {
                call.reject(String.valueOf(e.getMessage()), "failed");
            }
        });
    }

    private static JSArray putItem(JSArray items, JSONObject obj) {
        items.put(obj);
        return items;
    }

    private static void addItem(JSArray items, String metric, String date, Double val, JSONObject extra) {
        try {
            JSONObject o = new JSONObject();
            o.put("metric", metric);
            o.put("date", date);
            if (val != null) o.put("val", val); else o.put("val", JSONObject.NULL);
            if (extra != null) o.put("extra", extra.toString());
            items.put(o);
        } catch (Exception ignored) {}
    }

    private JSArray appendMetric(JSArray items, String metric, TimeRangeFilter range, ZoneId zone) throws Exception {
        switch (metric) {
            case "weight": {
                Map<String, WeightRecord> last = lastPerDay(read(WeightRecord.class, range), zone);
                for (Map.Entry<String, WeightRecord> e : last.entrySet())
                    addItem(items, metric, e.getKey(), round(e.getValue().getWeight().getKilograms(), 2), null);
                break;
            }
            case "body_fat": {
                Map<String, BodyFatRecord> last = lastPerDay(read(BodyFatRecord.class, range), zone);
                for (Map.Entry<String, BodyFatRecord> e : last.entrySet())
                    addItem(items, metric, e.getKey(), round(e.getValue().getPercentage().getValue(), 1), null);
                break;
            }
            case "lean_mass": {
                Map<String, LeanBodyMassRecord> last = lastPerDay(read(LeanBodyMassRecord.class, range), zone);
                for (Map.Entry<String, LeanBodyMassRecord> e : last.entrySet())
                    addItem(items, metric, e.getKey(), round(e.getValue().getMass().getKilograms(), 2), null);
                break;
            }
            case "bone_mass": {
                Map<String, BoneMassRecord> last = lastPerDay(read(BoneMassRecord.class, range), zone);
                for (Map.Entry<String, BoneMassRecord> e : last.entrySet())
                    addItem(items, metric, e.getKey(), round(e.getValue().getMass().getKilograms(), 3), null);
                break;
            }
            case "body_water": {
                Map<String, BodyWaterMassRecord> last = lastPerDay(read(BodyWaterMassRecord.class, range), zone);
                for (Map.Entry<String, BodyWaterMassRecord> e : last.entrySet())
                    addItem(items, metric, e.getKey(), round(e.getValue().getMass().getKilograms(), 2), null);
                break;
            }
            case "height": {
                Map<String, HeightRecord> last = lastPerDay(read(HeightRecord.class, range), zone);
                for (Map.Entry<String, HeightRecord> e : last.entrySet())
                    addItem(items, metric, e.getKey(), round(e.getValue().getHeight().getMeters() * 100, 1), null);
                break;
            }
            case "bmr": {
                Map<String, Acc> m = new HashMap<>();
                for (BasalMetabolicRateRecord r : read(BasalMetabolicRateRecord.class, range))
                    acc(m, dayOf(r.getTime(), zone)).add(r.getBasalMetabolicRate().getKilocaloriesPerDay());
                putAvg(items, metric, m);
                break;
            }
            case "steps": {
                for (AggregationResultGroupedByPeriod g : agg(StepsRecord.COUNT_TOTAL, range)) {
                    Long v = g.getResult().get(StepsRecord.COUNT_TOTAL);
                    if (v != null && v > 0) addItem(items, metric, dayOfLDT(g.getStartTime()), (double) v, null);
                }
                break;
            }
            case "active_kcal": {
                for (AggregationResultGroupedByPeriod g : agg(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL, range)) {
                    Energy e = g.getResult().get(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL);
                    if (e != null && e.getKilocalories() > 0)
                        addItem(items, metric, dayOfLDT(g.getStartTime()), round(e.getKilocalories(), 0), null);
                }
                break;
            }
            case "total_kcal": {
                for (AggregationResultGroupedByPeriod g : agg(TotalCaloriesBurnedRecord.ENERGY_TOTAL, range)) {
                    Energy e = g.getResult().get(TotalCaloriesBurnedRecord.ENERGY_TOTAL);
                    if (e != null && e.getKilocalories() > 0)
                        addItem(items, metric, dayOfLDT(g.getStartTime()), round(e.getKilocalories(), 0), null);
                }
                break;
            }
            case "distance_km": {
                for (AggregationResultGroupedByPeriod g : agg(DistanceRecord.DISTANCE_TOTAL, range)) {
                    Length l = g.getResult().get(DistanceRecord.DISTANCE_TOTAL);
                    if (l != null && l.getKilometers() > 0)
                        addItem(items, metric, dayOfLDT(g.getStartTime()), round(l.getKilometers(), 2), null);
                }
                break;
            }
            case "floors": {
                for (AggregationResultGroupedByPeriod g : agg(FloorsClimbedRecord.FLOORS_CLIMBED_TOTAL, range)) {
                    Double v = g.getResult().get(FloorsClimbedRecord.FLOORS_CLIMBED_TOTAL);
                    if (v != null && v > 0)
                        addItem(items, metric, dayOfLDT(g.getStartTime()), round(v, 0), null);
                }
                break;
            }
            case "sleep_min": {
                Map<String, long[]> mins = new HashMap<>();
                Map<String, Double> total = new HashMap<>();
                for (SleepSessionRecord r : read(SleepSessionRecord.class, range)) {
                    String d = dayOf(r.getEndTime(), zone);
                    total.put(d, (total.containsKey(d) ? total.get(d) : 0d)
                            + Duration.between(r.getStartTime(), r.getEndTime()).toMinutes());
                    long[] m = mins.containsKey(d) ? mins.get(d) : new long[4];
                    for (SleepSessionRecord.Stage st : r.getStages()) {
                        long minutes = Duration.between(st.getStartTime(), st.getEndTime()).toMinutes();
                        int s = st.getStage();
                        if (s == SleepSessionRecord.STAGE_TYPE_DEEP) m[0] += minutes;
                        else if (s == SleepSessionRecord.STAGE_TYPE_LIGHT || s == SleepSessionRecord.STAGE_TYPE_SLEEPING) m[1] += minutes;
                        else if (s == SleepSessionRecord.STAGE_TYPE_REM) m[2] += minutes;
                        else if (s == SleepSessionRecord.STAGE_TYPE_AWAKE || s == SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED || s == SleepSessionRecord.STAGE_TYPE_OUT_OF_BED) m[3] += minutes;
                    }
                    mins.put(d, m);
                }
                for (Map.Entry<String, Double> e : total.entrySet()) {
                    JSONObject ex = null;
                    long[] m = mins.get(e.getKey());
                    if (m != null && (m[0] + m[1] + m[2]) > 0) {
                        try { ex = new JSONObject(); ex.put("deep", m[0]); ex.put("light", m[1]); ex.put("rem", m[2]); ex.put("awake", m[3]); }
                        catch (Exception ignored) {}
                    }
                    addItem(items, metric, e.getKey(), e.getValue(), ex);
                }
                break;
            }
            case "resting_hr": {
                Map<String, Acc> m = new HashMap<>();
                for (RestingHeartRateRecord r : read(RestingHeartRateRecord.class, range))
                    acc(m, dayOf(r.getTime(), zone)).add(r.getBeatsPerMinute());
                putAvg(items, metric, m);
                break;
            }
            case "hr": {
                Map<String, Acc> m = new HashMap<>();
                for (HeartRateRecord r : read(HeartRateRecord.class, range))
                    for (HeartRateRecord.Sample s : r.getSamples())
                        acc(m, dayOf(s.getTime(), zone)).add(s.getBeatsPerMinute());
                for (Map.Entry<String, Acc> e : m.entrySet()) {
                    Acc a = e.getValue();
                    if (a.n == 0) continue;
                    JSONObject ex = new JSONObject();
                    try { ex.put("min", Math.round(a.min)); ex.put("max", Math.round(a.max)); } catch (Exception ignored) {}
                    addItem(items, metric, e.getKey(), round(a.avg(), 0), ex);
                }
                break;
            }
            case "hrv": {
                Map<String, Acc> m = new HashMap<>();
                for (HeartRateVariabilityRmssdRecord r : read(HeartRateVariabilityRmssdRecord.class, range))
                    acc(m, dayOf(r.getTime(), zone)).add(r.getHeartRateVariabilityMillis());
                putAvg(items, metric, m);
                break;
            }
            case "spo2": {
                Map<String, Acc> m = new HashMap<>();
                for (OxygenSaturationRecord r : read(OxygenSaturationRecord.class, range))
                    acc(m, dayOf(r.getTime(), zone)).add(r.getPercentage().getValue());
                for (Map.Entry<String, Acc> e : m.entrySet()) {
                    Acc a = e.getValue();
                    if (a.n == 0) continue;
                    JSONObject ex = new JSONObject();
                    try { ex.put("min", round(a.min, 1)); } catch (Exception ignored) {}
                    addItem(items, metric, e.getKey(), round(a.avg(), 1), ex);
                }
                break;
            }
            case "resp_rate": {
                Map<String, Acc> m = new HashMap<>();
                for (RespiratoryRateRecord r : read(RespiratoryRateRecord.class, range))
                    acc(m, dayOf(r.getTime(), zone)).add(r.getRate());
                putAvg(items, metric, m);
                break;
            }
            case "temp": {
                Map<String, Acc> m = new HashMap<>();
                for (BodyTemperatureRecord r : read(BodyTemperatureRecord.class, range))
                    acc(m, dayOf(r.getTime(), zone)).add(r.getTemperature().getCelsius());
                putAvg(items, metric, m);
                break;
            }
            case "skin_temp": {
                Map<String, Acc> m = new HashMap<>();
                for (SkinTemperatureRecord r : read(SkinTemperatureRecord.class, range))
                    acc(m, dayOf(r.getStartTime(), zone)).add(r.getBaseline().getCelsius());
                putAvg(items, metric, m);
                break;
            }
            case "bp_sys": {
                Map<String, Acc> m = new HashMap<>();
                for (BloodPressureRecord r : read(BloodPressureRecord.class, range))
                    acc(m, dayOf(r.getTime(), zone)).add(r.getSystolic().getMillimetersOfMercury());
                putAvg(items, metric, m);
                break;
            }
            case "bp_dia": {
                Map<String, Acc> m = new HashMap<>();
                for (BloodPressureRecord r : read(BloodPressureRecord.class, range))
                    acc(m, dayOf(r.getTime(), zone)).add(r.getDiastolic().getMillimetersOfMercury());
                putAvg(items, metric, m);
                break;
            }
            case "vo2max": {
                Map<String, Acc> m = new HashMap<>();
                for (Vo2MaxRecord r : read(Vo2MaxRecord.class, range))
                    acc(m, dayOf(r.getTime(), zone)).add(r.getVo2MillilitersPerMinuteKilogram());
                putAvg(items, metric, m);
                break;
            }
            case "exercise_min": {
                Map<String, Double> mins = new HashMap<>();
                Map<String, List<String>> names = new HashMap<>();
                for (ExerciseSessionRecord r : read(ExerciseSessionRecord.class, range)) {
                    String d = dayOf(r.getStartTime(), zone);
                    long min = Duration.between(r.getStartTime(), r.getEndTime()).toMinutes();
                    mins.put(d, (mins.containsKey(d) ? mins.get(d) : 0d) + min);
                    List<String> list = names.containsKey(d) ? names.get(d) : new ArrayList<>();
                    list.add(exerciseName(r.getExerciseType()));
                    names.put(d, list);
                }
                for (Map.Entry<String, Double> e : mins.entrySet()) {
                    JSONObject ex = new JSONObject();
                    try { ex.put("types", names.get(e.getKey()).toString()); } catch (Exception ignored) {}
                    addItem(items, metric, e.getKey(), round(e.getValue(), 0), ex);
                }
                break;
            }
            default:
                break;
        }
        return items;
    }

    // ---------------- 辅助 ----------------

    private List<AggregationResultGroupedByPeriod> agg(AggregateMetric<?> metric, TimeRangeFilter range) throws InterruptedException {
        AggregateGroupByPeriodRequest req = new AggregateGroupByPeriodRequest(
                Collections.singleton(metric), range, Period.ofDays(1), Collections.emptySet());
        @SuppressWarnings("unchecked")
        List<AggregationResultGroupedByPeriod> out = (List<AggregationResultGroupedByPeriod>) BuildersKt.runBlocking(
                EmptyCoroutineContext.INSTANCE, (scope, cont) -> client().aggregateGroupByPeriod(req, cont));
        return out;
    }

    private void putAvg(JSArray items, String metric, Map<String, Acc> m) {
        List<String> days = new ArrayList<>(m.keySet());
        Collections.sort(days);
        for (String d : days) {
            Acc a = m.get(d);
            if (a.n > 0) addItem(items, metric, d, round(a.avg(), a.avg() < 10 ? 2 : 1), null);
        }
    }

    private static Acc acc(Map<String, Acc> m, String d) {
        Acc a = m.get(d);
        if (a == null) { a = new Acc(); m.put(d, a); }
        return a;
    }

    private static double round(double v, int digits) {
        double f = Math.pow(10, digits);
        return Math.round(v * f) / f;
    }

    private static String dayOf(Instant t, ZoneId zone) {
        return t.atZone(zone).toLocalDate().toString();
    }

    private static String dayOfLDT(java.time.LocalDateTime t) {
        return t.toLocalDate().toString();
    }

    private static <T extends Record> Map<String, T> lastPerDay(List<T> list, ZoneId zone) {
        Map<String, T> out = new HashMap<>();
        for (T r : list) {
            try {
                Instant t = (Instant) r.getClass().getMethod("getTime").invoke(r);
                String d = t.atZone(zone).toLocalDate().toString();
                T prev = out.get(d);
                if (prev != null) {
                    Instant pt = (Instant) prev.getClass().getMethod("getTime").invoke(prev);
                    if (!t.isAfter(pt)) continue;
                }
                out.put(d, r);
            } catch (Exception ignored) { /* 非瞬时记录跳过 */ }
        }
        return out;
    }

    private static String exerciseName(int type) {
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_RUNNING) return "跑步";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL) return "跑步机";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_WALKING) return "步行";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_HIKING) return "徒步";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_BIKING) return "骑车";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY) return "动感单车";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING) return "力量训练";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING) return "举重";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_HIGH_INTENSITY_INTERVAL_TRAINING) return "HIIT";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_YOGA) return "瑜伽";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_PILATES) return "普拉提";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_BADMINTON) return "羽毛球";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_BASKETBALL) return "篮球";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_SOCCER) return "足球";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL) return "游泳";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER) return "开放水域游泳";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_DANCING) return "舞蹈";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_ELLIPTICAL) return "椭圆机";
        if (type == ExerciseSessionRecord.EXERCISE_TYPE_ROWING) return "划船";
        return "运动#" + type;
    }

    @SuppressWarnings("unchecked")
    private <T extends Record> List<T> read(Class<T> type, TimeRangeFilter range) throws InterruptedException {
        List<T> out = new ArrayList<>();
        String token = null;
        for (int page = 0; page < 20; page++) {
            ReadRecordsRequest<T> req = new ReadRecordsRequest<>(
                    JvmClassMappingKt.getKotlinClass(type), range, Collections.emptySet(), true, 1000, token);
            ReadRecordsResponse<T> res = (ReadRecordsResponse<T>) BuildersKt.runBlocking(
                    EmptyCoroutineContext.INSTANCE, (scope, cont) -> client().readRecords(req, cont));
            out.addAll(res.getRecords());
            token = res.getPageToken();
            if (token == null || token.isEmpty()) break;
        }
        return out;
    }
}
