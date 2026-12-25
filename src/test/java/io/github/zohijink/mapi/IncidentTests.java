package io.github.zohijink.mapi;

import com.sun.net.httpserver.HttpServer;
import io.github.zohijink.mapi.monitor.*;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.JsonNode;
import static io.github.zohijink.mapi.TestDatabase.DB;
import static org.assertj.core.api.Assertions.*;

@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class IncidentTests {
    private HttpServer server;
    private ConfigurableApplicationContext app;
    private JdbcTemplate db;
    private Observer observer;
    private Incidents incidents;
    private ApiHttp http;
    private long endpoint;
    private String origin;
    private volatile int status;
    private volatile Runnable during;
    private final AtomicInteger hits=new AtomicInteger();

    @BeforeAll
    void start() throws Exception {
        server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        origin="http://127.0.0.1:"+server.getAddress().getPort();
        server.createContext("/",exchange -> {
            try (exchange) {
                hits.incrementAndGet();
                during.run();
                if (status==598) return; // interrupted transport
                var body="{\"status\":\"ok\"}".getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().add("Content-Type","application/json");
                exchange.sendResponseHeaders(status,body.length);
                exchange.getResponseBody().write(body);
            }
        });
        server.start();
        app=new SpringApplicationBuilder(MapiApplication.class).run("--server.port=0",
                "--spring.datasource.url="+DB.getJdbcUrl(),"--spring.datasource.username="+DB.getUsername(),
                "--spring.datasource.password="+DB.getPassword(),
                "--mapi.monitor.routes=Local,HEALTH,auto,"+origin+"/health,127.0.0.1",
                "--mapi.timeout-ms=650","--mapi.monitor.tick=600000","--mapi.daily-limit=100");
        db=app.getBean(JdbcTemplate.class);
        observer=app.getBean(Observer.class);
        incidents=app.getBean(Incidents.class);
        http=new ApiHttp(app.getEnvironment().getRequiredProperty("local.server.port",Integer.class));
    }

    @AfterAll
    void stop() {
        if (app!=null) app.close();
        if (server!=null) server.stop(0);
    }

    @BeforeEach
    void seed() throws Exception {
        db.update("truncate monitored_service, monitored_endpoint, observation, incident, probe_event, host_sleep");
        db.update("delete from provider_budget where provider like 'ops:%'");
        status=200;
        during=() -> {};
        long service=http.request("monitor/services","""
                {"environment":"Local","origin":"%s","name":"상태","description":"","project":"","category":"테스트"}
                """.formatted(origin),201).asLong();
        endpoint=http.request("monitor/services/"+service+"/endpoints","""
                {"path":"/health","kind":"HEALTH"}
                """,201).asLong();
        check(false);
        app.getBean(Registry.class).schedule(endpoint,new Registry.Schedule(5));
        app.getBean(Registry.class).settings(service,new Registry.Settings("ACTIVE",true));
    }

    private long check(boolean automatic) {
        db.update("update monitored_endpoint set due=now()-interval '1 minute',spent=0");
        db.update("""
                update provider_budget set used=0,blocked_until=null,finished_at=now()-interval '10 seconds'
                where provider like 'ops:%'
                """);
        return observer.check(endpoint,automatic);
    }

    private JsonNode list() throws Exception { return http.get("monitor/incidents",200); }

    @Test
    void onlyAutomaticResultsOpenAndCloseAnIncident() throws Exception {
        status=500;
        check(false);
        assertThat(list().size()).isZero();
        long opened=check(true);
        check(true);
        status=200;
        long manual=check(false);
        assertThat(list().at("/0/closedAt").isNull()).isTrue();
        long closed=check(true);
        check(true);

        var rows=list();
        assertThat(rows.size()).isOne();
        var row=rows.get(0);
        assertThat(row.get("openedRun").asLong()).isEqualTo(opened);
        assertThat(row.get("closedRun").asLong()).isEqualTo(closed);
        assertThat(row.get("cause").asString()).isEqualTo("SERVER_ERROR");
        assertThat(row.get("resolution").asString()).isEqualTo("UNASSISTED");
        assertThat(row.get("failures").asInt()).isEqualTo(2);
        var steps=http.get("monitor/incidents/"+row.get("id").asLong(),200).get("steps");
        assertThat(steps.size()).isOne();
        assertThat(steps.at("/0/type").asString()).isEqualTo("MANUAL_CHECK");
        assertThat(steps.at("/0/run").asLong()).isEqualTo(manual);

        var report=http.get("monitor/report",200);
        assertThat(report.get("incidents").asInt()).isOne();
        assertThat(report.get("recovered").asInt()).isOne();
        assertThat(report.at("/recent/0/start")).isEqualTo(row.get("openedAt"));
        assertThat(report.at("/recent/0/end")).isEqualTo(row.get("closedAt"));
    }

    // The failed run stays due in ten minutes. Move it back past the recheck delay.
    private java.sql.Timestamp failing(String failure) {
        status=598;
        check(true);
        db.update("update monitored_endpoint set minutes=1440,due=now()+interval '10 minutes'");
        db.update("""
                update observation set failure=?,requested_at=requested_at-interval '40 seconds',
                    next_due=(select due from monitored_endpoint) where id=(select max(id) from observation)
                """,failure);
        ready();
        hits.set(0);
        return db.queryForObject("select due from monitored_endpoint",java.sql.Timestamp.class);
    }

    private void ready() {
        db.update("update provider_budget set finished_at=now()-interval '10 seconds' where provider like 'ops:%'");
    }

    private Registry.Endpoint dashboard() {
        return app.getBean(Registry.class).dashboard().services().getFirst().endpoints().getFirst();
    }

    @ParameterizedTest
    @ValueSource(strings={"NETWORK_ERROR","TIMEOUT"})
    void briefFailureIsRecheckedOnceAndKeepsTheSchedule(String failure) throws Exception {
        var due=failing(failure);
        assertThat(dashboard().failureCheckPending()).isTrue();
        assertThat(dashboard().latencyCheckPending()).isFalse();
        status=200;
        observer.tick();
        assertThat(hits).hasValue(1);
        var after=dashboard();
        assertThat(after.latest().failure()).isNull();
        assertThat(after.failureCheckPending()).isFalse();
        assertThat(after.recheckedFromFailure()).isEqualTo(failure);
        assertThat(after.due()).isEqualTo(due.toInstant());
        var row=list().get(0);
        assertThat(row.get("momentary").asBoolean()).isTrue();
        assertThat(row.get("failures").asInt()).isOne();
        assertThat(row.get("resolution").asString()).isEqualTo("UNASSISTED");
        var steps=http.get("monitor/incidents/"+row.get("id").asLong(),200).get("steps");
        assertThat(steps.findValuesAsString("type")).containsExactly("AUTO_RECHECK");
        assertThat(steps.at("/0/result").asString()).isEqualTo("OK");
        // A slow answer to the recheck must not earn a third read.
        db.update("update observation set duration_ms=1500,requested_at=now()-interval '1 minute' where id=?",after.latest().id());
        ready();
        observer.tick();
        assertThat(hits).hasValue(1);
    }

    // Let time pass since every earlier read.
    private void later(int seconds) {
        db.update("update observation set requested_at=requested_at-?*interval '1 second'",seconds);
        ready();
    }

    @Test
    void outageIsRecheckedThreeTimesWithLongerWaits() throws Exception {
        var due=failing("TIMEOUT");
        assertThat(dashboard().failureRecheckAt()).isNotNull();
        int expected=0;
        for (int wait : new int[]{0,120,300}) {
            if (wait>0) {
                later(wait-10);
                observer.tick();
                assertThat(hits).hasValue(expected);
                later(11);
            }
            observer.tick();
            assertThat(hits).hasValue(++expected);
            // The menu app may announce the outage from here on.
            assertThat(dashboard().failureCheckPending()).isFalse();
            assertThat(dashboard().due()).isEqualTo(due.toInstant());
            if (expected<3) assertThat(dashboard().failureRecheckAt())
                    .isAfter(Instant.now().plusSeconds(expected==1 ? 100 : 280));
        }
        assertThat(dashboard().failureRecheckAt()).isNull();
        later(900);
        observer.tick();
        assertThat(hits).hasValue(3);
        assertThat(dashboard().recheckedFromFailure()).isEqualTo("NETWORK_ERROR");
        assertThat(list().at("/0/failures").asInt()).isEqualTo(4);
        assertThat(http.get("monitor/incidents/"+list().at("/0/id").asLong(),200).get("steps")
                .findValuesAsString("type")).containsExactly("AUTO_RECHECK","AUTO_RECHECK","AUTO_RECHECK");
        // The next scheduled failure belongs to the same incident.
        failing("TIMEOUT");
        assertThat(dashboard().failureCheckPending()).isFalse();
        observer.tick();
        assertThat(hits).hasValue(0);
        assertThat(list().size()).isOne();
        assertThat(list().at("/0/momentary").asBoolean()).isFalse();
        assertThat(list().at("/0/closedAt").isNull()).isTrue();
    }

    @Test
    void recoveryAtALaterRecheckIsNotMomentary() throws Exception {
        failing("NETWORK_ERROR");
        observer.tick();
        later(121);
        status=200;
        observer.tick();
        assertThat(hits).hasValue(2);
        assertThat(dashboard().latest().failure()).isNull();
        assertThat(dashboard().failureRecheckAt()).isNull();
        assertThat(list().at("/0/closedAt").isNull()).isFalse();
        assertThat(list().at("/0/momentary").asBoolean()).isFalse();
        later(301);
        observer.tick();
        assertThat(hits).hasValue(2);
    }

    @Test
    void otherFailureEndsTheRechecks() {
        failing("TIMEOUT");
        status=500;
        observer.tick();
        assertThat(hits).hasValue(1);
        later(900);
        assertThat(dashboard().failureRecheckAt()).isNull();
        observer.tick();
        assertThat(hits).hasValue(1);
    }

    @ParameterizedTest
    @ValueSource(strings={"path","origin","paused","rescheduled","imminent"})
    void laterRechecksRespectLimits(String mode) {
        failing("TIMEOUT");
        observer.tick();
        later(121);
        assertThat(dashboard().failureRecheckAt()).isNotNull();
        switch (mode) {
            case "path" -> db.update("update monitored_endpoint set spent=99");
            case "origin" -> db.update("update provider_budget set used=99 where provider like 'ops:%'");
            case "paused" -> app.getBean(Registry.class).pause(true);
            case "rescheduled" -> db.update("update monitored_endpoint set due=due+interval '1 minute'");
            case "imminent" -> {
                db.update("update monitored_endpoint set due=now()+interval '45 seconds'");
                db.update("update observation set next_due=(select due from monitored_endpoint) where automatic");
            }
        }
        try {
            assertThat(dashboard().failureRecheckAt()).isNull();
            observer.tick();
        } finally { app.getBean(Registry.class).pause(false); }
        assertThat(hits).hasValue(1);
    }

    @Test
    void failedLatencyRecheckDoesNotStartAnother() throws Exception {
        failing(null);
        db.update("truncate incident");
        db.update("update observation set status=200,complete=true,duration_ms=1500 where automatic");
        observer.tick();
        assertThat(hits).hasValue(1);
        assertThat(list().size()).isOne();
        db.update("update observation set requested_at=requested_at-interval '1 minute'");
        ready();
        assertThat(dashboard().failureCheckPending()).isFalse();
        observer.tick();
        assertThat(hits).hasValue(1);
    }

    @ParameterizedTest
    @ValueSource(strings={"early","slow-timeout","http","retried","path","origin","paused","rescheduled","imminent","blocked","outdated"})
    void recheckWaitsAndRespectsLimits(String mode) {
        failing("TIMEOUT");
        switch (mode) {
            case "early" -> db.update("update observation set requested_at=now()-interval '15 seconds' where automatic");
            case "slow-timeout" -> db.update("update observation set duration_ms=30000 where automatic");
            case "http" -> db.update("update observation set failure='HTTP_ERROR',status=500 where automatic");
            case "retried" -> db.update("update observation set attempts=2 where automatic");
            case "path" -> db.update("update monitored_endpoint set spent=99");
            case "origin" -> db.update("update provider_budget set used=99 where provider like 'ops:%'");
            case "paused" -> app.getBean(Registry.class).pause(true);
            case "rescheduled" -> db.update("update monitored_endpoint set due=due+interval '1 minute'");
            case "imminent" -> {
                db.update("update monitored_endpoint set due=now()+interval '45 seconds'");
                db.update("update observation set next_due=(select due from monitored_endpoint) where automatic");
            }
            case "blocked" -> db.update("update provider_budget set blocked_until=now()+interval '1 hour' where provider like 'ops:%'");
            case "outdated" -> db.update("update observation set requested_at=now()-interval '25 hours' where automatic");
        }
        try {
            if (!List.of("early","slow-timeout").contains(mode)) assertThat(dashboard().failureCheckPending()).isFalse();
            observer.tick();
        } finally { app.getBean(Registry.class).pause(false); }
        assertThat(hits).hasValue(0);
    }

    @Test
    void retryIsRecordedButIsNotARepair() throws Exception {
        status=503;
        check(true);
        status=200;
        long closed=check(true);
        db.update("update observation set attempts=2,first_status=503 where id=?",closed);
        db.update("update incident set resolution=null");
        incidents.reconcile();
        var row=list().get(0);
        assertThat(row.get("resolution").asString()).isEqualTo("UNASSISTED");
        var steps=http.get("monitor/incidents/"+row.get("id").asLong(),200).get("steps");
        assertThat(steps.findValuesAsString("result")).containsExactly("FAILED","OK");
        assertThat(steps.findValuesAsString("type")).containsOnly("HTTP_RETRY");
    }

    @Test
    void expiredRunMarksTheOpenIncident() throws Exception {
        status=500;
        check(true);
        db.update("""
                insert into observation(endpoint_id,requested_at,automatic,duration_ms,bytes_read,complete,attempts,
                    scope_changed,run_state,reserved_at,lease_owner,lease_until)
                values(?,now(),true,0,0,false,1,false,'RUNNING',now(),gen_random_uuid(),now()-interval '1 second')
                """,endpoint);
        observer.reconcile();
        assertThat(list().at("/0/interrupted").asBoolean()).isTrue();
        assertThat(list().at("/0/closedAt").isNull()).isTrue();
    }

    // Insert a finished incident for another registered project without sending requests.
    private long past(String name,String environment,String address,String kind,String failure,Integer code,
                      int minutesAgo,int attempts) {
        long project=db.queryForObject("insert into monitor_project(name,repository) values(?,'') returning id",Long.class,name);
        long service=db.queryForObject("""
                insert into monitored_service(name,category,description,project,environment,origin,project_id)
                values(?,'','','',?,?,?) returning id
                """,Long.class,name,environment,address,project);
        long path=db.queryForObject("insert into monitored_endpoint(service_id,path,kind) values(?,'/api/health',?) returning id",
                Long.class,service,kind);
        String run="""
                insert into observation(endpoint_id,requested_at,automatic,status,failure,duration_ms,bytes_read,complete,
                    attempts,first_status,scope_changed)
                values(?,now()-?*interval '1 minute',true,?,?,1,0,true,?,200,false) returning id
                """;
        long opened=db.queryForObject(run,Long.class,path,minutesAgo,code,failure,1);
        long closed=db.queryForObject(run,Long.class,path,minutesAgo-10,200,null,attempts);
        return db.queryForObject("""
                insert into incident(endpoint_id,opened_run,opened_at,failure,status,closed_run,closed_at)
                select ?,a.id,a.requested_at,a.failure,a.status,b.id,b.requested_at
                from observation a, observation b where a.id=? and b.id=? returning id
                """,Long.class,path,opened,closed);
    }

    @Test
    void causesUseNearbyFailuresAndOnlyRealActionsCountAsRepairs() throws Exception {
        long web=past("A","Production","https://a.example.org","WEB","TIMEOUT",null,100,1);
        long peer=past("B","Production","https://b.example.org","WEB","NETWORK_ERROR",null,97,1);
        long alone=past("C","Production","https://c.example.org","WEB","TIMEOUT",null,60,1);
        long moved=past("C","Production","https://c-new.example.org","WEB","TIMEOUT",null,61,1);
        long limited=past("D","Production","https://d.example.org","WEB","HTTP_ERROR",429,59,1);
        long source=past("E","Local","http://127.0.0.1:18701","HEALTH","UNHEALTHY",200,99,2);
        long stopped=past("F","Local","http://127.0.0.1:18702","HEALTH","NETWORK_ERROR",null,40,1);
        db.update("insert into probe_event values('stepnav',now()-interval '35 minutes','RECOVERED')");
        incidents.reconcile();

        assertThat(cause(web)).isEqualTo("SHARED_NETWORK");
        assertThat(cause(peer)).isEqualTo("SHARED_NETWORK");
        assertThat(http.get("monitor/incidents/"+web,200).at("/incident/related/0").asString()).isEqualTo("B");
        assertThat(cause(alone)).isEqualTo("TARGET_SLOW");
        assertThat(cause(moved)).isEqualTo("TARGET_SLOW");
        assertThat(cause(limited)).isEqualTo("RATE_LIMITED");
        assertThat(cause(source)).isEqualTo("SOURCE_STATUS");
        assertThat(cause(stopped)).isEqualTo("LOCAL_RUNTIME");
        assertThat(resolution(web)).isEqualTo("UNASSISTED");
        assertThat(resolution(source)).isEqualTo("SOURCE_REFRESH");
        assertThat(resolution(stopped)).isEqualTo("PROBE_RESTART");
        var steps=http.get("monitor/incidents/"+stopped,200).get("steps");
        assertThat(steps.at("/0/type").asString()).isEqualTo("PROBE_WATCH");
        assertThat(steps.at("/0/result").asString()).isEqualTo("RECOVERED");
    }

    private void slept(int from, int to) {
        db.update("insert into host_sleep values(now()-?*interval '1 second',now()-?*interval '1 second')",from,to);
    }

    @Test
    void failuresAroundSleepAreNotBlamedOnTheTarget() throws Exception {
        // Stopped from 100 to 90 minutes ago. The margins are a minute before and 30 seconds after.
        slept(6000,5400);
        long falling=past("A","Production","https://a.example.org","WEB","TIMEOUT",null,100,1);
        long peer=past("B","Production","https://b.example.org","WEB","NETWORK_ERROR",null,100,1);
        long waking=past("C","Production","https://c.example.org","WEB","NETWORK_ERROR",null,90,1);
        long before=past("D","Production","https://d.example.org","WEB","TIMEOUT",null,102,1);
        long after=past("E","Production","https://e.example.org","WEB","NETWORK_ERROR",null,80,1);
        long answered=past("F","Production","https://f.example.org","WEB","HTTP_ERROR",500,100,1);
        long local=past("G","Local","http://127.0.0.1:18702","HEALTH","NETWORK_ERROR",null,100,1);
        incidents.reconcile();
        for (long id : List.of(falling,peer,waking)) assertThat(cause(id)).isEqualTo("HOST_SLEEP");
        assertThat(cause(before)).isEqualTo("SHARED_NETWORK");
        assertThat(cause(after)).isEqualTo("TARGET_UNREACHABLE");
        assertThat(cause(answered)).isEqualTo("SERVER_ERROR");
        assertThat(cause(local)).isEqualTo("LOCAL_RUNTIME");
    }

    @Test
    void failuresCutOffBySleepAreCountedApartFromIncidents() throws Exception {
        slept(6000,5400);
        long slept=past("A","Production","https://a.example.org","WEB","TIMEOUT",null,100,1);
        past("B","Production","https://b.example.org","WEB","NETWORK_ERROR",null,99,1);
        incidents.reconcile();
        var briefing=http.get("monitor/briefing",200);
        assertThat(briefing.get("asleep").asInt()).isEqualTo(2);
        for (String count : List.of("incidents","unassisted","momentary","carried"))
            assertThat(briefing.get(count).asInt()).as(count).isZero();
        assertThat(briefing.get("events").size()).isZero();
        var report=http.get("monitor/report",200);
        assertThat(report.get("asleep").asInt()).isEqualTo(2);
        for (String count : List.of("incidents","recovered")) assertThat(report.get(count).asInt()).as(count).isZero();
        assertThat(report.get("recent").size()).isZero();
        assertThat(report.get("meanRecoverySeconds").isNull()).isTrue();
        // The ledger still has both, and the flag marks only the failed runs.
        assertThat(list().size()).isEqualTo(2);
        assertThat(flagged()).containsExactlyInAnyOrderElementsOf(db.queryForList(
                "select opened_run from incident",Long.class));

        // A failure while the Mac was awake is still an incident, alone in its event.
        long awake=past("C","Production","https://c.example.org","WEB","TIMEOUT",null,103,1);
        incidents.reconcile();
        assertThat(cause(slept)).isEqualTo("HOST_SLEEP");
        briefing=http.get("monitor/briefing",200);
        assertThat(briefing.get("incidents").asInt()).isOne();
        assertThat(briefing.get("asleep").asInt()).isEqualTo(2);
        assertThat(briefing.get("events").size()).isOne();
        assertThat(briefing.at("/events/0/names").size()).isOne();
        assertThat(briefing.at("/events/0/cause").asString()).isEqualTo(cause(awake));
        report=http.get("monitor/report",200);
        assertThat(report.get("incidents").asInt()).isOne();
        assertThat(report.get("recovered").asInt()).isOne();
        assertThat(report.get("asleep").asInt()).isEqualTo(2);
        assertThat(flagged()).hasSize(2);
    }

    private List<Long> flagged() throws Exception {
        var ids=new java.util.ArrayList<Long>();
        for (var run : http.get("monitor/history",200)) if (run.get("asleep").asBoolean()) ids.add(run.get("id").asLong());
        return ids;
    }

    @Test
    void anErrorResponseDuringSleepIsStillAnIncident() {
        slept(6000,5400);
        long id=past("A","Production","https://a.example.org","WEB","TIMEOUT",null,100,1);
        db.update("""
                insert into observation(endpoint_id,requested_at,automatic,status,failure,duration_ms,bytes_read,complete,
                    attempts,first_status,scope_changed)
                select endpoint_id,now()-interval '95 minutes',true,500,'HTTP_ERROR',1,0,true,1,500,false
                from incident where id=?
                """,id);
        // The closing run has to come after the error.
        db.update("update incident set closed_run=null,closed_at=null where id=?",id);
        incidents.reconcile();
        assertThat(cause(id)).isNotEqualTo("HOST_SLEEP");
    }

    @Test
    void readingTheDashboardNoticesTheSleepFirst() throws Exception {
        long id=past("A","Production","https://a.example.org","WEB","TIMEOUT",null,0,1);
        incidents.reconcile();
        assertThat(cause(id)).isEqualTo("TARGET_SLOW");
        // As if the last beat had been two minutes ago.
        var watch=app.getBean(SleepWatch.class);
        org.springframework.test.util.ReflectionTestUtils.setField(watch,"last",Instant.now().minusSeconds(120));
        http.get("monitor",200);
        assertThat(cause(id)).isEqualTo("HOST_SLEEP");
    }

    @Test
    void outdatedSourceProbesGetAMinuteAfterWaking(@TempDir Path dir) throws Exception {
        var file=Files.createDirectory(dir.resolve("stepnav")).resolve("central.json");
        String saved="[%d.5,%s,3,\"%s\"]";
        Files.writeString(file,saved.formatted(Instant.now().getEpochSecond()-3900,true,"OK"));
        var catalog=org.mockito.Mockito.spy(app.getBean(io.github.zohijink.mapi.client.MonitorCatalog.class));
        var route=catalog.require("Local",origin,"/health","HEALTH");
        String source="http://127.0.0.1:18702";
        org.mockito.Mockito.doReturn(route).when(catalog).require("Local",source,"/health","HEALTH");
        var watch=new SleepWatch(db,app.getBean(org.springframework.transaction.support.TransactionTemplate.class),incidents);
        var scheduler=new Observer(db,app.getBean(org.springframework.transaction.support.TransactionTemplate.class),
                app.getBean(io.github.zohijink.mapi.service.CallBudget.class),catalog,
                app.getBean(io.github.zohijink.mapi.analysis.ResponseAnalyzer.class),app.getBean(Observations.class),watch,new ProbeWatch(dir.toString()));
        db.update("update monitored_endpoint set due=now()-interval '1 minute'");
        ready();
        // The tick itself notices the sleep, before the next heartbeat does.
        org.springframework.test.util.ReflectionTestUtils.setField(watch,"last",Instant.now().minusSeconds(600));
        db.update("update monitored_service set origin=?",source);
        hits.set(0);
        scheduler.tick();
        assertThat(hits).hasValue(0);
        assertThat(db.queryForObject("select count(*) from host_sleep",Integer.class)).isOne();
        // The probe is still trying to connect.
        for (String reason : List.of("UNKNOWN","NETWORK")) {
            Files.writeString(file,saved.formatted(Instant.now().getEpochSecond(),false,reason));
            scheduler.tick();
            assertThat(hits).as(reason).hasValue(0);
        }
        // Most wakes are shorter than a minute. A result that is still good doesn't wait.
        Files.writeString(file,saved.formatted(Instant.now().getEpochSecond()-1800,true,"OK"));
        scheduler.tick();
        assertThat(hits).hasValue(1);
        Files.delete(file);
        db.update("update monitored_endpoint set due=now()-interval '1 minute'");
        ready();
        scheduler.tick();
        assertThat(hits).hasValue(1);
        // Other paths don't wait.
        db.update("update monitored_service set origin=?",origin);
        scheduler.tick();
        assertThat(hits).hasValue(2);
        db.update("update monitored_endpoint set due=now()-interval '1 minute'");
        db.update("update monitored_service set origin=?",source);
        db.update("update host_sleep set began=began-interval '61 seconds',ended=ended-interval '61 seconds'");
        ready();
        scheduler.tick();
        assertThat(hits).hasValue(3);
    }

    @Test
    void shortWakeRunsSeveralOverdueChecks() {
        var catalog=org.mockito.Mockito.spy(app.getBean(io.github.zohijink.mapi.client.MonitorCatalog.class));
        var route=catalog.require("Local",origin,"/health","HEALTH");
        // Each address keeps its own call budget, but all of them answer from the test server.
        org.mockito.Mockito.doAnswer(call -> new io.github.zohijink.mapi.client.MonitorCatalog.Route("Local",
                        call.getArgument(1),call.getArgument(2),"HEALTH",true,route.timeoutMs(),route.dailyLimit()))
                .when(catalog).require(org.mockito.ArgumentMatchers.anyString(),org.mockito.ArgumentMatchers.anyString(),
                        org.mockito.ArgumentMatchers.anyString(),org.mockito.ArgumentMatchers.anyString());
        var real=app.getBean(io.github.zohijink.mapi.client.MonitorCatalog.class);
        org.mockito.Mockito.doAnswer(call -> real.read(route)).when(catalog).read(org.mockito.ArgumentMatchers.any());
        var tx=app.getBean(org.springframework.transaction.support.TransactionTemplate.class);
        var watch=new SleepWatch(db,tx,incidents);
        var scheduler=new Observer(db,tx,app.getBean(io.github.zohijink.mapi.service.CallBudget.class),catalog,
                app.getBean(io.github.zohijink.mapi.analysis.ResponseAnalyzer.class),
                app.getBean(Observations.class),watch,app.getBean(ProbeWatch.class));
        // Five overdue paths. The first two share an address.
        db.update("update monitored_endpoint set due=now()-interval '9 minutes'");
        db.update("""
                insert into monitored_endpoint(service_id,path,kind,verified,minutes,due)
                select service_id,'/second',kind,true,5,now()-interval '8 minutes' from monitored_endpoint
                """);
        for (int n=1;n<=3;n++) {
            db.update("""
                    insert into monitored_service(project_id,project,name,environment,origin,description,category,state,automatic)
                    select project_id,project,name||?,environment,?,description,category,state,automatic
                    from monitored_service where origin=?
                    """,n,"http://127.0.0.1:"+(20000+n),origin);
            db.update("""
                    insert into monitored_endpoint(service_id,path,kind,verified,minutes,due)
                    select id,'/health','HEALTH',true,5,now()-?*interval '1 minute' from monitored_service where origin=?
                    """,8-n,"http://127.0.0.1:"+(20000+n));
        }
        String overdue="select count(*) from monitored_endpoint where due<=now()";
        ready();
        hits.set(0);
        scheduler.tick();
        assertThat(hits).as("awake").hasValue(1);
        assertThat(db.queryForObject(overdue,Integer.class)).isEqualTo(4);

        // One check for each address, up to three in total.
        db.update("update monitored_endpoint set due=now()-interval '9 minutes' where path='/health'");
        db.update("insert into host_sleep(began,ended) values(now()-interval '10 minutes',now())");
        ready();
        scheduler.tick();
        assertThat(hits).as("after waking").hasValue(4);
        assertThat(db.queryForObject(overdue+" and path='/second'",Integer.class)).isOne();

        // The network may not be back yet. Don't fail the others as well.
        db.update("update monitored_endpoint set due=now()-interval '9 minutes'");
        ready();
        status=500;
        scheduler.tick();
        assertThat(hits).as("failure").hasValue(5);

        db.update("update host_sleep set began=began-interval '61 seconds',ended=ended-interval '61 seconds'");
        db.update("update monitored_endpoint set due=now()-interval '9 minutes'");
        ready();
        status=200;
        scheduler.tick();
        assertThat(hits).as("a minute later").hasValue(6);
    }

    @Test
    void lateHeartbeatExplainsFailuresAlreadySaved() {
        long id=past("A","Production","https://a.example.org","WEB","TIMEOUT",null,60,1);
        incidents.reconcile();
        assertThat(cause(id)).isEqualTo("TARGET_SLOW");
        var watch=new SleepWatch(db,app.getBean(org.springframework.transaction.support.TransactionTemplate.class),incidents);
        var failed=db.queryForObject("select opened_at from incident where id=?",java.sql.Timestamp.class,id).toInstant();
        // Ordinary jitter is not a sleep.
        for (int second : new int[]{0,5,10,24}) watch.beat(failed.plusSeconds(second));
        assertThat(db.queryForObject("select count(*) from host_sleep",Integer.class)).isZero();
        watch.beat(failed.plusSeconds(120));
        assertThat(db.queryForObject("select extract(epoch from ended-began)::int from host_sleep",Integer.class)).isEqualTo(96);
        assertThat(cause(id)).isEqualTo("HOST_SLEEP");
        // A failure saved just after waking is explained by the next beat.
        long late=past("B","Production","https://b.example.org","WEB","NETWORK_ERROR",null,60,1);
        watch.beat(failed.plusSeconds(125));
        assertThat(cause(late)).isEqualTo("HOST_SLEEP");
    }

    @Test
    void outageThatGoesOnWhileAwakeIsNotSleep() throws Exception {
        // Only local routes can be requested here, so change the scope before the result is saved.
        status=598;
        during=() -> db.update("update monitored_service set environment='Production'");
        slept(30,1);
        check(true);
        assertThat(list().at("/0/cause").asString()).isEqualTo("HOST_SLEEP");
        assertThat(flagged()).hasSize(1);
        assertThat(http.get("monitor",200).at("/services/0/endpoints/0/latest/asleep").asBoolean()).isTrue();
        assertThat(http.get("monitor/briefing",200).get("incidents").asInt()).isZero();
        db.update("update monitored_service set environment='Local'");
        for (String past : List.of("host_sleep set began=began-interval '1 hour',ended=ended-interval '1 hour'",
                "observation set requested_at=requested_at-interval '1 hour'",
                "incident set opened_at=opened_at-interval '1 hour'")) db.update("update "+past);
        check(true);
        assertThat(list().size()).isOne();
        assertThat(list().at("/0/cause").asString()).isEqualTo("TARGET_UNREACHABLE");
        // From here on it counts and alerts like any other outage.
        assertThat(flagged()).isEmpty();
        for (String summary : List.of("briefing","report")) {
            var counts=http.get("monitor/"+summary,200);
            assertThat(counts.get("incidents").asInt()).as(summary).isOne();
            assertThat(counts.get("asleep").asInt()).as(summary).isZero();
        }
    }

    private String cause(long id) { return db.queryForObject("select cause from incident where id=?",String.class,id); }
    private String resolution(long id) { return db.queryForObject("select resolution from incident where id=?",String.class,id); }

    @Test
    void sourceIncidentKeepsTheReasonTheCompanionSaved(@TempDir Path dir) throws Exception {
        var file=Files.createDirectory(dir.resolve("stepnav")).resolve("central.json");
        var ledger=new Incidents(db,new ProbeWatch(dir.toString()));
        long other=past("A","Production","https://a.example.org","WEB","HTTP_ERROR",500,300,1);
        past("E","Local","http://127.0.0.1:18702","HEALTH","UNHEALTHY",200,200,1);
        long path=db.queryForObject("select e.id from monitored_endpoint e join monitored_service s on s.id=e.service_id where s.origin like '%:18702'",Long.class);
        String[] results={"OK","NETWORK","HTTP"};
        for (int i=0;i<results.length;i++) {
            boolean ok=results[i].equals("OK");
            // A failure whose reason isn't known yet, then the first and a later reason.
            Files.writeString(file,"[%d.5,%s,3,\"%s\"]".formatted(Instant.now().getEpochSecond(),ok,results[i]));
            long run=db.queryForObject("""
                    insert into observation(endpoint_id,requested_at,automatic,status,failure,duration_ms,bytes_read,
                        complete,attempts,first_status,scope_changed)
                    values(?,now()-?*interval '1 minute',true,200,'UNHEALTHY',1,0,true,1,200,false) returning id
                    """,Long.class,path,30-i);
            org.springframework.test.util.ReflectionTestUtils.invokeMethod(ledger,"record",run);
            assertThat(db.queryForObject("select reason from incident where endpoint_id=? and closed_at is null",
                    String.class,path)).isEqualTo(ok ? null : "NETWORK");
        }
        assertThat(list().at("/0/reason").asString()).isEqualTo("NETWORK");
        assertThat(db.queryForObject("select reason from incident where id=?",String.class,other)).isNull();
        var event=http.get("monitor/briefing",200).at("/events/0");
        assertThat(event.get("failure").asString()).isEqualTo("UNHEALTHY");
        assertThat(event.get("reason").asString()).isEqualTo("NETWORK");
    }

    @Test
    void probeEventsOutliveTheCompanionFile(@TempDir Path dir) throws Exception {
        var file=Files.createDirectory(dir.resolve("stepnav")).resolve("status.json");
        long now=Instant.now().getEpochSecond();
        String template="{\"at\":%d,\"state\":\"OK\",\"events\":[{\"at\":%d,\"state\":\"%s\"}]}";
        var ledger=new Incidents(db,new ProbeWatch(dir.toString()));
        Files.writeString(file,template.formatted(now,now-60,"RESTARTING"));
        ledger.importProbeEvents();
        ledger.importProbeEvents();
        Files.writeString(file,template.formatted(now,now-50,"RECOVERED"));
        ledger.importProbeEvents();
        assertThat(db.queryForList("select state from probe_event order by at",String.class))
                .isEqualTo(List.of("RESTARTING","RECOVERED"));
    }

    @Test
    void briefingGroupsSharedFailuresAndSeparatesRepairs() throws Exception {
        long first=past("A","Production","https://a.example.org","WEB","TIMEOUT",null,100,1);
        past("B","Production","https://b.example.org","WEB","NETWORK_ERROR",null,97,1);
        past("E","Local","http://127.0.0.1:18701","HEALTH","UNHEALTHY",200,60,2);
        past("Old","Production","https://old.example.org","WEB","HTTP_ERROR",500,1445,1);
        db.update("insert into probe_event values('eaai',now()-interval '30 minutes','RECOVERED')");
        db.update("insert into probe_event values('eaai',now()-interval '2 days','RECOVERED')");
        db.update("insert into probe_event values('stepnav',now()-interval '20 minutes','FAILED')");
        incidents.reconcile();
        hits.set(0);
        var report=http.get("monitor/briefing",200);
        assertThat(hits).hasValue(0);
        // A and B failed together, so they are one incident with two paths.
        assertThat(report.get("incidents").asInt()).isEqualTo(2)
                .isEqualTo(http.get("monitor/report",200).get("incidents").asInt());
        assertThat(report.get("carried").asInt()).isOne();
        assertThat(report.get("unassisted").asInt()).isOne();
        assertThat(report.get("repaired").asInt()).isEqualTo(2);
        assertThat(report.get("repairs").findValuesAsString("result")).containsExactly("FAILED","OK","OK");
        assertThat(report.get("events").size()).isEqualTo(3);
        var together=report.at("/events/1");
        assertThat(together.get("names").toString()).isEqualTo("[\"A\",\"B\"]");
        assertThat(together.get("cause").asString()).isEqualTo("SHARED_NETWORK");
        assertThat(together.get("resolution").asString()).isEqualTo("UNASSISTED");
        assertThat(together.get("run").asLong())
                .isEqualTo(db.queryForObject("select opened_run from incident where id=?",Long.class,first));
        assertThat(report.at("/events/0/resolution").asString()).isEqualTo("SOURCE_REFRESH");

        // One member still down keeps the whole event open and first in line.
        db.update("update incident set closed_run=null,closed_at=null,resolution=null where id=?",first);
        assertThat(http.get("monitor/briefing",200).at("/events/0/names/0").asString()).isEqualTo("A");
        assertThat(http.get("monitor/briefing",200).at("/events/0/end").isNull()).isTrue();
    }

    private long source(String name, int port, int minutesAgo) {
        return past(name,"Local","http://127.0.0.1:"+port,"HEALTH","UNHEALTHY",200,minutesAgo,1);
    }

    private long endpointOf(long id) { return db.queryForObject("select endpoint_id from incident where id=?",Long.class,id); }
    private long opened(long id) { return db.queryForObject("select opened_run from incident where id=?",Long.class,id); }

    private void passed(long id, int minutesAgo) {
        // Runs are ordered by ID, so the good check needs one below the failure it precedes.
        db.update("""
                insert into observation(id,endpoint_id,requested_at,automatic,status,duration_ms,bytes_read,complete,
                    attempts,first_status,scope_changed)
                overriding system value values(?,?,now()-?*interval '1 minute',true,200,1,1,true,1,200,false)
                """,-opened(id),endpointOf(id),minutesAgo);
    }

    @Test
    void sourcesCheckedMinutesApartAreOneIncident() throws Exception {
        // One companion, four sources, each checked every 15 minutes at its own time.
        long first=source("가",18701,100), second=source("나",18702,99), third=source("다",18703,92);
        // It passed a check while the third was already down, so it broke by itself.
        long own=source("라",18704,84);
        passed(own,88);
        incidents.reconcile();
        for (long id : List.of(first,second,third)) assertThat(cause(id)).as("%d",id).isEqualTo("SHARED_PROBE");
        assertThat(cause(own)).isEqualTo("SOURCE_STATUS");
        assertThat(http.get("monitor/report",200).get("incidents").asInt()).isEqualTo(2);
        assertThat(db.queryForObject("select ?=any(related) from incident where id=?",Boolean.class,first,third)).isTrue();
        assertThat(db.queryForObject("select ?=any(related) from incident where id=?",Boolean.class,first,own)).isFalse();
    }

    @Test
    void oneCauseIsOneIncidentInEveryCount() throws Exception {
        // The last one recovers at minute 82, after an incident of 18 minutes.
        long first=source("가",18701,100), third=source("다",18703,92);
        source("마",18704,30);
        incidents.reconcile();
        var briefing=http.get("monitor/briefing",200);
        var report=http.get("monitor/report",200);
        for (var counts : List.of(briefing,report)) assertThat(counts.get("incidents").asInt()).isEqualTo(2);
        assertThat(briefing.get("unassisted").asInt()).isEqualTo(2);
        assertThat(report.get("recovered").asInt()).isEqualTo(2);
        assertThat(report.get("meanRecoverySeconds").asInt()).isEqualTo((18+10)/2*60);
        var group=report.at("/recent/1");
        assertThat(group.get("id").asLong()).isEqualTo(opened(first));
        assertThat(group.get("names").toString()).isEqualTo("[\"가\",\"다\"]");
        assertThat(group.get("paths").asInt()).isEqualTo(2);
        assertThat(http.get("monitor/incidents/"+third,200).at("/incident/event").asLong()).isEqualTo(opened(first));

        // It isn't over until every path has recovered.
        db.update("update incident set closed_run=null,closed_at=null,resolution=null where id=?",third);
        db.update("delete from observation where endpoint_id=? and failure is null",endpointOf(third));
        report=http.get("monitor/report",200);
        assertThat(report.get("incidents").asInt()).isEqualTo(2);
        assertThat(report.get("recovered").asInt()).isOne();
        assertThat(report.at("/recent/1/end").isNull()).isTrue();
        briefing=http.get("monitor/briefing",200);
        assertThat(briefing.get("unassisted").asInt()).isOne();
        // The path that is still down tells the menu app which incident it belongs to.
        var events=new java.util.ArrayList<Long>();
        for (var s : http.get("monitor",200).get("services")) for (var e : s.get("endpoints"))
            if (!e.get("event").isNull()) events.add(e.get("event").asLong());
        assertThat(events).containsExactly(opened(first));
    }

    @Test
    void anIncidentThatBeganEarlierIsNotNewInEitherSummary() throws Exception {
        long before=source("가",18701,24*60+5), after=source("나",18702,24*60-1);
        db.update("update incident set closed_at=now()-interval '23 hours' where id in (?,?)",before,after);
        db.update("update observation set requested_at=now()-interval '23 hours' where id in (select closed_run from incident)");
        incidents.reconcile();
        assertThat(cause(after)).isEqualTo("SHARED_PROBE");
        var briefing=http.get("monitor/briefing",200);
        assertThat(briefing.get("incidents").asInt()).isZero()
                .isEqualTo(http.get("monitor/report",200).get("incidents").asInt());
        assertThat(briefing.get("carried").asInt()).isOne();
    }

    @Test
    void pathsOfOneServiceAreOneIncidentOnlyForTheSameFailure() throws Exception {
        long web=past("A","Production","https://a.example.org","WEB","NETWORK_ERROR",null,100,1);
        long api=past("B","Production","https://b.example.org","HEALTH","TIMEOUT",null,99,1);
        long page=past("C","Production","https://c.example.org","WEB","HTTP_ERROR",404,98,1);
        // The same service, two minutes apart: one connection failure, one missing page.
        long service=db.queryForObject("select service_id from monitored_endpoint where id=?",Long.class,endpointOf(web));
        for (long id : List.of(api,page))
            db.update("update monitored_endpoint set service_id=?,path=? where id=?",service,"/"+id,endpointOf(id));
        incidents.reconcile();
        assertThat(cause(web)).isEqualTo("TARGET_UNREACHABLE");
        assertThat(cause(api)).isEqualTo("TARGET_SLOW");
        var report=http.get("monitor/report",200);
        assertThat(report.get("incidents").asInt()).isEqualTo(2);
        assertThat(report.at("/recent/1/paths").asInt()).isEqualTo(2);
        assertThat(report.at("/recent/1/names").size()).isOne();
    }

    private void run(int minutesAgo,long ms,int attempts) {
        db.update("""
                insert into observation(endpoint_id,requested_at,automatic,status,duration_ms,bytes_read,complete,
                    attempts,first_status,scope_changed)
                values(?,now()-?*interval '1 minute',true,200,?,1,true,?,503,false)
                """,endpoint,minutesAgo,ms,attempts);
    }

    @Test
    void briefingShowsSlowResponsesAndTimeWithoutChecks() throws Exception {
        assertThat(http.get("monitor/briefing",200).get("gaps").size()).isZero();
        run(200,1500,1);
        run(195,1000,1);
        run(188,2500,1);
        run(100,3000,2);
        run(5,20,1);
        var report=http.get("monitor/briefing",200);
        assertThat(report.at("/slow/0/count").asInt()).isEqualTo(2);
        assertThat(report.at("/slow/0/worstMs").asInt()).isEqualTo(2500);
        assertThat(report.get("incidents").asInt()).isZero();
        // Five-minute checks: only silences longer than ten minutes count.
        assertThat(report.get("gapMinutes").asInt()).isEqualTo(10);
        assertThat(minutes(report)).containsExactly(88L,95L);
        // A run before the period shows that MAPI was already in use.
        run(1500,20,1);
        assertThat(minutes(http.get("monitor/briefing",200))).containsExactly(1240L,88L,95L);
        db.update("delete from observation where requested_at>now()-interval '90 minutes' and automatic");
        assertThat(minutes(http.get("monitor/briefing",200))).containsExactly(1240L,88L,100L);
    }

    private static List<Long> minutes(JsonNode report) {
        return report.get("gaps").valueStream().map(g -> Math.round(java.time.Duration.between(
                Instant.parse(g.get("from").asString()),Instant.parse(g.get("to").asString())).toSeconds()/60.0)).toList();
    }

    @Test
    void invalidRequestsAreRefused() throws Exception {
        http.get("monitor/incidents?days=0",400);
        http.get("monitor/incidents?days=91",400);
        http.get("monitor/incidents/999999",404);
    }

    @Test
    void migrationRebuildsIncidentsFromExistingObservations() {
        var flyway=org.flywaydb.core.Flyway.configure().dataSource(db.getDataSource()).schemas("upgrade_v8");
        flyway.target("8").load().migrate();
        db.update("insert into upgrade_v8.monitor_project(name,repository) values('A','')");
        db.update("""
                insert into upgrade_v8.monitored_service(name,category,description,project,environment,origin,project_id)
                values('A','','','','Production','https://a.example.org',1)
                """);
        db.update("insert into upgrade_v8.monitored_endpoint(service_id,path,kind) values(1,'/','WEB')");
        // Two failures and a partial read, a manual success, recovery; then an unknown gap in a second incident.
        db.update("""
                insert into upgrade_v8.observation(endpoint_id,requested_at,automatic,failure,duration_ms,bytes_read,
                    complete,attempts,scope_changed,run_state,lease_owner,reserved_at,lease_until)
                select 1,now()-minutes*interval '1 minute',automatic,failure,1,0,complete,1,false,state,
                    case when state='UNKNOWN' then gen_random_uuid() end,
                    case when state='UNKNOWN' then now() end,case when state='UNKNOWN' then now() end
                from (values (100,true,null,true,'COMPLETED'),(90,true,'TIMEOUT',false,'COMPLETED'),
                    (80,true,'BODY_TOO_LARGE',false,'COMPLETED'),(75,true,'NETWORK_ERROR',false,'COMPLETED'),
                    (70,false,null,true,'COMPLETED'),(60,true,null,true,'COMPLETED'),
                    (50,true,'TIMEOUT',false,'COMPLETED'),(40,true,null,false,'UNKNOWN'),
                    (30,true,null,true,'COMPLETED'),(20,true,'TIMEOUT',false,'COMPLETED'))
                    v(minutes,automatic,failure,complete,state)
                """);
        flyway.target("9").load().migrate();
        assertThat(db.queryForList("""
                select opened_run||'-'||coalesce(closed_run::text,'open')||'-'||interrupted
                from upgrade_v8.incident order by id
                """,String.class)).containsExactly("2-6-false","7-9-true","10-open-false");
        // Older groups are explained again under the new rule. Other causes stay.
        db.update("update upgrade_v8.incident set cause=case when opened_run=2 then 'SHARED_PROBE' else 'TARGET_SLOW' end");
        flyway.target("latest").load().migrate();
        assertThat(db.queryForList("select coalesce(cause,'?') from upgrade_v8.incident order by id",String.class))
                .containsExactly("?","TARGET_SLOW","TARGET_SLOW");
    }
}
