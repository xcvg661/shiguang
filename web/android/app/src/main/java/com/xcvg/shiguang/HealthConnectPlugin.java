package com.xcvg.shiguang;

import android.content.Intent;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.contract.ActivityResultContract;
import androidx.health.connect.client.HealthConnectClient;
import androidx.health.connect.client.PermissionController;
import androidx.health.connect.client.aggregate.AggregationResultGroupedByPeriod;
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord;
import androidx.health.connect.client.records.BodyFatRecord;
import androidx.health.connect.client.records.Record;
import androidx.health.connect.client.records.StepsRecord;
import androidx.health.connect.client.records.WeightRecord;
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest;
import androidx.health.connect.client.request.ReadRecordsRequest;
import androidx.health.connect.client.response.ReadRecordsResponse;
import androidx.health.connect.client.time.TimeRangeFilter;
import androidx.health.connect.client.units.Energy;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.time.Instant;
import java.time.LocalDate;
import java.time.Period;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import kotlin.coroutines.EmptyCoroutineContext;
import kotlin.jvm.JvmClassMappingKt;
import kotlinx.coroutines.BuildersKt;

/**
 * 食光 Health Connect 插件：只读体重 / 体脂 / 步数 / 活动消耗，供 App 同步到 NAS 后端。
 * 权限由用户在设置 → 连接里主动授予；不写回 Health Connect，不申请后台读取权限。
 */
@CapacitorPlugin(name = "HealthConnect")
public class HealthConnectPlugin extends Plugin {
    private static final String PROVIDER = "com.google.android.apps.healthdata";
    private static final String READ_WEIGHT = "android.permission.health.READ_WEIGHT";
    private static final String READ_BODY_FAT = "android.permission.health.READ_BODY_FAT";
    private static final String READ_STEPS = "android.permission.health.READ_STEPS";
    private static final String READ_CALORIES = "android.permission.health.READ_ACTIVE_CALORIES_BURNED";
    private static final List<String> ALL = Arrays.asList(READ_WEIGHT, READ_BODY_FAT, READ_STEPS, READ_CALORIES);
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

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

    private JSObject state(Set<String> got) {
        JSObject o = new JSObject();
        o.put("granted", got.containsAll(ALL));
        JSObject read = new JSObject();
        read.put("weight", got.contains(READ_WEIGHT));
        read.put("bodyFat", got.contains(READ_BODY_FAT));
        read.put("steps", got.contains(READ_STEPS));
        read.put("calories", got.contains(READ_CALORIES));
        o.put("read", read);
        return o;
    }

    @PluginMethod
    public void status(PluginCall call) {
        String st = sdkStatus();
        if (!"available".equals(st)) {
            JSObject o = new JSObject();
            o.put("status", st);
            o.put("granted", false);
            call.resolve(o);
            return;
        }
        worker.execute(() -> {
            try {
                JSObject o = state(granted());
                o.put("status", st);
                call.resolve(o);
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
            Intent intent = contract.createIntent(getContext(), new HashSet<>(ALL));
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
                JSObject o = state(granted());
                o.put("status", sdkStatus());
                call.resolve(o);
            } catch (Throwable e) {
                call.reject(String.valueOf(e.getMessage()), "failed");
            }
        });
    }

    @PluginMethod
    public void readAll(PluginCall call) {
        if (!"available".equals(sdkStatus())) {
            call.reject("Health Connect 不可用", "unavailable");
            return;
        }
        Object sv = call.getData().opt("since");
        final long since = sv instanceof Number ? ((Number) sv).longValue() : System.currentTimeMillis() - 30L * 86400000L;
        worker.execute(() -> {
            try {
                Set<String> got = granted();
                ZoneId zone = ZoneId.systemDefault();
                LocalDate startDay = Instant.ofEpochMilli(since).atZone(zone).toLocalDate();
                TimeRangeFilter range = TimeRangeFilter.after(startDay.atStartOfDay(zone).toInstant());

                JSArray weights = new JSArray(), bodyFat = new JSArray(), steps = new JSArray(), calories = new JSArray();

                if (got.contains(READ_WEIGHT)) {
                    for (WeightRecord r : read(WeightRecord.class, range)) {
                        JSObject o = new JSObject();
                        o.put("t", r.getTime().toEpochMilli());
                        o.put("kg", r.getWeight().getKilograms());
                        weights.put(o);
                    }
                }
                if (got.contains(READ_BODY_FAT)) {
                    for (BodyFatRecord r : read(BodyFatRecord.class, range)) {
                        JSObject o = new JSObject();
                        o.put("t", r.getTime().toEpochMilli());
                        o.put("pct", r.getPercentage().getValue());
                        bodyFat.put(o);
                    }
                }
                if (got.contains(READ_STEPS)) {
                    AggregateGroupByPeriodRequest req = new AggregateGroupByPeriodRequest(
                            Collections.singleton(StepsRecord.COUNT_TOTAL), range, Period.ofDays(1), Collections.emptySet());
                    @SuppressWarnings("unchecked")
                    List<AggregationResultGroupedByPeriod> groups = (List<AggregationResultGroupedByPeriod>) BuildersKt.runBlocking(
                            EmptyCoroutineContext.INSTANCE, (scope, cont) -> client().aggregateGroupByPeriod(req, cont));
                    for (AggregationResultGroupedByPeriod g : groups) {
                        Long n = g.getResult().get(StepsRecord.COUNT_TOTAL);
                        if (n == null || n <= 0) continue;
                        JSObject o = new JSObject();
                        o.put("d", g.getStartTime().atZone(zone).toLocalDate().toString());
                        o.put("n", n);
                        steps.put(o);
                    }
                }
                if (got.contains(READ_CALORIES)) {
                    AggregateGroupByPeriodRequest req = new AggregateGroupByPeriodRequest(
                            Collections.singleton(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL), range, Period.ofDays(1), Collections.emptySet());
                    @SuppressWarnings("unchecked")
                    List<AggregationResultGroupedByPeriod> groups = (List<AggregationResultGroupedByPeriod>) BuildersKt.runBlocking(
                            EmptyCoroutineContext.INSTANCE, (scope, cont) -> client().aggregateGroupByPeriod(req, cont));
                    for (AggregationResultGroupedByPeriod g : groups) {
                        Energy e = g.getResult().get(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL);
                        if (e == null || e.getKilocalories() <= 0) continue;
                        JSObject o = new JSObject();
                        o.put("d", g.getStartTime().atZone(zone).toLocalDate().toString());
                        o.put("kcal", e.getKilocalories());
                        calories.put(o);
                    }
                }
                JSObject out = new JSObject();
                out.put("weights", weights);
                out.put("bodyFat", bodyFat);
                out.put("steps", steps);
                out.put("calories", calories);
                call.resolve(out);
            } catch (SecurityException e) {
                call.reject(String.valueOf(e.getMessage()), "permission");
            } catch (Throwable e) {
                call.reject(String.valueOf(e.getMessage()), "failed");
            }
        });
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
