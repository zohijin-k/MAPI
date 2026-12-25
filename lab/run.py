"""Run against a unique, disposable Compose stack. No calls to the host MAPI."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from collections import Counter
import json
import math
import os
from pathlib import Path
import re
import subprocess
import time
import uuid

root = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument('case', choices=['before', 'crash', 'race', 'load', 'coverage', 'latency', 'json-latency', 'failure', 'sleep'])
parser.add_argument('--jar', type=Path, default=root.parent / 'build/libs/mapi.jar')
parser.add_argument('--servers', type=int, choices=[1, 2], default=2)
parser.add_argument('--accelerate-expiry', action='store_true')
args = parser.parse_args()
assert args.jar.is_file() and __debug__
name = 'mapi-lab-' + uuid.uuid4().hex[:10]
routes = ['Local,HEALTH,auto,http://127.0.0.1:19000/check,127.0.0.1,30000,100']
if args.case == 'json-latency':
    routes = ['Local,JSON,auto,http://127.0.0.1:19000/public.json,127.0.0.1,3000,27']
if args.case == 'load':
    for group, ports in [('s', 1), ('d', 10)]:
        for i in range(1000):
            routes.append(f'Local,HEALTH,auto,http://127.0.0.1:{19000+i%ports}/{group}{i},127.0.0.1,3000,3')
env = dict(os.environ, LAB_JAR=str(args.jar.resolve()), LAB_ROUTES=';'.join(routes),
           LAB_TICK={'load':'5','latency':'15000','json-latency':'15000','failure':'15000'}.get(args.case,'100'))
compose = ['docker', 'compose', '-p', name, '-f', str(root / 'compose.yaml')]


def dc(*cmd, data=None):
    return subprocess.check_output([*compose, *cmd], text=True, input=data, env=env, timeout=90).strip()


def sql(query):
    return dc('exec', '-T', 'db', 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', 'lab', data=query)


def mock(*cmd):
    return dc('exec', '-T', 'mock', *cmd)


def mode(value):
    mock('sh', '-c', 'echo "$1" > /tmp/mode', 'sh', value)


def hits():
    return mock('cat', '/tmp/hits').splitlines()


def api(port, path='', post=False):
    return mock('python', '-c', f"""
import urllib.request as u, urllib.error as e
try:
    with u.urlopen('http://127.0.0.1:{port}/api/monitor{path}',data={b'' if post else None!r},timeout=5) as r:
        print(r.status if {post} else r.read().decode())
except e.HTTPError as err: print(err.code)
""")


def ready(port):
    mock('python', '-c', f"""
import time, urllib.request as u
for i in range(250):
    try:
        u.urlopen('http://127.0.0.1:{port}/api/health',timeout=1).close()
        break
    except OSError: time.sleep(.2)
else: raise TimeoutError('startup')
""")


def wait_for(query, expected, timeout=45):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if sql(query) == str(expected):
            return
        time.sleep(.15)
    raise TimeoutError(query)


def seed():
    sql("""
    truncate monitored_service,monitored_endpoint,monitor_project,observation,provider_budget restart identity cascade;
    insert into monitor_project(name,repository) values('Lab','');
    insert into monitored_service(name,category,description,project,environment,origin,automatic,project_id)
    values('Lab','Lab','','','Local','http://127.0.0.1:19000',true,1);
    insert into monitored_endpoint(service_id,path,kind,verified,minutes,due)
    values(1,'/check','HEALTH',true,5,now()+interval '5 minutes');
    """)
    mock('sh','-c',': > /tmp/hits')
    mode('ok')


def due():
    return sql("update monitored_endpoint set due=statement_timestamp() returning due")


def hold():
    mode('hold')
    print('due', due(), flush=True)
    mock('sh', '-c', 'for i in $(seq 1 300); do test -s /tmp/hits && exit 0; sleep .02; done; exit 1')


def crash():
    seed()
    sql("""insert into observation(endpoint_id,requested_at,automatic,status,duration_ms,bytes_read,complete,attempts,scope_changed)
           values(1,now()-interval '5 minutes',true,200,12,15,true,1,false)""")
    hold()
    dc('kill', '-s', 'SIGKILL', 'a')
    print('killed', sql('select clock_timestamp()'), 'receipts', hits(), flush=True)
    mode('ok')
    assert len(hits()) == 1
    if args.case == 'crash':
        print('reserved', sql("select id,reserved_at,lease_until from observation where run_state='RUNNING'"), flush=True)
        if args.accelerate_expiry:
            expire()
    dc('start','a')
    ready(18081)
    print('restarted', sql('select clock_timestamp()'), flush=True)
    if args.case == 'crash':
        wait_for("select count(*) from observation where run_state='UNKNOWN'", 1, 205)
    assert sql("select used,spent from provider_budget,monitored_endpoint") == '1|1'
    rows = json.loads(api(18081,'/history'))
    expected = int(args.case == 'crash')
    assert len(hits()) == 1 and len(rows) == expected + 1
    if expected:
        report = json.loads(api(18081,'/report'))
        assert report['incidents'] == report['recovered'] == 0 and report['checks'] == 1
        assert rows[0]['lastConfirmedAt'] == rows[1]['at'] and rows[0]['runState'] == 'UNKNOWN'
        assert report['unknown'] == 1
    print('after restart', 'charges=1 received=1 unknown=', expected, 'incidents=0 recovered=0' if expected else '', flush=True)
    if not expected:
        return
    print('next due (advanced in fixture)', due(), flush=True)
    wait_for("select count(*) from observation where run_state='COMPLETED'",2)
    rows = json.loads(api(18081,'/history'))
    print('history',[(r['id'],r['at'],r['runState']) for r in rows],'receipts',hits())
    assert [r['runState'] for r in rows] == ['COMPLETED','UNKNOWN','COMPLETED']
    assert len(hits()) == 2
    report = json.loads(api(18081,'/report'))
    assert report['incidents'] == report['recovered'] == 0 and report['unknown'] == 1


def expire():
    # Lab-only clock shortcut; never edit the production lease duration.
    sql("""begin;
        update provider_budget set lease_until=clock_timestamp()-interval '1 second';
        update observation set lease_until=clock_timestamp()-interval '1 second' where run_state='RUNNING';
        commit;""")


def overlap():
    # Queue manual callers and the scheduler on the same table lock, then release together.
    for last in (False, True):
        seed()
        if last:
            sql("""insert into provider_budget(provider,budget_date,used)
                   values('ops:http://127.0.0.1:19000',(now() at time zone 'Asia/Seoul')::date,1999)""")
        mode('slow')
        with ThreadPoolExecutor(max_workers=3) as pool:
            barrier=pool.submit(sql, """update monitored_endpoint set due=now()+interval '300 milliseconds';
                begin;
                lock table monitored_endpoint in exclusive mode;
                select pg_sleep(1.6);
                commit;""")
            wait_for("select count(*) from pg_locks where relation='monitored_endpoint'::regclass and mode='ExclusiveLock' and granted",1,3)
            clients=[pool.submit(api,18081+i,'/endpoints/1/check',True) for i in range(args.servers)]
            barrier.result()
            codes=[f.result() for f in clients]
        wait_for("select count(*) from observation where run_state='COMPLETED'",1)
        assert all(c in ('200','409','429') for c in codes) and len(hits()) == 1
        assert sql('select used,spent from provider_budget,monitored_endpoint') == ('2000|1' if last else '1|1')
        print('simultaneous',args.servers,'last slot',last,codes,hits(),flush=True)


def race():
    if args.servers==1:
        overlap()
        return
    seed()
    hold()
    dc('pause', 'a')
    try:
        dc('up','-d','--no-deps','b')
        ready(18082)
        expire()
        mode('ok')
        due()
        wait_for("select count(*) from observation where run_state='COMPLETED'",1)
        wait_for("select count(*) from observation where run_state='UNKNOWN'",1)
        snapshot = "select due,spent,(select max(id) from observation where run_state='COMPLETED') from monitored_endpoint"
        after = sql(snapshot)
    finally:
        dc('unpause', 'a')
    time.sleep(1)
    assert after == sql(snapshot) and len(hits()) == 2
    assert sql("select string_agg(run_state,',' order by id) from observation") == 'UNKNOWN,COMPLETED'
    print('late result fenced', after, hits())
    overlap()
    for last in (False, True):
        seed()
        if last:
            sql("""insert into provider_budget(provider,budget_date,used)
                   values('ops:http://127.0.0.1:19000',(now() at time zone 'Asia/Seoul')::date,1999)""")
        hold()
        codes = [api(i, '/endpoints/1/check', True) for i in (18081,18082)]
        mode('ok')
        wait_for("select count(*) from observation where run_state='COMPLETED'",1)
        assert all(c in ('409','429') for c in codes) and len(hits()) == 1
        assert sql('select used,spent from provider_budget,monitored_endpoint') == ('2000|1' if last else '1|1')
        print('scheduler overlap, last slot', last, codes, hits())
    seed()
    mode('limit')
    assert api(18081,'/endpoints/1/check',True) == '200'
    mode('ok')
    due()
    assert api(18082,'/endpoints/1/check',True) == '429'
    assert sql("select blocked_until>now() from provider_budget") == 't' and len(hits()) == 1
    print('shared cooldown', hits(), flush=True)
    wait_for("select count(*) from observation where status=200",1)
    receipts = hits()
    delay = (int(receipts[1].split()[0])-int(receipts[0].split()[0]))/1e9
    assert len(receipts) == 2 and delay >= 30
    print('next receipt after', delay, 'seconds')


def load():
    if args.servers==2:
        dc('up','-d','--no-deps','b')
        ready(18082)
    for group,ports in [('s',1),('d',10)]:
        for n in (10,100,1000):
            seed()
            sql(f"""
                truncate monitored_endpoint,observation restart identity cascade;
                insert into monitored_service(name,category,description,project,environment,origin,automatic,project_id)
                select 'Lab','Lab','','','Local','http://127.0.0.1:'||(19000+i),true,1 from generate_series(1,9) i;
                insert into monitored_endpoint(service_id,path,kind,verified,minutes)
                select 1+mod(i,{ports}),'/{group}'||i,'HEALTH',true,5 from generate_series(0,{n-1}) i;
            """)
            start = sql("select clock_timestamp()")
            due_ns = int(sql("""with d as (update monitored_endpoint set due=statement_timestamp() returning due)
                             select (extract(epoch from min(due))*1e9)::bigint from d"""))
            wait_for("select count(distinct endpoint_id) from observation where run_state='COMPLETED'",n,180)
            time.sleep(.15)
            rows = [line.split() for line in hits()]
            assert len(set(x[2] for x in rows))==n
            delay = sorted((int(x[0])-due_ns)/1000000 for x in rows)
            send = float(sql(f"""select percentile_disc(0.95) within group
                (order by (extract(epoch from requested_at)*1e9-{due_ns})/1e6) from observation"""))
            used, unknown, failed = map(int,sql("""select (select sum(used) from provider_budget),
                count(*) filter(where run_state='UNKNOWN'), count(*) filter(where failure is not null)
                from observation""").split('|'))
            assert used==len(rows)
            over = sum(max(0,k-2000) for k in Counter(x[1] for x in rows).values())
            over += sum(max(0,k-3) for k in Counter(x[2] for x in rows).values())
            logs=dc('logs','--no-color','db')
            waits=[float(m[1]) for line in logs.splitlines() if (m:=re.search(r'acquired .* after ([0-9.]+) ms',line))
                   and line.split('|',1)[-1].strip()[:23]>=start[:23]]
            print('load',args.servers,ports,n,round(send,2),round(delay[math.ceil(.95*n)-1],2),len(waits),
                  round(sum(waits),2),len(rows)-n,over,unknown,failed,flush=True)
            assert len(rows)==n and not (unknown or failed or over)


def latency():
    if args.servers == 2:
        dc('up','-d','--no-deps','b')
        ready(18082)
    seed()
    # A slow response in the previous cycle must not veto this cycle.
    sql("""insert into observation(endpoint_id,requested_at,automatic,status,duration_ms,bytes_read,
           complete,attempts,scope_changed,next_due)
           values(1,now()-interval '15 minutes',true,200,2890,15,true,1,false,now())""")
    sql("update monitored_endpoint set minutes=15")
    mode('lag')
    due()
    wait_for("select count(*) from observation where run_state='COMPLETED'",2)
    mode('normal')
    def snapshot():
        return json.loads(api(18081))['services'][0]['endpoints'][0]
    first = snapshot()
    assert first['latencyCheckPending'] and first['latest']['ms'] > 1000
    wait_for("select count(*) from observation where run_state='COMPLETED'",3)
    last = snapshot()
    assert last['recheckedFromMs']==first['latest']['ms'] and not last['latencyCheckPending']
    assert last['latest']['ms'] <= 1000 and last['latest']['complete'] and not last['latest']['failure']
    assert first['due']==last['due'] and first['latest']['automatic'] and last['latest']['automatic']
    assert sql("select used,spent from provider_budget,monitored_endpoint") == '2|2'
    assert len(hits()) == 2
    print('latency',args.servers,first['latest']['ms'],last['latest']['ms'],
          'due preserved',last['due'],'receipts',hits(),flush=True)


def json_latency():
    if args.servers == 2:
        dc('up','-d','--no-deps','b')
        ready(18082)
    seed()
    mode('json')
    # Resume a one-hour cycle with the original 43-minute-old slow result.
    sql("""begin;
        update monitored_endpoint set path='/public.json',kind='JSON',minutes=60,
            due=now()+interval '17 minutes',spent_on=(now() at time zone 'Asia/Seoul')::date,spent=1;
        insert into observation(endpoint_id,requested_at,automatic,status,duration_ms,bytes_read,
            complete,attempts,scope_changed,next_due)
            select id,now()-interval '43 minutes',true,200,2541,15,true,1,false,due
            from monitored_endpoint;
        commit;""")
    wait_for("select count(*) from observation where run_state='COMPLETED'",2)
    endpoint = json.loads(api(18081))['services'][0]['endpoints'][0]
    assert endpoint['recheckedFromMs']==2541 and not endpoint['latencyCheckPending']
    result = endpoint['latest']
    assert result['automatic'] and result['complete'] and not result['failure'] and result['ms']<=500
    assert sql("select count(distinct next_due),count(*) from observation") == '1|2'
    assert sql("select spent from monitored_endpoint") == '2'
    assert len(hits())==1 and '/public.json' in hits()[0]
    print('json-latency',args.servers,endpoint['recheckedFromMs'],result['ms'],
          'due preserved',endpoint['due'],'receipts',hits(),flush=True)


def failure():
    if args.servers==2:
        dc('up','-d','--no-deps','b')
        ready(18082)
    seed()
    # At five minutes the regular checks left before midnight can use up the daily
    # limit of 100, and MAPI then rightly refuses any extra read.
    sql('update monitored_endpoint set minutes=30')
    mode('drop')
    due()
    wait_for("select count(*) from observation where run_state='COMPLETED' and failure='NETWORK_ERROR'",1)
    planned = sql('select due from monitored_endpoint')
    mode('ok')
    wait_for("select count(*) from observation where run_state='COMPLETED'",2,75)
    # Leave two scheduler intervals for an unwanted third request.
    time.sleep(32)
    receipts = hits()
    delay = (int(receipts[1].split()[0])-int(receipts[0].split()[0]))/1e9
    incidents = json.loads(api(18081,'/incidents'))
    assert len(receipts) == 2 and 30 <= delay <= 62, receipts
    assert sql('select due from monitored_endpoint') == planned
    assert sql('select used,spent from provider_budget,monitored_endpoint') == '2|2'
    assert len(incidents) == 1 and incidents[0]['momentary'] and incidents[0]['failures'] == 1
    print('failure',args.servers,'rechecked after',round(delay,2),'seconds, due preserved, one momentary incident',flush=True)


def sleep():
    seed()
    # An external failure saved just before the server stops. No request is sent.
    sql("""
        update monitored_service set automatic=false,environment='Production';
        insert into observation(endpoint_id,requested_at,automatic,failure,duration_ms,bytes_read,complete,
            attempts,scope_changed) values(1,now(),true,'TIMEOUT',8000,0,false,1,false);
        insert into incident(endpoint_id,opened_run,opened_at,failure,cause)
            select endpoint_id,id,requested_at,failure,'TARGET_SLOW' from observation;
    """)
    time.sleep(12)
    assert sql('select count(*) from host_sleep') == '0'
    dc('pause','a')
    time.sleep(22)
    dc('unpause','a')
    wait_for("select cause from incident",'HOST_SLEEP',15)
    # The first read after waking already leaves it out of the incidents.
    latest = json.loads(api(18081))['services'][0]['endpoints'][0]['latest']
    briefing = json.loads(api(18081,'/briefing'))
    assert latest['asleep'] and (briefing['incidents'],briefing['asleep']) == (0,1), (latest,briefing)
    length = float(sql('select extract(epoch from ended-began) from host_sleep'))
    assert 20 <= length <= 32 and not hits(), length
    print('sleep',round(length,1),'seconds recorded, cause TARGET_SLOW -> HOST_SLEEP',flush=True)


def coverage():
    seed()
    # Synthetic history only. The allowlist contains no Production routes.
    sql("""
        update monitored_service set automatic=false,environment='Production';
        insert into observation(endpoint_id,requested_at,reserved_at,automatic,status,duration_ms,bytes_read,
            complete,attempts,scope_changed,run_state,lease_owner,lease_until)
        select 1,t,t,i<>4,case when i<>3 then 200 end,10,4,i<>3,1,false,
            case when i=3 then 'UNKNOWN' else 'COMPLETED' end,gen_random_uuid(),t+interval '3 minutes'
        from (select i, '2026-01-01 00:00+00'::timestamptz + i*interval '1 hour' t
              from unnest(array[0,0,1,3,4,168]) i) sample;
    """)
    result = sql(r"""\set endpoint 1
\set minutes 60
\set start_at '2026-01-01T00:00:00Z'
""" + (root / 'coverage.sql').read_text())
    print('coverage fixture', result)
    assert result == '1|168|2|165|1|0|1.19'


if __name__ == '__main__':
    print(name, args.case, flush=True)
    try:
        dc('up','-d','a')
        ready(18081)
        if args.case in ['crash','before']:
            crash()
        elif args.case == 'latency':
            latency()
        elif args.case == 'json-latency':
            json_latency()
        elif args.case == 'failure':
            failure()
        elif args.case == 'sleep':
            sleep()
        elif args.case == 'coverage':
            coverage()
        elif args.case == 'race':
            race()
        else:
            load()
    except Exception:
        print(dc('logs','--tail=15','a'))
        raise
    finally:
        dc('down','-v','--timeout','2')
