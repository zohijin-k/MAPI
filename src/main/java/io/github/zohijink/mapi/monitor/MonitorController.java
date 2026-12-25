package io.github.zohijink.mapi.monitor;

import java.time.Instant;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/monitor")
public class MonitorController {
    private final Registry registry;
    private final Observer observer;
    private final Observations history;
    private final SleepWatch sleep;
    private final ProbeWatch probes;

    public MonitorController(Registry registry, Observer observer, Observations history, SleepWatch sleep,
                             ProbeWatch probes) {
        this.registry=registry;
        this.observer=observer;
        this.history=history;
        this.sleep=sleep;
        this.probes=probes;
    }

    @GetMapping
    public Registry.Dashboard dashboard(@RequestParam(defaultValue="false") boolean includeDeleted) {
        sleep.catchUp();
        probes.refresh();
        return registry.dashboard(includeDeleted);
    }

    public record Control(Boolean paused) {}

    @PutMapping("/automation")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void automation(@RequestBody Control input) { registry.pause(input.paused()); }

    @PostMapping("/services")
    @ResponseStatus(HttpStatus.CREATED)
    public long register(@RequestBody Registry.Project input) { return registry.register(input); }

    @PutMapping("/projects/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void edit(@PathVariable long id, @RequestBody Registry.ProjectInfo input) { registry.edit(id,input); }

    @DeleteMapping("/projects/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void remove(@PathVariable long id) { registry.remove(id); }

    @PostMapping("/services/{id}/endpoints")
    @ResponseStatus(HttpStatus.CREATED)
    public long add(@PathVariable long id, @RequestBody Registry.EndpointInput input) { return registry.add(id,input); }

    @ResponseStatus(HttpStatus.NO_CONTENT)
    @PutMapping("/services/{id}")
    public void settings(@PathVariable long id, @RequestBody Registry.Settings input) { registry.settings(id,input); }

    @ResponseStatus(HttpStatus.NO_CONTENT)
    @PutMapping("/endpoints/{id}")
    public void schedule(@PathVariable long id, @RequestBody Registry.Schedule input) { registry.schedule(id,input); }

    @PostMapping("/endpoints/{id}/check")
    public long check(@PathVariable long id) { return observer.check(id,false); }

    public record RecheckRequest(long observation) {}

    @PostMapping(value="/endpoints/{id}/diagnose", consumes="application/json")
    public long diagnose(@PathVariable long id, @RequestBody RecheckRequest request) {
        return observer.diagnose(id,request.observation());
    }

    @PostMapping(value="/endpoints/{id}/recheck-source", consumes="application/json")
    public Observer.Recheck recheckSource(@PathVariable long id, @RequestBody RecheckRequest request) {
        return observer.recheckSource(id, request.observation());
    }

    @GetMapping("/history")
    public Object list(@RequestParam(required=false) Long project,
            @RequestParam(required=false) String environment, @RequestParam(required=false) String type,
            @RequestParam(required=false) String kind, @RequestParam(required=false) Long service,
            @RequestParam(required=false) Long endpoint, @RequestParam(defaultValue="all") String result,
            @RequestParam(required=false) Instant from, @RequestParam(required=false) Instant until,
            @RequestParam(defaultValue="false") boolean ascending, @RequestParam(defaultValue="0") int page,
            @RequestParam(defaultValue="30") int size, @RequestParam(required=false) Long maxId,
            @RequestParam(defaultValue="false") boolean withTotal) {
        var historyPage = history.list(project,environment,type,kind,service,endpoint,result,from,until,ascending,page,size,maxId,withTotal);
        return withTotal ? historyPage : historyPage.items();
    }

    @GetMapping("/history/{id}")
    public Observations.Detail detail(@PathVariable long id) { return history.get(id); }

    @GetMapping("/history/{id}/compare")
    public Observations.Comparison compare(@PathVariable long id,@RequestParam long with) {
        return history.compare(id,with);
    }

    @ExceptionHandler(org.springframework.dao.DuplicateKeyException.class)
    @ResponseStatus(HttpStatus.CONFLICT)
    public io.github.zohijink.mapi.controller.ApiExceptionHandler.Error duplicate() {
        return new io.github.zohijink.mapi.controller.ApiExceptionHandler.Error("REQUEST_REJECTED","이미 등록된 항목입니다.");
    }
}
