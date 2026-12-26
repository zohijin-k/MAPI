package io.github.zohijink.mapi;

import com.sun.net.httpserver.HttpServer;
import io.github.zohijink.mapi.analysis.ResponseAnalyzer;
import io.github.zohijink.mapi.client.MonitorCatalog;
import io.github.zohijink.mapi.client.TargetCatalog;
import io.github.zohijink.mapi.monitor.*;
import java.net.*;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import static io.github.zohijink.mapi.TestDatabase.DB;
import static org.assertj.core.api.Assertions.*;

@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class MonitorTests {
    private HttpServer server;
    private ConfigurableApplicationContext app;
    private JdbcTemplate db;
    private Registry registry;
    private Observer observer;
    private ApiHttp http;
    private long service, endpoint;
    private String origin;
    private volatile String response;
    private volatile int status;
    private volatile CountDownLatch gate;
    private final AtomicInteger hits = new AtomicInteger();
    private final AtomicBoolean unsafe = new AtomicBoolean();

    @BeforeAll
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        origin = "http://127.0.0.1:"+server.getAddress().getPort();
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/", exchange -> {
            try (exchange) {
                if (!exchange.getRequestMethod().equals("GET") || exchange.getRequestHeaders().containsKey("Cookie")
                        || exchange.getRequestHeaders().containsKey("Authorization") || exchange.getRequestURI().getRawQuery()!=null)
                    unsafe.set(true);
                int current=hits.incrementAndGet();
                var body=response.getBytes(StandardCharsets.UTF_8);
                var headers=exchange.getResponseHeaders();
                headers.add("Set-Cookie","private-cookie");
                headers.add("Location",origin+"/other");
                headers.add("Content-Type",exchange.getRequestURI().getPath().equals("/") ? "text/html" : "application/json");
                int code = status==599 ? current==2 ? 503 : 200 : status;
                if (code==598) return; // interrupted transport
                if (code==429) headers.add("Retry-After","61");
                if (!gate.await(2,TimeUnit.SECONDS)) return;
                exchange.sendResponseHeaders(code,body.length);
                exchange.getResponseBody().write(body);
            } catch (InterruptedException ex) { Thread.currentThread().interrupt(); }
        });
        server.start();
        restart(600000);
    }

    private void restart(int tick) {
        if (app!=null) app.close();
        String routes="Local,HEALTH,auto,"+origin+"/health,127.0.0.1;Local,JSON,manual,"+origin+"/other,127.0.0.1;"
                +"Local,API_JSON,manual,"+origin+"/items,127.0.0.1;"
                +"Local,JSON,auto,"+origin+"/public.json,127.0.0.1;"
                +"Local,API_JSON,auto,"+origin+"/catalog,127.0.0.1;"
                +"Local,WEB,auto,"+origin+"/,127.0.0.1,650,1;"
                +"Mock,HEALTH,auto,"+origin+"/health,127.0.0.1";
        app=new SpringApplicationBuilder(MapiApplication.class).run("--server.port=0",
                "--spring.datasource.url="+DB.getJdbcUrl(),"--spring.datasource.username="+DB.getUsername(),
                "--spring.datasource.password="+DB.getPassword(),"--mapi.monitor.routes="+routes,
                "--mapi.timeout-ms=650","--mapi.monitor.tick="+tick,"--mapi.daily-limit=3");
        db=app.getBean(JdbcTemplate.class);
        registry=app.getBean(Registry.class);
        observer=app.getBean(Observer.class);
        http=new ApiHttp(app.getEnvironment().getRequiredProperty("local.server.port",Integer.class));
    }

    @AfterAll
    void stop() {
        if (app!=null) app.close();
        if (server!=null) server.stop(0);
    }

    @BeforeEach
    void seed() throws Exception {
        db.update("truncate monitored_service, monitored_endpoint, observation, incident, probe_event");
        db.update("delete from provider_budget where provider like 'ops:%'");
        hits.set(0);
        unsafe.set(false);
        gate=new CountDownLatch(0);
        status=200;
        response="{\"status\":\"ok\",\"count\":1,\"version\":2}";
        service=register("Local","상태");
        endpoint=add(service,"/health","HEALTH");
    }

    private long register(String env,String name) throws Exception {
        return http.request("monitor/services","""
                {"environment":"%s","origin":"%s","name":"%s","description":"","project":"","category":"테스트"}
                """.formatted(env,origin,name),201).asLong();
    }

    private long add(long id,String path,String kind) throws Exception {
        return http.request("monitor/services/"+id+"/endpoints","""
                {"path":"%s","kind":"%s"}
                """.formatted(path,kind),201).asLong();
    }

    private JsonNode run(long id) throws Exception {
        long n=http.request("monitor/endpoints/"+id+"/check","{}",200).asLong();
        return http.get("monitor/history/"+n,200);
    }

    private void due() {
        db.update("update monitored_endpoint set due=now()-interval '5 days'");
        db.update("update provider_budget set finished_at=now()-interval '10 seconds' where provider like 'ops:%'");
    }

    private void enable() {
        registry.schedule(endpoint,new Registry.Schedule(5));
        registry.settings(service,new Registry.Settings("ACTIVE",true));
        due();
    }

    private void slowSample() throws Exception {
        run(endpoint);
        enable();
        db.update("update monitored_endpoint set minutes=1440,due=now()+interval '10 minutes' where id=?",endpoint);
        db.update("""
                update observation set automatic=true, duration_ms=1250, requested_at=now()-interval '2 minutes',
                next_due=(select due from monitored_endpoint where id=?)
                """,endpoint);
    }

    @ParameterizedTest
    @ValueSource(ints={200,503})
    void isolatedLagGetsOneAutomaticReadWithoutMovingDue(int code) throws Exception {
        slowSample();
        var due = db.queryForObject("select due from monitored_endpoint",java.sql.Timestamp.class);
        status=code;
        observer.tick();
        assertThat(hits.get()).isEqualTo(2);
        assertThat(db.queryForObject("select due from monitored_endpoint",java.sql.Timestamp.class)).isEqualTo(due);
        assertThat(db.queryForObject("select count(*) from observation where automatic and attempts=1 and status=?",
                Integer.class,code)).isEqualTo(code==200 ? 2 : 1);
        // Even a second slow result must not start a confirmation loop.
        db.update("update observation set duration_ms=1250,requested_at=now()-interval '2 minutes'");
        db.update("update provider_budget set finished_at=now()-interval '10 seconds' where provider like 'ops:%'");
        observer.tick();
        assertThat(hits.get()).isEqualTo(2);
    }

    @Test
    void repeatedLagGetsOneConfirmationPerScheduleEvenWithOtherDueWork() throws Exception {
        slowSample();
        // Same route was slow on its previous cycle, just like the next one.
        var first=db.queryForObject("select id from observation",Long.class);
        db.update("update observation set requested_at=now()-interval '15 minutes', next_due=now()-interval '15 seconds'");
        db.update("""
                insert into observation(endpoint_id,requested_at,automatic,status,duration_ms,bytes_read,
                    complete,attempts,first_status,scope_changed,previous_id,next_due)
                select id,now()-interval '15 seconds',true,200,1218,20,true,1,200,false,?,due
                from monitored_endpoint where id=?
                """,first,endpoint);
        assertThat(registry.dashboard().services().getFirst().endpoints().getFirst().latencyCheckPending()).isTrue();
        var due=db.queryForObject("select due from monitored_endpoint",java.sql.Timestamp.class);
        // Another overdue route is blocked by its path budget and must not starve this one.
        long sibling=add(service,"/","WEB");
        db.update("""
                update monitored_endpoint set verified=true,minutes=1440,due=now(),spent_on=(now() at time zone 'Asia/Seoul')::date,
                    spent=1 where id=?
                """,sibling);
        db.update("update provider_budget set used=0 where provider like 'ops:%'");
        observer.tick();
        var result=registry.dashboard().services().getFirst().endpoints().getFirst();
        assertThat(hits.get()).isEqualTo(2);
        assertThat(result.latest().automatic()).isTrue();
        assertThat(result.recheckedFromMs()).isEqualTo(1218L);
        assertThat(result.latencyCheckPending()).isFalse();
        assertThat(result.due()).isEqualTo(due.toInstant());
        db.update("update observation set duration_ms=1200,requested_at=now()-interval '25 seconds' where id=?",result.latest().id());
        db.update("update provider_budget set finished_at=now()-interval '10 seconds' where provider like 'ops:%'");
        assertThat(registry.dashboard().services().getFirst().endpoints().getFirst().latencyCheckPending()).isFalse();
        observer.tick();
        assertThat(hits.get()).isEqualTo(2);
    }

    @ParameterizedTest
    @ValueSource(strings={"JSON","API_JSON"})
    void jsonConfirmationUsesItsOwnTargetAndSurvivesALateTick(String kind) throws Exception {
        endpoint=add(service,kind.equals("JSON") ? "/public.json" : "/catalog",kind);
        int goal=kind.equals("JSON") ? 500 : 1000;
        slowSample();
        var due=db.queryForObject("select due from monitored_endpoint where id=?",java.sql.Timestamp.class,endpoint);
        db.update("update observation set duration_ms=?,requested_at=now()-interval '43 minutes'",goal);
        observer.tick();
        assertThat(hits.get()).isEqualTo(1);
        db.update("update observation set duration_ms=?",goal+1);
        assertThat(registry.dashboard().services().getFirst().endpoints().getLast().latencyCheckPending()).isTrue();
        observer.tick();
        var result=registry.dashboard().services().getFirst().endpoints().getLast();
        assertThat(hits.get()).isEqualTo(2);
        assertThat(result.recheckedFromMs()).isEqualTo((long)goal+1);
        assertThat(result.latest().automatic()).isTrue();
        assertThat(result.latest().failure()).isNull();
        assertThat(result.due()).isEqualTo(due.toInstant());
        db.update("update observation set duration_ms=2541,requested_at=now()-interval '20 seconds' where id=?",result.latest().id());
        db.update("update provider_budget set finished_at=now()-interval '10 seconds' where provider like 'ops:%'");
        observer.tick();
        assertThat(hits.get()).isEqualTo(2);
    }

    @Test
    void twoTicksAndAnOldButtonCannotRepeatAConfirmation() throws Exception {
        slowSample();
        long slow=db.queryForObject("select id from observation", Long.class);
        gate=new CountDownLatch(1);
        try (var workers=Executors.newVirtualThreadPerTaskExecutor()) {
            var first=workers.submit(observer::tick);
            try {
                for (int i=0; i<100 && hits.get()<2; i++) Thread.sleep(10);
                assertThat(hits.get()).isEqualTo(2);
                observer.tick();
                conflict(() -> observer.diagnose(endpoint,slow));
            } finally { gate.countDown(); }
            first.get(3,TimeUnit.SECONDS);
        }
        conflict(() -> observer.diagnose(endpoint,slow));
        assertThat(hits.get()).isEqualTo(2);
        assertThat(db.queryForObject("select spent from monitored_endpoint",Integer.class)).isEqualTo(2);
    }

    @Test
    void confirmationLeavesRoomForSiblingOnSharedOrigin() throws Exception {
        slowSample();
        long sibling = add(service,"/","WEB");
        db.update("update monitored_endpoint set verified=true,minutes=1440,due=now()+interval '20 minutes' where id=?",sibling);
        observer.tick();
        assertThat(hits.get()).isEqualTo(1);
        assertThat(db.queryForObject("select used from provider_budget where provider like 'ops:%'",Integer.class)).isEqualTo(1);
        db.update("update monitored_endpoint set due=now() where id=?",sibling);
        observer.tick();
        assertThat(hits.get()).isEqualTo(2);
        assertThat(db.queryForObject("select endpoint_id from observation order by id desc limit 1",Long.class))
                .isEqualTo(sibling);
    }

    @ParameterizedTest
    @ValueSource(strings={"origin","path","paused","manual","disabled","early","partial","retry","blocked","unknown","outdated","rescheduled","imminent"})
    void optionalConfirmationRespectsScheduleAndPolicy(String mode) throws Exception {
        slowSample();
        switch (mode) {
            case "origin" -> db.update("update provider_budget set used=2 where provider like 'ops:%'");
            case "path" -> db.update("update monitored_endpoint set spent=99");
            case "paused" -> registry.pause(true);
            case "manual" -> db.update("update observation set automatic=false");
            case "disabled" -> db.update("update monitored_service set automatic=false");
            case "early" -> db.update("update observation set requested_at=now()");
            case "outdated" -> db.update("update observation set requested_at=now()-interval '25 hours'");
            case "rescheduled" -> db.update("update monitored_endpoint set due=due+interval '1 minute'");
            case "imminent" -> {
                db.update("update monitored_endpoint set due=now()+interval '45 seconds'");
                db.update("update observation set next_due=(select due from monitored_endpoint)");
            }
            case "partial" -> db.update("update observation set complete=false");
            case "retry" -> db.update("update observation set attempts=2");
            case "blocked" -> db.update("update provider_budget set blocked_until=now()+interval '1 hour' where provider like 'ops:%'");
            case "unknown" -> db.update("update observation set status=null,complete=false,run_state='UNKNOWN'");
        }
        try {
            if (!mode.equals("early"))
                assertThat(registry.dashboard().services().getFirst().endpoints().getFirst().latencyCheckPending()).isFalse();
            observer.tick();
        } finally { registry.pause(false); }
        assertThat(hits.get()).isEqualTo(1);
        assertThat(db.queryForObject("select spent from monitored_endpoint",Integer.class)).isEqualTo(mode.equals("path") ? 99 : 1);
        assertThat(db.queryForObject("select used from provider_budget where provider like 'ops:%'",Integer.class))
                .isEqualTo(mode.equals("origin") ? 2 : 1);
    }

    @Test
    void recheckRequiresOptInAndLatestFailureWithoutChargingRefusedActions() throws Exception {
        response="{\"status\":\"down\"}";
        long old = observer.check(endpoint, false);
        http.request("monitor/endpoints/"+endpoint+"/recheck-source","{\"observation\":"+old+"}",403);
        assertThat(hits.get()).isEqualTo(1);
        assertThat(registry.dashboard().sourceProbes()).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings={"recovered","still-down","recent","malformed","off","manual","limit","bad-receipt","stale-success"})
    void automaticSourceRefreshIsBoundedAndVerified(String mode) throws Exception {
        run(endpoint);
        enable();
        var catalog=org.mockito.Mockito.spy(app.getBean(MonitorCatalog.class));
        var route=catalog.require("Local",origin,"/health","HEALTH");
        org.mockito.Mockito.doReturn(!mode.equals("off")).when(catalog).canAutoRecheck(route);
        var companion=new Observer(db,app.getBean(org.springframework.transaction.support.TransactionTemplate.class),
                app.getBean(io.github.zohijink.mapi.service.CallBudget.class),catalog,
                app.getBean(ResponseAnalyzer.class),app.getBean(Observations.class),app.getBean(SleepWatch.class),app.getBean(ProbeWatch.class));
        String now=java.time.Instant.now().toString();
        String old=java.time.Instant.now().minusSeconds(4200).toString();
        String checked=switch (mode) {
            case "recent" -> now;
            case "malformed" -> "not-a-time";
            default -> old;
        };
        response="{\"status\":\"down\",\"checkedAt\":\""+checked+"\"}";
        if (mode.equals("limit")) db.update("update monitored_endpoint set spent=? where id=?",route.dailyLimit()-1,endpoint);
        org.mockito.Mockito.doAnswer(invocation -> {
            String timestamp=mode.equals("stale-success") ? old : now;
            if (!mode.equals("still-down")) response="{\"status\":\"ok\",\"checkedAt\":\""+timestamp+"\"}";
            String body=mode.equals("bad-receipt") ? "{}" :
                    "{\"refreshed\":true,\"reason\":\"OK\",\"checkedAt\":\""+now+"\"}";
            return new io.github.zohijink.mapi.client.ExternalApiClient.Result(
                    null,null,12,200,java.util.Map.of(),body.getBytes(StandardCharsets.UTF_8),null);
        }).when(catalog).recheck(route);
        long id=companion.check(endpoint,!mode.equals("manual"));
        var after=registry.dashboard().services().getFirst().endpoints().getFirst();
        boolean retried=java.util.Set.of("recovered","still-down","bad-receipt","stale-success").contains(mode);
        org.mockito.Mockito.verify(catalog,org.mockito.Mockito.times(retried?1:0)).recheck(route);
        assertThat(after.latest().id()).isEqualTo(id);
        assertThat(after.latest().failure()).isEqualTo(mode.equals("recovered") ? null : "UNHEALTHY");
        assertThat(hits.get()).isEqualTo(retried && !mode.equals("bad-receipt") ? 3 : 2);
        assertThat(after.used()).isEqualTo(mode.equals("limit") ? route.dailyLimit() : retried ? 3 : 2);
        assertThat(after.latest().attempts()).isEqualTo(retried ? 2 : 1);
        assertThat(after.due()).isAfter(java.time.Instant.now());
    }

    @Test
    void recheckPreservesScheduleAndRequiresIndependentHealthRead() throws Exception {
        run(endpoint);
        enable();
        response="{\"status\":\"down\"}";
        long failed=observer.check(endpoint,true);
        db.update("update provider_budget set used=1 where provider like 'ops:%'");
        var before=registry.dashboard().services().getFirst().endpoints().getFirst();
        var catalog=org.mockito.Mockito.spy(app.getBean(MonitorCatalog.class));
        var route=catalog.require("Local",origin,"/health","HEALTH");
        org.mockito.Mockito.doReturn(true).when(catalog).canRecheck(route);
        var receipt = new io.github.zohijink.mapi.client.ExternalApiClient.Result(
                null,null,12,200,java.util.Map.of(),
                """
                {"refreshed":true,"reason":"OK","checkedAt":"2026-12-01T11:00:00+00:00"}
                """.getBytes(StandardCharsets.UTF_8),null);
        org.mockito.Mockito.doReturn(receipt).when(catalog).recheck(route);
        var companion=new Observer(db,app.getBean(org.springframework.transaction.support.TransactionTemplate.class),
                app.getBean(io.github.zohijink.mapi.service.CallBudget.class),catalog,
                app.getBean(ResponseAnalyzer.class),app.getBean(Observations.class),app.getBean(SleepWatch.class),app.getBean(ProbeWatch.class));
        db.update("update provider_budget set finished_at=now()-interval '10 seconds' where provider like 'ops:%'");
        conflict(() -> companion.recheckSource(endpoint,failed-1));
        registry.pause(true);
        try { conflict(() -> companion.recheckSource(endpoint,failed)); }
        finally { registry.pause(false); }
        response="{\"status\":\"ok\"}";
        var result=companion.recheckSource(endpoint,failed);
        assertThat(result.refreshed()).isTrue();
        assertThat(result.failure()).isNull();
        assertThat(hits.get()).isEqualTo(3);
        var after=registry.dashboard().services().getFirst().endpoints().getFirst();
        assertThat(after.latest().automatic()).isFalse();
        assertThat(after.awaitingAutomatic()).isTrue();
        assertThat(after.latest().id()).isEqualTo(result.observation());
        assertThat(after.used()).isEqualTo(before.used()+1);
        assertThat(after.due()).isEqualTo(before.due());
        conflict(() -> companion.recheckSource(endpoint,failed));
        org.mockito.Mockito.verify(catalog).recheck(route);
    }

    @Test
    void deletingProjectStopsAllOriginsButKeepsHistory() throws Exception {
        var history=run(endpoint);
        long id=history.at("/run/projectId").asLong();
        var extra=new Registry.Project("상태","모의","","","Mock",origin,id);
        var other=registry.register(extra);
        add(other,"/health","HEALTH");
        registry.settings(other,new Registry.Settings("ARCHIVED",false));
        enable();
        assertThat(http.get("catalog",200).get("targets").has("monitor-"+endpoint)).isTrue();
        registry.remove(id);
        observer.tick();
        assertThat(hits).hasValue(1);
        assertThat(registry.dashboard().services()).isEmpty();
        assertThat(http.get("catalog",200).get("targets").has("monitor-"+endpoint)).isFalse();
        assertThat(http.get("monitor/history?project="+id,200).get(0)).isEqualTo(history.get("run"));
        assertThat(http.get("monitor/history/"+history.at("/run/id").asLong(),200)).isEqualTo(history);
        assertThat(registry.dashboard(true).services()).hasSize(2).allSatisfy(s -> {
            assertThat(s.state()).isEqualTo("DELETED");
            assertThat(s.automatic()).isFalse();
            assertThat(s.endpoints().getFirst().due()).isNull();
            assertThat(s.endpoints().getFirst().minutes()).isZero();
        });
        assertThatThrownBy(()->registry.register(extra)).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(()->registry.edit(id,new Registry.ProjectInfo("another",""))).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(()->registry.settings(service,new Registry.Settings("ACTIVE",true))).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(()->registry.schedule(endpoint,new Registry.Schedule(10))).isInstanceOf(ResponseStatusException.class);
        http.request("monitor/services/"+service+"/endpoints","{\"path\":\"/\",\"kind\":\"WEB\"}",404);
        http.request("monitor/endpoints/"+endpoint+"/check","{}",409);
    }

    @Test
    void reregisteredAddressRetainsPathLimitWithSeparateHistory() throws Exception {
        var web=add(service,"/","WEB");
        response="<html>ok</html>";
        long project=run(web).at("/run/projectId").asLong();
        registry.remove(project);
        long replacement=register("Local","새 프로젝트");
        long next=add(replacement,"/","WEB");
        assertThat(registry.dashboard().services().getFirst().project().projectId()).isNotEqualTo(project);
        assertThat(http.get("monitor/history?endpoint="+next,200).size()).isZero();
        due();
        http.request("monitor/endpoints/"+next+"/check","{}",429);
        assertThat(hits).hasValue(1);
    }

    @Test
    void projectEditKeepsOriginsAndHistory() throws Exception {
        var run=run(endpoint);
        long id=run.at("/run/projectId").asLong();
        registry.register(new Registry.Project("상태","모의","","","Mock",origin,id));
        registry.edit(id,new Registry.ProjectInfo(" 변경 ","https://github.com/example/sample"));
        assertThat(registry.dashboard().services()).hasSize(2).allSatisfy(s -> {
            assertThat(s.project().name()).isEqualTo("변경");
            assertThat(s.project().project()).isEqualTo("https://github.com/example/sample");
            assertThat(s.project().origin()).isEqualTo(origin);
        });
        assertThat(http.get("monitor/history?project="+id,200).get(0).get("id")).isEqualTo(run.at("/run/id"));
        assertThatThrownBy(()->registry.edit(id,new Registry.ProjectInfo("secret=abc","")))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(()->registry.edit(id,new Registry.ProjectInfo("변경","https://example.org")))
                .isInstanceOf(ResponseStatusException.class);
    }

    @Test
    void endpointSwitchNeverReactivatesPausedSiblings() throws Exception {
        conflict(()->registry.schedule(endpoint,new Registry.Schedule(15,true)));
        run(endpoint);
        // Existing clients only submit minutes. They must not implicitly enable an origin.
        var url=URI.create("http://127.0.0.1:"+http.port()+"/api/monitor/endpoints/"+endpoint);
        var request=HttpRequest.newBuilder(url).header("Content-Type","application/json")
                .PUT(HttpRequest.BodyPublishers.ofString("{\"minutes\":15}")).build();
        try (var client=HttpClient.newHttpClient()) {
            assertThat(client.send(request,HttpResponse.BodyHandlers.discarding()).statusCode()).isEqualTo(204);
        }
        var configured=registry.dashboard().services().getFirst();
        assertThat(configured.automatic()).isFalse();
        assertThat(configured.endpoints().getFirst().minutes()).isEqualTo(15);
        registry.schedule(endpoint,new Registry.Schedule(15,true));
        assertThat(registry.dashboard().services().getFirst().endpoints().getFirst().due()).isNotNull();
        long web=add(service,"/","WEB");
        response="<html>ok</html>";
        due();
        run(web);
        registry.schedule(web,new Registry.Schedule(30,true));
        registry.schedule(endpoint,new Registry.Schedule(0));
        var s=registry.dashboard().services().getFirst();
        assertThat(s.automatic()).isTrue();
        assertThat(s.endpoints().getFirst().due()).isNull();
        assertThat(s.endpoints().getLast().due()).isNotNull();
        registry.settings(service,new Registry.Settings("ACTIVE",false));
        conflict(()->registry.schedule(endpoint,new Registry.Schedule(15,true)));
        assertThat(registry.dashboard().services().getFirst().automatic()).isFalse();
        registry.settings(service,new Registry.Settings("PAUSED",false));
        conflict(()->registry.schedule(web,new Registry.Schedule(30,true)));
    }

    @Test
    void apiTestsShareOnlyEligibleTargetsAndNeverWriteMonitorResults() throws Exception {
        String key="monitor-"+endpoint;
        String registration="""
                {"name":"상태 검사","method":"GET","target":"%s"}
                """.formatted(key).strip();
        http.request("apis",registration,400);
        response="{\"status\":\"ok\",\"name\":\"private-value\",\"secret\":\"private-value\"}";
        run(endpoint);
        db.update("update provider_budget set finished_at=now()-interval '3 seconds' where provider like 'ops:%'");
        registry.schedule(endpoint,new Registry.Schedule(15,true));
        var original=registry.dashboard().services().getFirst().endpoints().getFirst();
        assertThat(http.get("catalog",200).get("targets").has(key)).isTrue();
        http.request("apis",registration.replace("상태 검사","user@example.org"),400);
        http.request("apis",registration.replace("상태 검사","010-0000-0000"),400);
        http.request("apis",registration.replace("GET","POST"),400);
        http.request("apis",registration.replace("}",",\"parameters\":{\"pageNo\":1}}"),400);
        long id=http.request("apis",registration,201).get("id").asLong();
        var path="apis/"+id+"/executions?preview=true";
        http.request(path,"{\"pageNo\":1}",400);
        var result=http.request(path,"{}",201);
        assertThat(result.at("/body/status").asString()).isEqualTo("ok");
        assertThat(result.toString()).doesNotContain("private-value","secret");
        var current=registry.dashboard().services().getFirst().endpoints().getFirst();
        assertThat(current.due()).isEqualTo(original.due());
        assertThat(current.used()).isEqualTo(original.used()+1);
        assertThat(current.latest().id()).isEqualTo(original.latest().id());
        assertThat(http.get("executions/"+result.at("/run/id").asLong(),200)).isEqualTo(result.get("run"));
        assertThat(http.get("executions/search?api="+id+"&success=true&sort=slow",200).get("total").asInt()).isOne();
        assertThat(http.get("executions/search?api="+id+"&success=false",200).get("total").asInt()).isZero();
        registry.settings(service,new Registry.Settings("PAUSED",false));
        http.request(path,"{}",422);
        assertThat(hits).hasValue(2);
    }

    @Test
    void noWebsiteOrManualOnlyResourceInTestCatalog() throws Exception {
        long web=add(service,"/","WEB");
        long manual=add(service,"/other","JSON");
        response="<html>ok</html>";
        run(web);
        response="{\"data\":1}";
        run(manual);
        var targets=http.get("catalog",200).get("targets");
        assertThat(targets.has("monitor-"+web)).isFalse();
        assertThat(targets.has("monitor-"+manual)).isFalse();
    }

    private void conflict(Runnable fn) {
        assertThatThrownBy(fn::run).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("409");
    }

    @Test
    void restoreFixturePreservesProjectHistoryAndComparison() throws Exception {
        // DB is the disposable PostgreSQL Testcontainer, never a configured server.
        long first = run(endpoint).at("/run/id").asLong();
        due();
        long second = run(endpoint).at("/run/id").asLong();
        assertThat(second).isGreaterThan(first);
        long count = db.queryForObject("select count(*) from observation", Long.class);
        String restored = "restore_" + java.util.UUID.randomUUID().toString().replace("-", "");
        String dump = "/tmp/" + restored + ".dump";
        assertThat(DB.execInContainer("pg_dump", "-U", DB.getUsername(), "-Fc", "-f", dump,
                DB.getDatabaseName()).getExitCode()).isZero();
        assertThat(DB.execInContainer("createdb", "-U", DB.getUsername(), restored).getExitCode()).isZero();
        assertThat(DB.execInContainer("pg_restore", "--no-owner", "--exit-on-error", "-U", DB.getUsername(),
                "-d", restored, dump).getExitCode()).isZero();
        var source = new org.springframework.jdbc.datasource.DriverManagerDataSource(
                "jdbc:postgresql://" + DB.getHost() + ":" + DB.getMappedPort(5432) + "/" + restored,
                DB.getUsername(), DB.getPassword());
        var copy = new JdbcTemplate(source);
        assertThat(copy.queryForObject("select count(*) from observation",Long.class)).isEqualTo(count);
        var comparison = new Observations(copy,app.getBean(Incidents.class)).compare(first, second);
        assertThat(comparison.before().run().id()).isEqualTo(first);
        assertThat(comparison.after().run().id()).isEqualTo(second);
        assertThat(comparison.before().run().projectId()).isEqualTo(registry.dashboard().services().getFirst().project().projectId());
    }

    @Test
    void dashboardTracksTheStartOfTheCurrentFailureStreak() throws Exception {
        String path = "/services/0/endpoints/0";
        String insert = """
                insert into observation(endpoint_id, requested_at, automatic, failure, duration_ms,
                    bytes_read, complete, attempts, scope_changed)
                values (?, now() - (? * interval '1 minute'), true, ?, 4, 0, false, 1, false)
                """;
        db.update(insert, endpoint, 8, "TIMEOUT");
        var first = http.get("monitor", 200).at(path);
        assertThat(first.get("failureSince").asString()).isEqualTo(first.get("latest").get("at").asString());
        db.update(insert, endpoint, 6, "HTTP_ERROR");
        var repeat = http.get("monitor", 200).at(path);
        assertThat(repeat.get("failureSince")).isEqualTo(first.get("failureSince"));
        assertThat(repeat.get("failedAt")).isNotEqualTo(first.get("failedAt"));
        db.update("update monitored_service set automatic=true where id=?",service);
        db.update("update monitored_endpoint set minutes=15, verified=true where id=?",endpoint);
        db.update(insert.replace("true, ?", "false, ?"), endpoint, 5, null);
        var snapshot = http.get("monitor", 200);
        assertThat(snapshot.get("originLimit").asInt()).isEqualTo(3);
        assertThat(snapshot.at(path + "/awaitingAutomatic").asBoolean()).isTrue();
        db.update(insert, endpoint, 4, null);
        assertThat(http.get("monitor", 200).at(path + "/awaitingAutomatic").asBoolean()).isFalse();
        assertThat(http.get("monitor", 200).at(path + "/failureSince").isNull()).isTrue();
        db.update(insert, endpoint, 2, "NETWORK_ERROR");
        var next = http.get("monitor", 200).at(path);
        assertThat(next.get("failureSince")).isEqualTo(next.get("failedAt")).isNotEqualTo(first.get("failureSince"));
        db.update(insert, endpoint, 1, "BODY_TOO_LARGE");
        assertThat(http.get("monitor", 200).at(path + "/failureSince").isNull()).isTrue();
    }

    @Test
    void historyPagesKeepTheirBoundaryWhenAnotherRunArrives() throws Exception {
        db.update("""
                insert into observation(endpoint_id, requested_at, automatic, status, duration_ms,
                    bytes_read, complete, attempts, scope_changed)
                select ?, now(), false, 200, 1, 0, true, 1, false from generate_series(1,32)
                """, endpoint);
        var all = http.get("monitor/history", 200);
        assertThat(all.size()).isEqualTo(31);
        String path = "monitor/history?size=4&maxId=" + all.get(0).get("id").asLong();
        var first = http.get(path, 200);
        assertThat(first.size()).isEqualTo(5);
        run(endpoint);
        var second = http.get(path + "&page=1", 200);
        assertThat(second.get(0)).isEqualTo(first.get(4));
        assertThat(second.get(0)).isEqualTo(all.get(4));
        assertThat(http.get(path + "&page=7", 200).size()).isEqualTo(4);
        assertThat(http.get(path + "&page=8", 200).size()).isZero();
        assertThat(http.get(path + "&ascending=true&page=7", 200).get(3)).isEqualTo(first.get(0));
        var counted = http.get(path + "&withTotal=true&page=7", 200);
        assertThat(counted.get("total").asLong()).isEqualTo(32);
        assertThat(counted.get("items")).isEqualTo(http.get(path + "&page=7", 200));
        assertThat(http.get(path + "&withTotal=true", 200).get("items").size()).isEqualTo(4);
        var empty = http.get(path + "&withTotal=true&result=failure", 200);
        assertThat(empty.get("total").asLong()).isZero();
        assertThat(empty.get("items").size()).isZero();
        http.get("monitor/history?size=0", 400);
        http.get("monitor/history?size=31", 400);
        http.get("monitor/history?maxId=-1", 400);
    }

    @Test
    void registryUsesExactRoutesAndKeepsEnvironmentHistoriesSeparate() throws Exception {
        long second=add(service,"/other","JSON");
        long mock=register("Mock","모의");
        long third=add(mock,"/health","HEALTH");
        var initial=http.get("monitor",200);
        assertThat(initial.at("/services/0/endpoints").size()).isEqualTo(2);
        assertThat(initial.at("/services/0/automatic").asBoolean()).isFalse();
        assertThat(initial.at("/services/0/endpoints/0/latest").isNull()).isTrue();
        var a=run(endpoint);
        run(second);
        var b=run(third);
        assertThat(http.get("monitor/history?service="+service,200).size()).isEqualTo(2);
        var resources = http.get("monitor/history?kind=JSON&type=Deployment&withTotal=true",200);
        assertThat(resources.get("total").asLong()).isOne();
        assertThat(resources.at("/items/0/endpoint").asLong()).isEqualTo(second);
        assertThat(http.get("monitor/history?kind=HEALTH&type=Deployment",200).size()).isZero();
        assertThat(http.get("monitor/history?kind=HEALTH&service="+mock,200).size()).isOne();
        assertThat(http.get("monitor/history?service="+mock+"&endpoint="+endpoint,200).size()).isZero();
        http.get("monitor/history/"+a.at("/run/id").asLong()+"/compare?with="+b.at("/run/id").asLong(),400);
        assertThat(unsafe).isFalse();
    }

    @Test
    void compareTwoSamplesWithoutAssertingDeletion() throws Exception {
        var first=run(endpoint);
        due();
        response="{\"status\":\"ok\",\"items\":[],\"version\":\"three\"}";
        var last=run(endpoint);
        var comparison=http.get("monitor/history/"+first.at("/run/id").asLong()+"/compare?with="+last.at("/run/id").asLong(),200);
        assertThat(comparison.at("/diff/changes").toString()).contains("ADDED","REMOVED","TYPE");
        assertThat(http.get("monitor/history?result=change",200).size()).isOne();
        assertThat(http.get("monitor",200).at("/changes/0/changed").asBoolean()).isTrue();
        assertThat(http.get("monitor/history?until=2000-01-01T00:00:00Z",200).size()).isZero();
    }

    @Test
    void errorStructureUsesPreviousErrorAndDoesNotCompareToSuccess() throws Exception {
        status=500;
        var first=run(endpoint);
        due();status=200;
        var middle=run(endpoint);
        assertThat(middle.at("/run/previous").isNull()).isTrue();
        due();status=503;
        response="{\"error\":\"down\"}";
        var last=run(endpoint);
        assertThat(last.at("/run/previous")).isEqualTo(first.at("/run/id"));
        assertThat(last.at("/run/changed").asBoolean()).isTrue();
        var diff=http.get("monitor/history/"+middle.at("/run/id").asLong()+"/compare?with="+last.at("/run/id").asLong(),200);
        assertThat(diff.at("/diff/coverage").asString()).isEqualTo("UNAVAILABLE");
    }

    @Test
    void privateValuesAndKeysAreNeverStored() throws Exception {
        run(endpoint);
        due();
        response="{\"status\":\"UP\",\"privatePerson\":{\"token\":\"sentinel\"},\"service\":\"applicant\"}";
        var last=run(endpoint);
        assertThat(last.at("/shape/truncated").asBoolean()).isTrue();
        assertThat(last.at("/run/scopeChanged").asBoolean()).isTrue();
        assertThat(db.queryForList("select row_to_json(o)::text from observation o").toString())
                .doesNotContain("sentinel","privatePerson","applicant","private-cookie","token");
        assertThat(unsafe).isFalse();
    }

    @Test
    void blockUnapprovedInputsAndDuplicatePaths() throws Exception {
        String base="monitor/services/"+service+"/endpoints";
        http.request(base,"{\"path\":\"/health\",\"kind\":\"HEALTH\"}",409);
        http.request(base,"{\"path\":\"/health?token=text\",\"kind\":\"HEALTH\"}",403);
        http.request(base,"{\"path\":\"/health\",\"kind\":\"WEB\"}",403);
        http.request(base,"{\"path\":\"/other\",\"kind\":\"JSON\",\"method\":\"POST\"}",400);
        http.request("monitor/services","""
                {"environment":"Mock","origin":"%s","name":"Bearer mock-token","description":"","project":"","category":"test"}
                """.formatted(origin),400);
        assertThat(hits).hasValue(0);
    }

    @Test
    void addressAloneDoesNotGrantPermission() throws Exception {
        var id=http.request("monitor/services","""
                {"environment":"Production","origin":"https://example.org","name":"Pending",
                 "description":"","project":"","category":"test"}
                """,201).asLong();
        http.request("monitor/services/"+id+"/endpoints","{" + "\"path\":\"/health\",\"kind\":\"HEALTH\"}",403);
        assertThat(hits).hasValue(0);
    }

    @Test
    void pauseCancelsPendingRetry() throws Exception {
        run(endpoint);enable();status=503;
        var task=CompletableFuture.runAsync(observer::tick);
        for (int i=0;i<100 && hits.get()<2;i++) Thread.sleep(5);
        registry.settings(service,new Registry.Settings("PAUSED",false));
        task.get(2,TimeUnit.SECONDS);
        assertThat(hits).hasValue(2);
    }

    @Test
    void deniedUntilManualSuccessAndPolicyGrant() throws Exception {
        conflict(()->registry.schedule(endpoint,new Registry.Schedule(5)));
        status=500;
        run(endpoint);
        conflict(()->registry.schedule(endpoint,new Registry.Schedule(5)));
        status=200;
        long manual=add(service,"/other","JSON");
        run(manual);
        conflict(()->registry.schedule(manual,new Registry.Schedule(5)));
        conflict(()->registry.settings(service,new Registry.Settings("ACTIVE",true)));
    }

    @Test
    void scheduledRetryUsesBudgetAndDoesNotBackfill() throws Exception {
        run(endpoint);enable();status=599;
        observer.tick();observer.tick();
        var logs=http.get("monitor/history",200);
        assertThat(logs.size()).isEqualTo(2);
        assertThat(logs.at("/0/automatic").asBoolean()).isTrue();
        assertThat(logs.at("/0/attempts").asInt()).isEqualTo(2);
        assertThat(logs.at("/0/firstStatus").asInt()).isEqualTo(503);
        assertThat(logs.at("/0/status").asInt()).isEqualTo(200);
        due();
        http.request("monitor/endpoints/"+endpoint+"/check","{}",429);
        assertThat(hits).hasValue(3);
    }

    @Test
    void concurrentMonitorTraffic() throws Exception {
        boolean load = Boolean.getBoolean("monitor.load");
        int clients = load ? 32 : 8;
        try (var client = HttpClient.newHttpClient()) {
            var base = "http://127.0.0.1:" + http.port() + "/api/monitor/";
            var check = HttpRequest.newBuilder(URI.create(base + "endpoints/" + endpoint + "/check"))
                    .timeout(java.time.Duration.ofSeconds(10)).header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString("{}")).build();
            // Three bursts fill the shared budget. Age only the duplicate cooldown between bursts.
            for (int burst = 1; burst <= 3; burst++) {
                due();
                var results = MonitorTraffic.run(client, check, clients, 1);
                // Once the last ticket is reserved, other requests may see quota exhaustion
                // (429) before checking the active lease. Slot conflicts still return 409.
                if (burst < 3) assertThat(results).doesNotContainKey(429);
                assertThat(results.get(200)).isEqualTo(1L);
                assertThat(results.getOrDefault(409, 0L) + results.getOrDefault(429, 0L)).isEqualTo(clients - 1L);
                assertThat(hits).hasValue(burst);
                assertThat(db.queryForObject("select spent from monitored_endpoint where id=?", Integer.class, endpoint))
                        .isEqualTo(burst);
                assertThat(db.queryForObject("select used from provider_budget where provider=?", Integer.class,
                        "ops:" + origin)).isEqualTo(burst);
            }
            due();
            http.request("monitor/endpoints/" + endpoint + "/check", "{}", 429);
            assertThat(hits).hasValue(3);
            assertThat(http.get("monitor/history", 200).size()).isEqualTo(3);

            if (load) {
                db.update("""
                        insert into observation(endpoint_id, requested_at, automatic, status, duration_ms,
                                                bytes_read, complete, attempts, scope_changed)
                        select ?, now() - n * interval '15 minutes', true, 200, 80, 128, true, 1, false
                        from generate_series(1,49997) n
                        """, endpoint);
                db.execute("analyze observation");
                String path = "history?size=20&withTotal=true";
                var page = http.get("monitor/" + path, 200);
                assertThat(page.path("total").asLong()).isEqualTo(50_000);
                assertThat(page.path("items").size()).isEqualTo(20);
                var read = HttpRequest.newBuilder(URI.create(base + path))
                        .timeout(java.time.Duration.ofSeconds(15)).GET().build();
                for (int readers : new int[]{1, 8, 32}) {
                    var results = MonitorTraffic.run(client, read, readers, 320 / readers);
                    assertThat(results).containsOnly(entry(200, 320L));
                }
            }
        }
    }

    @Test
    void expiredReservationCannotFinishOrInflateRecovery() throws Exception {
        run(endpoint);
        enable();
        gate=new CountDownLatch(1);
        var old=CompletableFuture.supplyAsync(()->observer.check(endpoint,true));
        try {
            for (int i=0;i<70 && hits.get()<2;i++) Thread.sleep(5);
            assertThat(hits.get()).isEqualTo(2);
            assertThat(http.get("monitor/history",200).size()).isOne();
            db.update("update observation set lease_until=now() where run_state='RUNNING'");
            db.update("update provider_budget set lease_until=now() where provider like 'ops:%'");
            observer.reconcile();
            observer.reconcile();
        } finally {
            gate.countDown();
        }
        assertThatThrownBy(old::join).hasRootCauseInstanceOf(ResponseStatusException.class);
        var gap=http.get("monitor/history?result=unknown",200);
        assertThat(gap.size()).isOne();
        assertThat(gap.at("/0/lastConfirmedAt").isNull()).isFalse();
        assertThat(gap.at("/0/runState").asText()).isEqualTo("UNKNOWN");
        assertThat(http.get("monitor/history?result=success",200).size()).isOne();
        assertThat(http.get("monitor/history?result=failure",200).size()).isZero();
        assertThat(http.get("monitor/report",200).get("checks").asInt()).isZero();
        assertThat(http.get("monitor/report",200).get("unknown").asInt()).isOne();
        conflict(()->observer.diagnose(endpoint,gap.at("/0/id").asLong()));
        assertThat(hits.get()).isEqualTo(2);
        due();
        observer.tick();
        assertThat(http.get("monitor/history?result=unknown",200)).isEqualTo(gap);
        assertThat(http.get("monitor/report",200).get("recovered").asInt()).isZero();
    }

    @Test
    void diagnosisUsesSnapshotAndKeepsSchedule() throws Exception {
        long first=observer.check(endpoint,false);
        enable();
        db.update("update monitored_endpoint set due=now()+interval '4 minutes'");
        var due=db.queryForObject("select due from monitored_endpoint",java.sql.Timestamp.class);
        conflict(()->observer.diagnose(endpoint,first));
        db.update("update observation set duration_ms=1250");
        long verified=observer.diagnose(endpoint,first);
        assertThat(verified).isGreaterThan(first);
        conflict(()->observer.diagnose(endpoint,first));
        assertThat(db.queryForObject("select due from monitored_endpoint",java.sql.Timestamp.class)).isEqualTo(due);
        assertThat(hits.get()).isEqualTo(2);
    }

    @Test
    void runningManualCheckBlocksSchedulerAndDuplicates() throws Exception {
        run(endpoint);enable();
        gate=new CountDownLatch(1);
        var manual=CompletableFuture.supplyAsync(()->observer.check(endpoint,false));
        for (int i=0;i<50 && hits.get()<2;i++) Thread.sleep(5);
        due();
        observer.tick();
        conflict(()->observer.check(endpoint,false));
        gate.countDown();
        manual.get(2,TimeUnit.SECONDS);
        assertThat(hits).hasValue(2);
    }

    @Test
    void pauseAndArchivePreserveHistory() throws Exception {
        run(endpoint);enable();
        for (String state:new String[]{"PAUSED","ARCHIVED"}) {
            registry.settings(service,new Registry.Settings(state,false));
            observer.tick();
            conflict(()->observer.check(endpoint,false));
        }
        assertThat(http.get("monitor/history",200).size()).isOne();
        assertThat(hits).hasValue(1);
    }

    @Test
    void restartRecoversExpiredLeaseAndRunsOnceAfterGap() throws Exception {
        run(endpoint);enable();
        db.update("update provider_budget set lease_until=now()-interval '1 day' where provider like 'ops:%'");
        try {
            restart(150);
            for (int i=0;i<60 && http.get("monitor/history",200).size()<2;i++) Thread.sleep(50);
            Thread.sleep(350);
            assertThat(hits).hasValue(2);
            assertThat(http.get("monitor/history",200).at("/0/automatic").asBoolean()).isTrue();
        } finally {
            restart(600000);
        }
    }

    @Test
    void retryAfterBlocksAllPathsOnSameOrigin() throws Exception {
        status=429;
        var r=run(endpoint);
        assertThat(r.at("/run/status").asInt()).isEqualTo(429);
        long other=add(service,"/other","JSON");
        http.request("monitor/endpoints/"+other+"/check","{}",429);
        assertThat(hits).hasValue(1);
    }

    @Test
    void transportFailureStaysDistinctFromHttpFailure() throws Exception {
        status=598;
        var row=run(endpoint);
        assertThat(row.at("/run/failure").asString()).isEqualTo("NETWORK_ERROR");
        assertThat(row.at("/run/status").isNull()).isTrue();
    }

    @Test
    void upgradePopulatedV3Schema() {
        String schema="upgrade_v3";
        var flyway=org.flywaydb.core.Flyway.configure().dataSource(db.getDataSource()).schemas(schema);
        flyway.target("3").load().migrate();
        db.update("insert into upgrade_v3.api_definition(name,method) values ('training','GET')");
        db.update("""
                insert into upgrade_v3.api_execution(api_id,method,requested_at,duration_ms,success,failure,observation)
                values(1,'GET',now(),220,false,'TIMEOUT','{}'::jsonb)
                """);
        db.update("insert into upgrade_v3.provider_budget(provider,budget_date,used) values('kma',current_date,4)");
        flyway.target("4").load().migrate();
        assertThat(db.queryForObject("select used from upgrade_v3.provider_budget",Integer.class)).isEqualTo(4);
        assertThat(db.queryForObject("""
                select failure from upgrade_v3.api_execution e join upgrade_v3.api_definition a on a.id=e.api_id
                where a.name='training'
                """,String.class)).isEqualTo("TIMEOUT");
        assertThat(db.queryForObject("select count(*) from upgrade_v3.observation",Integer.class)).isZero();
    }

    @Test
    void timeoutIsRecordedOnce() throws Exception {
        gate=new CountDownLatch(1);
        try { assertThat(run(endpoint).at("/run/failure").asString()).isEqualTo("TIMEOUT"); }
        finally { gate.countDown(); }
        assertThat(hits).hasValue(1);
    }

    @Test
    void redirectsAreNotFollowed() throws Exception {
        status=302;
        assertThat(run(endpoint).at("/run/status").asInt()).isEqualTo(302);
        assertThat(hits).hasValue(1);
    }

    @Test
    void malformedAndOversizedBodiesHaveNoShape() throws Exception {
        response="not-json";
        assertThat(run(endpoint).at("/run/failure").asString()).isEqualTo("INVALID_JSON");
        due();
        response="a".repeat(70000);
        var large=run(endpoint);
        assertThat(large.at("/run/failure").asString()).isEqualTo("BODY_TOO_LARGE");
        assertThat(large.get("shape").isNull()).isTrue();
    }

    @Test
    void healthRequiresPositiveApplicationSignal() throws Exception {
        response="{\"status\":\"down\"}";
        assertThat(run(endpoint).at("/run/failure").asString()).isEqualTo("UNHEALTHY");
        var inspection=new ResponseAnalyzer().inspectPublic(("[0"+",1".repeat(160)+"]").getBytes());
        assertThat(inspection.shape().nodes()).hasSize(128);
        assertThat(inspection.shape().truncated()).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings={
            "Local,HEALTH,auto,http://127.0.0.2:8080/health,127.0.0.1",
            "Production,JSON,manual,https://example.org/data,169.254.169.254",
            "Production,JSON,manual,https://example.org/data,10.0.0.1",
            "Production,JSON,manual,https://example.org/data,127.0.0.1",
            "Production,JSON,manual,https://example.org/../data,1.1.1.1",
            "Production,JSON,manual,https://example.org/data?token=abc,1.1.1.1",
            "Production,JSON,manual,https://user@example.org/data,1.1.1.1",
            "Preview,JSON,manual,http://example.org/data,1.1.1.1",
            "Preview,JSON,manual,https://example.org/data,1.1.1.1;Preview,WEB,manual,https://example.org/,8.8.8.8"
    })
    void invalidPolicyNeverStarts(String routes) {
        assertThatThrownBy(()->new MonitorCatalog(app.getBean(TargetCatalog.class),routes,200))
                .isInstanceOf(IllegalArgumentException.class);
    }
    @ParameterizedTest
    @ValueSource(booleans={true,false})
    void webAndApiRemainIndependentAcrossHistoryFilters(boolean webUp) throws Exception {
        var web=add(service,"/","WEB");
        status=webUp ? 200 : 503;
        response="<html>private-cookie</html>";
        var deployment=run(web);
        assertThat(deployment.at("/shape").isNull()).isTrue();
        assertThat(deployment.at("/run/failure").isNull()).isEqualTo(webUp);
        status=200;
        response=webUp ? "{\"status\":\"down\"}" : "{\"status\":\"up\"}";
        var api=run(endpoint);
        assertThat(api.at("/run/failure").isNull()).isNotEqualTo(webUp);
        assertThat(api.at("/shape/nodes").size()).isEqualTo(2);
        long project=api.at("/run/projectId").asLong();
        var query="monitor/history?project="+project+"&environment=Local&type=";
        assertThat(http.get(query+"Deployment",200).get(0)).isEqualTo(deployment.get("run"));
        assertThat(http.get(query+"API&endpoint="+endpoint,200).get(0)).isEqualTo(api.get("run"));
        assertThat(http.get(query+"API&endpoint="+web,200).size()).isZero();
        assertThat(http.get("monitor/history?environment=Preview",200).size()).isZero();
        assertThat(http.get("monitor",200).at("/services/0/endpoints/0/latest")).isEqualTo(api.get("run"));
    }

    @Test
    void largeHtmlIsAccessOnlyAndResourceIsNotAnApi() throws Exception {
        var web=add(service,"/","WEB");
        response="<html>"+"x".repeat(70000);
        var sample=run(web);
        assertThat(sample.at("/run/complete").asBoolean()).isFalse();
        assertThat(sample.at("/run/failure").isNull()).isTrue();
        assertThat(sample.at("/shape").isNull()).isTrue();
        response="{\"items\":[]}";
        var data=run(add(service,"/other","JSON"));
        assertThat(data.at("/run/observationType").asString()).isEqualTo("Deployment");
        assertThat(data.at("/run/kind").asString()).isEqualTo("JSON");
        assertThat(http.get("monitor/history?type=API",200).size()).isZero();
    }

    @Test
    void globalPausePreservesSchedulesAndBlocksPendingRetry() throws Exception {
        run(endpoint);enable();
        registry.pause(true);
        try {
            observer.tick();
            assertThat(hits).hasValue(1);
            assertThat(registry.dashboard().paused()).isTrue();
        } finally { registry.pause(false); }
        status=503;
        var task=CompletableFuture.runAsync(observer::tick);
        try {
            for (int i=0;i<100 && hits.get()<2;i++) Thread.sleep(5);
            registry.pause(true);
            task.get(2,TimeUnit.SECONDS);
            assertThat(hits).hasValue(2);
            assertThat(registry.dashboard().services().getFirst().automatic()).isTrue();
        } finally { registry.pause(false); }
        due();status=200;observer.tick();
        assertThat(http.get("monitor/history",200).at("/0/nextDue").isNull()).isFalse();
        assertThat(hits).hasValue(3);
    }

    @Test
    void targetLimitDoesNotSpendAnotherEndpointsBudget() throws Exception {
        long web=add(service,"/","WEB");
        response="<html/>";
        run(web);
        due();
        http.request("monitor/endpoints/"+web+"/check","{}",429);
        response="{\"status\":\"ok\"}";
        run(endpoint);
        assertThat(hits).hasValue(2);
        assertThat(db.queryForObject("select used from provider_budget where provider=?",Integer.class,"ops:"+origin)).isEqualTo(2);
    }

    @Test
    void multipleEnvironmentsShareProjectAndMockCannotSchedule() throws Exception {
        var project=registry.dashboard().services().getFirst().project();
        long mock=http.request("monitor/services","""
                {"environment":"Mock","origin":"%s","name":"상태","description":"","project":"",
                "projectId":%s,"category":"테스트"}
                """.formatted(origin,project.projectId()),201).asLong();
        long e=add(mock,"/health","HEALTH");
        run(e);
        conflict(()->registry.schedule(e,new Registry.Schedule(5)));
        assertThat(http.get("monitor/history?project="+project.projectId()+"&environment=Mock",200).size()).isOne();
        assertThat(registry.dashboard().services().getLast().project().projectId()).isEqualTo(project.projectId());
    }

    @Test
    void migratePopulatedOperationsWithoutRewritingRuns() {
        var flyway=org.flywaydb.core.Flyway.configure().dataSource(db.getDataSource()).schemas("upgrade_v4");
        flyway.target("4").load().migrate();
        db.update("""
                insert into upgrade_v4.monitored_service(name,category,description,project,environment,origin)
                values ('A API','api','','repo','Production','https://api.example.org'),
                       ('A','web','','repo','Production','https://example.org')
                """);
        db.update("insert into upgrade_v4.monitored_endpoint(service_id,path,kind) values(1,'/health','HEALTH'),(2,'/','WEB')");
        db.update("""
                insert into upgrade_v4.observation(endpoint_id,requested_at,automatic,failure,duration_ms,bytes_read,complete,attempts,scope_changed)
                values(1,now(),false,'TIMEOUT',3000,0,false,1,false)
                """);
        flyway.target("6").load().migrate();
        flyway.target("7").load().migrate();
        assertThat(db.queryForObject("select spent from upgrade_v4.monitored_endpoint where id=1",Integer.class)).isOne();
        assertThat(db.queryForObject("select count(*) from upgrade_v4.monitor_project",Integer.class)).isOne();
        assertThat(db.queryForObject("select failure from upgrade_v4.monitor_history where project_id=2 and id=1 and endpoint_id=1",String.class)).isEqualTo("TIMEOUT");
    }


    @Test
    void backendJsonIsExplicitAndIndependentOfHealth() throws Exception {
        response="{\"items\":[]}";
        long items=add(service,"/items","API_JSON");
        var api=run(items);
        assertThat(api.at("/run/failure").isNull()).isTrue();
        assertThat(api.at("/run/observationType").asString()).isEqualTo("API");
        assertThat(run(endpoint).at("/run/failure").asString()).isEqualTo("UNHEALTHY");
        assertThat(http.get("monitor/history?type=API",200).size()).isEqualTo(2);
    }

    private void sample(long id,int minutes,boolean auto,String failure,int attempts) {
        db.update("""
                insert into observation(endpoint_id, requested_at, automatic, failure, duration_ms,
                    bytes_read, complete, attempts, first_status, scope_changed)
                values (?,now()-?*interval '1 minute',?,?,12,0,true,?,503,false)
                """, id,minutes,auto,failure,attempts);
    }

    @Test
    void timeAcrossAGapIsNotARecoveryDuration() throws Exception {
        sample(endpoint,10,true,"TIMEOUT",1);
        db.update("""
            insert into observation(endpoint_id,requested_at,automatic,duration_ms,bytes_read,complete,attempts,
                 scope_changed,run_state,reserved_at,lease_owner,lease_until)
            values(?,now()-interval '8 minutes',true,0,0,false,2,false,'UNKNOWN',
                 now()-interval '8 minutes',gen_random_uuid(),now()-interval '5 minutes')
            """,endpoint);
        sample(endpoint,3,true,null,1);
        var report=http.get("monitor/report",200);
        assertThat(report.get("unknown").asInt()).isOne();
        assertThat(report.get("checks").asInt()).isEqualTo(2);
        assertThat(report.get("incidents").asInt()).isOne();
        assertThat(report.get("recovered").asInt()).isOne();
        assertThat(report.get("meanRecoverySeconds").isNull()).isTrue();
        assertThat(report.at("/recent/0/interrupted").asBoolean()).isTrue();
        assertThat(report.get("actions").size()).isZero();
    }

    @Test
    void reportCountsRunsPerEndpointAndIgnoresManualAndCarryOver() throws Exception {
        http.get("monitor/report?days=2",400);
        assertThat(http.get("monitor/report",200).get("meanRecoverySeconds").isNull()).isTrue();
        sample(endpoint,1500,true,"TIMEOUT",1);
        sample(endpoint,90,true,"TIMEOUT",1);
        sample(endpoint,80,true,null,1);
        sample(endpoint,60,true,"TIMEOUT",1);
        sample(endpoint,58,false,null,1);
        sample(endpoint,56,true,"HTTP_ERROR",2);
        sample(endpoint,55,true,"BODY_TOO_LARGE",1);
        sample(endpoint,50,true,null,2);
        sample(add(service,"/","WEB"),45,true,"TIMEOUT",1);
        var report=http.get("monitor/report?days=1",200);
        assertThat(report.get("checks").asInt()).isEqualTo(7);
        assertThat(report.get("passed").asInt()).isEqualTo(2);
        assertThat(report.get("partial").asInt()).isEqualTo(1);
        assertThat(report.get("incidents").asInt()).isEqualTo(2);
        assertThat(report.get("recovered").asInt()).isEqualTo(1);
        assertThat(report.get("meanRecoverySeconds").asInt()).isEqualTo(600);
        assertThat(report.at("/recent/0/end").isNull()).isTrue();
        assertThat(report.at("/actions/0/result").asString()).isEqualTo("OK");
        assertThat(report.at("/actions/1/result").asString()).isEqualTo("FAILED");
        assertThat(http.get("monitor/report?days=7",200).get("incidents").asInt()).isEqualTo(3);
        assertThat(http.get("monitor",200).get("watches").size()).isZero();
        assertThat(http.get("monitor",200).get("sourceFaults").size()).isZero();
        assertThat(hits.get()).isZero();
    }
}
